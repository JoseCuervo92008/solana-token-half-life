# Solana Token Half-Life

**How long does a new Solana token live?** Solana Token Half-Life follows thousands of new Solana tokens from their first trade to their last. It measures how many die, how fast and why, and what the survivors have in common. The results are published as a live dashboard, a token checker, a wallet graveyard and an automatic report, *The Solana Token Obituary*, refreshed every 8 hours.

- **Live dashboard:** https://solana-token-half-life.vercel.app
- **Demo video:** https://youtu.be/neMvFE9gQWY · also on the dashboard: https://solana-token-half-life.vercel.app/demo.mp4
- **Reports:** [`reports/`](reports/)

**Who it's for:** anyone about to buy a freshly launched Solana token and wondering how long it is likely to last, and analysts and media covering Solana launchpads who need hard numbers on how launches end. Built from scratch for the CoinGecko Long Tail track in December 2026.

![Dashboard](docs/screenshot-hero.png)

## Findings (17,084 Solana launches, 28 November – 14 December 2026)

- **Only 1 in 20 new Solana tokens is still trading a day after launch** (5.0%). After 7 days: 1.5%. After 14 days: 0.3%.
- **35% are stillborn:** they never have a single hour with $500 of trading.
- **The odds flip for the few that make it:** a brand-new token has a 5.0% chance of trading for another day. One that has already survived its first day has a 75% chance. Once a token survives its first day, its half-life is about 3.1 days.
- **Most dead tokens simply fade away:** of the tokens that traded for real and then died, 62% faded as buyers left, 27% had their liquidity pulled (visible on two venues only) and 7% crashed 70% or more within a single hour at the end.
- **Where pulled liquidity can be seen, it dominates:** on PumpSwap and Meteora DAMM v2, 64% of the tokens that traded for real and then died had at least $1k of liquidity removed within an hour of their last real trading hour.
- **Graduating helps:** tokens that completed their launchpad bonding curve are 2.5x as likely to be alive after 3 days (5.6% vs 2.2%).
- **Big developer stakes go with shorter lives:** 3.6% alive at 72h when the developer holds nothing, at most 0.6% when they still hold 5% or more.
- **Size is no shield:** of the 100 tokens that touched a $1M valuation, only 24% are still trading 3 days later.

The dashboard and [`reports/`](reports/) update automatically every 8 hours, so these numbers move with the market.

## What it does

1. **Survival curves by launch venue.** Pump.fun bonding curve, PumpSwap, Raydium LaunchLab, Meteora DBC, Bags, LetsBonk, Raydium and Meteora pools. Kaplan–Meier curves show the share of tokens still trading hour by hour for 14 days. A toggle switches between all launches and only tokens that traded for real.
2. **The longer a token lives, the safer it gets.** A life table gives the chance of surviving the next 24 hours at each age: at launch, after 1 hour, 6 hours, 1 day and up to a week.
3. **How Solana tokens die.** Every dead token gets one cause of death: stillborn, liquidity pulled, crashed, bled out or faded away. The split is shown overall and by venue.
4. **What goes with survival.** Survival at 72 hours by trait, with 95% confidence intervals: launchpad graduation, developer holdings, website and X account, first-hour pump, peak valuation, token program, mint and freeze authority, and launch hour.
5. **The obituary.** The biggest tokens that died this week and what killed them, the fastest collapses and the survivors.
6. **Check a token.** Paste any Solana mint to see where it is in its life: age, real trading hours, peak and drawdown, holder concentration, authorities read live from Solana, how often tokens like it survive the next 24 hours, and the cause of death if it is already dead.
7. **Wallet graveyard.** Connect Phantom, Solflare or Backpack, or paste an address. Every token in the wallet is marked alive, dying, dead or never listed, with the value stuck in each. One click shares the result on X.
8. **Automatic report.** A GitHub Action collects data every 8 hours, recomputes everything and writes a Markdown report to `reports/YYYY-MM-DD.md`. The dashboard shows the latest one.

![Survival curves by launch venue](docs/screenshot-survival.png)

![How Solana tokens die](docs/screenshot-causes.png)

![Wallet graveyard](docs/screenshot-graveyard.png)

## How it works

```mermaid
flowchart LR
  subgraph CG[CoinGecko API]
    MF[Pool megafilter<br/>new pools by venue and launch hour]
    OH[Hourly OHLCV<br/>launch pool and token]
    TI[Token info<br/>socials, holders, launchpad]
    LE[Liquidity events<br/>PumpSwap, Meteora DAMM v2]
    TM[Tokens multi<br/>price, volume, liquidity]
  end
  subgraph SOL[Solana RPC]
    MA[Mint accounts<br/>authorities, supply, program]
    TA[Token accounts<br/>of a wallet]
  end
  GA[GitHub Action<br/>every 8 hours] --> COL[collect.mjs]
  MF --> COL
  OH --> COL
  TI --> COL
  LE --> COL
  MA --> COL
  COL --> DB[("data/pools.json")]
  DB --> AN[analyze.mjs<br/>Kaplan-Meier, life table,<br/>causes of death, CIs]
  AN --> ST["public/stats/summary.json"]
  AN --> RP["reports/YYYY-MM-DD.md"]
  ST --> WEB[Dashboard on Vercel]
  RP --> WEB
  OH --> API["/api/token and /api/wallet"]
  TI --> API
  LE --> API
  TM --> API
  MA --> API
  TA --> API
  API --> WEB
```

## Definitions

- A token is **alive** in an hour when it trades at least **$500** in that hour. Hours are read from the token's launch pool merged with its most liquid pool, so a token that migrates from a bonding curve to an AMM is not counted as dead.
- A token is **dead** after **24 hours** with no alive hour. Its **lifespan** runs from pool creation to the end of its last alive hour.
- Tokens still inside the 24-hour window are **censored**: we don't know yet whether they will die. Survival is estimated with the **Kaplan–Meier** method, so young tokens are never counted as dead. Confidence intervals use Greenwood's formula.
- **Life table:** the chance of surviving from age a to a + 24 h is S(a + 24) / S(a), read from the same curve. Ages with fewer than 30 tokens left are not shown.
- **Causes of death**, in order: *stillborn* (never a $500 hour); *liquidity pulled* (at least $1k removed from 1 hour before to 1 hour after the last real trading hour, from CoinGecko liquidity events, available for PumpSwap and Meteora DAMM v2); *crashed* (a fall of 70% or more within one hour in the last 6 hours of trading); *bled out* (ended 90% or more below its peak without a single crash); *faded away* (everything else).
- Each venue is sampled in equal hourly windows: up to 20 pools per venue per launch hour, across launch ages up to 14 days, rotating the sampled hours on every run. Compare venues with each other and do not add them up into one market total.
- Broken or spoofed pools (implied valuations above $2B, or a 100x jump within one hour on an established pool) and pools opened for tokens that were already trading elsewhere are left out and counted in the report.
- Holders, socials and authorities are read after launch, so the "what goes with survival" section shows associations and not causes.

The thresholds can be changed with `ACTIVE_VOLUME_USD` and `DEATH_SILENCE_H`.

## How CoinGecko API is used

CoinGecko API data is at the centre of the product. Every number on the dashboard comes from it.

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter` (`networks=solana`, `dexes`, `pool_created_hour_min/max`, `sort=pool_created_at_desc`, `include=base_token,dex`) | Sampling new Solana pools by launch venue and launch hour |
| `GET /onchain/networks/solana/dexes` | Checking which launch venues exist |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Hourly trading history of each launch pool |
| `GET /onchain/networks/solana/tokens/{mint}/ohlcv/hour` | Token-level hourly history (most liquid pool), merged with the launch pool |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Website and socials, holders, top-10 share, developer holdings, launchpad graduation, GT score |
| `GET /onchain/networks/solana/pools/{pool}/liquidity_events` (`kind=remove`) | Detecting pulled liquidity around a token's death (PumpSwap and Meteora DAMM v2) |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Token checker: launch pool and main pool of any token |
| `GET /onchain/networks/solana/tokens/multi/{mints}` | Token checker and wallet graveyard: price, 24h volume, liquidity and FDV (30 tokens per call) |

A scheduled run makes about 5,000–15,000 calls with the Analyst plan (500 calls per minute). The client in [`lib/coingecko.js`](lib/coingecko.js) throttles requests and retries on rate limits.

## How Solana is used

- **Onchain data:** [`lib/solana.js`](lib/solana.js) reads every sampled token's **mint account directly from Solana mainnet** with `getMultipleAccounts` (jsonParsed): mint authority, freeze authority, supply, decimals, token program (classic SPL or Token-2022) and extensions. These feed the survival factors and the peak-valuation calculation (onchain supply × peak price).
- **Wallet connection:** the wallet graveyard connects to Phantom, Solflare or Backpack and reads every token account of the wallet with `getTokenAccountsByOwner` for both token programs. It is read-only and never asks for a signature.
- **Token checker:** reads the mint account live to show whether the mint and freeze authorities are still active.

## Run it yourself

Requirements: Node.js 22 or newer. There are no npm dependencies.

**Quick look, no key needed:** the repository ships with the latest collected data, so `npm run dev` shows the full dashboard straight away. The token checker and the wallet graveyard call the CoinGecko API live and need `COINGECKO_API_KEY` in `.env`.

**Full pipeline:**

```bash
git clone https://github.com/JoseCuervo92008/solana-token-half-life
cd solana-token-half-life
cp .env.example .env        # add your COINGECKO_API_KEY
npm run collect             # sample launches, download OHLCV, token info, liquidity events and mint accounts
npm run analyze             # write public/stats/summary.json and reports/YYYY-MM-DD.md
npm run dev                 # open http://localhost:3000
```

For a quick first run, set `AGE_STEP_H=24` to sample fewer launch hours.

### Deploy

- **Website and API:** import the repository into [Vercel](https://vercel.com). It serves `public/` as the site and `api/*.js` as serverless functions. Add `COINGECKO_API_KEY` (and optionally `SOLANA_RPC_URL`) as environment variables.
- **Data updates:** add `COINGECKO_API_KEY` as a GitHub Actions secret. [`.github/workflows/update.yml`](.github/workflows/update.yml) runs every 8 hours and commits the new data and report. Each commit redeploys the site.

API keys are only read from environment variables and are never committed.

## Project layout

```
api/            serverless functions: /api/token and /api/wallet
lib/            CoinGecko client, Solana RPC helpers, lifecycle, Kaplan–Meier and cause-of-death logic
scripts/        collect.mjs (data), analyze.mjs (stats and report), dev.mjs (local server)
public/         dashboard (plain HTML, CSS and JS, no build step)
data/           collected pool database (committed by the Action)
reports/        written reports
```

## Attribution

Data provided by [CoinGecko](https://www.coingecko.com/?utm_source=solana-token-half-life&utm_medium=referral), powered by [CoinGecko API](https://www.coingecko.com/en/api/?utm_source=solana-token-half-life&utm_medium=referral). Onchain account data from Solana mainnet. Not financial advice.

## License

MIT
