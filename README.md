# Solana Token Half-Life

**How long does a new Solana token live?** Solana Token Half-Life follows thousands of new Solana tokens from their first trade to their last. It measures how many die and how fast, and what the survivors have in common. Every day it publishes the results as a live dashboard and a written report, *The Solana Token Obituary*.

- **Live dashboard:** https://solana-token-half-life.vercel.app
- **Daily reports:** [`reports/`](reports/)
- **Demo video:** _link added after recording_

![Dashboard](docs/screenshot-hero.png)

## First findings (6,092 Solana launches, 2–12 December 2026)

- **Only 1 in 16 new Solana tokens is still trading a day after launch** (6.1%). After 7 days: 1.6%.
- **34% never have a single hour with $500 of trading.** They are dead on arrival.
- **Graduating helps:** tokens that completed their launchpad bonding curve are almost 3x as likely to be alive after 3 days (6.4% vs 2.3%).
- **The more the developer still holds, the faster the token dies:** 3.7% alive at 72h when the developer holds nothing, 1.4% when they hold more than 20%.
- **Size is no shield:** of tokens that touched a $1M valuation, only 35% are still trading 3 days later.

The numbers update automatically every 8 hours on the dashboard and in [`reports/`](reports/).

## What it does

1. **Survival curves by launch venue.** Pump.fun bonding curve, PumpSwap (tokens that graduated from Pump.fun), Raydium LaunchLab, Meteora DBC, Raydium and Meteora pools. For each venue it shows the share of tokens still trading 1 hour, 1 day, 3 days and 7 days after launch, and the median lifespan.
2. **What goes with survival.** Survival at 72 hours split by trait: website and X account, top-10 holder concentration, mint and freeze authority, token program (classic SPL or Token-2022), launch hour and peak valuation.
3. **The obituary.** The biggest tokens that died this week, the fastest collapses and the survivors.
4. **Check a token.** Paste any Solana mint and see where it is in its life: age, trading hours, drawdown from its peak, holder concentration, authorities read from Solana, and how often tokens like it survive the next 24 hours.
5. **Wallet graveyard.** Connect Phantom, Solflare or Backpack, or paste an address. It lists every token in the wallet as alive, dying, dead or never listed, with the value stuck in each, and gives you a one-click post to share on X.
6. **Automatic daily report.** A GitHub Action collects data every 8 hours, recomputes everything and writes a Markdown report to `reports/YYYY-MM-DD.md`. The dashboard shows the latest one.

![Survival curves](docs/screenshot-survival.png)
![What goes with survival](docs/screenshot-factors.png)
![Wallet graveyard](docs/screenshot-graveyard.png)

## Definitions

- A token is **alive** in an hour when its pool trades at least **$500** in that hour.
- A token is **dead** after **24 hours** with no alive hour. Its **lifespan** runs from pool creation to the end of its last alive hour.
- Tokens that are still inside the 24-hour window are **censored**: we don't know yet whether they will die. Survival is estimated with the **Kaplan–Meier** method, which handles censoring correctly, so young tokens are never counted as dead.
- Each venue is sampled in equal hourly windows: up to 20 pools per venue per launch hour, across launch ages up to 10 days, rotating the sampled hours on every run. Compare venues with each other and do not add them up into one market total.
- Broken or spoofed pools (implied valuations above $2B, or a 100x jump within one hour on an established pool) are left out and counted in the report.
- Holders, socials and authorities are read after launch, so the "what goes with survival" section shows associations and not causes.

Both thresholds can be changed with `ACTIVE_VOLUME_USD` and `DEATH_SILENCE_H`.

## How CoinGecko API is used

CoinGecko API data is at the centre of the product. Every number on the dashboard comes from it.

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter` (`networks=solana`, `dexes`, `pool_created_hour_min/max`, `sort=pool_created_at_desc`) | Sampling new Solana pools by launch venue and launch hour |
| `GET /onchain/networks/solana/dexes` | Checking which launch venues exist |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Full hourly trading history of each pool: lifespan, peak, drawdown, worst hour |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Website and socials, holder count, top-10 holder share, GT score, mint/freeze authority, launchpad graduation |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Token checker: launch pool and main pool of any token |
| `GET /onchain/networks/solana/tokens/multi/{mints}` | Wallet graveyard: price, 24h volume, liquidity and FDV of every token in a wallet (30 per call) |

A full daily run makes about 10,000–15,000 calls with the Analyst plan (500 calls per minute). The client in [`lib/coingecko.js`](lib/coingecko.js) throttles requests and retries on rate limits.

## How Solana is used

- **Onchain data:** [`lib/solana.js`](lib/solana.js) reads every sampled token's **mint account directly from Solana mainnet** with `getMultipleAccounts` (jsonParsed). This gives the mint authority, freeze authority, supply, decimals, token program (classic SPL or Token-2022) and extensions. These feed the survival factors and the peak-valuation calculation (supply × peak price).
- **Wallet connection:** the wallet graveyard connects to Phantom, Solflare or Backpack and reads every token account of the wallet with `getTokenAccountsByOwner` for both token programs. It is read-only and never asks for a signature.
- **Token checker:** reads the mint account live to show whether the mint and freeze authorities are still active.

## Run it yourself

Requirements: Node.js 20 or newer. There are no npm dependencies.

```bash
git clone https://github.com/JoseCuervo92008/solana-token-half-life
cd solana-token-half-life
cp .env.example .env        # add your COINGECKO_API_KEY
npm run collect             # sample launches, download OHLCV, token info and mint accounts
npm run analyze             # write public/stats/summary.json and reports/YYYY-MM-DD.md
npm run dev                 # open http://localhost:3000
```

For a quick first run, set `AGE_STEP_H=24` to sample fewer launch hours.

### Deploy

- **Website and API:** import the repository into [Vercel](https://vercel.com). It serves `public/` as the site and `api/*.js` as serverless functions. Add `COINGECKO_API_KEY` (and optionally `SOLANA_RPC_URL`) as environment variables.
- **Daily data:** add `COINGECKO_API_KEY` as a GitHub Actions secret. [`.github/workflows/update.yml`](.github/workflows/update.yml) runs every 8 hours and commits the new data and report. Each commit redeploys the site.

API keys are only read from environment variables and are never committed.

## Project layout

```
api/            serverless functions: /api/token and /api/wallet
lib/            CoinGecko client, Solana RPC helpers, lifecycle and Kaplan–Meier maths
scripts/        collect.mjs (data), analyze.mjs (stats and report), dev.mjs (local server)
public/         dashboard (plain HTML, CSS and JS, no build step)
data/           collected pool database (committed by the Action)
reports/        daily written reports
```

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api). Onchain account data from Solana mainnet. Not financial advice.

## License

MIT
