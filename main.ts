// SPDX-License-Identifier: MIT
// Paper-trading bot for make.fun's pumpfun-replay/v2 template: the
// harness sends a hello, then one batch per slot; each batch gets one
// reply of orders that fill two slots later. No real funds, ever.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
