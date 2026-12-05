# Strategy

The score in this competition is the final BTC multiplied by one minus the worst drawdown of
the equity curve, so this bot is built drawdown-first: it would rather sit in BTC than hold a
position through a dip, and it treats fees (0.3% on every fill) as a cost to be spent only on
trends that have already proven themselves.

## The ledger replica

The bot receives nothing but candle lines — no balance, no fill notices. It therefore keeps an
exact replica of the ledger in integer arithmetic: the BTC balance, each asset's quantity, the
orders still waiting to fill (with the spend or quantity the engine computed for them), and
every asset's latest close. An order decided on a line is settled when that asset's next candle
arrives, at that candle's open, exactly as the engine settles it; an order whose asset has no
candle at the next step is discarded as rejected. From the replica the bot knows its total
holdings, its equity curve, the curve's peak and the current drawdown at every line, and it
never sends a buy the engine would reject for lack of BTC.

## Entries and exits (per asset)

For each of ETH, SOL and RAY the bot keeps the last 48 closes (12 hours) and two simple moving
averages of them: a fast one over 8 candles (2 hours) and the slow one over all 48.

- **Buy 30% of total holdings** when the asset is flat, the close is more than 1% above the
  slow average, and the fast average is above the slow one. The 1% band is deliberate: in
  sideways markets the close crosses its averages constantly, and each round trip costs 0.6%
  in fees plus the next-open slippage, so entries demand a decisive move, not a poke.
- **Sell 100%** when the close falls more than 1% below the slow average. The symmetric band
  is the hysteresis: between +1% and −1% of the slow average the bot simply holds what it has,
  so one noisy candle neither opens nor closes a position.
- At most one order per asset is ever waiting to fill; the bot decides nothing new for an
  asset until its pending order has filled or been rejected.
- No new position is opened in the last 4 steps of the window: an order decided on the last
  step never fills, and a late entry pays the entry fee and the closing fee for almost no
  trend.

## The drawdown brake

At every step's end the replica equity is compared with its peak. If equity has fallen 3% or
more below the peak, the brake trips: every position is sold at the next lines, and no new buy
is allowed for the next 48 steps (12 hours). The trend exits usually fire long before the
brake; the brake is the second line of defence for the correlated case, when all three assets
fall together faster than their slow averages can react. It caps the worst drawdown near 3%
plus one candle of exit slippage, which protects the (1 − drawdown) multiplier that the whole
score is scaled by.

## Why this shape

On the practice window (1–4 December 2026) the assets chopped sideways for two days and then
trended up roughly 9% in the last third. A one-candle momentum bot traded 440 times there and
kept 0.62 BTC after fees; this bot traded 7 times, finished with 1.0556 BTC and a worst
drawdown of 1.78%, for a score of 1.0367 BTC. In the flat sub-windows it loses only about 1.5%
to the occasional false start, and in a mirrored (down-trending) replay of the same window it
keeps 0.97 BTC where the momentum baseline keeps 0.55 — the strategy's edge is not prediction,
it is refusing to pay fees and drawdown for noise.

Everything is integer arithmetic on the price strings, with no clock and no randomness, so
two runs on the same candles give the same decisions line for line.
