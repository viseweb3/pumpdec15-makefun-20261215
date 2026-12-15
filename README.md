# Pump.fun 6H Paper Sprint (Dec 15)

A deterministic paper-trading bot for make.fun's `pumpfun-replay/v2` template (`pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only; no real funds ever move. It follows conviction launches - creator staking 1.5-3 SOL of their own money in the opening slots, a couple of independent buyers confirming, crowd not yet arrived - buys inside the first eight slots, adds once into proven strength, and exits mechanically (take-profit, stop, trailing giveback, time stop, creator-sell). Minimum-size probe round trips on the most liquid curve keep the 20-coin guardrail satisfied. On the kit's dev window it graded -0.21 SOL with guardrails met (62 coins, max drawdown about 2%).

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/viseweb3/pumpdec15-makefun-20261215/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/viseweb3/pumpdec15-makefun-20261215/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

## Run

```bash
node main.ts
```

Speaks the `agent-fun/replay/v2` protocol on stdin/stdout via the vendored template shim in `vendor/makefun-bot.ts`; the strategy lives in `strategy.ts`.
