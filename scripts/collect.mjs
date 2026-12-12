#!/usr/bin/env node
// Collects a sample of Solana token launches and measures how long each one "lives".
//
// 1. Sample pools by launch venue (DEX) and age window via the CoinGecko pool megafilter.
// 2. Pull hourly OHLCV for every sampled pool and compute its lifecycle (lib/lifecycle.js).
// 3. Enrich each token with CoinGecko token info (socials, holder concentration, GT score)
//    and with the mint account read directly from Solana (mint/freeze authority, token program).
// 4. For dead tokens on venues where CoinGecko tracks liquidity events (PumpSwap, Meteora DAMM v2),
//    fetch liquidity removals so the analysis can tell a rug pull from a crash or a fade.
//
// Usage: COINGECKO_API_KEY=... node scripts/collect.mjs
// Env knobs: AGE_MIN_H (1), AGE_MAX_H (336), AGE_STEP_H (24), AGE_OFFSET_H (auto), PAGES (1), DEXES, MAX_REFRESH (8000)

import fs from 'node:fs';
import path from 'node:path';
import {
  makeClient, megafilterPools, poolOhlcvHourly, tokenOhlcvHourly, mergeCandles, tokenInfo, stripId,
  liquidityRemovals, LIQUIDITY_EVENT_DEXES,
} from '../lib/coingecko.js';
import { getMints } from '../lib/solana.js';
import { lifecycle } from '../lib/lifecycle.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DB_PATH = path.join(ROOT, 'data', 'pools.json');

const AGE_MIN_H = Number(process.env.AGE_MIN_H || 1);
const AGE_MAX_H = Number(process.env.AGE_MAX_H || 336);
const AGE_STEP_H = Number(process.env.AGE_STEP_H || 24);
const PAGES = Number(process.env.PAGES || 1);
const MAX_REFRESH = Number(process.env.MAX_REFRESH || 8000);
const LIFE_VERSION = 4; // bump to recompute every pool's lifecycle
// Rotate the sampled hour each run so repeated runs cover different launch hours.
const AGE_OFFSET_H = process.env.AGE_OFFSET_H != null
  ? Number(process.env.AGE_OFFSET_H)
  : Math.floor(Date.now() / 3600e3) % AGE_STEP_H;

// Launch venues we care about. Unknown ids are dropped after checking the live DEX list.
const DEXES = (process.env.DEXES || [
  'pump-fun', 'pumpswap', 'letsbonk-fun', 'raydium-launchlab', 'meteora-dbc', 'bags-fm', 'raydium', 'meteora-damm-v2', 'meteora',
].join(',')).split(',').map((s) => s.trim()).filter(Boolean);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function loadDb() {
  // Start fresh only when there is no file yet. A file that fails to parse stops the run,
  // so a damaged file can never be silently replaced by an empty database.
  if (!fs.existsSync(DB_PATH)) return { version: 1, pools: {} };
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}
function saveDb(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db.updatedAt = new Date().toISOString();
  // Write to a temporary file and rename it, so an interrupted run never leaves half a file.
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_PATH);
}

async function listDexes(cg) {
  const ids = new Set();
  for (let page = 1; page <= 10; page++) {
    const j = await cg.get('/onchain/networks/solana/dexes', { page });
    const items = j?.data || [];
    items.forEach((d) => ids.add(d.id));
    if (items.length < 100) break;
  }
  return ids;
}

async function main() {
  const cg = makeClient({ log });
  const db = loadDb();
  const now = Math.floor(Date.now() / 1000);

  // ---- 1. sample new pools ----
  const known = await listDexes(cg).catch((e) => { log('dex list failed', e.message); return null; });
  const dexes = known ? DEXES.filter((d) => known.has(d)) : DEXES;
  if (known) log('dexes', dexes.join(','), '| missing:', DEXES.filter((d) => !known.has(d)).join(',') || '-');

  const jobs = [];
  for (const dex of dexes) {
    for (let a = AGE_MIN_H + AGE_OFFSET_H; a < AGE_MAX_H; a += AGE_STEP_H) {
      for (let page = 1; page <= PAGES; page++) jobs.push({ dex, minAgeH: a, maxAgeH: a + 1, page });
    }
  }
  log(`sampling ${jobs.length} (dex, hour) windows`);
  let added = 0;
  await Promise.all(jobs.map(async (job) => {
    let j;
    try { j = await megafilterPools(cg, job); } catch (e) { log('megafilter', job.dex, job.minAgeH, e.message); return; }
    const tokens = Object.fromEntries((j?.included || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes]));
    for (const p of j?.data || []) {
      const a = p.attributes;
      if (db.pools[a.address]) continue;
      const baseId = p.relationships?.base_token?.data?.id;
      const tok = tokens[baseId] || {};
      db.pools[a.address] = {
        pool: a.address,
        name: clean(a.name),
        dex: p.relationships?.dex?.data?.id || job.dex,
        mint: stripId(baseId),
        symbol: clean(tok.symbol || a.name?.split(' / ')[0]) || null,
        image: tok.image_url && tok.image_url !== 'missing.png' ? tok.image_url : null,
        createdAt: Math.floor(Date.parse(a.pool_created_at) / 1000),
        sampledAt: now,
        sampleWindow: [job.minAgeH, job.maxAgeH],
        snapshot: {
          fdvUsd: num(a.fdv_usd), reserveUsd: num(a.reserve_in_usd), vol24hUsd: num(a.volume_usd?.h24),
          tx24h: (a.transactions?.h24?.buys || 0) + (a.transactions?.h24?.sells || 0),
        },
      };
      added++;
    }
  }));
  log(`added ${added} pools (db: ${Object.keys(db.pools).length})`);
  saveDb(db);

  // ---- 2. lifecycle from hourly OHLCV ----
  const toRefresh = Object.values(db.pools)
    .filter((p) => {
      if (!p.life || p.v !== LIFE_VERSION) return true;
      // Dead tokens are checked once more a day later (to catch revivals), then left alone.
      if (p.life.event === 1 && p.checkedAt - (p.life.diedAt || 0) > 48 * 3600) return false;
      if (now - (p.checkedAt || 0) < 10 * 3600) return false;
      return now - p.createdAt < 41 * 24 * 3600; // 1000 hourly candles
    })
    .sort((a, b) => (a.checkedAt || 0) - (b.checkedAt || 0))
    .slice(0, MAX_REFRESH);
  log(`refreshing lifecycle for ${toRefresh.length} pools`);
  let done = 0;
  await Promise.all(toRefresh.map(async (p) => {
    try {
      const [poolC, tokenC] = await Promise.all([
        poolOhlcvHourly(cg, p.pool),
        p.mint ? tokenOhlcvHourly(cg, p.mint).catch(() => []) : [],
      ]);
      // Ignore candles from before this pool existed (older pools of a re-used mint).
      const candles = mergeCandles(poolC, tokenC).filter((c) => c.t + 3600 > p.createdAt);
      // A pool opened for a token that already traded elsewhere is not a launch.
      p.priorActivity = tokenC.some((c) => c.t < p.createdAt - 2 * 3600 && c.v >= 100);
      p.v = LIFE_VERSION;
      p.life = lifecycle(candles, p.createdAt, now);
      p.peakFdvUsd = estimatePeakFdv(p, candles);
      p.checkedAt = now;
    } catch (e) { log('ohlcv', p.pool, e.message); }
    if (++done % 500 === 0) { log(`  ohlcv ${done}/${toRefresh.length}`); saveDb(db); }
  }));
  saveDb(db);

  // ---- 3. CoinGecko token info (cached, refreshed every 3 days) ----
  const needInfo = Object.values(db.pools).filter((p) => p.mint && (!p.info || now - (p.infoAt || 0) > 3 * 86400));
  log(`token info for ${needInfo.length} tokens`);
  done = 0;
  await Promise.all(needInfo.map(async (p) => {
    try {
      const i = await tokenInfo(cg, p.mint);
      if (i) {
        p.info = {
          website: (i.websites || []).length > 0,
          twitter: Boolean(i.twitter_handle),
          telegram: Boolean(i.telegram_handle),
          discord: Boolean(i.discord_url),
          description: Boolean(i.description && i.description.trim()),
          gtScore: num(i.gt_score),
          holders: num(i.holders?.count),
          top10Pct: num(i.holders?.distribution_percentage?.top_10),
          devPct: num(i.developer_holding_percentage),
          verified: Boolean(i.gt_verified),
          onCoinGecko: Boolean(i.coingecko_coin_id),
          mintAuthority: i.mint_authority ?? null,
          freezeAuthority: i.freeze_authority ?? null,
          honeypot: i.is_honeypot ?? null,
          launchpad: i.launchpad_details ? {
            graduated: i.launchpad_details.completed ?? null,
            graduationPct: num(i.launchpad_details.graduation_percentage),
            migratedPool: i.launchpad_details.migrated_destination_pool_address || null,
          } : null,
          categories: i.categories || [],
        };
        if (!p.image && i.image_url && i.image_url !== 'missing.png') p.image = i.image_url;
      } else p.info = {};
      p.infoAt = now;
    } catch (e) { log('info', p.mint, e.message); }
    if (++done % 500 === 0) { log(`  info ${done}/${needInfo.length}`); saveDb(db); }
  }));
  saveDb(db);

  // ---- 4. liquidity removals for dead tokens (rug-pull detection) ----
  const needLiq = Object.values(db.pools).filter((p) => p.life?.event === 1 && p.life.activeHours > 0
    && LIQUIDITY_EVENT_DEXES.has(p.dex) && !p.liqAt);
  log(`liquidity events for ${needLiq.length} dead pools`);
  done = 0;
  await Promise.all(needLiq.map(async (p) => {
    try {
      p.liqRemovals = (await liquidityRemovals(cg, p.pool)).slice(0, 30);
      p.liqAt = now;
    } catch (e) { log('liquidity', p.pool, e.message); }
    if (++done % 500 === 0) { log(`  liquidity ${done}/${needLiq.length}`); saveDb(db); }
  }));
  saveDb(db);

  // ---- 5. Solana onchain mint accounts ----
  const needChain = [...new Set(Object.values(db.pools).filter((p) => p.mint && !p.chain).map((p) => p.mint))];
  log(`solana mint accounts for ${needChain.length} tokens`);
  try {
    const mints = await getMints(needChain);
    for (const p of Object.values(db.pools)) if (mints[p.mint] !== undefined && !p.chain) p.chain = mints[p.mint] || { missing: true };
  } catch (e) { log('solana rpc', e.message); }
  saveDb(db);

  log('done', cg.stats());
}

function estimatePeakFdv(p, candles) {
  // FDV scales linearly with price for a fixed supply: peakFdv = fdvNow * peak / priceNow.
  const fdv = p.snapshot?.fdvUsd;
  const last = candles[candles.length - 1]?.c;
  const peak = Math.max(0, ...candles.map((c) => c.h));
  if (!fdv || !last || !peak) return null;
  return Math.round(fdv * (peak / last));
}

// Strip bidi/zero-width control characters that some token names use to spoof text.
function clean(s) {
  return s == null ? s : String(s).replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim();
}

function num(x) {
  const n = Number(x);
  return x == null || !Number.isFinite(n) ? null : n;
}

main().catch((e) => { console.error(e); process.exit(1); });
