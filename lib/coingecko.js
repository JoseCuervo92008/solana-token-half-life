// Minimal CoinGecko API client (no dependencies).
// Uses the Pro API when COINGECKO_API_KEY is set (Analyst/Lite/Pro plans),
// or the Demo API when COINGECKO_DEMO_API_KEY is set.

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const DEMO_BASE = 'https://api.coingecko.com/api/v3';

export function makeClient({
  apiKey = process.env.COINGECKO_API_KEY,
  demoKey = process.env.COINGECKO_DEMO_API_KEY,
  rpm = Number(process.env.COINGECKO_RPM || 400),
  concurrency = 8,
  log = () => {},
} = {}) {
  if (!apiKey && !demoKey) {
    throw new Error('Set COINGECKO_API_KEY (or COINGECKO_DEMO_API_KEY). See .env.example');
  }
  const base = apiKey ? PRO_BASE : DEMO_BASE;
  const headers = apiKey
    ? { 'x-cg-pro-api-key': apiKey, accept: 'application/json' }
    : { 'x-cg-demo-api-key': demoKey, accept: 'application/json' };

  const minGap = 60000 / rpm;
  let nextSlot = 0;
  let active = 0;
  const queue = [];
  let calls = 0;

  async function slot() {
    const now = Date.now();
    const wait = Math.max(0, nextSlot - now);
    nextSlot = Math.max(now, nextSlot) + minGap;
    if (wait) await new Promise((r) => setTimeout(r, wait));
  }

  function acquire() {
    if (active < concurrency) { active++; return Promise.resolve(); }
    return new Promise((r) => queue.push(r));
  }
  function release() {
    const next = queue.shift();
    if (next) next(); else active--;
  }

  async function get(path, params = {}, { retries = 4 } = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) qs.set(k, String(v));
    const url = `${base}${path}${qs.toString() ? `?${qs}` : ''}`;
    await acquire();
    try {
      for (let attempt = 0; ; attempt++) {
        await slot();
        calls++;
        let res;
        try {
          res = await fetch(url, { headers });
        } catch (e) {
          if (attempt >= retries) throw e;
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        if (res.ok) return res.json();
        if (res.status === 404) return null;
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          log(`retry ${res.status} ${path}`);
          await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
          continue;
        }
        const body = await res.text().catch(() => '');
        throw new Error(`CoinGecko ${res.status} ${path}: ${body.slice(0, 200)}`);
      }
    } finally {
      release();
    }
  }

  return { get, base, isPro: Boolean(apiKey), stats: () => ({ calls }) };
}

// ---------- Endpoint helpers (Solana-focused) ----------

export const NETWORK = 'solana';

/** Pool megafilter: pools on Solana for one DEX created within an age window (hours). */
export function megafilterPools(cg, { dex, minAgeH, maxAgeH, page = 1 }) {
  return cg.get('/onchain/pools/megafilter', {
    networks: NETWORK,
    dexes: dex,
    pool_created_hour_min: minAgeH,
    pool_created_hour_max: maxAgeH,
    sort: 'pool_created_at_desc',
    include: 'base_token,dex',
    page,
  });
}

/** Hourly OHLCV (USD, base token) for a pool, up to 1000 candles. */
export async function poolOhlcvHourly(cg, pool, limit = 1000) {
  const j = await cg.get(`/onchain/networks/${NETWORK}/pools/${pool}/ohlcv/hour`, {
    aggregate: 1,
    limit,
    currency: 'usd',
    token: 'base',
  });
  const list = j?.data?.attributes?.ohlcv_list || [];
  return list
    .map(([t, o, h, l, c, v]) => ({ t, o: +o, h: +h, l: +l, c: +c, v: +v }))
    .sort((a, b) => a.t - b.t);
}

/** Hourly OHLCV (USD) of a token, taken from its most liquid pool. */
export async function tokenOhlcvHourly(cg, mint, limit = 1000) {
  const j = await cg.get(`/onchain/networks/${NETWORK}/tokens/${mint}/ohlcv/hour`, { aggregate: 1, limit, currency: 'usd' });
  const list = j?.data?.attributes?.ohlcv_list || [];
  return list
    .map(([t, o, h, l, c, v]) => ({ t, o: +o, h: +h, l: +l, c: +c, v: +v }))
    .sort((a, b) => a.t - b.t);
}

/**
 * Token-level hourly history: merges the sampled pool with the token's most liquid pool,
 * so a token that migrates (e.g. Pump.fun curve -> PumpSwap) or trades mostly elsewhere
 * is not counted as dead. Per hour we keep the busier source (max, never sum, so the same
 * pool is never double counted).
 */
export function mergeCandles(a, b) {
  const m = new Map();
  for (const c of [...a, ...b]) {
    const prev = m.get(c.t);
    if (!prev || c.v > prev.v) m.set(c.t, c);
  }
  return [...m.values()].sort((x, y) => x.t - y.t);
}

/**
 * Liquidity removals for a pool (CoinGecko supports PumpSwap and Meteora DAMM v2 on Solana).
 * Returns [[unixSeconds, usd], ...] for removals above `minUsd`, newest first.
 */
export const LIQUIDITY_EVENT_DEXES = new Set(['pumpswap', 'meteora-damm-v2']);
export async function liquidityRemovals(cg, pool, { minUsd = 500, maxPages = 3 } = {}) {
  const out = [];
  let cursor;
  for (let page = 0; page < maxPages; page++) {
    const j = await cg.get(`/onchain/networks/${NETWORK}/pools/${pool}/liquidity_events`, {
      kind: 'remove', volume_in_usd_greater_than: minUsd, per_page: 50, cursor,
    });
    for (const e of j?.data || []) {
      const a = e.attributes;
      out.push([Math.floor(Date.parse(a.block_timestamp) / 1000), Math.round(Number(a.volume_in_usd) || 0)]);
    }
    cursor = j?.meta?.next_cursor;
    if (!cursor) break;
  }
  return out;
}

/** Token info: socials, holders distribution, mint/freeze authority, GT score. */
export async function tokenInfo(cg, mint) {
  const j = await cg.get(`/onchain/networks/${NETWORK}/tokens/${mint}/info`);
  return j?.data?.attributes || null;
}

/** Token market data for up to 30 mints at once (price, volume, liquidity, FDV). */
export async function tokensMulti(cg, mints) {
  const out = [];
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const j = await cg.get(`/onchain/networks/${NETWORK}/tokens/multi/${chunk.join(',')}`, {
      include: 'top_pools',
    });
    for (const d of j?.data || []) out.push({ ...d.attributes, top_pools: d.relationships?.top_pools?.data?.map((p) => p.id.replace(/^solana_/, '')) || [] });
  }
  return out;
}

/** Top pools for a token (to find its main pool). */
export async function tokenPools(cg, mint) {
  const j = await cg.get(`/onchain/networks/${NETWORK}/tokens/${mint}/pools`, { include: 'dex', page: 1 });
  return j?.data || [];
}

export function stripId(id) {
  return String(id || '').replace(/^solana_/, '');
}
