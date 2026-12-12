// Token lifecycle metrics and survival analysis.
//
// Definitions (kept deliberately simple and transparent):
// - An hour is "alive" when the pool traded at least ACTIVE_VOLUME_USD in that hour.
// - Lifespan = time from pool creation to the end of the last alive hour.
// - A token is "dead" when it has had no alive hour for DEATH_SILENCE_H hours.
//   Tokens that are still inside that window are "censored": we only know they lived
//   at least until their last alive hour. Kaplan-Meier survival curves handle this.
//   (Censoring at the last alive hour, not at the token's age, means a young token
//   that has never traded for real does not count as "alive".)

export const ACTIVE_VOLUME_USD = Number(process.env.ACTIVE_VOLUME_USD || 500);
export const DEATH_SILENCE_H = Number(process.env.DEATH_SILENCE_H || 24);
const H = 3600;
const END_WINDOW_H = 6;

/**
 * @param {Array<{t:number,o:number,h:number,l:number,c:number,v:number}>} candles hourly, ascending
 * @param {number} createdAt unix seconds
 * @param {number} now unix seconds
 */
export function lifecycle(candles, createdAt, now = Math.floor(Date.now() / 1000)) {
  const ageH = Math.max(0, (now - createdAt) / H);
  const alive = candles.filter((c) => c.v >= ACTIVE_VOLUME_USD);
  const totalVolume = candles.reduce((s, c) => s + c.v, 0);
  const firstC = candles[0];
  const lastC = candles[candles.length - 1];

  // Peak = highest hourly close among hours with real trading. Using closes (not wicks) and
  // ignoring near-empty hours keeps one-off spike trades from inventing huge valuations.
  let peak = null;
  for (const c of alive.length ? alive : candles) if (!peak || c.c > peak.c) peak = c;

  const lastAlive = alive[alive.length - 1];
  const lastAliveIdx = lastAlive ? candles.indexOf(lastAlive) : -1;
  const lifespanH = lastAlive ? Math.max(0, (lastAlive.t + H - createdAt) / H) : 0;
  const silentH = lastAlive ? (now - (lastAlive.t + H)) / H : ageH;
  const dead = silentH >= DEATH_SILENCE_H;

  // Biggest single-hour crash (close vs. previous close), a rough "rug" signature.
  // Biggest single-hour jump after the first hours: a 100x jump in one hour on an
  // established pool is almost always a broken or spoofed pool, not a real price.
  let worstHour = 0;
  let maxJump = 1;
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].c;
    if (prev > 0) {
      worstHour = Math.min(worstHour, candles[i].c / prev - 1);
      if (i >= 3) maxJump = Math.max(maxJump, candles[i].c / prev);
    }
  }

  // Worst one-hour fall while the token was alive (up to the hour after its last real
  // trading hour). Used to tell a crash apart from a slow fade.
  let crashInLife = null;
  if (lastAliveIdx >= 0) {
    crashInLife = 0;
    for (let i = 1; i <= Math.min(candles.length - 1, lastAliveIdx + 1); i++) {
      const prev = candles[i - 1].c;
      if (prev > 0) crashInLife = Math.min(crashInLife, candles[i].c / prev - 1);
    }
  }

  // Worst one-hour fall in the final hours of life: the 6 hours up to and including the last
  // real trading hour, plus the hour right after it. A collapse here is what killed the token;
  // a crash early on that the token survived is not counted.
  let endCrash = null;
  if (lastAliveIdx >= 0) {
    endCrash = 0;
    for (let i = 1; i < candles.length; i++) {
      const t = candles[i].t;
      if (t < lastAlive.t - (END_WINDOW_H - 1) * H || t > lastAlive.t + H) continue;
      const prev = candles[i - 1].c;
      if (prev > 0) endCrash = Math.min(endCrash, candles[i].c / prev - 1);
    }
  }

  const lastPrice = lastC?.c ?? null;
  const drawdown = peak && lastPrice != null && peak.c > 0 ? Math.max(0, 1 - lastPrice / peak.c) : null;

  return {
    ageH: round(ageH, 1),
    activeHours: alive.length,
    lifespanH: round(lifespanH, 1),
    event: dead ? 1 : 0, // 1 = died, 0 = still alive (censored)
    diedAt: dead && lastAlive ? lastAlive.t + H : dead ? createdAt : null,
    totalVolumeUsd: Math.round(totalVolume),
    firstPrice: firstC?.o ?? null,
    peakPrice: peak?.c ?? null,
    hoursToPeak: peak ? round(Math.max(0, (peak.t - createdAt) / H), 1) : null,
    lastPrice,
    drawdownFromPeak: drawdown == null ? null : round(drawdown, 4),
    worstHourChange: round(worstHour, 4),
    crashInLife: round(crashInLife, 4),
    endCrash: round(endCrash, 4),
    maxHourJump: round(maxJump, 1),
    peakMultiple: firstC?.o > 0 && peak ? round(peak.c / firstC.o, 2) : null,
  };
}

/**
 * Kaplan-Meier survival estimator.
 * @param {Array<{lifespanH:number,event:0|1}>} rows
 * @param {number[]} grid hours at which to report S(t)
 */
export function kaplanMeier(rows, grid = defaultGrid()) {
  const n0 = rows.length;
  if (!n0) return { n: 0, points: grid.map((t) => ({ t, s: null })), medianH: null };
  const sorted = [...rows].sort((a, b) => a.lifespanH - b.lifespanH);
  // Distinct event times
  const steps = [];
  let atRisk = n0;
  let s = 1;
  let gw = 0; // Greenwood sum of d / (n (n - d))
  let i = 0;
  while (i < sorted.length) {
    const t = sorted[i].lifespanH;
    let d = 0;
    let c = 0;
    while (i < sorted.length && sorted[i].lifespanH === t) {
      if (sorted[i].event) d++; else c++;
      i++;
    }
    if (d > 0 && atRisk > 0) {
      s *= 1 - d / atRisk;
      if (atRisk > d) gw += d / (atRisk * (atRisk - d));
      steps.push({ t, s, gw });
    }
    atRisk -= d + c;
  }
  const stepAt = (t) => {
    let v = null;
    for (const st of steps) { if (st.t <= t) v = st; else break; }
    return v;
  };
  const at = (t) => stepAt(t)?.s ?? 1;
  // 95% confidence interval with the log(-log) transform (stays inside 0..1).
  const ci = (t) => {
    const st = stepAt(t);
    if (!st) return [1, 1];
    if (st.s <= 0) return [0, 0];
    if (st.s >= 1) return [1, 1];
    const se = Math.sqrt(st.gw) / Math.abs(Math.log(st.s));
    const lo = st.s ** Math.exp(1.96 * se);
    const hi = st.s ** Math.exp(-1.96 * se);
    return [lo, hi];
  };
  const maxObserved = sorted[sorted.length - 1].lifespanH;
  const finalS = steps.length ? steps[steps.length - 1].s : 1;
  // Past the last observation S(t) is unknown, unless every token has already died.
  const known = (t) => t <= maxObserved || finalS === 0;
  const points = grid.map((t) => ({ t, s: known(t) ? round(at(t), 4) : null }));
  const med = steps.find((st) => st.s <= 0.5);
  // Time at which survival first drops to or below a fraction of its value at `from` hours.
  const halfLifeAfter = (from) => {
    if (!known(from)) return null;
    const target = at(from) / 2;
    const st = steps.find((x) => x.t > from && x.s <= target);
    return st ? round(st.t - from, 1) : null;
  };
  return {
    n: n0, deaths: rows.filter((r) => r.event).length, points, medianH: med ? round(med.t, 1) : null,
    at, ci, known, halfLifeAfter,
  };
}

export function defaultGrid() {
  const g = [];
  for (let t = 0; t <= 24; t += 1) g.push(t);
  for (let t = 30; t <= 72; t += 6) g.push(t);
  for (let t = 84; t <= 336; t += 12) g.push(t);
  return g;
}

export function round(x, d = 2) {
  if (x == null || !Number.isFinite(x)) return null;
  const k = 10 ** d;
  return Math.round(x * k) / k;
}
