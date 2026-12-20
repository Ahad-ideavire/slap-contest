// Slap Contest admin panel. Talks to Supabase with the public anon key; every admin_* function on the server
// checks that the signed-in account is THE admin (public.admins), so this page shows nothing to anyone else.
// Login = username + password. The username is stored as <username>@admin.slapcontest.app (no email is sent).
// Server side: supabase/migrations/20261221000000_admin_panel_v2.sql.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

const C = window.SC_CONFIG ?? {};
const ADMIN_DOMAIN = 'admin.slapcontest.app';
const PAGE = 50;
const PACKS = { coins_30k: '30K coins', coins_130k: '130K coins', coins_600k: '600K coins', coins_2m: '2M coins', coins_7m: '7M coins', coins_17m: '17M coins' };
const PLATFORM = { android: 'Android', ios: 'iPhone', web: 'Web', unknown: 'Unknown' };
const ACTIONS = { freeze: 'Froze account', unfreeze: 'Unfroze account', delete_player: 'Deleted account', grant_coins: 'Gave coins', setting: 'Changed a setting', bots: 'Changed computer players', admin_setup: 'Admin login created', ban: 'Froze account', unban: 'Unfroze account', prune_events: 'Cleared old events' };
const EVENTS = { app_open: 'Opened the app', fight_end: 'Finished a fight', shop_open: 'Opened the shop', purchase: 'Bought coins', purchase_start: 'Started a purchase', match_found: 'Found an online match', signup: 'Signed up', login: 'Logged in', tutorial_done: 'Finished the tutorial', cup_end: 'Finished a cup' };

// ───────── small helpers ─────────
const $ = (id) => document.getElementById(id);
const show = (el, on = true) => (typeof el === 'string' ? $(el) : el).classList.toggle('hidden', !on);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => Number(n ?? 0).toLocaleString('en-US');
const money = (n) => '$' + Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (n) => { n = Number(n ?? 0); const a = Math.abs(n); return a >= 1e9 ? (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B' : a >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : a >= 1e4 ? Math.round(n / 1e3) + 'K' : num(n); };
const dt = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const day = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const ago = (t) => {
  if (!t) return 'never';
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
  return new Date(t).toLocaleDateString();
};
const flag = (cc) => (cc && /^[A-Za-z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) + ' ' + cc.toUpperCase() : '—');
const initial = (s) => esc((String(s ?? '?').trim()[0] ?? '?').toUpperCase());
const toEmail = (u) => (u.includes('@') ? u.trim().toLowerCase() : `${u.trim().toLowerCase()}@${ADMIN_DOMAIN}`);
const userName = (email) => (email ?? '').replace('@' + ADMIN_DOMAIN, '');
let toastT;
function toast(msg, bad = false) {
  const t = $('toast'); t.textContent = msg; t.classList.toggle('bad', bad); show(t);
  clearTimeout(toastT); toastT = setTimeout(() => show(t, false), 3200);
}

// ───────── connection (or a local demo with made-up data: http://localhost…/admin/?demo) ─────────
const DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('demo');
let sb;
if (DEMO) sb = (await import('./demo.js')).demoClient();
else if (/^https?:\/\//.test(C.supabaseUrl ?? '') && C.supabaseAnonKey) {
  sb = createClient(C.supabaseUrl, C.supabaseAnonKey, { auth: { persistSession: true, storageKey: 'sc-admin-auth', detectSessionInUrl: false } });
}
async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args ?? {});
  if (error) throw new Error(error.message);
  return data;
}
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message ?? String(e.reason), true));

// ───────── sign in & one-time setup ─────────
function gate(view) {
  show('app', false); show('gate');
  for (const v of ['loginForm', 'setupForm', 'denied']) show(v, v === view);
}
async function start() {
  if (!sb) { gate('loginForm'); $('cfgErr').textContent = 'site/config.js is missing the Supabase settings.'; return; }
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  if (!user) {
    gate('loginForm');
    rpc('admin_setup_open').then((open) => show('setupLink', !!open)).catch(() => {});
    return;
  }
  if (!(await rpc('is_admin').catch(() => false))) {
    // A login left over from an unfinished first-time setup: sign it out and offer setup again.
    if (await rpc('admin_setup_open').catch(() => false)) { await sb.auth.signOut(); return start(); }
    gate('denied'); return;
  }
  show('gate', false); show('app');
  $('who').textContent = 'Signed in as ' + userName(user.email);
  route();
}
$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  $('lErr').textContent = ''; $('lGo').disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email: toEmail($('lUser').value), password: $('lPass').value });
  $('lGo').disabled = false; $('lPass').value = '';
  if (error) { $('lErr').textContent = /invalid/i.test(error.message) ? 'Wrong username or password.' : error.message; return; }
  start();
};
$('toSetup').onclick = (e) => { e.preventDefault(); gate('setupForm'); };
$('toLogin').onclick = (e) => { e.preventDefault(); gate('loginForm'); };
$('setupForm').onsubmit = async (e) => {
  e.preventDefault();
  const err = (m) => ($('sErr').textContent = m);
  err('');
  const code = $('sCode').value.trim().toUpperCase(), user = $('sUser').value.trim().toLowerCase(), pw = $('sPass').value;
  if (!/^[a-z0-9._-]{3,30}$/.test(user)) return err('Username: 3–30 letters, numbers, dots, dashes or underscores.');
  if (pw.length < 10) return err('Use a password of at least 10 characters.');
  if (pw !== $('sPass2').value) return err('The two passwords are different.');
  $('sGo').disabled = true;
  try {
    let { data, error } = await sb.auth.signUp({ email: toEmail(user), password: pw });
    if (error && /registered|exists/i.test(error.message)) {
      // Same username + password as an earlier unfinished try: carry on with that login.
      ({ data, error } = await sb.auth.signInWithPassword({ email: toEmail(user), password: pw }));
      if (error) throw new Error('That username is taken. Pick another one.');
    }
    if (error) throw new Error(error.message);
    if (!data.session) throw new Error('Could not sign in with the new login.');
    const ok = await rpc('admin_claim', { p_code: code });
    if (!ok) {
      await rpc('delete_my_account').catch(() => {});
      await sb.auth.signOut();
      throw new Error('That setup code is wrong.');
    }
    $('setupForm').reset();
    toast('Admin login created. The setup code is now destroyed.');
    start();
  } catch (x) {
    err(x.message);
  } finally {
    $('sGo').disabled = false;
  }
};
const signOut = async () => { await sb.auth.signOut(); closeDrawer(); start(); };
$('deniedOut').onclick = signOut;
$('signOut').onclick = signOut;

// ───────── navigation & date range ─────────
const TITLES = { overview: 'Overview', players: 'Players', revenue: 'Revenue', matches: 'Matches', settings: 'Settings', log: 'Activity log' };
const LOADERS = { overview: loadOverview, players: loadPlayers, revenue: loadRevenue, matches: loadMatches, settings: loadSettings, log: loadLog };
let page = 'overview';
function route() {
  page = TITLES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('on', a.dataset.page === page);
  for (const k of Object.keys(TITLES)) show('p-' + k, k === page);
  $('title').textContent = TITLES[page];
  show('rangeBar', ['overview', 'revenue', 'matches'].includes(page));
  $('side').classList.remove('open');
  window.scrollTo(0, 0);
  LOADERS[page]();
}
window.addEventListener('hashchange', () => !$('app').classList.contains('hidden') && route());
$('menu').onclick = () => $('side').classList.toggle('open');
$('refresh').onclick = () => LOADERS[page]();

let rangeKey = '30';
function range() {
  const now = new Date();
  if (rangeKey === 'today') { const f = new Date(now); f.setHours(0, 0, 0, 0); return { from: f, to: now }; }
  if (rangeKey === 'custom') {
    const f = $('from').value ? new Date($('from').value + 'T00:00:00') : new Date(now.getTime() - 30 * 864e5);
    const t = $('to').value ? new Date(new Date($('to').value + 'T00:00:00').getTime() + 864e5) : now;
    return { from: f, to: t > now ? now : t };
  }
  return { from: new Date(now.getTime() - Number(rangeKey) * 864e5), to: now };
}
const rangeArgs = () => { const r = range(); return { p_from: r.from.toISOString(), p_to: r.to.toISOString() }; };
$('range').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  rangeKey = b.dataset.r;
  for (const x of $('range').children) x.classList.toggle('on', x === b);
  show('custom', rangeKey === 'custom');
  if (rangeKey === 'custom' && !$('from').value) {
    $('to').value = new Date().toISOString().slice(0, 10);
    $('from').value = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  }
  LOADERS[page]();
};
$('from').onchange = $('to').onchange = () => LOADERS[page]();

// ───────── charts (one series each: one hue, thin marks, hover tooltips) ─────────
const tip = $('tip');
function showTip(e, html) {
  tip.innerHTML = html; show(tip);
  const w = tip.offsetWidth, x = Math.min(e.clientX + 14, innerWidth - w - 8);
  tip.style.left = x + 'px'; tip.style.top = e.clientY - 42 + 'px';
}
const hideTip = () => show(tip, false);
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function frame(el, rows, key, fmt) {
  const W = el.clientWidth || 500, H = el.clientHeight || 210, L = 44, R = 8, T = 10, B = 24;
  const vals = rows.map((r) => Number(r[key]) || 0);
  const max = niceMax(Math.max(...vals, 0));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 2, max];
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img"><g class="grid">${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`).join('')}</g>`;
  svg += `<g class="axis">${ticks.map((t) => `<text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${esc(fmt(t, true))}</text>`).join('')}`;
  const n = rows.length, every = Math.max(1, Math.ceil(n / 7));
  const bw = (W - L - R) / Math.max(n, 1);
  rows.forEach((r, i) => { if (i % every === 0 || i === n - 1) svg += `<text x="${L + bw * (i + 0.5)}" y="${H - 6}" text-anchor="middle">${esc(day(r.day))}</text>`; });
  svg += `</g><line class="base" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>`;
  return { W, H, L, R, T, B, vals, max, y, bw, svg };
}
function barChart(el, rows, key, fmt, label) {
  if (!rows.length) { el.innerHTML = ''; return; }
  const f = frame(el, rows, key, fmt);
  const w = Math.min(24, Math.max(2, f.bw - 2));
  let s = f.svg;
  rows.forEach((r, i) => {
    const v = f.vals[i], x = f.L + f.bw * i + (f.bw - w) / 2, top = f.y(v), base = f.y(0), h = base - top;
    if (h > 0.5) {
      const rr = Math.min(4, w / 2, h);
      s += `<path class="bar" data-i="${i}" d="M${x},${base}V${top + rr}Q${x},${top} ${x + rr},${top}H${x + w - rr}Q${x + w},${top} ${x + w},${top + rr}V${base}Z"/>`;
    }
    s += `<rect data-i="${i}" x="${f.L + f.bw * i}" y="${f.T}" width="${f.bw}" height="${f.H - f.T - f.B}" fill="transparent"/>`;
  });
  el.innerHTML = s + '</svg>';
  const bars = el.querySelectorAll('path.bar');
  el.onmousemove = (e) => {
    const i = e.target.dataset?.i; if (i == null) return hideTip();
    bars.forEach((b) => b.classList.toggle('hl', b.dataset.i === i));
    showTip(e, `${esc(day(rows[i].day))}<br><b>${esc(fmt(f.vals[i]))}</b> ${esc(label)}`);
  };
  el.onmouseleave = () => { hideTip(); bars.forEach((b) => b.classList.remove('hl')); };
}
function lineChart(el, rows, key, fmt, label) {
  if (!rows.length) { el.innerHTML = ''; return; }
  const f = frame(el, rows, key, fmt);
  const pts = rows.map((r, i) => [f.L + f.bw * (i + 0.5), f.y(f.vals[i])]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
  let s = f.svg + `<path class="area" d="${d}L${pts.at(-1)[0]},${f.y(0)}L${pts[0][0]},${f.y(0)}Z"/><path class="ln" d="${d}"/>`;
  if (pts.length === 1) s += `<circle class="mk" cx="${pts[0][0]}" cy="${pts[0][1]}" r="4"/>`;
  s += `<line class="cross hidden" id="${el.id}-x" y1="${f.T}" y2="${f.y(0)}"/><circle class="mk hidden" id="${el.id}-m" r="4.5"/>`;
  s += `<rect x="${f.L}" y="${f.T}" width="${f.W - f.L - f.R}" height="${f.H - f.T - f.B}" fill="transparent" class="hit"/>`;
  el.innerHTML = s + '</svg>';
  const svg = el.querySelector('svg'), cx = $(el.id + '-x'), mk = $(el.id + '-m');
  el.onmousemove = (e) => {
    const b = svg.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width) * f.W;
    const i = Math.max(0, Math.min(rows.length - 1, Math.floor((x - f.L) / f.bw)));
    cx.setAttribute('x1', pts[i][0]); cx.setAttribute('x2', pts[i][0]); mk.setAttribute('cx', pts[i][0]); mk.setAttribute('cy', pts[i][1]);
    cx.classList.remove('hidden'); mk.classList.remove('hidden');
    showTip(e, `${esc(day(rows[i].day))}<br><b>${esc(fmt(f.vals[i]))}</b> ${esc(label)}`);
  };
  el.onmouseleave = () => { hideTip(); cx.classList.add('hidden'); mk.classList.add('hidden'); };
}
function hbars(el, rows, name, val, fmt) {
  if (!rows.length) { el.innerHTML = '<p class="muted small">Nothing in this period yet.</p>'; return; }
  const max = Math.max(...rows.map(val), 0) || 1;
  el.innerHTML = `<div class="hbars">${rows.map((r) => `<div class="hbar"><span class="name" title="${esc(name(r))}">${esc(name(r))}</span><span class="track"><span class="fill" style="width:${(val(r) / max) * 100}%"></span></span><span class="val">${esc(fmt(val(r)))}</span></div>`).join('')}</div>`;
}
const fmtMoney = (v, axis) => (axis ? '$' + short(v) : money(v));
const fmtNum = (v, axis) => (axis ? short(v) : num(v));
const kpi = (label, value, note = '') => `<div class="kpi"><span>${esc(label)}</span><b>${esc(value)}</b>${note ? `<em>${esc(note)}</em>` : ''}</div>`;

// ───────── overview ─────────
async function loadOverview() {
  const s = await rpc('admin_stats', { ...rangeArgs(), p_test: false });
  const n = s.now;
  $('kpis').innerHTML = kpi('Revenue', money(s.revenue_usd), `${num(s.purchases)} purchases`) + kpi('Paying players', num(s.buyers)) +
    kpi('Active players', num(s.active_players)) + kpi('New players', num(s.new_players)) + kpi('Matches played', num(s.matches)) + kpi('Coins you gave', short(s.coins_given));
  $('nowGrid').innerHTML = [
    [`<span class="dot-live"></span>${num(n.online)}`, 'Online now'], [num(n.active_today), 'Active in 24 h'], [num(n.players), 'Players in total'],
    [num(n.registered), 'Signed-up accounts'], [num(n.frozen), 'Frozen accounts'], [num(n.matches_live), 'Live matches'],
    [short(n.coins_in_wallets), 'Coins in wallets'], [money(n.revenue_total_usd), 'Revenue all time'],
  ].map(([v, l]) => `<div><b>${v}</b><span>${esc(l)}</span></div>`).join('');
  barChart($('cRevenue'), s.daily, 'revenue', fmtMoney, 'revenue');
  lineChart($('cActive'), s.daily, 'active', fmtNum, 'active players');
  barChart($('cNew'), s.daily, 'new', fmtNum, 'new players');
  barChart($('cMatches'), s.daily, 'matches', fmtNum, 'matches');
  hbars($('bPack'), s.by_pack, (r) => PACKS[r.pack] ?? r.pack, (r) => Number(r.revenue), money);
  hbars($('bCountry'), s.by_country, (r) => (r.country === '??' ? 'Not set' : flag(r.country)), (r) => Number(r.players), num);
  hbars($('bPlatform'), s.by_platform, (r) => PLATFORM[r.platform] ?? r.platform, (r) => Number(r.players), num);
}

// ───────── players ─────────
let pOff = 0, pRows = [];
const pArgs = () => ({ p_q: $('fq').value.trim(), p_status: $('fStatus').value, p_kind: $('fKind').value, p_platform: $('fPlatform').value,
  p_active_days: $('fActive').value ? Number($('fActive').value) : null, p_sort: $('fSort').value });
const statusPill = (r) => (r.banned_at ? '<span class="pill bad">Frozen</span>' : '<span class="pill ok">Active</span>');
const accountCell = (r) => (r.is_guest ? '<span class="pill mid">Guest</span>' : esc(r.email ?? '') + (r.providers?.includes('google') ? ' <span class="pill soft">Google</span>' : ''));
async function loadPlayers() {
  const d = await rpc('admin_player_list', { ...pArgs(), p_limit: PAGE, p_offset: pOff });
  pRows = d.rows;
  const head = '<thead><tr><th>Player</th><th>Account</th><th>Country</th><th class="r">Level</th><th class="r">Coins</th><th class="r">Spent</th><th>Last active</th><th>Joined</th><th>Phone</th><th>Status</th></tr></thead>';
  const body = d.rows.length ? d.rows.map((r) => `<tr class="click" data-g="${esc(r.guest_id)}">
      <td><div class="who"><span class="av">${initial(r.name)}</span><div><b>${esc(r.name)}</b><small>${esc(r.guest_id)}${r.account_name && r.account_name !== r.name ? ' · ' + esc(r.account_name) : ''}</small></div></div></td>
      <td>${accountCell(r)}</td><td>${flag(r.country)}</td><td class="r">${num(r.level)}</td><td class="r">${short(r.coins)}</td><td class="r">${Number(r.spent_usd) ? money(r.spent_usd) : '—'}</td>
      <td title="${esc(dt(r.last_seen))}">${esc(ago(r.last_seen))}</td><td title="${esc(dt(r.created_at))}">${esc(new Date(r.created_at).toLocaleDateString())}</td>
      <td>${esc(PLATFORM[r.platform] ?? '—')} <span class="muted small">${esc(r.app_version ?? '')}</span></td><td>${statusPill(r)}</td></tr>`).join('')
    : '<tr><td class="empty" colspan="10">No players match these filters.</td></tr>';
  $('tPlayers').innerHTML = head + '<tbody>' + body + '</tbody>';
  pager('pPager', d.total, pOff, (o) => { pOff = o; loadPlayers(); }, 'players');
}
function pager(id, total, off, go, noun) {
  const el = $(id);
  el.innerHTML = `<span>${total ? `${num(off + 1)}–${num(Math.min(off + PAGE, total))} of ${num(total)} ${noun}` : `0 ${noun}`}</span>
    <span class="row"><button class="btn small" data-o="${off - PAGE}" ${off <= 0 ? 'disabled' : ''}>‹ Previous</button><button class="btn small" data-o="${off + PAGE}" ${off + PAGE >= total ? 'disabled' : ''}>Next ›</button></span>`;
  el.onclick = (e) => { const b = e.target.closest('[data-o]'); if (b && !b.disabled) go(Math.max(0, Number(b.dataset.o))); };
}
let searchT;
$('fq').oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => { pOff = 0; loadPlayers(); }, 300); };
for (const id of ['fStatus', 'fKind', 'fPlatform', 'fActive', 'fSort']) $(id).onchange = () => { pOff = 0; loadPlayers(); };
$('tPlayers').onclick = (e) => { const tr = e.target.closest('[data-g]'); if (tr) openPlayer(tr.dataset.g); };
$('pCsv').onclick = async () => {
  const d = await rpc('admin_player_list', { ...pArgs(), p_limit: 200, p_offset: 0 });
  csv('players.csv', ['guest_id', 'name', 'email', 'account_name', 'is_guest', 'country', 'level', 'coins', 'spent_usd', 'purchases', 'wins', 'losses', 'platform', 'app_version', 'last_seen', 'created_at', 'banned_at', 'ban_reason'], d.rows);
};
function csv(name, cols, rows) {
  const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const blob = new Blob([[cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ───────── player drawer ─────────
function closeDrawer() { show('drawer', false); show('scrim', false); }
$('scrim').onclick = closeDrawer;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('modal').classList.contains('hidden')) closeModal(null); else closeDrawer(); } });
async function openPlayer(gid, tab = 'purchases') {
  const d = await rpc('admin_player_detail', { p_guest_id: gid });
  const p = d.profile, a = d.account ?? {};
  const frozen = !!p.banned_at;
  const methods = (a.providers ?? []).map((x) => ({ anonymous: 'Guest', email: 'Email + password', google: 'Google' })[x] ?? x).join(', ') || (a.is_guest ? 'Guest' : '—');
  const fact = (l, v) => `<div><span>${esc(l)}</span><b>${v}</b></div>`;
  const dr = $('drawer');
  dr.innerHTML = `
    <div class="d-head"><span class="av">${initial(p.name)}</span><div><h2>${esc(p.name)}</h2><div class="sub">${esc(p.guest_id)} · ${frozen ? 'Frozen' : 'Active'} · last active ${esc(ago(p.last_seen))}</div></div><button class="btn ghost small x" id="dClose">Close</button></div>
    <div class="d-body">
      ${frozen ? `<div class="frozen-box"><b>Frozen</b> since ${esc(dt(p.banned_at))}${p.ban_reason ? ` — “${esc(p.ban_reason)}”` : ''}. The app is locked on the “account frozen” screen.</div>` : ''}
      <div class="card"><div class="facts">
        ${fact('Email', a.email ? esc(a.email) : '<span class="muted">none (guest)</span>')}${fact('Name on the account', esc(a.name ?? '—'))}
        ${fact('Signs in with', esc(methods))}${fact('Country', flag(p.look?.country))}
        ${fact('Phone', esc((PLATFORM[p.platform] ?? '—') + (p.app_version ? ' · app ' + p.app_version : '')))}${fact('Joined', esc(dt(p.created_at)))}
        ${fact('Last active', esc(dt(p.last_seen)))}${fact('Last sign-in', esc(dt(a.last_sign_in)))}
        ${fact('Level', num(d.level))}${fact('Coins', num(p.coins))}
        ${fact('Wins / losses / draws', `${num(p.wins)} / ${num(p.losses)} / ${num(p.draws)}`)}${fact('Online trophies', num(p.pvp_trophies))}
        ${fact('Spent', money(d.spent_usd))}${fact('Fighters owned', num((p.fighters ?? []).length))}
      </div></div>
      <div class="card form">
        <h3>Give or take coins</h3>
        <div class="chips">${[1000, 10000, 50000, 100000, 1000000].map((v) => `<button class="chip" data-amt="${v}">+${short(v)}</button>`).join('')}</div>
        <div class="row"><input id="gAmt" type="number" placeholder="Amount (minus to take away)" style="flex:1" /><input id="gWhy" placeholder="Reason (optional)" style="flex:1" /></div>
        <div class="row"><button class="btn primary" id="gGo">Give coins</button><span class="muted small">Lands on their account straight away.</span></div>
      </div>
      <div class="actions">
        ${frozen ? '<button class="btn" id="aUnfreeze">Unfreeze account</button>' : '<button class="btn danger" id="aFreeze">Freeze account</button>'}
        ${d.is_admin ? '' : '<button class="btn ghost" id="aDelete" style="color:var(--bad)">Delete account…</button>'}
      </div>
      <div class="card">
        <div class="tabs" id="dTabs">${[['purchases', `Purchases (${d.purchases.length})`], ['grants', `Coins given (${d.grants.length})`], ['matches', `Matches (${d.matches.length})`], ['events', 'Activity'], ['log', 'Admin actions']].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
        <div class="table-wrap" id="dTab"></div>
      </div>
    </div>`;
  show('scrim'); show('drawer');
  const tabs = {
    purchases: () => mini(['When', 'Pack', 'Coins', 'US$', 'Order', ''], d.purchases.map((r) => [dt(r.created_at), PACKS[r.product_id] ?? r.product_id, num(r.coins), money((PRICE[r.product_id] ?? 0) / 100), r.order_id ?? '', r.test ? 'test' : ''])),
    grants: () => mini(['When', 'Coins', 'Reason'], d.grants.map((r) => [dt(r.created_at), (r.amount > 0 ? '+' : '') + num(r.amount), r.reason ?? ''])),
    matches: () => mini(['When', 'Stake', 'Result', ''], d.matches.map((r) => [dt(r.created_at), num(r.fee), r.status === 'active' ? 'live' : r.won ? 'won' : r.outcome === 'draw' ? 'draw' : 'lost', r.ko ? 'K.O.' : ''])),
    events: () => mini(['When', 'What', 'App'], d.events.map((r) => [dt(r.created_at), EVENTS[r.name] ?? r.name.replace(/_/g, ' '), (r.platform ?? '') + ' ' + (r.app_version ?? '')])),
    log: () => mini(['When', 'Action', 'Details'], d.log.map((r) => [dt(r.created_at), ACTIONS[r.action] ?? r.action, logDetail(r)])),
  };
  const setTab = (k) => { $('dTab').innerHTML = tabs[k](); for (const b of $('dTabs').children) b.classList.toggle('on', b.dataset.t === k); };
  setTab(tab);
  $('dTabs').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) setTab(b.dataset.t); };
  $('dClose').onclick = closeDrawer;
  dr.querySelector('.chips').onclick = (e) => { const c = e.target.closest('[data-amt]'); if (c) $('gAmt').value = Number($('gAmt').value || 0) + Number(c.dataset.amt); };
  $('gGo').onclick = async () => {
    const amt = Math.trunc(Number($('gAmt').value));
    if (!amt) return toast('Type an amount first.', true);
    const ok = await dialog({ title: amt > 0 ? `Give ${num(amt)} coins?` : `Take away ${num(-amt)} coins?`, body: `To <b>${esc(p.name)}</b> (${esc(p.guest_id)}).`, ok: amt > 0 ? 'Give coins' : 'Take coins' });
    if (!ok) return;
    const bal = await rpc('admin_grant_coins', { p_guest_id: gid, p_amount: amt, p_reason: $('gWhy').value.trim() || null });
    toast(`Done. ${p.name} now has ${num(bal)} coins.`);
    openPlayer(gid, 'grants'); refreshList();
  };
  if ($('aFreeze')) $('aFreeze').onclick = async () => {
    const reason = await dialog({ title: `Freeze ${esc(p.name)}?`, body: 'Their app locks on a full-screen “Your account is frozen, please contact admin support” message until you unfreeze it.', input: 'Reason (they will see it)', value: 'Breaking the game rules', ok: 'Freeze account', danger: true });
    if (reason === null) return;
    await rpc('admin_set_ban', { p_guest_id: gid, p_banned: true, p_reason: reason });
    toast(`${p.name} is frozen.`); openPlayer(gid); refreshList();
  };
  if ($('aUnfreeze')) $('aUnfreeze').onclick = async () => {
    if (!(await dialog({ title: `Unfreeze ${esc(p.name)}?`, body: 'Their app unlocks the next time it checks (within a minute while it is open).', ok: 'Unfreeze' }))) return;
    await rpc('admin_set_ban', { p_guest_id: gid, p_banned: false, p_reason: null });
    toast(`${p.name} is active again.`); openPlayer(gid); refreshList();
  };
  if ($('aDelete')) $('aDelete').onclick = async () => {
    const typed = await dialog({ title: `Delete ${esc(p.name)}'s account?`, body: `This removes their profile, coins, fighters and history for good. It cannot be undone. Purchase records are kept for refunds and tax.<br><br>Type <b>${esc(p.guest_id)}</b> to confirm.`, input: 'Player ID', value: '', ok: 'Delete for good', danger: true });
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== p.guest_id) return toast('The player ID did not match. Nothing was deleted.', true);
    await rpc('admin_delete_player', { p_guest_id: gid, p_reason: null });
    toast(`${p.name}'s account is deleted.`); closeDrawer(); refreshList();
  };
}
const PRICE = { coins_30k: 99, coins_130k: 299, coins_600k: 999, coins_2m: 1999, coins_7m: 4999, coins_17m: 7999 };
const refreshList = () => (page === 'players' ? loadPlayers() : page === 'overview' ? loadOverview() : null);
function mini(cols, rows) {
  if (!rows.length) return '<p class="muted small" style="padding:8px 0">Nothing yet.</p>';
  return `<table class="mini"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function logDetail(r) {
  const d = r.detail ?? {};
  if (r.action === 'grant_coins') return `${d.amount > 0 ? '+' : ''}${num(d.amount)} coins${d.reason ? ' · ' + d.reason : ''}`;
  if (r.action === 'freeze' || r.action === 'ban') return d.reason ?? '';
  if (r.action === 'delete_player') return [d.name, d.email].filter(Boolean).join(' · ');
  if (r.action === 'setting') return r.target ?? '';
  if (r.action === 'bots') return d.enabled ? `on, after ${d.wait_seconds}s` : 'off';
  return '';
}

// ───────── dialog ─────────
let modalDone;
function dialog({ title, body, input, value = '', ok = 'OK', danger = false }) {
  $('modalCard').innerHTML = `<h2>${title}</h2><p class="muted" style="margin:0">${body}</p>${input ? `<input id="mIn" placeholder="${esc(input)}" value="${esc(value)}" />` : ''}
    <div class="row end"><button class="btn ghost" id="mNo">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="mYes">${esc(ok)}</button></div>`;
  show('modal');
  const inp = $('mIn'); (inp ?? $('mYes')).focus();
  return new Promise((res) => {
    modalDone = res;
    $('mNo').onclick = () => closeModal(null);
    $('mYes').onclick = () => closeModal(input ? inp.value : true);
    if (inp) inp.onkeydown = (e) => e.key === 'Enter' && closeModal(inp.value);
  });
}
function closeModal(v) { show('modal', false); modalDone?.(v === null && !$('mIn') ? false : v); modalDone = null; }
$('modal').onclick = (e) => { if (e.target === $('modal')) closeModal(null); };

// ───────── revenue ─────────
let rOff = 0;
for (const [k, v] of Object.entries(PACKS)) $('rPack').insertAdjacentHTML('beforeend', `<option value="${k}">${esc(v)}</option>`);
const rArgs = () => ({ ...rangeArgs(), p_pack: $('rPack').value, p_test: $('rTest').checked, p_q: $('rq').value.trim() });
async function loadRevenue() {
  const [s, d] = await Promise.all([rpc('admin_stats', { ...rangeArgs(), p_test: $('rTest').checked }), rpc('admin_purchase_list', { ...rArgs(), p_limit: PAGE, p_offset: rOff })]);
  const avg = s.purchases ? s.revenue_usd / s.purchases : 0;
  $('rKpis').innerHTML = kpi('Revenue', money(s.revenue_usd)) + kpi('Purchases', num(s.purchases)) + kpi('Paying players', num(s.buyers)) + kpi('Average purchase', money(avg)) + kpi('Revenue all time', money(s.now.revenue_total_usd));
  barChart($('cRevenue2'), s.daily, 'revenue', fmtMoney, 'revenue');
  $('tPurchases').innerHTML = '<thead><tr><th>When</th><th>Player</th><th>Email</th><th>Pack</th><th class="r">Coins</th><th class="r">US$</th><th>Order ID</th><th>Phone</th><th></th></tr></thead><tbody>' +
    (d.rows.length ? d.rows.map((r) => `<tr class="${r.guest_id ? 'click' : ''}" ${r.guest_id ? `data-g="${esc(r.guest_id)}"` : ''}><td>${esc(dt(r.created_at))}</td><td>${r.guest_id ? `<b>${esc(r.name)}</b> <span class="muted small">${esc(r.guest_id)}</span>` : '<span class="muted">deleted account</span>'}</td>
      <td>${esc(r.email ?? '—')}</td><td>${esc(PACKS[r.product_id] ?? r.product_id)}</td><td class="r">${short(r.coins)}</td><td class="r">${money(r.usd)}</td><td class="muted small">${esc(r.order_id ?? '')}</td><td>${esc(PLATFORM[r.platform] ?? r.platform)}</td><td>${r.test ? '<span class="pill mid">Test</span>' : ''}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="9">No purchases in this period.</td></tr>') + '</tbody>';
  pager('rPager', d.total, rOff, (o) => { rOff = o; loadRevenue(); }, 'purchases');
}
$('rq').oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => { rOff = 0; loadRevenue(); }, 300); };
$('rPack').onchange = $('rTest').onchange = () => { rOff = 0; loadRevenue(); };
$('tPurchases').onclick = (e) => { const tr = e.target.closest('[data-g]'); if (tr) openPlayer(tr.dataset.g); };
$('rCsv').onclick = async () => {
  const d = await rpc('admin_purchase_list', { ...rArgs(), p_limit: 500, p_offset: 0 });
  csv('purchases.csv', ['created_at', 'guest_id', 'name', 'email', 'product_id', 'coins', 'usd', 'order_id', 'platform', 'test'], d.rows);
};

// ───────── matches ─────────
let mOff = 0;
async function loadMatches() {
  const d = await rpc('admin_match_list', { ...rangeArgs(), p_status: $('mStatus').value, p_limit: PAGE, p_offset: mOff });
  $('mKpis').innerHTML = kpi('Matches', num(d.total)) + kpi('Against computer players', num(d.vs_bots), d.total ? Math.round((d.vs_bots / d.total) * 100) + '% of matches' : '') + kpi('Between real players', num(d.total - d.vs_bots));
  const nm = (n, id, won) => `${won ? '🏆 ' : ''}${id ? `<a href="#" data-g="${esc(id)}">${esc(n)}</a>` : esc(n ?? '?') + ' <span class="pill soft">CPU</span>'}`;
  $('tMatches').innerHTML = '<thead><tr><th>When</th><th>Player 1</th><th>Player 2</th><th class="r">Stake</th><th>Type</th><th>Result</th></tr></thead><tbody>' +
    (d.rows.length ? d.rows.map((r) => `<tr><td>${esc(dt(r.created_at))}</td><td>${nm(r.p1_name, r.p1_id, r.winner === 1)}</td><td>${nm(r.p2_name, r.p2_id, r.winner === 2)}</td><td class="r">${num(r.fee)}</td>
      <td>${r.kind === 'friend' ? 'Friend challenge' : 'Online match'}</td><td>${r.status === 'active' ? '<span class="pill ok">Live</span>' : esc(r.outcome === 'draw' ? 'Draw' : r.ko ? 'K.O.' : 'Points')}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="6">No matches in this period.</td></tr>') + '</tbody>';
  pager('mPager', d.total, mOff, (o) => { mOff = o; loadMatches(); }, 'matches');
}
$('mStatus').onchange = () => { mOff = 0; loadMatches(); };
$('tMatches').onclick = (e) => { const a = e.target.closest('[data-g]'); if (a) { e.preventDefault(); openPlayer(a.dataset.g); } };

// ───────── settings ─────────
let loadedAnn = {};
async function loadSettings() {
  const s = await rpc('admin_stats', { p_from: new Date().toISOString(), p_to: new Date().toISOString(), p_test: false });
  const st = s.settings ?? {};
  loadedAnn = st.announcement ?? {};
  $('annTitle').value = loadedAnn.title ?? ''; $('annText').value = loadedAnn.text ?? '';
  $('maint').checked = !!st.maintenance?.online;
  $('minAndroid').value = st.min_version?.android ?? ''; $('minIos').value = st.min_version?.ios ?? '';
  $('supportEmail').value = st.support?.email ?? C.supportEmail ?? '';
  $('bots').checked = !!s.bots?.enabled; $('botWait').value = s.bots?.wait_seconds ?? 4;
}
$('saveSettings').onclick = async () => {
  const text = $('annText').value.trim();
  const email = $('supportEmail').value.trim();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('The support email does not look right.', true);
  await rpc('admin_set_setting', { p_key: 'announcement', p_value: { id: !text ? '' : text === loadedAnn.text ? loadedAnn.id || String(Date.now()) : String(Date.now()), title: $('annTitle').value.trim(), text } });
  await rpc('admin_set_setting', { p_key: 'maintenance', p_value: { online: $('maint').checked, text: '' } });
  await rpc('admin_set_setting', { p_key: 'min_version', p_value: { android: $('minAndroid').value.trim() || '1.0.0', ios: $('minIos').value.trim() || '1.0.0' } });
  if (email) await rpc('admin_set_setting', { p_key: 'support', p_value: { email } });
  await rpc('admin_set_bots', { p_enabled: $('bots').checked, p_wait_seconds: Number($('botWait').value) || 0 });
  $('saved').textContent = 'Saved at ' + new Date().toLocaleTimeString();
  toast('Settings saved.');
  loadSettings();
};

// ───────── activity log ─────────
async function loadLog() {
  const rows = await rpc('admin_log_recent', { p_limit: 300 });
  $('tLog').innerHTML = '<thead><tr><th>When</th><th>Action</th><th>Player / setting</th><th>Details</th></tr></thead><tbody>' +
    (rows.length ? rows.map((r) => `<tr><td>${esc(dt(r.created_at))}</td><td>${esc(ACTIONS[r.action] ?? r.action)}</td><td>${/^SC-/.test(r.target ?? '') ? `<a href="#" data-g="${esc(r.target)}">${esc(r.target)}</a>` : esc(r.target ?? '')}</td><td>${esc(logDetail(r))}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="4">Nothing yet.</td></tr>') + '</tbody>';
}
$('tLog').onclick = (e) => { const a = e.target.closest('[data-g]'); if (a) { e.preventDefault(); openPlayer(a.dataset.g).catch(() => toast('That account no longer exists.', true)); } };

let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => page === 'overview' && !$('app').classList.contains('hidden') && loadOverview(), 250); });

start();
