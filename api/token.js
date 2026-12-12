// GET /api/token?mint=<SPL mint address>
// Lifecycle check for one Solana token: CoinGecko onchain data + the mint account read from Solana.

import { makeClient, tokenInfo, tokenPools, poolOhlcvHourly, tokenOhlcvHourly, mergeCandles, stripId } from '../lib/coingecko.js';
import { getMints, isValidAddress } from '../lib/solana.js';
import { lifecycle, ACTIVE_VOLUME_USD, DEATH_SILENCE_H } from '../lib/lifecycle.js';

export default async function handler(req, res) {
  const mint = String(req.query?.mint || '').trim();
  if (!isValidAddress(mint)) return res.status(400).json({ error: 'Invalid Solana token address' });
  try {
    const cg = makeClient({ rpm: 300 });
    const [pools, info, chain] = await Promise.all([
      tokenPools(cg, mint),
      tokenInfo(cg, mint).catch(() => null),
      getMints([mint]).then((m) => m[mint]).catch(() => null),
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

    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({
      mint,
      name: main.attributes.name,
      launchDex: launch.relationships?.dex?.data?.id || null,
      mainPool: main.attributes.address,
      mainDex: main.relationships?.dex?.data?.id || null,
      createdAt,
      market: {
        priceUsd: Number(main.attributes.base_token_price_usd) || null,
        fdvUsd: Number(main.attributes.fdv_usd) || null,
        liquidityUsd: Number(main.attributes.reserve_in_usd) || null,
        volume24hUsd: Number(main.attributes.volume_usd?.h24) || null,
        priceChange24h: Number(main.attributes.price_change_percentage?.h24) || null,
      },
      life,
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
      attribution: 'Data by CoinGecko API',
      _ids: { launchPool: stripId(launch.id) },
    });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
