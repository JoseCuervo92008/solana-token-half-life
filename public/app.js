// Solana Token Half-Life — front end (no build step, no dependencies).

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 0) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
const usd = (x) => x == null ? '—' : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(1)}k` : `$${(+x).toFixed(x < 10 ? 2 : 0)}`;
const hrs = (h) => h == null ? '—' : h < 1 ? '< 1 h' : h < 48 ? `${(+h).toFixed(h < 10 ? 1 : 0)} h` : `${(h / 24).toFixed(1)} days`;
const ago = (ts) => hrs((Date.now() / 1000 - ts) / 3600);

// Colour follows the venue, never its rank.
const VENUE_SLOT = ['pumpswap', 'pump-fun', 'raydium-launchlab', 'meteora-dbc', 'raydium', 'meteora-damm-v2', 'bags-fm', 'letsbonk-fun', 'meteora'];
const venueColor = (dex) => `var(--s${(VENUE_SLOT.indexOf(dex) % 8 + 8) % 8 + 1})`;
const SHORT = {
  pumpswap: 'PumpSwap', 'pump-fun': 'Pump.fun curve', 'letsbonk-fun': 'LetsBonk', 'bags-fm': 'Bags', 'raydium-launchlab': 'LaunchLab', 'meteora-dbc': 'Meteora DBC',
  raydium: 'Raydium AMM', 'meteora-damm-v2': 'Meteora DAMM v2', meteora: 'Meteora DLMM', 'raydium-cpmm': 'Raydium CPMM', orca: 'Orca',
};

let SUMMARY = null;

async function main() {
  try {
    SUMMARY = await fetch('/stats/summary.json', { cache: 'no-cache' }).then((r) => r.json());
  } catch {
    $('#meta').textContent = 'Could not load data.';
    return;
  }
  renderHero(SUMMARY);
  renderSurvival(SUMMARY);
  renderLifeTable(SUMMARY);
  renderCauses(SUMMARY);
  renderFactors(SUMMARY);
  renderTables(SUMMARY);
  renderReport();
  document.querySelectorAll('.defn').forEach((e) => (e.textContent = `(at least $${SUMMARY.definitions.activeVolumeUsd} traded per hour)`));
  document.querySelectorAll('.defn-usd').forEach((e) => (e.textContent = `$${SUMMARY.definitions.activeVolumeUsd}`));
  document.querySelectorAll('.defn-h').forEach((e) => (e.textContent = SUMMARY.definitions.deathSilenceH));
}

function renderHero(s) {
  const h = s.headline;
  if (h.aliveAfter24h) {
    $('#headline').innerHTML = `Only <b>1 in ${Math.round(1 / h.aliveAfter24h)}</b> new Solana tokens is still trading a day after launch.`;
    const half = h.medianLifespanH == null ? null : h.medianLifespanH < 1 ? 'within their first hour' : `within ${hrs(h.medianLifespanH)}`;
    const flip = h.surviveSecondDayIfFirst != null ? ` Yet the odds flip for the few that make it: <b>${esc(pct(h.surviveSecondDayIfFirst, 0))}</b> of tokens that survive their first day also survive the second.` : '';
    $('#lede').innerHTML = `${half ? `Half are dead ${esc(half)}. ` : ''}After a week, ${esc(pct(h.aliveAfter7d ?? h.aliveAfter72h, 1))} are left.${flip} We follow thousands of new Solana tokens from their first trade to their last, measure how fast they die and why, and look at what the survivors have in common.`;
  }
  $('#meta').innerHTML = `${s.sample.tokens.toLocaleString('en-US')} token launches tracked · ${s.sample.deaths.toLocaleString('en-US')} confirmed dead · updated ${esc(new Date(s.generatedAt).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))} UTC · Data provided by <a href="https://www.coingecko.com/?utm_source=solana-token-half-life&utm_medium=referral" target="_blank" rel="noopener">CoinGecko</a>`;
  const tiles = [
    ['Still trading after 24h', pct(h.aliveAfter24h, 1), 'of new tokens'],
    ['Still trading after 7 days', pct(h.aliveAfter7d ?? h.aliveAfter72h, 1), h.aliveAfter7d == null ? 'after 72h (7-day data still building up)' : 'of new tokens'],
    ['Never had a $' + s.definitions.activeVolumeUsd + ' hour', pct(h.neverActive, 0), 'stillborn: dead on arrival'],
    ['Survived day one: chance of surviving day two', pct(h.surviveSecondDayIfFirst, 0), `vs ${pct(h.surviveFirstDay, 1)} for a token at launch`],
    ['Hit a $1M valuation, alive at 72h', pct(h.millionDollarAlive72h, 0), `${h.millionDollarTokens} tokens reached $1M`],
  ];
  $('#tiles').innerHTML = tiles.map(([k, v, d]) => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="d">${esc(d)}</div></div>`).join('');
}

// ---------- survival line chart ----------
let SURV_MODE = 'all';
const tLabel = (t) => (t === 0 ? 'At launch' : t === 1 ? '1 hour' : t < 48 ? `${t} hours` : `${t / 24} days`);
function renderSurvival(s) {
  const el = $('#survival-chart');
  const set = SURV_MODE === 'active' ? (s.venuesActive || s.venues) : s.venues;
  // Plot venues with at least 100 tokens (max 8 colours); the table below lists them all.
  const venues = set.filter((v) => v.n >= 100).slice(0, 8);
  const W = 1000, Hh = 420, m = { l: 48, r: 130, t: 12, b: 40 };
  const tMax = Math.max(24, ...venues.flatMap((v) => v.curve.filter((p) => p.s != null).map((p) => p.t)));
  const xs = (t) => m.l + Math.sqrt(t / tMax) * (W - m.l - m.r);
  const ys = (v) => m.t + (1 - v) * (Hh - m.t - m.b);
  const ticksX = [0, 1, 3, 6, 12, 24, 48, 72, 120, 168, 240, 336].filter((t) => t <= tMax);
  const geo = JSON.stringify({ W, H: Hh, ...m, tMax });
  let svg = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Survival curves by launch venue" data-geo='${geo}'>`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    svg += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${ys(v)}" y2="${ys(v)}"/><text class="tick" x="${m.l - 8}" y="${ys(v) + 4}" text-anchor="end">${v * 100}%</text>`;
  }
  svg += `<line class="baseline" x1="${m.l}" x2="${W - m.r}" y1="${ys(0)}" y2="${ys(0)}"/>`;
  for (const t of ticksX) svg += `<text class="tick" x="${xs(t)}" y="${Hh - m.b + 18}" text-anchor="middle">${t === 0 ? 'launch' : t < 48 ? t + 'h' : t / 24 + 'd'}</text>`;
  svg += `<text class="tick" x="${(m.l + W - m.r) / 2}" y="${Hh - 4}" text-anchor="middle">time since launch (square-root scale)</text>`;
  const ends = [];
  for (const v of venues) {
    // Every curve starts at 100% at launch; the drop at t = 0 is the tokens that never traded for real.
    const pts = [{ t: 0, s: 1 }, ...v.curve.filter((p) => p.s != null)];
    if (pts.length < 2) continue;
    let d = '';
    pts.forEach((p, i) => { d += i === 0 ? `M${xs(p.t)},${ys(p.s)}` : `H${xs(p.t)}V${ys(p.s)}`; });
    svg += `<path class="series" data-dex="${esc(v.dex)}" d="${d}" stroke="${venueColor(v.dex)}"/>`;
    const last = pts[pts.length - 1];
    ends.push({ v, x: xs(last.t), y: ys(last.s) });
  }
  // Direct end labels only when they sit well apart; otherwise the legend and tooltip carry identity.
  ends.sort((a, b) => a.y - b.y);
  const apart = ends.length <= 4 && ends.every((e, i) => i === 0 || (e.y - ends[i - 1].y >= 14 || Math.abs(e.x - ends[i - 1].x) > 120));
  if (apart) for (const e of ends) svg += `<text class="endlabel" x="${e.x + 8}" y="${e.y + 4}">${esc(SHORT[e.v.dex] || e.v.dex)}</text>`;
  svg += `<line class="crosshair" id="xh" y1="${m.t}" y2="${ys(0)}" style="display:none"/><rect id="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${ys(0) - m.t}" fill="transparent"/></svg>`;
  el.innerHTML = svg + '<div class="tooltip" id="sv-tip"></div>';
  $('#survival-legend').innerHTML = venues.map((v) => `<span><span class="sw" style="background:${venueColor(v.dex)}"></span>${esc(v.label)} · n=${v.n.toLocaleString('en-US')}</span>`).join('');

  const svgEl = el.querySelector('svg');
  const tip = $('#sv-tip');
  const xh = svgEl.querySelector('#xh');
  const grid = venues[0]?.curve.map((p) => p.t) || [];
  svgEl.querySelector('#hit').addEventListener('mousemove', (ev) => {
    const r = svgEl.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    let best = grid[0];
    for (const t of grid) if (Math.abs(xs(t) - px) < Math.abs(xs(best) - px)) best = t;
    xh.setAttribute('x1', xs(best)); xh.setAttribute('x2', xs(best)); xh.style.display = '';
    const rows = venues.map((v) => ({ v, s: v.curve.find((p) => p.t === best)?.s })).filter((x) => x.s != null).sort((a, b) => b.s - a.s);
    const head = best === 0 ? 'Had at least one real trading hour' : `${tLabel(best)} after launch`;
    tip.innerHTML = `<b>${head}</b>` + rows.map((x) => `<div class="row"><span><span class="sw" style="background:${venueColor(x.v.dex)}"></span>${esc(SHORT[x.v.dex] || x.v.dex)}</span><span>${pct(x.s, 1)}</span></div>`).join('');
    tip.style.display = 'block';
    const left = (xs(best) / W) * r.width;
    tip.style.left = `${left + (left > r.width * 0.6 ? -tip.offsetWidth - 12 : 12)}px`;
    tip.style.top = '10px';
  });
  svgEl.querySelector('#hit').addEventListener('mouseleave', () => { tip.style.display = 'none'; xh.style.display = 'none'; });

  // table view
  $('#survival-table').innerHTML = `<table><thead><tr><th>Venue</th><th class="num">Tokens</th><th class="num">Median life</th><th class="num">1h</th><th class="num">6h</th><th class="num">24h</th><th class="num">72h</th><th class="num">7d</th><th class="num">14d</th></tr></thead><tbody>${
    set.map((v) => `<tr><td>${esc(v.label)}</td><td class="num">${v.n.toLocaleString('en-US')}</td><td class="num">${hrs(v.medianH)}</td><td class="num">${pct(v.s1, 1)}</td><td class="num">${pct(v.s6, 1)}</td><td class="num">${pct(v.s24, 1)}</td><td class="num">${pct(v.s72, 1)}</td><td class="num">${pct(v.s168, 1)}</td><td class="num">${pct(v.s336, 1)}</td></tr>`).join('')
  }</tbody></table>`;
}
document.querySelectorAll('#surv-mode button').forEach((b) => b.addEventListener('click', () => {
  SURV_MODE = b.dataset.mode;
  document.querySelectorAll('#surv-mode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  $('#surv-note').textContent = SURV_MODE === 'active'
    ? 'Only tokens that had at least one hour with real trading. Stillborn tokens are left out.'
    : 'Every launch in the sample, including the stillborn ones that never had a real trading hour (the drop at launch).';
  if (SUMMARY) renderSurvival(SUMMARY);
}));

// ---------- life table: the longer a token lives, the safer it gets ----------
function roundTop(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function renderLifeTable(s) {
  const lt = s.lifeTable || [];
  if (lt.length < 2) { $('#lifetable').style.display = 'none'; return; }
  const W = 1000, H = 300, m = { l: 16, r: 16, t: 30, b: 48 };
  const bw = (W - m.l - m.r) / lt.length;
  const barW = Math.min(70, bw * 0.58);
  const y = (p) => m.t + (1 - p) * (H - m.t - m.b);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chance of surviving the next 24 hours, by age">`;
  // Bars carry their own value labels, so the grid stays unlabelled and faint.
  for (const g of [0.25, 0.5, 0.75, 1]) svg += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(g)}" y2="${y(g)}"/>`;
  lt.forEach((x, i) => {
    const cx = m.l + bw * (i + 0.5);
    const top = y(x.p);
    svg += `<path class="lt-bar" data-i="${i}" d="${roundTop(cx - barW / 2, top, barW, y(0) - top, 4)}" fill="var(--s1)" style="transform-origin:${cx}px ${y(0)}px"/>`;
    svg += `<text class="lt-val" data-i="${i}" x="${cx}" y="${top - 9}" text-anchor="middle">${pct(x.p, 0)}</text>`;
    svg += `<text class="tick lt-lbl" x="${cx}" y="${H - m.b + 22}" text-anchor="middle">${esc(x.label)}</text>`;
    svg += `<rect class="lt-hit" data-i="${i}" x="${cx - bw / 2}" y="${m.t}" width="${bw}" height="${y(0) - m.t}" fill="transparent"/>`;
  });
  svg += `<line class="baseline" x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}"/>`;
  svg += `<text class="tick" x="${W / 2}" y="${H - 6}" text-anchor="middle">age of the token</text></svg>`;
  const el = $('#lifetable-chart');
  el.innerHTML = svg + '<div class="tooltip" id="lt-tip"></div>';
  const tip = $('#lt-tip');
  el.querySelectorAll('.lt-hit').forEach((r) => {
    r.addEventListener('mousemove', (ev) => {
      const x = lt[+r.dataset.i];
      tip.innerHTML = `<b>Alive at ${x.age === 0 ? 'launch' : esc(x.label)}</b><div>${pct(x.p, 1)} survive the next 24 hours</div><div class="muted">${x.atRisk.toLocaleString('en-US')} tokens reached this age</div>`;
      tip.style.display = 'block';
      const box = el.getBoundingClientRect();
      const left = ev.clientX - box.left;
      tip.style.left = `${left + (left > box.width * 0.6 ? -tip.offsetWidth - 12 : 12)}px`;
      tip.style.top = `${ev.clientY - box.top - 20}px`;
    });
    r.addEventListener('mouseleave', () => (tip.style.display = 'none'));
  });
  $('#lifetable-table').innerHTML = `<table><thead><tr><th>Token age</th><th class="num">Chance of surviving the next 24 hours</th><th class="num">Tokens that reached this age</th></tr></thead><tbody>${
    lt.map((x) => `<tr><td>${esc(x.label)}</td><td class="num">${pct(x.p, 1)}</td><td class="num">${x.atRisk.toLocaleString('en-US')}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- cause of death ----------
const CAUSE_COLOR = { stillborn: 'var(--cz-still)', rug: 'var(--s5)', crash: 'var(--s4)', bled: 'var(--s7)', faded: 'var(--s3)' };
const causeName = (id) => SUMMARY?.causes?.definitions?.find((c) => c[0] === id)?.[1] || id;
const causeCell = (id) => (id ? `<span class="cause"><span class="sw" style="background:${CAUSE_COLOR[id]}"></span>${esc(causeName(id))}</span>` : '—');
function renderCauses(s) {
  const C = s.causes;
  if (!C?.all?.n) { $('#causes').style.display = 'none'; return; }
  const defs = C.definitions;
  const tracked = new Set(C.rugDexes || []);
  const rows = [{ label: 'All venues', n: C.all.n, shares: C.all.shares, all: true },
    ...s.venues.filter((v) => (v.causes?.n || 0) >= 100).map((v) => ({ label: SHORT[v.dex] || v.label, dex: v.dex, n: v.causes.n, shares: v.causes.shares, tracked: tracked.has(v.dex) }))];
  $('#causes-legend').innerHTML = defs.map(([id, label, desc]) => `<div class="ck"><span class="sw" style="background:${CAUSE_COLOR[id]}"></span><div><b>${esc(label)}</b><span>${esc(desc)}</span></div></div>`).join('');
  $('#causes-chart').innerHTML = rows.map((r) => {
    const segs = defs.map(([id]) => [id, r.shares[id] || 0]).filter(([, v]) => v > 0);
    return `<div class="cz-row${r.all ? ' cz-all' : ''}"><div class="cz-lbl">${esc(r.label)}${r.tracked ? '<sup title="Liquidity pulls tracked on this venue">†</sup>' : ''}<small>${r.n.toLocaleString('en-US')} dead</small></div><div class="cz-bar">${
      segs.map(([id, v]) => `<span class="cz-seg" data-cause="${id}" style="flex-grow:${v};background:${CAUSE_COLOR[id]}" title="${esc(`${r.label} · ${causeName(id)}: ${pct(v, 1)} of ${r.n.toLocaleString('en-US')} dead tokens`)}">${v >= 0.07 ? `<i>${pct(v, 0)}</i>` : ''}</span>`).join('')
    }</div></div>`;
  }).join('');
  const rv = s.headline.rugShareRugVenuesActive;
  $('#causes-note').innerHTML = `† Liquidity pulls are only visible on ${[...tracked].map((d) => esc(SHORT[d] || d)).join(' and ')}, where CoinGecko tracks liquidity events. On other venues those deaths fall under the other causes.${rv != null ? ` On those two venues, <b>${pct(rv, 0)}</b> of the tokens that traded for real and then died had liquidity pulled within an hour of their last real trading hour.` : ''}`;
  $('#causes-table').innerHTML = `<table><thead><tr><th>Venue</th><th class="num">Dead tokens</th>${defs.map(([, label]) => `<th class="num">${esc(label)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="num">${r.n.toLocaleString('en-US')}</td>${defs.map(([id]) => `<td class="num">${id === 'rug' && !r.tracked && !r.all ? 'n/a' : pct(r.shares[id], 1)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

// ---------- factor bars (with 95% confidence intervals) ----------
function renderFactors(s) {
  // Each card has its own scale (its widest confidence interval), since groups are compared within a card.
  $('#factor-grid').innerHTML = s.factors.map((f) => {
    const max = Math.max(0.02, ...f.groups.map((g) => Math.max(g.s72 ?? 0, g.s72Hi ?? 0))) * 1.08;
    const w = (x) => `${((x ?? 0) / max) * 100}%`;
    return `<div class="card factor" data-factor="${esc(f.id)}"><h3>${esc(f.label)}</h3>${
    f.groups.map((g) => {
      const ci = g.s72Lo != null && g.s72Hi != null ? `95% CI ${pct(g.s72Lo, 1)}–${pct(g.s72Hi, 1)} · ` : '';
      return `<div class="bar-row" title="${esc(`${g.label}: ${pct(g.s72, 1)} alive at 72h (${ci}${pct(g.s24, 1)} at 24h) · median life ${hrs(g.medianH)} · ${g.n} tokens`)}"><span class="lbl">${esc(g.label)}</span><span class="track"><span class="fill" style="display:block;width:${w(g.s72)}"></span>${
        g.s72Lo != null && g.s72Hi != null ? `<span class="ci" style="left:${w(g.s72Lo)};width:calc(${w(g.s72Hi)} - ${w(g.s72Lo)})"></span>` : ''
      }</span><span class="val">${pct(g.s72, 1)} <span class="n">n=${g.n.toLocaleString('en-US')}</span></span></div>`;
    }).join('')
  }</div>`;
  }).join('');
}

// ---------- tables ----------
function tokCell(o) {
  const img = o.image ? `<img src="${esc(o.image)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph'}))">` : '<span class="ph"></span>';
  return `<div class="tok">${img}<div><b>${esc(o.symbol || '?')}</b> <small>${esc(SHORT[o.dex] || o.dex)}</small></div></div>`;
}
function renderTables(s) {
  const link = (o) => `https://www.geckoterminal.com/solana/pools/${o.pool}`;
  const t = (rows, cols) => rows.length ? `<table><thead><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.map((o) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[1](o)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="muted">Not enough data yet.</p>';
  $('#obit-table').innerHTML = t(s.obituary, [
    ['Token', tokCell], ['Peak valuation', (o) => usd(o.peakFdv), 'num'], ['Lived', (o) => hrs(o.lifespanH), 'num'],
    ['Peak after', (o) => hrs(o.hoursToPeak), 'num'], ['Down from peak', (o) => pct(o.drawdown, 1), 'num'], ['Volume traded', (o) => usd(o.volumeUsd), 'num'],
    ['Cause of death', (o) => causeCell(o.cause)],
    ['', (o) => `<a href="${link(o)}" target="_blank" rel="noopener">chart</a>`],
  ]);
  $('#fast-table').innerHTML = t(s.fastestCollapses, [
    ['Token', tokCell], ['Peak valuation', (o) => usd(o.peakFdv), 'num'], ['Lived', (o) => hrs(o.lifespanH), 'num'], ['Down from peak', (o) => pct(o.drawdown, 1), 'num'],
    ['Cause of death', (o) => causeCell(o.cause)],
    ['', (o) => `<a href="${link(o)}" target="_blank" rel="noopener">chart</a>`],
  ]);
  $('#surv-table').innerHTML = t(s.survivors, [
    ['Token', tokCell], ['Age', (o) => ago(o.createdAt), 'num'], ['Peak valuation', (o) => usd(o.peakFdv), 'num'], ['Volume traded', (o) => usd(o.volumeUsd), 'num'],
    ['', (o) => `<a href="${link(o)}" target="_blank" rel="noopener">chart</a>`],
  ]);
}

// ---------- report ----------
async function renderReport() {
  try {
    const md = await fetch('/stats/latest-report.md', { cache: 'no-cache' }).then((r) => r.text());
    $('#report-body').innerHTML = mdToHtml(md);
  } catch { $('#report-body').textContent = 'Report not available yet.'; }
}
function mdToHtml(md) {
  const inline = (s) => esc(s).replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>');
  const out = [];
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('# ')) out.push(`<h1>${inline(l.slice(2))}</h1>`);
    else if (l.startsWith('## ')) out.push(`<h2>${inline(l.slice(3))}</h2>`);
    else if (l.startsWith('- ')) { const items = []; while (i < lines.length && lines[i].startsWith('- ')) items.push(`<li>${inline(lines[i++].slice(2))}</li>`); i--; out.push(`<ul>${items.join('')}</ul>`); }
    else if (l.startsWith('|')) {
      const rows = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]); i--;
      const cells = (r) => r.split('|').slice(1, -1).map((c) => c.trim());
      const head = cells(rows[0]);
      out.push(`<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (l.startsWith('---')) out.push('<hr style="border:0;border-top:1px solid var(--grid)">');
    else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  return out.join('');
}

// ---------- token checker ----------
$('#token-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mint = $('#token-input').value.trim();
  const out = $('#token-result');
  if (!mint) return;
  out.innerHTML = '<p class="muted">Reading CoinGecko and Solana…</p>';
  try {
    const r = await fetch(`/api/token?mint=${encodeURIComponent(mint)}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    out.innerHTML = tokenCard(j);
    history.replaceState(null, '', `?token=${encodeURIComponent(mint)}#check`);
  } catch (err) { out.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
});

function venueCurve(dex) {
  return SUMMARY?.venues.find((v) => v.dex === dex) || SUMMARY?.overall;
}
function sAt(curve, t) {
  let v = null;
  for (const p of curve) { if (p.s == null) break; if (p.t <= t) v = p.s; }
  return v;
}
function tokenCard(j) {
  const L = j.life;
  const v = venueCurve(j.launchDex);
  const ageH = L.ageH;
  let odds = null;
  if (v?.curve && !L.event) {
    const now = sAt(v.curve, ageH), later = sAt(v.curve, ageH + 24);
    if (now && later != null) odds = later / now;
  }
  const verdict = L.event ? (L.activeHours === 0 ? 'Stillborn. It never had a single real trading hour.' : `Dead. It stopped trading ${hrs((Date.now() / 1000 - L.diedAt) / 3600)} ago after living ${hrs(L.lifespanH)}.`)
    : L.activeHours === 0 ? 'Barely alive. It has never had a real trading hour.'
    : `Alive at ${hrs(ageH)} old.`;
  const info = j.info || {};
  const chain = j.chain || {};
  const rows = [
    ['Launched on', SHORT[j.launchDex] || j.launchDex || '—'],
    ['Age', hrs(ageH)],
    ['Hours with real trading', `${L.activeHours}`],
    ['Peak', `${L.hoursToPeak != null ? hrs(L.hoursToPeak) + ' after launch' : '—'}`],
    ['Down from peak', pct(L.drawdownFromPeak, 1)],
    ['Worst single hour', pct(L.worstHourChange, 1)],
    ['Liquidity', usd(j.market.liquidityUsd)],
    ['24h volume', usd(j.market.volume24hUsd)],
    ['FDV', usd(j.market.fdvUsd)],
    ['Top-10 holders own', info.top10Pct != null ? `${info.top10Pct.toFixed(1)}%` : '—'],
    ['Mint authority (Solana)', chain.mintAuthority ? 'Still active ⚠' : chain.program ? 'Revoked' : '—'],
    ['Freeze authority (Solana)', chain.freezeAuthority ? 'Still active ⚠' : chain.program ? 'Revoked' : '—'],
    ['Token program (Solana)', chain.program || '—'],
    ['Website / X', [info.website ? 'website' : null, info.twitter ? '@' + String(info.twitter).split(/[/?#]/)[0] : null].filter(Boolean).join(' · ') || 'none'],
  ];
  return `<div class="grid2"><div>
    <div class="tok" style="margin-bottom:10px">${info.image ? `<img src="${esc(info.image)}" alt="">` : '<span class="ph"></span>'}<div><b>${esc(info.symbol || j.name)}</b> <small>${esc(j.name)}</small></div></div>
    <p class="verdict">${esc(verdict)}</p>
    ${odds != null ? `<p class="odds">Of tokens from the same venue that were still alive at this age, <b>${pct(odds, 0)}</b> were still alive 24 hours later.</p>` : ''}
    ${j.cause && j.cause.id !== 'stillborn' ? `<p class="odds">Cause of death: ${causeCell(j.cause.id)} <span class="muted">${esc(j.cause.description)}.</span></p>` : ''}
    <div class="chart" id="spark"></div>
    <p class="muted" style="font-size:12px">Hourly close price (line) and hours above $${j.definitions.activeVolumeUsd} volume (ticks). Data provided by <a href="https://www.coingecko.com/?utm_source=solana-token-half-life&utm_medium=referral" target="_blank" rel="noopener">CoinGecko</a>.</p>
  </div><div class="kv">${rows.map(([k, v]) => `<div>${esc(k)}</div><div>${esc(v)}</div>`).join('')}</div></div>`
  + sparkLater(j);
}
function sparkLater(j) {
  setTimeout(() => {
    const el = document.getElementById('spark'); if (!el) return;
    const c = j.candles; if (!c.length) return;
    const W = 600, H = 140, m = 6;
    const t0 = c[0][0], t1 = c[c.length - 1][0] || t0 + 1;
    const lo = Math.min(...c.map((x) => x[1])), hi = Math.max(...c.map((x) => x[1]));
    const x = (t) => m + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * m);
    const y = (p) => H - 20 - ((Math.log(p) - Math.log(lo)) / Math.max(1e-9, Math.log(hi) - Math.log(lo))) * (H - 30);
    const d = c.map((k, i) => `${i ? 'L' : 'M'}${x(k[0])},${y(k[1])}`).join('');
    const ticks = c.filter((k) => k[2] >= j.definitions.activeVolumeUsd).map((k) => `<line x1="${x(k[0])}" x2="${x(k[0])}" y1="${H - 12}" y2="${H - 4}" stroke="var(--s3)" stroke-width="2"/>`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><path class="series" d="${d}" stroke="var(--s1)"/>${ticks}<line class="baseline" x1="${m}" x2="${W - m}" y1="${H - 3}" y2="${H - 3}"/></svg>`;
  });
  return '';
}

// ---------- wallet graveyard ----------
$('#wallet-form').addEventListener('submit', (e) => { e.preventDefault(); scanWallet($('#wallet-input').value.trim()); });
$('#connect-btn').addEventListener('click', async () => {
  const provider = window.phantom?.solana || window.solana || window.solflare || window.backpack?.solana;
  if (!provider) { $('#wallet-result').innerHTML = '<p class="muted">No Solana wallet found in this browser. Install Phantom, Solflare or Backpack, or paste an address.</p>'; return; }
  try {
    const r = await provider.connect();
    const pk = (r?.publicKey || provider.publicKey).toString();
    $('#wallet-input').value = pk;
    scanWallet(pk);
  } catch (err) { $('#wallet-result').innerHTML = `<p class="err">${esc(err.message || 'Connection cancelled')}</p>`; }
});

async function scanWallet(owner) {
  const out = $('#wallet-result');
  if (!owner) return;
  out.innerHTML = '<p class="muted">Reading the wallet from Solana and pricing it with CoinGecko…</p>';
  try {
    const r = await fetch(`/api/wallet?owner=${encodeURIComponent(owner)}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    const T = j.totals;
    const deadShare = T.tokens ? (T.dead + T.ghost) / T.tokens : 0;
    const k = SUMMARY?.headline?.aliveAfter24h ? Math.round(1 / SUMMARY.headline.aliveAfter24h) : null;
    const shareText = `My Solana wallet graveyard: ${T.dead + T.ghost} of my ${T.tokens} tokens are dead (${pct(deadShare)}).${k ? ` Only 1 in ${k} new Solana tokens is still trading a day after launch.` : ''}`;
    const icon = { alive: '●', dying: '▲', dead: '✕', ghost: '?' };
    out.innerHTML = `<div class="tiles">
      <div class="tile"><div class="k">Tokens held</div><div class="v">${T.tokens}</div><div class="d">${j.truncated ? 'first 300 shown' : 'fungible tokens'}</div></div>
      <div class="tile"><div class="k">Dead or never listed</div><div class="v">${T.dead + T.ghost}</div><div class="d">${pct(deadShare)} of the wallet</div></div>
      <div class="tile"><div class="k">Value still alive</div><div class="v">${usd(T.valueAlive)}</div><div class="d">${T.alive} tokens</div></div>
      <div class="tile"><div class="k">Paper value in dying or dead tokens</div><div class="v">${usd(T.valueDying + T.valueDead)}</div><div class="d">${T.dying} dying · ${T.dead} dead</div></div>
    </div>
    <p><a class="share" target="_blank" rel="noopener" href="https://x.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(location.origin)}">Share your graveyard on X</a></p>
    <div class="scroll"><table><thead><tr><th>Token</th><th>Status</th><th class="num">Value</th><th class="num">24h volume</th><th class="num">Liquidity</th><th>Why</th></tr></thead><tbody>${
      j.tokens.map((t) => `<tr><td>${tokCell({ ...t, symbol: t.symbol || t.mint.slice(0, 4) + '…', dex: '' })}</td><td><span class="status ${t.status}">${icon[t.status]} ${t.status}</span></td><td class="num">${usd(t.valueUsd)}</td><td class="num">${usd(t.volume24hUsd)}</td><td class="num">${usd(t.liquidityUsd)}</td><td class="muted">${esc(t.reason)}</td></tr>`).join('')
    }</tbody></table></div><p class="muted" style="font-size:12px">Balances read from Solana mainnet. Prices, volume and liquidity: data provided by <a href="https://www.coingecko.com/?utm_source=solana-token-half-life&utm_medium=referral" target="_blank" rel="noopener">CoinGecko</a>.</p>`;
  } catch (err) { out.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}

main().then(() => {
  const q = new URLSearchParams(location.search);
  if (q.get('token')) { $('#token-input').value = q.get('token'); $('#token-form').requestSubmit(); }
  if (q.get('wallet')) { $('#wallet-input').value = q.get('wallet'); scanWallet(q.get('wallet')); }
});
