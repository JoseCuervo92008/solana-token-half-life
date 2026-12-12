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
    $('#lede').innerHTML = `${half ? `Half are dead ${esc(half)}. ` : ''}After a week, ${esc(pct(h.aliveAfter7d ?? h.aliveAfter72h, 1))} are left. We follow thousands of new Solana tokens from their first trade to their last, measure how fast they die and look at what the survivors have in common.`;
  }
  $('#meta').innerHTML = `${s.sample.tokens.toLocaleString('en-US')} token launches tracked · ${s.sample.deaths.toLocaleString('en-US')} confirmed dead · updated ${esc(new Date(s.generatedAt).toUTCString().replace(':00 GMT', ' UTC'))} · Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko API</a>`;
  const tiles = [
    ['Still trading after 24h', pct(h.aliveAfter24h, 1), 'of new tokens'],
    ['Still trading after 7 days', pct(h.aliveAfter7d ?? h.aliveAfter72h, 1), h.aliveAfter7d == null ? 'after 72h (7-day data still building up)' : 'of new tokens'],
    ['Never had a $' + s.definitions.activeVolumeUsd + ' hour', pct(h.neverActive, 0), 'dead on arrival'],
    ['Graduated their launchpad, alive at 72h', pct(h.graduatedAlive72h, 1), `vs ${pct(h.notGraduatedAlive72h, 1)} for tokens that never graduated`],
    ['Hit a $1M valuation, alive at 72h', pct(h.millionDollarAlive72h, 0), `${h.millionDollarTokens} tokens reached $1M`],
  ];
  $('#tiles').innerHTML = tiles.map(([k, v, d]) => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="d">${esc(d)}</div></div>`).join('');
}

// ---------- survival line chart ----------
function renderSurvival(s) {
  const el = $('#survival-chart');
  // Plot venues with at least 100 tokens (max 8 colours); the table below lists them all.
  const venues = s.venues.filter((v) => v.n >= 100).slice(0, 8);
  const W = 1000, Hh = 420, m = { l: 48, r: 130, t: 12, b: 40 };
  const tMax = Math.max(24, ...venues.flatMap((v) => v.curve.filter((p) => p.s != null).map((p) => p.t)));
  const xs = (t) => m.l + Math.sqrt(t / tMax) * (W - m.l - m.r);
  const ys = (v) => m.t + (1 - v) * (Hh - m.t - m.b);
  const ticksX = [0, 1, 3, 6, 12, 24, 48, 72, 120, 168, 240].filter((t) => t <= tMax);
  let svg = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Survival curves by launch venue">`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    svg += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${ys(v)}" y2="${ys(v)}"/><text class="tick" x="${m.l - 8}" y="${ys(v) + 4}" text-anchor="end">${v * 100}%</text>`;
  }
  svg += `<line class="baseline" x1="${m.l}" x2="${W - m.r}" y1="${ys(0)}" y2="${ys(0)}"/>`;
  for (const t of ticksX) svg += `<text class="tick" x="${xs(t)}" y="${Hh - m.b + 18}" text-anchor="middle">${t < 48 ? t + 'h' : t / 24 + 'd'}</text>`;
  svg += `<text class="tick" x="${(m.l + W - m.r) / 2}" y="${Hh - 4}" text-anchor="middle">time since launch (square-root scale)</text>`;
  const ends = [];
  for (const v of venues) {
    const pts = v.curve.filter((p) => p.s != null);
    if (!pts.length) continue;
    // step function
    let d = '';
    pts.forEach((p, i) => {
      if (i === 0) d += `M${xs(p.t)},${ys(p.s)}`;
      else d += `H${xs(p.t)}V${ys(p.s)}`;
    });
    svg += `<path class="series" d="${d}" stroke="${venueColor(v.dex)}"/>`;
    const last = pts[pts.length - 1];
    ends.push({ v, x: xs(last.t), y: ys(last.s) });
  }
  // direct end labels, nudged apart
  // Direct end labels only when they sit well apart; otherwise the legend and tooltip carry identity.
  ends.sort((a, b) => a.y - b.y);
  const apart = ends.length <= 4 && ends.every((e, i) => i === 0 || (e.y - ends[i - 1].y >= 14 || Math.abs(e.x - ends[i - 1].x) > 120));
  if (apart) for (const e of ends) svg += `<text class="endlabel" x="${e.x + 8}" y="${e.y + 4}">${esc(SHORT[e.v.dex] || e.v.dex)}</text>`;
  svg += `<line class="crosshair" id="xh" y1="${m.t}" y2="${ys(0)}" style="display:none"/><rect id="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${ys(0) - m.t}" fill="transparent"/></svg>`;
  el.innerHTML = svg + '<div class="tooltip" id="sv-tip"></div>';
  $('#survival-legend').innerHTML = venues.map((v) => `<span><span class="sw" style="background:${venueColor(v.dex)}"></span>${esc(v.label)} · n=${v.n}</span>`).join('');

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
    tip.innerHTML = `<b>${best === 1 ? '1 hour' : best < 48 ? best + ' hours' : best / 24 + ' days'} after launch</b>` + rows.map((x) => `<div class="row"><span><span class="sw" style="background:${venueColor(x.v.dex)}"></span>${esc(SHORT[x.v.dex] || x.v.dex)}</span><span>${pct(x.s, 1)}</span></div>`).join('');
    tip.style.display = 'block';
    const left = (xs(best) / W) * r.width;
    tip.style.left = `${left + (left > r.width * 0.6 ? -tip.offsetWidth - 12 : 12)}px`;
    tip.style.top = '10px';
  });
  svgEl.querySelector('#hit').addEventListener('mouseleave', () => { tip.style.display = 'none'; xh.style.display = 'none'; });

  // table view
  $('#survival-table').innerHTML = `<table><thead><tr><th>Venue</th><th class="num">Tokens</th><th class="num">Median life</th><th class="num">1h</th><th class="num">6h</th><th class="num">24h</th><th class="num">72h</th><th class="num">7d</th></tr></thead><tbody>${
    s.venues.map((v) => `<tr><td>${esc(v.label)}</td><td class="num">${v.n}</td><td class="num">${hrs(v.medianH)}</td><td class="num">${pct(v.s1, 1)}</td><td class="num">${pct(v.s6, 1)}</td><td class="num">${pct(v.s24, 1)}</td><td class="num">${pct(v.s72, 1)}</td><td class="num">${pct(v.s168, 1)}</td></tr>`).join('')
  }</tbody></table>`;
}

// ---------- factor bars ----------
function renderFactors(s) {
  const max = Math.max(0.05, ...s.factors.flatMap((f) => f.groups.map((g) => g.s72 ?? 0)));
  $('#factor-grid').innerHTML = s.factors.map((f) => `<div class="card factor"><h3>${esc(f.label)}</h3>${
    f.groups.map((g) => `<div class="bar-row" title="${esc(`${g.label}: ${pct(g.s72, 1)} alive at 72h · ${pct(g.s24, 1)} at 24h · median life ${hrs(g.medianH)} · ${g.n} tokens`)}"><span class="lbl">${esc(g.label)}</span><span class="track"><span class="fill" style="display:block;width:${((g.s72 ?? 0) / max) * 100}%"></span></span><span class="val">${pct(g.s72, 1)} <span class="n">n=${g.n}</span></span></div>`).join('')
  }</div>`).join('');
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
    ['', (o) => `<a href="${link(o)}" target="_blank" rel="noopener">chart</a>`],
  ]);
  $('#fast-table').innerHTML = t(s.fastestCollapses, [
    ['Token', tokCell], ['Peak valuation', (o) => usd(o.peakFdv), 'num'], ['Lived', (o) => hrs(o.lifespanH), 'num'], ['Down from peak', (o) => pct(o.drawdown, 1), 'num'],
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
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>');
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
  const verdict = L.event ? `Dead. It stopped trading ${hrs((Date.now() / 1000 - L.diedAt) / 3600)} ago after living ${hrs(L.lifespanH)}.`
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
    ['Website / X', [info.website ? 'website' : null, info.twitter ? '@' + info.twitter : null].filter(Boolean).join(' · ') || 'none'],
  ];
  return `<div class="grid2"><div>
    <div class="tok" style="margin-bottom:10px">${info.image ? `<img src="${esc(info.image)}" alt="">` : '<span class="ph"></span>'}<div><b>${esc(info.symbol || j.name)}</b> <small>${esc(j.name)}</small></div></div>
    <p class="verdict">${esc(verdict)}</p>
    ${odds != null ? `<p>Of tokens from the same venue that were still alive at this age, <b>${pct(odds, 0)}</b> were still alive 24 hours later.</p>` : ''}
    <div class="chart" id="spark"></div>
    <p class="muted" style="font-size:12px">Hourly close price (line) and hours above $${j.definitions.activeVolumeUsd} volume (ticks). Data by CoinGecko API.</p>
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
    const shareText = `My Solana wallet graveyard: ${T.dead + T.ghost} of my ${T.tokens} tokens are dead (${pct(deadShare)}). Half of new Solana tokens die within ${hrs(SUMMARY?.headline?.medianLifespanH)}.`;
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
    }</tbody></table></div><p class="muted" style="font-size:12px">Balances read from Solana mainnet. Prices, volume and liquidity: Data by CoinGecko API.</p>`;
  } catch (err) { out.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}

main().then(() => {
  const q = new URLSearchParams(location.search);
  if (q.get('token')) { $('#token-input').value = q.get('token'); $('#token-form').requestSubmit(); }
  if (q.get('wallet')) { $('#wallet-input').value = q.get('wallet'); scanWallet(q.get('wallet')); }
});
