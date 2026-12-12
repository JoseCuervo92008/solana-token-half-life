// GET /api/token?mint=<SPL mint address>
// Lifecycle check for one Solana token: CoinGecko onchain data + the mint account read from Solana.

import {
  makeClient, tokenInfo, tokenPools, tokensMulti, poolOhlcvHourly, tokenOhlcvHourly, mergeCandles, liquidityRemovals, stripId,
} from '../lib/coingecko.js';
import { getMints, isValidAddress } from '../lib/solana.js';
import { lifecycle, ACTIVE_VOLUME_USD, DEATH_SILENCE_H } from '../lib/lifecycle.js';
import { causeOfDeath, tracksLiquidity, CAUSES } from '../lib/causes.js';

export default async function handler(req, res) {
  const mint = String(req.query?.mint || '').trim();
  if (!isValidAddress(mint)) return res.status(400).json({ error: 'Invalid Solana token address' });
  try {
    const cg = makeClient({ rpm: 300 });
    const [pools, info, chain, tm] = await Promise.all([
      tokenPools(cg, mint),
      tokenInfo(cg, mint).catch(() => null),
      getMints([mint]).then((m) => m[mint]).catch(() => null),
      tokensMulti(cg, [mint]).then((a) => a[0] || null).catch(() => null),
    ]);
    if (!pools.length) return res.status(404).json({ error: 'CoinGecko has no DEX pool for this token yet' });

    // Earliest pool = launch; most liquid pool = where it trades today.
    const byAge = [...pools].sort((a, b) => Date.parse(a.attributes.pool_created_at) - Date.parse(b.attributes.pool_created_at));
    const launch = byAge[0];
    const main = [...pools].sort((a, b) => Number(b.attributes.reserve_in_usd || 0) - Number(a.attributes.reserve_in_usd || 0))[0];
    const createdAt = Math.floor(Date.parse(launch.attributes.pool_created_at) / 1000);
    // Same token-level view as the dataset: launch pool merged with the most liquid pool.
    const [launchC, tokenC] = await Promise.all([
      poolOhlcvHourly(cg, launch.attributes.address),
      tokenOhlcvHourly(cg, mint).catch(() => []),
    ]);
    const candles = mergeCandles(launchC, tokenC);
    const life = lifecycle(candles, createdAt);
    const launchDex = launch.relationships?.dex?.data?.id || null;
    // Where CoinGecko tracks liquidity events, check whether liquidity was pulled around the last trade.
    const liqRemovals = life.event === 1 && life.activeHours > 0 && tracksLiquidity(launchDex)
      ? await liquidityRemovals(cg, launch.attributes.address, { maxPages: 2 }).catch(() => null)
      : null;
    const cause = causeOfDeath(life, { dex: launchDex, liqRemovals });
    const num = (x) => (x == null || x === '' ? null : Number(x) || null);

    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({
      mint,
      name: main.attributes.name,
      launchDex,
      mainPool: main.attributes.address,
      mainDex: main.relationships?.dex?.data?.id || null,
      createdAt,
      // Token-level market data (all pools together), falling back to the most liquid pool.
      market: {
        priceUsd: num(tm?.price_usd) ?? num(main.attributes.base_token_price_usd),
        fdvUsd: num(tm?.fdv_usd) ?? num(main.attributes.fdv_usd),
        marketCapUsd: num(tm?.market_cap_usd),
        liquidityUsd: num(tm?.total_reserve_in_usd) ?? num(main.attributes.reserve_in_usd),
        volume24hUsd: num(tm?.volume_usd?.h24) ?? num(main.attributes.volume_usd?.h24),
        priceChange24h: num(main.attributes.price_change_percentage?.h24),
      },
      life,
      cause: cause ? { id: cause, label: CAUSES.find((c) => c[0] === cause)[1], description: CAUSES.find((c) => c[0] === cause)[2], liquidityTracked: tracksLiquidity(launchDex) } : null,
      info: info ? {
        image: info.image_url && info.image_url !== 'missing.png' ? info.image_url : null,
        symbol: info.symbol,
        website: (info.websites || [])[0] || null,
        twitter: info.twitter_handle || null,
        telegram: info.telegram_handle || null,
        gtScore: Number(info.gt_score) || null,
        holders: info.holders?.count ?? null,
        top10Pct: Number(info.holders?.distribution_percentage?.top_10) || null,
        honeypot: info.is_honeypot ?? null,
      } : null,
      chain,
      candles: candles.slice(-240).map((c) => [c.t, c.c, Math.round(c.v)]),
      definitions: { activeVolumeUsd: ACTIVE_VOLUME_USD, deathSilenceH: DEATH_SILENCE_H },
      poolsCount: pools.length,
      attribution: 'Data provided by CoinGecko (https://www.coingecko.com)',
      _ids: { launchPool: stripId(launch.id) },
    });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
