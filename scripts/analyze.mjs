#!/usr/bin/env node
// Turns data/pools.json into the dashboard dataset (public/stats/summary.json)
// and a daily written report ("The Solana Token Obituary") in reports/ and public/stats/.

import fs from 'node:fs';
import path from 'node:path';
import { kaplanMeier, defaultGrid, round, ACTIVE_VOLUME_USD, DEATH_SILENCE_H } from '../lib/lifecycle.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const db = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pools.json'), 'utf8'));
const now = Math.floor(Date.now() / 1000);
// Only tokens that saw real money (>= $25k traded) count for valuation-based views, so thin
// launches with a nominal launch valuation don't crowd the obituary.
const MEANINGFUL = 25000;

export const DEX_LABELS = {
  'pump-fun': 'Pump.fun bonding curve',
  pumpswap: 'PumpSwap pools',
  'letsbonk-fun': 'LetsBonk.fun',
  'bags-fm': 'Bags',
  'raydium-launchlab': 'Raydium LaunchLab',
  'meteora-dbc': 'Meteora DBC (launchpads)',
  raydium: 'Raydium AMM',
  'raydium-cpmm': 'Raydium CPMM',
  'meteora-damm-v2': 'Meteora DAMM v2',
  meteora: 'Meteora DLMM',
  orca: 'Orca',
};

// One row per token: keep the pool sampled first for each mint.
const byMint = new Map();
for (const p of Object.values(db.pools)) {
  if (!p.life || !p.mint) continue;
  if (p.mint === 'So11111111111111111111111111111111111111112') continue;
  const prev = byMint.get(p.mint);
  if (!prev || p.createdAt < prev.createdAt) byMint.set(p.mint, p);
}
const allRows = [...byMint.values()].map((p) => ({ ...p, lifespanH: p.life.lifespanH, event: p.life.event, peakFdv: peakFdv(p), rawPeak: rawPeakFdv(p) }));
// Drop broken or spoofed pools: impossible valuations or 100x one-hour jumps on an established pool.
const isAnomalous = (r) => (r.rawPeak || 0) > 2e9 || (r.life.maxHourJump || 1) >= 100;
// Only real launches: skip pools opened for a token that was already trading elsewhere.
const launches = allRows.filter((r) => !r.priorActivity);
const notLaunches = allRows.length - launches.length;
const rows = launches.filter((r) => !isAnomalous(r));
const excluded = launches.length - rows.length;

function rawPeakFdv(p) {
  const sup = p.chain?.supply && p.chain?.decimals != null ? Number(p.chain.supply) / 10 ** p.chain.decimals : null;
  if (sup && p.life?.peakPrice) return Math.round(sup * p.life.peakPrice);
  return p.peakFdvUsd ?? null;
}
// A peak valuation is only believable if real money changed hands: we require total traded
// volume of at least 2% of the peak FDV. Thin side-pools pushed to absurd prices fail this.
function peakFdv(p) {
  const f = rawPeakFdv(p);
  if (!f) return null;
  return f <= 50 * (p.life?.totalVolumeUsd || 0) ? f : null;
}

const grid = defaultGrid();
const pick = (km, t) => km.points.find((x) => x.t === t)?.s ?? null;
function survival(rs) {
  const km = kaplanMeier(rs, grid);
  return {
    n: km.n,
    deaths: km.deaths || 0,
    medianH: km.medianH,
    everActive: rs.length ? round(rs.filter((r) => r.life.activeHours > 0).length / rs.length, 4) : null,
    s1: pick(km, 1), s6: pick(km, 6), s24: pick(km, 24), s72: pick(km, 72), s168: pick(km, 168),
    curve: km.points,
  };
}

// ---- venues ----
const venues = Object.entries(groupBy(rows, (r) => r.dex))
  .map(([dex, rs]) => ({ dex, label: DEX_LABELS[dex] || dex, ...survival(rs) }))
  .filter((v) => v.n >= 20)
  .sort((a, b) => b.n - a.n);

// ---- factors (what predicts survival?) ----
// Note: socials/holders/authorities are read *after* launch, so treat these as associations, not causes.
const factorDefs = [
  ['socials', 'Has a website or X account', (r) => r.info ? (r.info.website || r.info.twitter ? 'Yes' : 'No') : null],
  ['website', 'Has a website', (r) => r.info ? (r.info.website ? 'Yes' : 'No') : null],
  ['graduated', 'Launchpad bonding curve', (r) => r.info?.launchpad ? (r.info.launchpad.graduated ? 'Graduated' : 'Never graduated') : null],
  ['devPct', 'Developer still holds…', (r) => bucket(r.info?.devPct, [[0.01, '0%'], [5, '< 5%'], [20, '5–20%'], [Infinity, '> 20%']])],
  ['program', 'Token program (read from Solana)', (r) => r.chain?.program ? (r.chain.program === 'token-2022' ? 'Token-2022' : r.chain.program === 'spl-token' ? 'Classic SPL' : null) : null],
  ['mintAuth', 'Mint authority (read from Solana)', (r) => r.chain && !r.chain.missing ? (r.chain.mintAuthority ? 'Still active' : 'Revoked') : null],
  ['freezeAuth', 'Freeze authority (read from Solana)', (r) => r.chain && !r.chain.missing ? (r.chain.freezeAuthority ? 'Still active' : 'Revoked') : null],
  ['launchHour', 'Launch time (UTC)', (r) => { const h = new Date(r.createdAt * 1000).getUTCHours(); return h < 6 ? '00–06' : h < 12 ? '06–12' : h < 18 ? '12–18' : '18–24'; }],
  ['peak', 'Peak FDV reached (tokens with $25k+ volume)', (r) => r.life.totalVolumeUsd < MEANINGFUL ? null : bucket(r.peakFdv, [[50e3, '< $50k'], [250e3, '$50k–250k'], [1e6, '$250k–1M'], [Infinity, '> $1M']])],
  ['pump', 'First-hour pump', (r) => bucket(r.life.peakMultiple, [[2, '< 2x'], [5, '2–5x'], [20, '5–20x'], [Infinity, '> 20x']])],
];
const factors = factorDefs.map(([id, label, fn]) => {
  const groups = Object.entries(groupBy(rows, fn)).filter(([k]) => k !== 'null')
    .map(([k, rs]) => ({ label: k, ...survival(rs), curve: undefined }))
    .filter((g) => g.n >= 30);
  const order = factorOrder(id);
  groups.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  return { id, label, groups };
}).filter((f) => f.groups.length >= 2);

function factorOrder(id) {
  return {
    top10: ['< 20%', '20–35%', '35–50%', '> 50%'],
    devPct: ['0%', '< 5%', '5–20%', '> 20%'],
    graduated: ['Graduated', 'Never graduated'],
    peak: ['< $50k', '$50k–250k', '$250k–1M', '> $1M'],
    pump: ['< 2x', '2–5x', '5–20x', '> 20x'],
    launchHour: ['00–06', '06–12', '12–18', '18–24'],
  }[id] || ['Yes', 'No', 'Revoked', 'Still active', 'Classic SPL', 'Token-2022'];
}

// ---- obituary & survivors ----
const card = (r) => ({
  symbol: r.symbol, name: r.name, mint: r.mint, pool: r.pool, dex: r.dex, image: r.image || null,
  createdAt: r.createdAt, diedAt: r.life.diedAt, lifespanH: r.lifespanH, peakFdv: r.peakFdv,
  drawdown: r.life.drawdownFromPeak, volumeUsd: r.life.totalVolumeUsd, hoursToPeak: r.life.hoursToPeak,
});
const recentDeaths = rows.filter((r) => r.event === 1 && r.life.diedAt && now - r.life.diedAt < 7 * 86400 && r.life.totalVolumeUsd >= MEANINGFUL)
  .sort((a, b) => (b.peakFdv || 0) - (a.peakFdv || 0)).slice(0, 15).map(card);
const survivors = rows.filter((r) => r.event === 0 && r.life.ageH >= 72)
  .sort((a, b) => (b.life.totalVolumeUsd || 0) - (a.life.totalVolumeUsd || 0)).slice(0, 10).map(card);
const fastest = rows.filter((r) => r.event === 1 && r.life.totalVolumeUsd >= MEANINGFUL && (r.peakFdv || 0) >= 100e3)
  .sort((a, b) => a.lifespanH - b.lifespanH).slice(0, 10).map(card);

// ---- headline numbers ----
const all = survival(rows);
const everActive = survival(rows.filter((r) => r.life.activeHours > 0));
const rugs = rows.filter((r) => r.life.worstHourChange != null && r.life.worstHourChange <= -0.9).length;
const bigOnes = rows.filter((r) => (r.peakFdv || 0) >= 1e6 && r.life.totalVolumeUsd >= MEANINGFUL);
const bigSurv = survival(bigOnes);
const graduated = survival(rows.filter((r) => r.info?.launchpad?.graduated));
const notGraduated = survival(rows.filter((r) => r.info?.launchpad && !r.info.launchpad.graduated));

const summary = {
  generatedAt: new Date().toISOString(),
  attribution: 'Data by CoinGecko API',
  definitions: { activeVolumeUsd: ACTIVE_VOLUME_USD, deathSilenceH: DEATH_SILENCE_H },
  sample: {
    tokens: rows.length,
    pools: Object.keys(db.pools).length,
    excludedAnomalous: excluded,
    excludedNotLaunches: notLaunches,
    deaths: all.deaths,
    oldestLaunch: rows.length ? new Date(Math.min(...rows.map((r) => r.createdAt)) * 1000).toISOString() : null,
    newestLaunch: rows.length ? new Date(Math.max(...rows.map((r) => r.createdAt)) * 1000).toISOString() : null,
  },
  headline: {
    medianLifespanH: all.medianH,
    medianLifespanActiveH: everActive.medianH,
    activeAliveAfter24h: everActive.s24,
    aliveAfter24h: all.s24,
    aliveAfter72h: all.s72,
    aliveAfter7d: all.s168,
    neverActive: all.everActive == null ? null : round(1 - all.everActive, 4),
    rugLikeShare: rows.length ? round(rugs / rows.length, 4) : null,
    millionDollarTokens: bigOnes.length,
    millionDollarAlive72h: bigSurv.s72,
    graduatedMedianH: graduated?.medianH ?? null,
    graduatedAlive72h: graduated?.s72 ?? null,
    graduatedN: graduated.n,
    notGraduatedAlive72h: notGraduated.s72,
  },
  overall: all,
  venues,
  factors,
  obituary: recentDeaths,
  fastestCollapses: fastest,
  survivors,
};

fs.mkdirSync(path.join(ROOT, 'public', 'stats'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'public', 'stats', 'summary.json'), JSON.stringify(summary, null, 1));

// ---- written report ----
const md = report(summary);
const day = summary.generatedAt.slice(0, 10);
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'reports', `${day}.md`), md);
fs.writeFileSync(path.join(ROOT, 'public', 'stats', 'latest-report.md'), md);
console.log(md);

function report(s) {
  const pct = (x) => (x == null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
  const hrs = (h) => (h == null ? 'more than the window observed' : h < 1 ? 'less than an hour' : h < 48 ? `${Math.round(h)} hour${Math.round(h) === 1 ? '' : 's'}` : `${(h / 24).toFixed(1)} days`);
  const usd = (x) => (x == null ? 'n/a' : x >= 1e6 ? `$${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}k` : `$${x}`);
  const L = [];
  L.push(`# The Solana Token Obituary — ${s.generatedAt.slice(0, 10)}`);
  L.push('');
  L.push(`*An automatic daily report from Solana Token Half-Life. ${s.sample.tokens.toLocaleString('en-US')} Solana token launches tracked, ${s.sample.deaths.toLocaleString('en-US')} confirmed dead. Data by CoinGecko API.*`);
  L.push('');
  L.push('## Today in numbers');
  L.push('');
  if (s.headline.aliveAfter24h) L.push(`**Only 1 in ${Math.round(1 / s.headline.aliveAfter24h)} new Solana tokens is still trading a day after launch.**`, '');
  L.push(`- Median lifespan of a new Solana token: **${hrs(s.headline.medianLifespanH)}**. Counting only tokens that had at least one real trading hour: **${hrs(s.headline.medianLifespanActiveH)}**.`);
  L.push(`- Still trading after 24 hours: **${pct(s.headline.aliveAfter24h)}**. After 3 days: **${pct(s.headline.aliveAfter72h)}**. After 7 days: **${pct(s.headline.aliveAfter7d)}**.`);
  L.push(`- Never reached ${usd(s.definitions.activeVolumeUsd)} of volume in a single hour: **${pct(s.headline.neverActive)}**.`);
  L.push(`- Lost 90% or more in a single hour at some point: **${pct(s.headline.rugLikeShare)}**.`);
  if (s.headline.millionDollarTokens) L.push(`- Tokens that touched a $1M valuation: ${s.headline.millionDollarTokens}. Still alive after 3 days: **${pct(s.headline.millionDollarAlive72h)}**.`);
  L.push('');
  L.push('## Survival by launch venue');
  L.push('');
  L.push('| Venue | Tokens | Median lifespan | Alive at 24h | Alive at 72h | Alive at 7d |');
  L.push('|---|---:|---:|---:|---:|---:|');
  for (const v of s.venues) L.push(`| ${v.label} | ${v.n} | ${v.medianH == null ? '—' : hrs(v.medianH)} | ${pct(v.s24)} | ${pct(v.s72)} | ${pct(v.s168)} |`);
  L.push('');
  L.push('## What goes with survival');
  L.push('');
  for (const f of s.factors) {
    L.push(`**${f.label}:** ` + f.groups.map((g) => `${g.label} → ${pct(g.s72)} alive at 72h (n=${g.n})`).join(' · '));
    L.push('');
  }
  if (s.obituary.length) {
    L.push('## Obituary: the biggest names that died this week');
    L.push('');
    L.push('| Token | Peak FDV | Lived | Down from peak |');
    L.push('|---|---:|---:|---:|');
    for (const o of s.obituary.slice(0, 10)) L.push(`| ${o.symbol} | ${usd(o.peakFdv)} | ${hrs(o.lifespanH)} | ${pct(o.drawdown)} |`);
    L.push('');
  }
  if (s.survivors.length) {
    L.push('## Survivors: still trading after 3+ days');
    L.push('');
    for (const o of s.survivors.slice(0, 5)) L.push(`- **${o.symbol}** — ${hrs(Math.round((now - o.createdAt) / 3600))} old, ${usd(o.volumeUsd)} traded so far`);
    L.push('');
  }
  L.push('---');
  L.push(`Method: a token is alive in an hour when its pool trades at least $${s.definitions.activeVolumeUsd}. It is dead after ${s.definitions.deathSilenceH} hours without such an hour. Survival is estimated with Kaplan–Meier curves so that young tokens are not counted as dead. ${s.sample.excludedAnomalous} broken or spoofed pools (impossible valuations or 100x one-hour jumps) were left out, and so were ${s.sample.excludedNotLaunches} pools opened for tokens that were already trading elsewhere. Not financial advice.`);
  return L.join('\n') + '\n';
}

function groupBy(arr, fn) {
  const o = {};
  for (const x of arr) { const k = String(fn(x)); (o[k] ||= []).push(x); }
  return o;
}
function bucket(x, edges) {
  if (x == null || !Number.isFinite(x)) return null;
  for (const [lim, label] of edges) if (x < lim) return label;
  return null;
}
