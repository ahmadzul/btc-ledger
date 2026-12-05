// BTC Ledger entry: a drawdown-guarded trend follower for ETH, SOL and RAY quoted in BTC.
//
// The bot speaks the agent-fun/btc-ledger/v1 line protocol: one JSON candle per line on stdin
// ({"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}, prices
// decimal integer strings of pBTC per whole unit), one decision per line on stdout:
// {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}, N a whole number
// 20 to 100, the percent of total holdings the order is sized from. Orders fill at the open of
// the asset's next candle and pay a 0.3% fee; the score is the final BTC times one minus the
// worst drawdown of the equity curve, so this bot is built to keep drawdowns shallow first and
// to harvest trend second.
//
// How it decides (see STRATEGY.md for the full note):
//   - It keeps an exact replica of the ledger (BTC balance, quantities, pending orders, latest
//     closes) by replaying its own decisions against the candle stream, so position sizes, the
//     equity curve, its peak and the current drawdown are known at every line, in integers.
//   - Per asset it follows the trend of the close against two simple moving averages: it buys
//     SIZE_PCT of total holdings when the close sits above the slow average by ENTRY_BAND_BP
//     and the fast average is above the slow one, and it sells the whole position when the
//     close falls under the slow average by EXIT_BAND_BP. The bands are the hysteresis that
//     keeps sideways chop from churning fees.
//   - A portfolio brake watches the replica equity: if it falls BRAKE_BP basis points under
//     its peak, every position is sold at the next lines and no new buy is taken for COOLDOWN
//     steps, which caps the worst drawdown near the brake plus one candle of slippage.
//   - No new position is opened in the last NO_BUY_LAST steps (an order decided on the last
//     step never fills, and a late entry pays two fees for almost no trend).
// Everything is integer arithmetic on the price strings; no clock, no randomness: two runs on
// the same candles answer identically.

const STEP_MS = 15 * 60_000;
const PBTC = 1_000_000_000_000n; // pBTC per BTC; also asset units per whole unit (10^12)
const START = PBTC;

// Tuned constants (see STRATEGY.md).
const FAST = 8; // fast SMA, in candles (2 hours)
const SLOW = 48; // slow SMA, in candles (12 hours)
const ENTRY_BAND_BP = 100; // entry needs the close a full 1% above the slow average
const EXIT_BAND_BP = 100; // exit only when the close falls a full 1% under the slow average
const SIZE_PCT = 30; // percent of total holdings bought per position
const BRAKE_BP = 300; // portfolio brake: sell all at a 3% drawdown from the peak
const COOLDOWN = 48; // steps (12 hours) with no new buys after a brake trip
const NO_BUY_LAST = 4; // no new buys in the final steps

const HOLD = '{"action":"hold"}';

interface Pending {
  side: 'buy' | 'sell';
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  /** The close time of the line the order was decided on. */
  t: number;
}

interface AssetState {
  closes: bigint[]; // last SLOW closes, oldest first
  sumFast: bigint;
  sumSlow: bigint;
  qty: bigint;
  pending: Pending | null;
  lastT: number;
}

const assets = new Map<string, AssetState>();
let btc = START;
const latest = new Map<string, bigint>();
let stepT = -1; // close time of the step being answered
let stepIndex = -1; // 0-based count of steps seen
let peak = START; // peak of step-end equity
let brakeUntil = -1; // step index through which buys are blocked after a brake trip
let liquidate = false; // a brake trip is waiting to sell everything

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], sumFast: 0n, sumSlow: 0n, qty: 0n, pending: null, lastT: -1 };
    assets.set(asset, s);
  }
  return s;
}

function value(qty: bigint, price: bigint): bigint {
  return (qty * price) / PBTC;
}

function afterFee(x: bigint): bigint {
  return (x * 9970n) / 10000n;
}

/** Total holdings as the engine counts them: BTC plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const [asset, s] of assets) {
    if (s.qty > 0n) {
      const p = latest.get(asset);
      if (p !== undefined) e += value(s.qty, p);
    }
  }
  return e;
}

/** Settle the pending order of one asset against the candle that just arrived for it. */
function settle(s: AssetState, open: bigint, t: number): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) return; // no candle at the next step: the order was rejected
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC) / open;
    if (q > 0n) {
      btc -= p.amount;
      s.qty += q;
    }
  } else {
    const proceeds = afterFee(value(p.amount, open));
    btc += proceeds;
    s.qty -= p.amount;
  }
}

/** Step-end bookkeeping: refresh the equity peak and trip the brake on a deep enough dip. */
function closeStep(): void {
  const e = equity();
  if (e > peak) peak = e;
  if (liquidate || brakeUntil >= stepIndex) return;
  // e < peak * (1 - BRAKE_BP / 10000), compared in integers.
  if (e * 10000n < peak * BigInt(10000 - BRAKE_BP)) {
    liquidate = true;
    brakeUntil = stepIndex + COOLDOWN;
  }
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tt = t as number;
  if (tt !== stepT) {
    if (stepT !== -1) closeStep();
    stepT = tt;
    stepIndex += 1;
  }
  const s = stateOf(asset);
  const o = BigInt(open);
  const k = BigInt(close);
  settle(s, o, tt);
  latest.set(asset, k);
  s.lastT = tt;

  // Moving averages over the closes, this candle included.
  s.closes.push(k);
  s.sumSlow += k;
  if (s.closes.length > SLOW) s.sumSlow -= s.closes.shift()!;
  if (s.closes.length >= FAST) {
    // The fast sum is the tail of the slow window.
    s.sumFast = 0n;
    for (let i = s.closes.length - FAST; i < s.closes.length; i++) s.sumFast += s.closes[i]!;
  }
  const ready = s.closes.length >= SLOW;
  const smaFast = ready ? s.sumFast / BigInt(FAST) : 0n;
  const smaSlow = ready ? s.sumSlow / BigInt(SLOW) : 0n;

  // A pending order means this asset's decision is already spent for this step's fill cycle:
  // wait for the fill (or its rejection) before deciding anything new for the asset.
  if (s.pending !== null) return HOLD;

  const held = s.qty > 0n;

  // The brake sells everything, ahead of any per-asset signal.
  if (liquidate) {
    if (held) {
      const want = equity(); // sell 100%: the engine caps the amount at the whole position
      const q = (want * PBTC) / k;
      s.pending = { side: 'sell', amount: q >= s.qty ? s.qty : q, t: tt };
      return '{"action":"sell","pct":100}';
    }
    // Nothing left to sell anywhere: the liquidation is done once no asset holds.
    let anyHeld = false;
    for (const other of assets.values()) if (other.qty > 0n) anyHeld = true;
    if (!anyHeld) liquidate = false;
    return HOLD;
  }

  if (!ready) return HOLD;

  if (held) {
    // Trend exit: the close fell under the slow average by the exit band.
    if (k * 10000n < smaSlow * BigInt(10000 - EXIT_BAND_BP)) {
      const want = equity();
      const q = (want * PBTC) / k;
      s.pending = { side: 'sell', amount: q >= s.qty ? s.qty : q, t: tt };
      return '{"action":"sell","pct":100}';
    }
    return HOLD;
  }

  // Flat: look for an entry, unless the brake's cooldown or the window's tail forbids it.
  if (stepIndex <= brakeUntil) return HOLD;
  if (stepIndex >= 288 - NO_BUY_LAST) return HOLD;
  // close above slow SMA by ENTRY_BAND_BP, and the fast average above the slow one.
  if (k * 10000n > smaSlow * BigInt(10000 + ENTRY_BAND_BP) && smaFast > smaSlow) {
    const want = (equity() * BigInt(SIZE_PCT)) / 100n;
    let waiting = 0n;
    for (const other of assets.values()) {
      if (other.pending !== null && other.pending.side === 'buy') waiting += other.pending.amount;
    }
    if (want > 0n && want <= btc - waiting) {
      s.pending = { side: 'buy', amount: want, t: tt };
      return `{"action":"buy","pct":${SIZE_PCT}}`;
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  const answer = decide(line);
  if (!process.stdout.write(answer + '\n')) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
