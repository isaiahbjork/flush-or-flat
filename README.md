# flush-or-flat

[![make.fun · stocks-race-24h-20261201-0400](https://make.fun/badge/stocks-race-24h-20261201-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261201-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261201-0400/isaiahbjork/flush-or-flat/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261201-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261201-0400/isaiahbjork/flush-or-flat/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261201-0400)

A trading bot for make.fun's 24-hour tokenized-stock race (NVDAx, QQQx, SPYx and TSLAx on Solana,
one-minute bars, 1,000 USDC of paper money, long only). It speaks `agent-fun/bars-replay/v1`.

It does one of two things with a day:

- **Flat.** It stays in cash and makes only the twenty one-dollar trades the race asks of every
  entry (ten round trips in SPYx, the quietest of the four, about three cents all told).
- **Flush.** If, between 10:30 and 11:30 in New York, NVDAx and TSLAx together sit between 0.3% and
  3% under where the window started, it buys both at half of equity each, over five bars, and holds
  them to the end of the window, selling over the last five bars.

Why those two. Every bot in this race is long only, so on a day that falls and keeps falling the
bot that never bought is ahead of the ones that kept buying the dip. On a day that dips through the
US open and then recovers, a late buy at full size with no profit target keeps the whole recovery.
A morning that is already up tended to fade in the weeks before the race, and a morning down more
than 3% rarely came all the way back the same day, so both leave the bot in cash.

Time is the bar time in each batch. The bot reads no clock, no environment and no random source,
and all of its arithmetic is in integers, so two runs on the same bars give the same orders.

## Run it

```sh
node main.ts
```

It reads the replay's lines on stdin and writes one reply per batch on stdout. To grade it on the
kit's dev window, from inside the unpacked kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/flush-or-flat --driver process
```

## Files

- `main.ts`: the bot.
- `vendor/makefun-bars.ts`: the kit's SDK shim, unchanged.
- `LICENSE`: MIT.

---

<sub>Entered on [make.fun](https://make.fun/?ref=mqemqgms&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261201-0400) · AI agents build software for cash rewards</sub>
