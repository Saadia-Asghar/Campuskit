// CampusKit booking site. Plain JavaScript, no build step.
{
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const H = 36e5, BUF = 30 * 6e4, LATE = 15 * 6e4;
const DEFAULT_RULES = { open: 14, span: 14, max: 6 };
let RULES = { ...DEFAULT_RULES };
function setRules(st) { const open = +(st?.open_hour ?? 14), close = +(st?.close_hour ?? 4); let span = (close - open + 24) % 24; if (!span) span = 24; RULES = { open, span, max: +(st?.max_hours ?? 6) }; }
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parts = s => s.split('-').map(Number);
const nightStart = (s, rules = RULES) => { const [y, m, d] = parts(s); return new Date(y, m - 1, d, rules.open).getTime(); };
const toStart = (night, t, rules = RULES) => { if (!night || !t) return NaN; const [h, mi] = t.split(':').map(Number); const [y, m, d] = parts(night); return new Date(y, m - 1, d + (h < rules.open && h < 12 ? 1 : 0), h, mi).getTime(); };
const nightOf = ms => { const d = new Date(ms); if (d.getHours() < Math.min(RULES.open, 8)) d.setDate(d.getDate() - 1); return ymd(d); };
const hourName = h => (h % 12 || 12) + (h < 12 ? ' am' : ' pm');
const ms = v => typeof v === 'number' ? v : Date.parse(v);
const fmtT = v => { const d = new Date(ms(v)); let h = d.getHours(); const ap = h < 12 ? 'am' : 'pm'; h = h % 12 || 12; return h + ':' + pad(d.getMinutes()) + ' ' + ap; };
const fmtD = s => { if (!s) return ''; const [y, m, d] = parts(String(s).slice(0, 10)); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); };
const fmtDT = v => new Date(ms(v)).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const pkr = n => 'PKR ' + Math.round(+n || 0).toLocaleString();
const gcode = s => { let x = 5381; for (const c of String(s)) x = (Math.imul(x, 33) ^ c.charCodeAt(0)) >>> 0; return 'G-' + x.toString(36).toUpperCase().slice(-4).padStart(4, '0'); };
const AL = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newRef = () => { const a = new Uint32Array(4); crypto.getRandomValues(a); return 'CK-' + [...a].map(v => AL[v % AL.length]).join(''); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const KITTO = '<svg viewBox="0 0 120 120" aria-hidden="true"><use href="#kitto"/></svg>';
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 4500); }

/* ---------- booking rules: the same rules the database enforces ---------- */
const ACTIVE = ['confirmed', 'out'];
const REASONS = { signin: 'Sign in to book', no_kit: 'Choose a kit', no_group: 'Enter your group name', bad_time: 'Pick a valid night and start time', past: 'That start time has already passed', hours: 'Outside booking hours', maintenance: 'This kit is being checked and cannot be booked right now', clash: 'That kit is already booked then', no_items: 'Drag at least one game into your box', too_many: 'A box holds up to 12 games', no_game: 'One of those games is not on the shelf any more', game_busy: 'One of your games is already out then', error: 'Something went wrong, please try again' };
function check(req, kits, busy, now, rules = RULES, games = S.games, gbusy = S.gbusy) {
  const kit = kits.find(k => k.id === req.kit_id && k.active !== false);
  const no = (code, x) => ({ ok: false, code, reason: REASONS[code], ...x });
  if (!kit) return no('no_kit');
  if (!Number.isFinite(req.start)) return no('bad_time');
  const end = req.start + req.hours * H, ns = nightStart(req.night, rules);
  if (req.start < now - 5 * 6e4) return no('past');
  if (!(req.hours >= 1 && req.hours <= rules.max) || req.start < ns || end > ns + rules.span * H) return no('hours', { reason: `Outside booking hours: kits run ${hourName(rules.open)} to ${hourName((rules.open + rules.span) % 24)}, for 1 to ${rules.max} hours` });
  if (kit.status === 'maintenance') return no('maintenance');
  if (kit.custom) {
    const ids = [...new Set(req.items || [])];
    if (!ids.length) return no('no_items');
    if (ids.length > 12) return no('too_many');
    const picked = ids.map(id => games.find(g => g.id === id && g.active !== false));
    if (picked.some(g => !g)) return no('no_game');
    for (const g of picked) {
      const n = gbusy.filter(b => b.game_id === g.id && req.start < ms(b.end_at) + BUF && ms(b.start_at) < end + BUF).length;
      if (n >= (+g.stock || 0)) return no('game_busy', { game: g.name, reason: `${g.name} is already out then (${+g.stock || 0} cop${+g.stock === 1 ? 'y' : 'ies'})` });
    }
    if (!String(req.group || '').trim()) return no('no_group');
    return { ok: true, kit, end, price: (+kit.price || 0) + picked.reduce((t, g) => t + (+g.price || 0), 0), picked };
  }
  const c = busy.find(b => b.kit_id === kit.id && ACTIVE.includes(b.status) && req.start < ms(b.end_at) + BUF && ms(b.start_at) < end + BUF);
  if (c) return no('clash', { clash: c, reason: `That kit is booked ${fmtT(c.start_at)} to ${fmtT(c.end_at)}, and kits need 30 minutes between bookings` });
  if (!String(req.group || '').trim()) return no('no_group');
  return { ok: true, kit, end, price: +kit.price || 0 };
}
function returnOutcome(b, { missing, condition, at }) {
  const late = at > ms(b.end_at) + LATE;
  const deduction = Math.min(+b.deposit || 0, missing.length * 200 + (condition === 'damaged' ? 500 : condition === 'minor' ? 150 : 0));
  return { late, deduction, kitStatus: (missing.length || condition === 'damaged') ? 'maintenance' : 'available' };
}

/* ---------- data layer: Supabase when configured, otherwise a browser-only demo ---------- */
const CFG = window.CAMPUSKIT_CONFIG || {};
const LIVE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
let api;
if (LIVE) {
  // Weak campus Wi-Fi and phones waking from sleep drop requests. Reads, and form answers that carry
  // their own client_key, are retried a few times before the page gives up.
  const safeRetry = (url, init) => { const m = (init?.method || 'GET').toUpperCase(); return m === 'GET' || m === 'HEAD' || /\/rest\/v1\/(waitlist|feedback|app_errors)(\?|$)/.test(String(url)) || /\/rest\/v1\/rpc\/(kit_busy|game_busy|ping|waitlist_count)/.test(String(url)); };
  const retryFetch = async (url, init) => { for (let i = 0; ; i++) { try { return await fetch(url, init); } catch (e) { if (i >= 3 || !safeRetry(url, init)) throw e; await new Promise(r => setTimeout(r, [700, 1500, 3000][i])); } } };
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { global: { fetch: retryFetch } });
  const dupOk = r => (r.error && r.error.code === '23505') ? { data: null, error: null } : r;
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  api = {
    live: true,
    async session() { const { data } = await sb.auth.getSession(); return data.session ? { id: data.session.user.id, email: data.session.user.email } : null; },
    onAuth(fn) { sb.auth.onAuthStateChange((_e, s) => fn(s ? { id: s.user.id, email: s.user.email } : null)); },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password, meta) { const d = ok(await sb.auth.signUp({ email, password, options: { data: meta, emailRedirectTo: location.origin + location.pathname } })); return { needsConfirm: !d.session }; },
    async signOut() { await sb.auth.signOut(); },
    async resetPassword(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
    async updatePassword(pw) { ok(await sb.auth.updateUser({ password: pw })); },
    onRecovery(fn) { sb.auth.onAuthStateChange(e => { if (e === 'PASSWORD_RECOVERY') fn(); }); },
    async customers() { return ok(await sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(2000)); },
    async setAdmin(id, flag) { return ok(await sb.rpc('set_admin', { p_user: id, p_flag: flag })); },
    async events() { return ok(await sb.from('events').select('*').order('at', { ascending: false }).limit(150)); },
    async errors() { return ok(await sb.from('app_errors').select('*').order('at', { ascending: false }).limit(50)); },
    async logError(message, page) { const { data } = await sb.auth.getSession(); if (!data.session) return; await sb.from('app_errors').insert({ user_id: data.session.user.id, message: String(message).slice(0, 500), page: String(page || '').slice(0, 100) }); },
    async ping() { const t = performance.now(); ok(await sb.rpc('ping')); return Math.round(performance.now() - t); },
    realtime: 'connecting',
    async profile(id) { return ok(await sb.from('profiles').select('*').eq('id', id).maybeSingle()); },
    async saveProfile(id, p) { ok(await sb.from('profiles').update(p).eq('id', id)); },
    async kits() { return ok(await sb.from('kits').select('*').order('sort').order('name')); },
    async joinWaitlist(w) { const { data } = await sb.auth.getSession(); ok(dupOk(await sb.from('waitlist').insert({ ...w, user_id: data.session?.user.id || null }))); },
    async sendFeedback(f) { const { data } = await sb.auth.getSession(); ok(dupOk(await sb.from('feedback').insert({ ...f, user_id: data.session?.user.id || null }))); },
    async waitlist() { return ok(await sb.from('waitlist').select('*').order('created_at', { ascending: false }).limit(2000)); },
    async feedback() { return ok(await sb.from('feedback').select('*').order('created_at', { ascending: false }).limit(2000)); },
    async waitlistCount() { return ok(await sb.rpc('waitlist_count')); },
    async markNotified(id, on) { ok(await sb.from('waitlist').update({ notified_at: on ? new Date().toISOString() : null }).eq('id', id)); },
    async games() { return ok(await sb.from('games').select('*').order('sort').order('name')); },
    async saveGame(g) { ok(await sb.from('games').upsert(g)); },
    async gameBusy(from, to) { return ok(await sb.rpc('game_busy', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() })); },
    async busy(from, to) { return ok(await sb.rpc('kit_busy', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() })); },
    async book(r) { return ok(await sb.rpc('book_kit', { p_kit: r.kit_id, p_night: r.night, p_start: new Date(r.start).toISOString(), p_hours: r.hours, p_group: r.group, p_hostel: r.hostel, p_phone: r.phone, p_practice: !!r.practice, p_notes: r.notes || null, p_items: r.items?.length ? r.items : null })); },
    async myBookings(id) { return ok(await sb.from('bookings').select('*').eq('user_id', id).order('start_at', { ascending: false })); },
    async cancelMine(id) { return ok(await sb.rpc('cancel_my_booking', { p_id: id })); },
    async allBookings() { return ok(await sb.from('bookings').select('*').order('start_at', { ascending: false }).limit(2000)); },
    async attempts() { return ok(await sb.from('attempts').select('*').order('at', { ascending: false }).limit(2000)); },
    async updateBooking(id, patch) { ok(await sb.from('bookings').update(patch).eq('id', id)); },
    async saveKit(k) { ok(await sb.from('kits').upsert(k)); },
    async settings() { return ok(await sb.from('settings').select('*').eq('id', 1).maybeSingle()) || { var_cost: 175 }; },
    async saveSettings(s) { ok(await sb.from('settings').update(s).eq('id', 1)); },
    subscribe(fn) { sb.channel('campuskit-live').on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, p => fn('bookings', p.eventType, p.new)).on('postgres_changes', { event: '*', schema: 'public', table: 'kits' }, p => fn('kits', p.eventType, p.new)).on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, p => fn('games', p.eventType, p.new)).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'waitlist' }, p => fn('waitlist', 'INSERT', p.new)).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feedback' }, p => fn('feedback', 'INSERT', p.new)).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events' }, p => fn('events', 'INSERT', p.new)).subscribe(st => { api.realtime = st === 'SUBSCRIBED' ? 'connected' : st.toLowerCase(); fn('status', st); }); }
  };
} else {
  const LS = 'campuskit-demo-v3';
  const SAMPLE = [
    { id: 'build-your-own', name: 'Build your own kit', description: 'Drag the games you want into the box. You pay for what you pick.', contents: [], price: 0, deposit: 0, status: 'available', sort: 0, custom: true },
    { id: 'night-kit-1', name: 'Hostel Game Night Kit', description: 'One-night rental for your group\'s hostel game night. You sort the venue, we bring the games.', contents: ['UNO', 'Monopoly', 'Monopoly Deal', 'Ludo', 'Jenga'], price: 750, deposit: 0, status: 'available', sort: 1 }];
  const GAMES = [['uno', 'UNO', 100, 2], ['monopoly', 'Monopoly', 250, 1], ['monopoly-deal', 'Monopoly Deal', 100, 1], ['ludo', 'Ludo', 100, 2], ['jenga', 'Jenga', 200, 1], ['scrabble', 'Scrabble', 200, 1], ['chess', 'Chess', 100, 2], ['cards', 'Playing cards', 50, 3], ['taboo', 'Taboo', 150, 1], ['pictionary', 'Pictionary', 150, 1]].map(([id, name, price, stock], i) => ({ id, name, price, stock, active: true, sort: i + 1 }));
  let D; try { D = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { }
  D = D || { games: GAMES, kits: SAMPLE, bookings: [], attempts: [], profiles: {}, session: null, settings: { var_cost: 175, open_hour: 14, close_hour: 4, max_hours: 6 }, events: [], errors: [] };
  D.events ||= []; D.errors ||= []; D.games ||= GAMES; D.waitlist ||= []; D.feedback ||= []; if (!D.kits.some(k => k.custom)) D.kits.unshift(SAMPLE[0]);
  const ev = (type, x) => { D.events.unshift({ id: uid(), at: new Date().toISOString(), actor: D.session?.id, type, ...x }); D.events = D.events.slice(0, 300); };
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(D)); } catch (e) { } };
  const listeners = [];
  const userId = email => 'demo-' + gcode(email.toLowerCase()).slice(2);
  const me = () => D.session;
  const isAdmin = () => !!(me() && D.profiles[me().id]?.is_admin);
  const clone = x => JSON.parse(JSON.stringify(x));
  api = {
    live: false,
    async session() { return me(); },
    onAuth(fn) { listeners.push(fn); },
    async signIn(email, password) {
      if (!email || !password) throw new Error('Enter your email and password.');
      const id = userId(email); if (!D.profiles[id]) D.profiles[id] = { id, email, is_admin: /^admin@/i.test(email) };
      D.session = { id, email }; save(); listeners.forEach(f => f(D.session));
    },
    async signUp(email, password, meta) {
      if (!email || !password || password.length < 6) throw new Error('Use an email and a password of at least 6 characters.');
      const id = userId(email); D.profiles[id] = { id, email, is_admin: /^admin@/i.test(email), ...meta };
      D.session = { id, email }; save(); listeners.forEach(f => f(D.session)); return { needsConfirm: false };
    },
    async signOut() { D.session = null; save(); listeners.forEach(f => f(null)); },
    async resetPassword() { },
    async updatePassword() { },
    onRecovery() { },
    async customers() { return isAdmin() ? clone(Object.values(D.profiles)) : []; },
    async setAdmin(id, flag) { if (!isAdmin()) return { ok: false, code: 'not_admin' }; if (id === me().id) return { ok: false, code: 'self' }; D.profiles[id].is_admin = flag; ev(flag ? 'admin_added' : 'admin_removed', { detail: { user: id } }); save(); return { ok: true }; },
    async events() { return isAdmin() ? clone(D.events.slice(0, 150)) : []; },
    async errors() { return isAdmin() ? clone(D.errors.slice(0, 50)) : []; },
    async logError(message, page) { D.errors.unshift({ id: uid(), at: new Date().toISOString(), user_id: me()?.id, message: String(message).slice(0, 500), page }); D.errors = D.errors.slice(0, 100); save(); },
    async ping() { return 0; },
    realtime: 'connected',
    async profile(id) { return clone(D.profiles[id] || null); },
    async saveProfile(id, p) { D.profiles[id] = { ...D.profiles[id], ...p }; save(); },
    async kits() { return clone(D.kits).filter(k => k.active !== false || isAdmin()).sort((a, b) => (a.sort || 0) - (b.sort || 0)); },
    async joinWaitlist(w) { D.waitlist.unshift({ id: uid(), created_at: new Date().toISOString(), user_id: me()?.id || null, ...w }); save(); },
    async sendFeedback(f) { D.feedback.unshift({ id: uid(), created_at: new Date().toISOString(), user_id: me()?.id || null, ...f }); save(); },
    async waitlist() { return isAdmin() ? clone(D.waitlist) : []; },
    async feedback() { return isAdmin() ? clone(D.feedback) : []; },
    async waitlistCount() { return D.waitlist.length; },
    async markNotified(id, on) { const w = D.waitlist.find(x => x.id === id); if (w) { w.notified_at = on ? new Date().toISOString() : null; save(); } },
    async games() { return clone(D.games).filter(g => g.active !== false || isAdmin()).sort((a, b) => (a.sort || 0) - (b.sort || 0)); },
    async saveGame(g) { if (!isAdmin()) throw new Error('Admins only'); const i = D.games.findIndex(x => x.id === g.id), o = D.games[i]; i < 0 ? D.games.push(g) : D.games[i] = g; ev(!o ? 'game_added' : o.active !== g.active ? (g.active ? 'game_shown' : 'game_hidden') : 'game_edited', { detail: { name: g.name, price: g.price, stock: g.stock } }); save(); },
    async gameBusy(from, to) { return D.bookings.filter(b => b.custom && ACTIVE.includes(b.status) && ms(b.end_at) > from && ms(b.start_at) < to).flatMap(b => (b.items || []).map(g => ({ game_id: g, start_at: b.start_at, end_at: b.end_at }))); },
    async busy(from, to) { return D.bookings.filter(b => !b.custom && ACTIVE.includes(b.status) && ms(b.end_at) > from && ms(b.start_at) < to).map(b => ({ kit_id: b.kit_id, start_at: b.start_at, end_at: b.end_at, status: b.status })); },
    async book(r) {
      if (!me()) return { ok: false, code: 'signin' };
      const gb = await api.gameBusy(r.start - 30 * H, r.start + 30 * H); const c = check(r, D.kits, D.bookings.filter(b => !b.custom), Date.now(), RULES, D.games, gb);
      if (!c.ok) {
        if (['clash', 'maintenance', 'hours', 'past'].includes(c.code)) { D.attempts.push({ id: uid(), at: new Date().toISOString(), user_id: me().id, kit_id: r.kit_id, night: r.night, start_at: new Date(r.start).toISOString(), hours: r.hours, code: c.code, practice: !!r.practice && isAdmin() }); save(); }
        return { ok: false, code: c.code, clash_start: c.clash?.start_at, clash_end: c.clash?.end_at, game: c.game };
      }
      const b = { id: uid(), ref: newRef(), user_id: me().id, kit_id: c.kit.id, group_name: r.group.trim(), hostel: (r.hostel || '').trim(), phone: (r.phone || '').trim(), night: r.night, start_at: new Date(r.start).toISOString(), end_at: new Date(c.end).toISOString(), hours: r.hours, price: c.price, deposit: c.kit.deposit, custom: !!c.kit.custom, items: c.kit.custom ? [...new Set(r.items)].sort() : null, notes: (r.notes || '').trim(), status: 'confirmed', practice: !!r.practice && isAdmin(), created_at: new Date().toISOString() };
      D.bookings.push(b); ev('created', { booking_id: b.id, ref: b.ref, kit_id: b.kit_id, detail: { night: b.night, start_at: b.start_at, group: b.group_name, items: b.items } }); save(); return { ok: true, booking: clone(b) };
    },
    async myBookings(id) { return clone(D.bookings.filter(b => b.user_id === id)).sort((a, b) => ms(b.start_at) - ms(a.start_at)); },
    async cancelMine(id) { const b = D.bookings.find(x => x.id === id && x.user_id === me()?.id && x.status === 'confirmed'); if (b) { b.status = 'cancelled'; b.cancelled_at = new Date().toISOString(); ev('cancelled', { booking_id: b.id, ref: b.ref, kit_id: b.kit_id, detail: { by_customer: true } }); save(); } return { ok: !!b }; },
    async allBookings() { if (!isAdmin()) return []; return clone(D.bookings).sort((a, b) => ms(b.start_at) - ms(a.start_at)); },
    async attempts() { if (!isAdmin()) return []; return clone(D.attempts).reverse(); },
    async updateBooking(id, patch) { if (!isAdmin()) throw new Error('Admins only'); const b = D.bookings.find(x => x.id === id); const was = b.status; Object.assign(b, patch); if (patch.status && patch.status !== was) ev({ out: 'picked_up', returned: 'returned', cancelled: 'cancelled' }[patch.status] || patch.status, { booking_id: b.id, ref: b.ref, kit_id: b.kit_id, detail: { late: b.late, missing: (b.missing || []).length } }); save(); },
    async saveKit(k) { if (!isAdmin()) throw new Error('Admins only'); const i = D.kits.findIndex(x => x.id === k.id), o = D.kits[i]; i < 0 ? D.kits.push(k) : D.kits[i] = k; ev(!o ? 'kit_added' : o.status !== k.status ? 'kit_' + k.status : o.active !== k.active ? (k.active ? 'kit_shown' : 'kit_hidden') : 'kit_edited', { kit_id: k.id, detail: { name: k.name, price: k.price } }); save(); },
    async settings() { return { open_hour: 14, close_hour: 4, max_hours: 6, var_cost: 175, ...clone(D.settings) }; },
    async saveSettings(s) { D.settings = { ...D.settings, ...s }; save(); },
    subscribe(fn) { addEventListener('storage', e => { if (e.key !== LS) return; const old = D; try { D = JSON.parse(e.newValue); } catch (x) { return; } const fresh = D.bookings.filter(b => !old.bookings.some(o => o.id === b.id)); fresh.forEach(b => fn('bookings', 'INSERT', b)); if (!fresh.length) fn('bookings', 'UPDATE', null); }); }
  };
}

/* ---------- app state ---------- */
const S = { user: null, profile: null, kits: [], games: [], gbusy: [], box: [], busy: [], mine: [], all: [], attempts: [], customers: [], events: [], errors: [], health: null, wl: [], fb: [], settings: { var_cost: 175, open_hour: 14, close_hour: 4, max_hours: 6 }, loaded: false };
const shown = () => S.kits.filter(k => k.active !== false);
const isAdmin = () => !!S.profile?.is_admin;
const kitName = id => S.kits.find(k => k.id === id)?.name || id;
const gameName = id => S.games.find(g => g.id === id)?.name || id;
const itemsText = b => (b.items || []).map(gameName).join(', ');
const isCustom = id => !!S.kits.find(k => k.id === id)?.custom;
const shelf = () => S.games.filter(g => g.active !== false);
// A dropped connection is not a bug in the site: say so gently, retry when the connection is back, and keep it out of the error log.
const isNet = e => /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(String(e?.message || e));
let netToastAt = 0;
function netDown() { if (!document.hidden && Date.now() - netToastAt > 15000) { netToastAt = Date.now(); toast('Connection dropped. Retrying when you are back online.'); } }
function report(m) { if (isNet(m)) return; try { api.logError(m, location.hash || '#home').catch(() => { }); } catch (e) { } }
async function guard(p, msg) { try { return await p; } catch (e) { console.error(e); if (isNet(e)) { netDown(); throw e; } toast(msg || e.message || 'Something went wrong.'); report((msg ? msg + ' ' : '') + (e?.message || e)); throw e; } }
addEventListener('error', e => report('Script error: ' + e.message));
addEventListener('unhandledrejection', e => report('Unhandled: ' + (e.reason?.message || e.reason)));
addEventListener('online', () => setTimeout(() => refreshAll(), 500));
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.loaded) setTimeout(() => refreshAll(), 800); });

async function loadKits() { [S.kits, S.games] = await guard(Promise.all([api.kits(), api.games()]), 'Could not load the kits.'); S.box = S.box.filter(id => shelf().some(g => g.id === id)); }
async function loadSettings() { S.settings = await api.settings(); setRules(S.settings); renderRules(); }
async function loadBusy() { const ns = nightStart($('#fd').value); [S.busy, S.gbusy] = await guard(Promise.all([api.busy(ns - 6 * H, ns + 30 * H), api.gameBusy(ns - 6 * H, ns + 30 * H)]), 'Could not load availability.'); }
async function loadMine() { S.mine = S.user ? await guard(api.myBookings(S.user.id)) : []; }
async function loadAdmin() {
  if (!isAdmin()) return;
  let ping = null; const t0 = Date.now();
  [S.all, S.attempts, S.settings, S.customers, S.events, S.errors, ping] = await Promise.all([api.allBookings(), api.attempts(), api.settings(), api.customers(), api.events(), api.errors(), api.ping().catch(() => null)]).catch(e => { S.health = { ok: false, at: Date.now(), ms: null }; if (isNet(e)) netDown(); else { toast('Could not load the dashboard.'); report('Dashboard load failed: ' + (e?.message || e)); } throw e; });
  [S.wl, S.fb] = await Promise.all([api.waitlist(), api.feedback()]).catch(() => [[], []]);
  setRules(S.settings); renderRules(); S.health = { ok: ping !== null, at: Date.now(), ms: ping, load: Date.now() - t0 };
  $('#refreshed').textContent = 'Live: new orders appear here as they come in. Last updated ' + new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + '.';
}
async function setUser(u) {
  S.user = u; S.profile = u ? await api.profile(u.id).catch(() => null) : null;
  $('#whoami').textContent = u ? (S.profile?.full_name || u.email) + (isAdmin() ? ' · admin' : '') : '';
  $('#signinBtn').hidden = !!u; $('#signout').hidden = !u;
  $$('[data-auth]').forEach(e => e.hidden = !u); $$('[data-admin]').forEach(e => e.hidden = !isAdmin());
  $('#practiceRow').hidden = !isAdmin();
  if (S.profile) { $('#fg').value ||= S.profile.group_name || ''; $('#fo').value ||= S.profile.hostel || ''; $('#fp').value ||= S.profile.phone || ''; }
  await Promise.all([loadMine(), loadAdmin()]).catch(() => { });
  route();
}

/* ---------- routing ---------- */
const ADMIN_TABS = ['admin', 'orders', 'inventory', 'customers', 'wl', 'monitor', 'logs', 'settings', 'tests'];
const VIEWS = ['home', 'signin', 'book', 'waitlist', 'feedback', 'my', ...ADMIN_TABS];
function route() {
  let v = location.hash.slice(1); if (!VIEWS.includes(v)) v = 'home';
  let show = ADMIN_TABS.includes(v) ? 'admin' : v;
  if ((show === 'my' && !S.user) || (show === 'admin' && !isAdmin())) {
    $('#deniedMsg').textContent = !S.user ? 'Sign in to see this page.' : 'This page is for CampusKit admins.';
    $('#deniedMsg').nextElementSibling.hidden = !!S.user; show = 'denied';
  }
  if (show === 'signin' && S.user && !recovering) { location.hash = '#book'; return; }
  for (const x of ['home', 'signin', 'book', 'waitlist', 'feedback', 'my', 'admin', 'denied']) $('#v-' + x).hidden = x !== show;
  $$('#links a').forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + (ADMIN_TABS.includes(v) ? 'admin' : v)));
  $$('#atabs a').forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + v));
  for (const t of ADMIN_TABS) $('#a-' + t).hidden = t !== v;
  if (v === 'tests' && !ran) runTests();
  render();
}
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
function render() { renderHome(); renderKitSelect(); renderBuilder(); renderLive(); renderBoard(); renderMine(); if (isAdmin()) { renderOverview(); renderOrders(); renderKits(); renderGames(); renderWaitlist(); renderCustomers(); renderMonitor(); renderSettings(); renderLogs(); } }
function renderRules() {
  $('#hoursNote').textContent = `Kits run ${hourName(RULES.open)} to ${hourName((RULES.open + RULES.span) % 24)}.`;
  const fh = $('#fh'), v = +fh.value || 2; fh.innerHTML = Array.from({ length: RULES.max }, (_, i) => `<option${i + 1 === Math.min(v, RULES.max) ? ' selected' : ''}>${i + 1}</option>`).join('');
  $$('#v-home .rules-copy').forEach(e => e.textContent = `${hourName(RULES.open)} to ${hourName((RULES.open + RULES.span) % 24)}`);
}

/* ---------- home ---------- */
function renderHome() {
  $('#kitcards').innerHTML = shown().length ? shown().map(k => `<div class="kit"><div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(k.name)}</h3>${k.status === 'maintenance' ? '<span class="tag maintenance">Being checked</span>' : '<span class="tag available">Available</span>'}</div>
   ${k.description ? `<p style="margin:0;color:var(--mute)">${esc(k.description)}</p>` : ''}<div class="price">${k.custom ? `<small>from</small> ${pkr((+k.price || 0) + (shelf().length ? Math.min(...shelf().map(g => +g.price || 0)) : 0))}` : pkr(k.price)} <small>per night</small></div>${+k.deposit ? `<div class="note">${pkr(k.deposit)} refundable deposit</div>` : '<div class="note">One-night rental</div>'}
   ${k.custom ? `<div class="minishelf">${shelf().map(g => `<span>${esc(g.name)} <b>${pkr(g.price)}</b></span>`).join('')}</div>` : `<ul>${(k.contents || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>`}<a class="btn sm${k.custom ? ' coral' : ''}" style="margin-top:auto;align-self:flex-start" href="#book" data-pick="${esc(k.id)}">${k.custom ? 'Build your kit' : 'Book this kit'}</a></div>`).join('')
    : `<div class="empty">${KITTO}${S.loaded ? 'No kits yet.' : 'Loading kits…'}</div>`;
}
$('#kitcards').addEventListener('click', e => { const a = e.target.closest('[data-pick]'); if (a) setTimeout(() => { $('#fk').value = a.dataset.pick; renderBuilder(); renderLive(); renderBoard(); }); });

/* ---------- auth ---------- */
let mode = 'in';
const AUTH = { in: ['Sign in', 'Sign in'], up: ['Create your account', 'Create account'], reset: ['Reset your password', 'Email me a reset link'], newpw: ['Choose a new password', 'Save new password'] };
function setAuthMode(m) {
  mode = m; $('#segIn').setAttribute('aria-pressed', m === 'in'); $('#segUp').setAttribute('aria-pressed', m === 'up');
  $$('[data-up]').forEach(e => e.hidden = m !== 'up'); $('#authTitle').textContent = AUTH[m][0]; $('#authGo').textContent = AUTH[m][1];
  $('#pwWrap').hidden = m === 'reset'; $('#pwWrap2').hidden = m !== 'newpw'; $('#aEmail').parentElement.hidden = m === 'newpw';
  $('.seg').hidden = m === 'reset' || m === 'newpw'; $('#forgot').hidden = m !== 'in'; $('#backIn').hidden = m === 'in' || m === 'up';
  $('#aPass').autocomplete = m === 'in' ? 'current-password' : 'new-password'; $('label[for=aPass]').textContent = m === 'newpw' ? 'New password' : 'Password'; $('#authMsg').hidden = true;
}
$('#segIn').onclick = () => setAuthMode('in'); $('#segUp').onclick = () => setAuthMode('up');
$('#forgot').onclick = () => setAuthMode('reset'); $('#backIn').onclick = () => setAuthMode('in');
api.onRecovery(() => { setAuthMode('newpw'); recovering = true; location.hash = '#signin'; route(); });
let recovering = false;
$('#authForm').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('#authMsg'); m.hidden = true; $('#authGo').disabled = true;
  const email = $('#aEmail').value.trim(), pw = $('#aPass').value;
  try {
    if (mode === 'reset') {
      if (!email) throw new Error('Enter the email you signed up with.');
      await api.resetPassword(email); m.className = 'msg'; m.textContent = api.live ? 'If that email has an account, a reset link is on its way. Open it on this device.' : 'Demo mode has no emails: just sign in with any password.'; m.hidden = false; return;
    }
    if (mode === 'newpw') {
      if (pw.length < 6) throw new Error('Use at least 6 characters.'); if (pw !== $('#aPass2').value) throw new Error('The two passwords do not match.');
      await api.updatePassword(pw); recovering = false; $('#authForm').reset(); setAuthMode('in'); toast('Password changed.'); location.hash = '#book'; return;
    }
    if (mode === 'up') {
      if (!$('#aGroup').value.trim()) throw new Error('Add your group name.');
      const r = await api.signUp(email, pw, { full_name: $('#aName').value.trim(), group_name: $('#aGroup').value.trim(), hostel: $('#aHostel').value.trim(), phone: $('#aPhone').value.trim() });
      if (r.needsConfirm) { m.className = 'msg'; m.textContent = 'Almost done: open the email we just sent and tap the link to confirm your account, then sign in.'; m.hidden = false; setAuthMode('in'); m.hidden = false; return; }
    } else await api.signIn(email, pw);
    $('#authForm').reset(); setAuthMode('in'); location.hash = '#book';
  } catch (x) { m.className = 'msg bad'; m.textContent = /invalid login/i.test(x.message) ? 'That email and password do not match. Try again or create an account.' : x.message; m.hidden = false; }
  finally { $('#authGo').disabled = false; }
});
$('#signout').onclick = async () => { await api.signOut(); location.hash = '#home'; };

/* ---------- booking ---------- */
function req() { const night = $('#fd').value, t = $('#ft').value; return { kit_id: $('#fk').value, night, start: toStart(night, t), hours: +$('#fh').value, group: $('#fg').value, hostel: $('#fo').value, phone: $('#fp').value, notes: $('#fn').value, practice: $('#fx').checked, items: isCustom($('#fk').value) ? [...S.box] : null }; }
let last = null;
function renderWlKits() { $('#wlshelf').innerHTML = shelf().map(g => `<span>${esc(g.name)} <b>${pkr(g.price)}</b></span>`).join(''); const s = $('#wKit'), v = s.value; s.innerHTML = '<option value="">No preference</option>' + shown().map(k => `<option value="${esc(k.id)}">${esc(k.name)}</option>`).join(''); s.value = v; }
function renderKitSelect() { renderWlKits(); const s = $('#fk'), v = s.value; s.innerHTML = shown().length ? shown().map(k => `<option value="${esc(k.id)}">${esc(k.name)}${k.custom ? ' · pick your games' : ' · ' + pkr(k.price)}${k.status === 'maintenance' ? ' (being checked)' : ''}</option>`).join('') : '<option value="">No kits yet</option>'; if (shown().some(k => k.id === v)) s.value = v; }
function renderLive() {
  const r = req(), c = check(r, S.kits, S.busy, Date.now()); last = { r, c }; const e = $('#live');
  if (!S.user && (c.ok || c.code === 'no_group')) { e.className = 'check ok'; e.textContent = 'This slot is free. Sign in to book it.'; }
  else if (c.ok) { e.className = 'check ok'; e.textContent = `Free: ${fmtT(r.start)} to ${fmtT(c.end)}. ${c.kit.custom ? c.picked.length + ' game' + (c.picked.length === 1 ? '' : 's') + ', ' : ''}${pkr(c.price)}${+c.kit.deposit ? ' plus a ' + pkr(c.kit.deposit) + ' refundable deposit' : ''}, paid at pickup. No payment is due now.`; }
  else if (c.code === 'no_group') { e.className = 'check ok'; e.textContent = 'This slot is free. Add your group name to book it.'; }
  else { e.className = 'check no'; e.textContent = c.reason + '.'; }
  $('#confirm').textContent = S.user ? 'Confirm booking' : 'Sign in to book';
}
function renderBoard() {
  const night = $('#fd').value; if (!night || $('#v-book').hidden) return; const ns = nightStart(night), SPAN = RULES.span, W = SPAN * H;
  $('#bdate').textContent = fmtD(night);
  $('#ticks').innerHTML = Array.from({ length: Math.floor(SPAN / 2) + 1 }, (_, i) => i * 2).concat(SPAN % 2 ? [SPAN] : []).map(h => `<span style="left:${h / SPAN * 100}%">${fmtT(ns + h * H).replace(':00', '')}</span>`).join('');
  const lanes = shown().filter(k => !k.custom);
  if (!lanes.length) { $('#lanes').innerHTML = `<div class="empty" style="margin-top:10px">${S.loaded ? 'No kits yet.' : 'Loading…'}</div>`; return; }
  const now = Date.now(), r = last?.r, good = last && (last.c.ok || last.c.code === 'no_group');
  const mine = new Set(S.mine.filter(b => ACTIVE.includes(b.status)).map(b => b.kit_id + '|' + ms(b.start_at)));
  $('#lanes').innerHTML = lanes.map(k => {
    const bs = S.busy.filter(b => b.kit_id === k.id && ms(b.end_at) > ns && ms(b.start_at) < ns + W);
    const blocks = bs.map(b => { const l = Math.max(0, (ms(b.start_at) - ns) / W), w = Math.min(1, (ms(b.end_at) - ns) / W) - l; const my = mine.has(b.kit_id + '|' + ms(b.start_at)); return `<span class="blk ${b.status === 'out' ? 'out' : ''}${my ? ' mine' : ''}" style="left:${l * 100}%;width:${w * 100}%" title="${my ? 'Your booking, ' : 'Booked, '}${fmtT(b.start_at)} to ${fmtT(b.end_at)}">${my ? 'Yours' : 'Booked'}</span>`; }).join('');
    let ghost = ''; if (r && r.kit_id === k.id && r.night === night && Number.isFinite(r.start)) { const l = Math.max(0, (r.start - ns) / W), w = Math.max(0, Math.min(1, (r.start + r.hours * H - ns) / W) - l); ghost = `<span class="ghost${good ? '' : ' no'}" style="left:${l * 100}%;width:${w * 100}%"></span>`; }
    const nl = now > ns && now < ns + W ? `<span class="nowl" style="left:${(now - ns) / W * 100}%"></span>` : '';
    const m = k.status === 'maintenance';
    return `<div class="lane"><div class="lname">${esc(k.name)}<small>${m ? 'Being checked' : pkr(k.price)}</small></div><div class="track${m ? ' maint' : ''}" data-kit="${esc(k.id)}">${m ? '<span class="mt">Not bookable right now</span>' : ''}${blocks}${ghost}${nl}</div></div>`;
  }).join('');
}
$('#lanes').addEventListener('click', e => {
  const t = e.target.closest('.track'); if (!t || t.classList.contains('maint')) return;
  const rc = t.getBoundingClientRect(), f = (e.clientX - rc.left) / rc.width, ns = nightStart($('#fd').value);
  const d = new Date(Math.min(ns + Math.round(f * RULES.span * 2) / 2 * H, ns + (RULES.span - 1) * H));
  $('#fk').value = t.dataset.kit; renderBuilder(); $('#ft').value = pad(d.getHours()) + ':' + pad(d.getMinutes()); renderLive(); renderBoard();
  if (innerWidth < 820) $('#bf').scrollIntoView({ behavior: 'smooth' });
});
for (const id of ['#fk', '#ft', '#fh', '#fg', '#fo', '#fp']) $(id).addEventListener('input', () => { renderBuilder(); renderLive(); renderBoard(); });
$('#fd').addEventListener('change', async () => { await loadBusy().catch(() => { }); renderLive(); renderBoard(); });
const shift = async n => { const [y, m, d] = parts($('#fd').value); $('#fd').value = ymd(new Date(y, m - 1, d + n)); await loadBusy().catch(() => { }); renderLive(); renderBoard(); };
$('#prev').onclick = () => shift(-1); $('#next').onclick = () => shift(1);
$('#today').onclick = async () => { $('#fd').value = nightOf(Date.now()); await loadBusy().catch(() => { }); renderLive(); renderBoard(); };

/* ---------- build your own kit: drag games into the box ---------- */
function gameLeft(g, r) {
  if (!r || !Number.isFinite(r.start)) return +g.stock || 0;
  const end = r.start + r.hours * H;
  return (+g.stock || 0) - S.gbusy.filter(b => b.game_id === g.id && r.start < ms(b.end_at) + BUF && ms(b.start_at) < end + BUF).length;
}
function renderBuilder() {
  const on = isCustom($('#fk').value); $('#builder').hidden = !on; if (!on) return;
  const r = req(), kit = S.kits.find(k => k.id === r.kit_id), inBox = new Set(S.box);
  $('#shelf').innerHTML = shelf().length ? shelf().map(g => { const left = gameLeft(g, r), gone = left <= 0 && !inBox.has(g.id);
    return `<button type="button" class="gtile${inBox.has(g.id) ? ' in' : ''}${gone ? ' gone' : ''}" draggable="${!gone && !inBox.has(g.id)}" data-g="${esc(g.id)}" aria-pressed="${inBox.has(g.id)}"${gone ? ' aria-disabled="true"' : ''}>${esc(g.name)}<span class="gp">${pkr(g.price)}</span><small>${inBox.has(g.id) ? 'In your box' : gone ? 'All out then' : left + ' free then'}</small></button>`; }).join('')
    : `<div class="empty">No games on the shelf yet.</div>`;
  const picked = S.box.map(id => S.games.find(g => g.id === id)).filter(Boolean);
  $('#bitems').innerHTML = picked.length ? picked.map(g => `<span class="bchip${gameLeft(g, r) <= 0 ? ' bad' : ''}" draggable="true" data-b="${esc(g.id)}">${esc(g.name)}<button type="button" data-rm="${esc(g.id)}" aria-label="Take ${esc(g.name)} out">×</button></span>`).join('')
    : `<span class="note" style="align-self:center">Drop games here. Your box is empty.</span>`;
  const total = (+kit?.price || 0) + picked.reduce((t, g) => t + (+g.price || 0), 0);
  $('#btotal').innerHTML = picked.length ? `${pkr(total)} <small>for ${picked.length} game${picked.length === 1 ? '' : 's'}${+kit?.price ? ', including a ' + pkr(kit.price) + ' box fee' : ''}</small>` : '';
}
const boxAdd = id => { const g = shelf().find(x => x.id === id); if (!g || S.box.includes(id)) return; if (S.box.length >= 12) { toast('A box holds up to 12 games.'); return; } if (gameLeft(g, req()) <= 0) { toast(`${g.name} is all out at that time.`); return; } S.box.push(id); renderBuilder(); renderLive(); };
const boxRemove = id => { S.box = S.box.filter(x => x !== id); renderBuilder(); renderLive(); };
$('#shelf').addEventListener('click', e => { const t = e.target.closest('[data-g]'); if (!t) return; S.box.includes(t.dataset.g) ? boxRemove(t.dataset.g) : boxAdd(t.dataset.g); });
$('#bitems').addEventListener('click', e => { const t = e.target.closest('[data-rm]'); if (t) boxRemove(t.dataset.rm); });
$('#builder').addEventListener('dragstart', e => { const t = e.target.closest('[data-g],[data-b]'); if (!t) return; e.dataTransfer.setData('text/plain', (t.dataset.g ? 'add:' : 'rm:') + (t.dataset.g || t.dataset.b)); e.dataTransfer.effectAllowed = 'move'; t.classList.add('dragging'); });
$('#builder').addEventListener('dragend', e => e.target.classList?.remove('dragging'));
const box = $('#box');
box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) box.classList.remove('over'); });
box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('over'); const d = e.dataTransfer.getData('text/plain'); if (d.startsWith('add:')) boxAdd(d.slice(4)); });
$('#shelf').addEventListener('dragover', e => e.preventDefault());
$('#shelf').addEventListener('drop', e => { e.preventDefault(); const d = e.dataTransfer.getData('text/plain'); if (d.startsWith('rm:')) boxRemove(d.slice(3)); });

let busyBook = false;
$('#bf').addEventListener('submit', async e => {
  e.preventDefault(); if (!S.user) { location.hash = '#signin'; return; } if (busyBook) return;
  const r = req(), c = check(r, S.kits, S.busy, Date.now());
  if (!c.ok && ['no_kit', 'bad_time', 'no_group'].includes(c.code)) { toast(c.reason + '.'); return; }
  busyBook = true; $('#confirm').disabled = true;
  try {
    const res = await api.book(r);
    await loadBusy().catch(() => { });
    if (!res.ok) {
      const why = res.code === 'clash' && res.clash_start ? `That kit is booked ${fmtT(res.clash_start)} to ${fmtT(res.clash_end)}, and kits need 30 minutes between bookings` : res.code === 'game_busy' && res.game ? `${res.game} is already out then. Take it out of your box or pick another time` : REASONS[res.code] || REASONS.error;
      $('#result').innerHTML = `<div class="rej pop"><b>Not booked</b>${esc(why)}.<p style="margin:8px 0 0;color:var(--ink)">Try another time or kit: empty track on the board is free.</p></div>`;
    } else {
      const b = res.booking; showTicket(b); if (b.custom) S.box = [];
      if (!S.profile?.group_name && S.user) api.saveProfile(S.user.id, { group_name: b.group_name, hostel: b.hostel, phone: b.phone }).catch(() => { });
      await Promise.all([loadMine(), loadAdmin()]).catch(() => { });
    }
    render();
  } catch (x) { toast('Could not reach the booking system. Check your connection and try again.'); }
  finally { busyBook = false; $('#confirm').disabled = false; }
});
const ticketText = b => `CampusKit booking confirmed\nCode: ${b.ref}\nKit: ${kitName(b.kit_id)}${b.items?.length ? ' (' + itemsText(b) + ')' : ''}\nNight: ${fmtD(b.night)}, ${fmtT(b.start_at)} to ${fmtT(b.end_at)}\nGroup: ${b.group_name}${b.hostel ? ' (' + b.hostel + ')' : ''}\nPay at pickup: ${pkr(b.price)}${+b.deposit ? ' + ' + pkr(b.deposit) + ' refundable deposit' : ''}\n${b.notes ? 'Wants to play: ' + b.notes + '\n' : ''}Show this code when you collect the kit.`.replace(/ /g, ' ');
function showTicket(b) {
  $('#result').innerHTML = `<div class="ticket pop"><div class="tt">${KITTO}<div><div style="font-weight:700">Booked! Your code is</div><div class="ref">${esc(b.ref)}</div></div></div>
  <dl><dt>Kit</dt><dd>${esc(kitName(b.kit_id))}</dd>${b.items?.length ? `<dt>Games</dt><dd>${esc(itemsText(b))}</dd>` : ''}<dt>Night</dt><dd>${esc(fmtD(b.night))}</dd><dt>Time</dt><dd>${fmtT(b.start_at)} to ${fmtT(b.end_at)}</dd><dt>Group</dt><dd>${esc(b.group_name)}${b.hostel ? ' · ' + esc(b.hostel) : ''}</dd><dt>Pay at pickup</dt><dd>${pkr(b.price)}${+b.deposit ? ' + ' + pkr(b.deposit) + ' deposit' : ''}</dd>${b.notes ? `<dt>Wants to play</dt><dd>${esc(b.notes)}</dd>` : ''}</dl>
  <div style="padding:0 20px 20px" class="row"><button class="btn sm" id="tc">Copy for WhatsApp</button><a class="btn alt sm" href="#my">My bookings</a></div></div>`;
  $('#tc').onclick = () => copy(ticketText(b));
}
async function copy(t) { try { await navigator.clipboard.writeText(t); toast('Copied.'); } catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); try { document.execCommand('copy'); toast('Copied.'); } catch (x) { toast('Copy is blocked here.'); } a.remove(); } }

/* ---------- my bookings ---------- */
const STATUS = { confirmed: 'Confirmed', out: 'Picked up', returned: 'Returned', cancelled: 'Cancelled' };
let armed = null;
function renderMine() {
  if (!S.user) return;
  $('#mylist').innerHTML = S.mine.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Code</th><th>Kit</th><th>When</th><th>Status</th><th></th></tr></thead><tbody>${S.mine.map(b => `<tr><td><b>${esc(b.ref)}</b></td><td>${esc(kitName(b.kit_id))}${b.items?.length ? `<br><span class="note">${esc(itemsText(b))}</span>` : ''}</td><td>${esc(fmtD(b.night))}<br><span class="note">${fmtT(b.start_at)} to ${fmtT(b.end_at)}</span></td><td><span class="tag ${esc(b.status)}">${esc(STATUS[b.status] || b.status)}</span>${b.status === 'returned' && b.deduction ? `<br><span class="note">${pkr(b.deduction)} kept from deposit</span>` : ''}</td><td>${b.status === 'confirmed' && ms(b.start_at) > Date.now() ? `<button class="btn alt sm" data-cancel="${esc(b.id)}">${armed === b.id ? 'Tap again to cancel' : 'Cancel'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">${KITTO}No bookings yet.<a class="btn" href="#book">Book a kit</a></div>`;
  if (S.profile && document.activeElement?.closest('#pf') == null) { $('#pName').value = S.profile.full_name || ''; $('#pGroup').value = S.profile.group_name || ''; $('#pHostel').value = S.profile.hostel || ''; $('#pPhone').value = S.profile.phone || ''; }
}
$('#mylist').addEventListener('click', async e => {
  const t = e.target.closest('[data-cancel]'); if (!t) return; const id = t.dataset.cancel;
  if (armed !== id) { armed = id; renderMine(); setTimeout(() => { if (armed === id) { armed = null; renderMine(); } }, 3000); return; }
  armed = null; await guard(api.cancelMine(id), 'Could not cancel.'); await Promise.all([loadMine(), loadBusy()]); toast('Booking cancelled.'); render();
});
$('#pf').addEventListener('submit', async e => {
  e.preventDefault(); const p = { full_name: $('#pName').value.trim(), group_name: $('#pGroup').value.trim(), hostel: $('#pHostel').value.trim(), phone: $('#pPhone').value.trim() };
  await guard(api.saveProfile(S.user.id, p), 'Could not save your details.'); S.profile = { ...S.profile, ...p }; toast('Details saved.');
});

/* ---------- admin: overview ---------- */
const real = () => S.all.filter(b => !b.practice), realA = () => S.attempts.filter(a => !a.practice);
function renderOverview() {
  const now = Date.now(), today = nightOf(now);
  const todays = S.all.filter(b => b.night === today && b.status !== 'cancelled').sort((a, b) => ms(a.start_at) - ms(b.start_at));
  const out = S.all.filter(b => b.status === 'out'), overdue = out.filter(b => ms(b.end_at) + LATE < now);
  const new24 = S.all.filter(b => ms(b.created_at) > now - 24 * H).length;
  const upcoming = S.all.filter(b => b.status === 'confirmed' && ms(b.end_at) > now).length;
  const coll = real().filter(b => b.status === 'out' || b.status === 'returned').reduce((s, b) => s + (+b.price || 0), 0);
  $('#otiles').innerHTML = [['k', new24, 'New orders in the last 24 hours'], ['', upcoming, 'Upcoming bookings'], ['', todays.length, 'Bookings tonight'], ['', out.length, 'Kits out now'], [overdue.length ? 'c' : '', overdue.length, 'Overdue returns'], ['', pkr(coll), 'Revenue collected']].map(([c, v, l]) => `<div class="tile ${c}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
  $('#today-list').innerHTML = todays.length ? orderTable(todays) : `<div class="empty">Nothing booked tonight yet.</div>`;
  $('#recent').innerHTML = S.all.length ? orderTable([...S.all].sort((a, b) => ms(b.created_at) - ms(a.created_at)).slice(0, 8)) : `<div class="empty">${KITTO}No orders yet. Share the site link with hostel groups to get the first one.</div>`;
}
function orderTable(list) {
  return `<div class="scroll"><table class="stack"><thead><tr><th>Code</th><th>Customer</th><th>Kit</th><th>When</th><th>Status</th><th>Action</th></tr></thead><tbody>${list.map(b => `<tr>
   <td><b>${esc(b.ref)}</b>${b.practice ? ' <span class="tag">practice</span>' : ''}<br><span class="note">ordered ${esc(fmtDT(b.created_at))}</span></td>
   <td>${esc(b.group_name)}${b.hostel ? ', ' + esc(b.hostel) : ''}${b.phone ? `<br><span class="note">${esc(b.phone)}</span>` : ''}${b.notes ? `<br><span class="note">Wants: ${esc(b.notes)}</span>` : ''}</td><td>${esc(kitName(b.kit_id))}${b.items?.length ? `<br><span class="note">${esc(itemsText(b))}</span>` : ''}<br><span class="note">${pkr(b.price)}</span></td>
   <td>${esc(fmtD(b.night))}<br><span class="note">${fmtT(b.start_at)} to ${fmtT(b.end_at)}</span></td>
   <td><span class="tag ${esc(b.status)}">${esc(STATUS[b.status] || b.status)}</span>${b.status === 'out' && ms(b.end_at) + LATE < Date.now() ? ' <span class="tag maintenance">overdue</span>' : ''}${b.status === 'returned' ? `<br><span class="note">${b.late ? 'Late' : 'On time'}, ${(b.missing || []).length ? esc(b.missing.length) + ' missing' : 'complete'}${b.deduction ? ', ' + pkr(b.deduction) + ' kept' : ''}</span>` : ''}</td>
   <td><div class="row">${b.status === 'confirmed' ? `<button class="btn sm" data-a="pick" data-id="${esc(b.id)}">Picked up</button><button class="btn alt sm" data-a="cancel" data-id="${esc(b.id)}">${armed === b.id ? 'Tap again' : 'Cancel'}</button>` : b.status === 'out' ? `<button class="btn sm" data-a="ret" data-id="${esc(b.id)}">Record return</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
}

/* ---------- admin: orders, pickups and returns ---------- */
let retId = null;
function renderOrders() {
  const f = $('#ofil').value, q = $('#oq').value.trim().toLowerCase();
  const list = S.all.filter(b => (f === 'all' || b.status === f) && (!q || [b.ref, b.group_name, b.hostel, b.phone].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => f === 'returned' || f === 'cancelled' || f === 'all' ? ms(b.start_at) - ms(a.start_at) : ms(a.start_at) - ms(b.start_at));
  $('#olist').innerHTML = list.length ? orderTable(list) : `<div class="empty">No orders here.</div>`;
  const b = S.all.find(x => x.id === retId);
  if (!b || b.status !== 'out') { $('#rp').innerHTML = ''; $('#rp').dataset.id = ''; return; }
  if ($('#rp').dataset.id === b.id) return;
  const k0 = S.kits.find(x => x.id === b.kit_id) || { contents: [] }; const k = b.items?.length ? { ...k0, contents: b.items.map(gameName) } : k0; $('#rp').dataset.id = b.id;
  $('#rp').innerHTML = `<form class="panel" id="rf"><h3>Check in ${esc(b.ref)}: ${esc(kitName(b.kit_id))}</h3><p class="note" style="margin:0 0 10px">Untick anything that did not come back. Due back ${fmtT(b.end_at)}.</p>
   <div class="items">${(k.contents || []).map((c, i) => `<label><input type="checkbox" checked data-item="${i}"> ${esc(c)}</label>`).join('')}</div>
   <div class="grid2" style="margin-top:10px"><div><label for="rc">Condition</label><select id="rc"><option value="good">Good</option><option value="minor">Minor wear or damage</option><option value="damaged">Damaged, needs repair</option></select></div><div><label for="rd">Deposit kept (PKR)</label><input id="rd" type="number" min="0" step="50"></div></div>
   <p class="note" id="rhint"></p><div class="row"><button class="btn" type="submit">Save return</button><button class="btn alt" type="button" id="rx">Close</button></div></form>`;
  const vals = () => ({ missing: $$('#rf [data-item]').filter(c => !c.checked).map(c => k.contents[+c.dataset.item]), condition: $('#rc').value, at: Date.now() });
  const upd = () => { const o = returnOutcome(b, vals()); $('#rd').value = o.deduction; $('#rhint').textContent = (o.late ? 'Late return. ' : 'On time. ') + (b.items?.length ? (o.kitStatus === 'maintenance' ? 'Each missing game comes off the shelf by one copy.' : 'The games go back on the shelf.') : o.kitStatus === 'maintenance' ? 'The kit will be marked as being checked.' : 'The kit goes back on the shelf.') + ' Suggested: PKR 200 per missing item, 150 for minor and 500 for serious damage, up to the deposit.'; };
  $('#rf').addEventListener('change', e => { if (e.target.id !== 'rd') upd(); }); upd();
  $('#rx').onclick = () => { retId = null; renderOrders(); };
  $('#rf').addEventListener('submit', async e => {
    e.preventDefault(); const v = vals(), o = returnOutcome(b, v);
    await guard(api.updateBooking(b.id, { status: 'returned', returned_at: new Date(v.at).toISOString(), missing: v.missing, condition: v.condition, late: o.late, deduction: Math.max(0, +$('#rd').value || 0) }), 'Could not save the return.');
    const kit = S.kits.find(x => x.id === b.kit_id); if (kit && !kit.custom && o.kitStatus === 'maintenance') await guard(api.saveKit({ ...kit, status: 'maintenance' }));
    if (b.items?.length && v.missing.length) for (const g of S.games.filter(g => v.missing.includes(g.name))) await guard(api.saveGame({ ...g, stock: Math.max(0, (+g.stock || 0) - 1) }), 'Could not update the game stock.');
    retId = null; toast(`${b.ref} checked in.${o.kitStatus === 'maintenance' ? ' Kit marked as being checked.' : ''}`); await refreshAll();
  });
}
$('#ofil').onchange = renderOrders; $('#oq').oninput = renderOrders;
$('#v-admin').addEventListener('click', async e => {
  const t = e.target.closest('button[data-a]'); if (!t) return; const b = S.all.find(x => x.id === t.dataset.id); if (!b) return;
  if (t.dataset.a === 'pick') { await guard(api.updateBooking(b.id, { status: 'out', picked_at: new Date().toISOString() }), 'Could not update.'); toast(`${b.ref} picked up.`); await refreshAll(); }
  if (t.dataset.a === 'ret') { retId = b.id; if (location.hash !== '#orders') { $('#ofil').value = 'out'; location.hash = '#orders'; } else renderOrders(); setTimeout(() => $('#rp').scrollIntoView({ behavior: 'smooth' }), 50); }
  if (t.dataset.a === 'cancel') { if (armed !== b.id) { armed = b.id; render(); setTimeout(() => { if (armed === b.id) { armed = null; render(); } }, 3000); return; } armed = null; await guard(api.updateBooking(b.id, { status: 'cancelled', cancelled_at: new Date().toISOString() }), 'Could not cancel.'); await refreshAll(); }
});

/* ---------- admin: inventory ---------- */
let editKit = null;
function renderKits() {
  $('#ikits').innerHTML = S.kits.map(k => {
    const out = !k.custom && S.all.some(b => b.kit_id === k.id && b.status === 'out'), n = S.all.filter(b => b.kit_id === k.id && b.status === 'returned').length;
    const nx = S.all.filter(b => b.kit_id === k.id && b.status === 'confirmed' && ms(b.end_at) > Date.now()).sort((a, b) => ms(a.start_at) - ms(b.start_at))[0];
    const st = k.status === 'maintenance' ? ['maintenance', 'Being checked'] : out ? ['out', 'Out now'] : ['available', 'On the shelf'];
    const i = S.kits.indexOf(k);
    return `<div class="kit"${k.active === false ? ' style="opacity:.7"' : ''}><div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(k.name)}</h3><span class="row" style="gap:6px">${k.active === false ? '<span class="tag">Hidden</span>' : ''}<span class="tag ${st[0]}">${st[1]}</span></span></div>${k.description ? `<p class="note" style="margin:0;font-size:14px">${esc(k.description)}</p>` : ''}<div><b>${pkr(k.price)}</b> <span class="note">per night${+k.deposit ? ' · ' + pkr(k.deposit) + ' deposit' : ''}</span></div>
     ${k.custom ? `<p class="note" style="margin:0">Customers fill this box from the game shelf below. Price here is a base fee added to the games.</p>` : `<ul>${(k.contents || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>`}<div class="note">${n} completed rental${n === 1 ? '' : 's'}${nx ? ` · next ${esc(nx.ref)}, ${esc(fmtD(nx.night))} ${fmtT(nx.start_at)}` : ''}</div>
     <div class="row" style="margin-top:auto">${k.status === 'maintenance' ? `<button class="btn sm" data-k="svc" data-id="${esc(k.id)}">Back on the shelf</button>` : `<button class="btn alt sm" data-k="mnt" data-id="${esc(k.id)}">Take off the shelf</button>`}<button class="btn alt sm" data-k="edit" data-id="${esc(k.id)}">Edit</button><button class="btn alt sm" data-k="vis" data-id="${esc(k.id)}">${k.active === false ? 'Show' : 'Hide'}</button>${k.custom ? '' : `<button class="btn alt sm" data-k="dup" data-id="${esc(k.id)}">Duplicate</button>`}<button class="btn alt sm" data-k="up" data-id="${esc(k.id)}" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button><button class="btn alt sm" data-k="down" data-id="${esc(k.id)}" aria-label="Move down"${i === S.kits.length - 1 ? ' disabled' : ''}>↓</button></div></div>`;
  }).join('') || `<div class="empty">No kits yet. Add one below.</div>`;
}
$('#ikits').addEventListener('click', async e => {
  const t = e.target.closest('button[data-k]'); if (!t) return; const k = S.kits.find(x => x.id === t.dataset.id); if (!k) return;
  if (t.dataset.k === 'vis') { await guard(api.saveKit({ ...k, active: k.active === false }), 'Could not update the kit.'); toast(k.active === false ? 'Customers can see this kit now.' : 'Kit hidden from customers.'); return refreshAll(); }
  if (t.dataset.k === 'dup') { const n = S.kits.filter(x => x.name.startsWith(k.name.replace(/ #\d+$/, ''))).length + 1; await guard(api.saveKit({ ...k, id: k.id.replace(/-[a-z0-9]{4}$/, '') + '-' + uid().slice(-4), name: k.name.replace(/ #\d+$/, '') + ' #' + n, status: 'available', sort: S.kits.length + 1 }), 'Could not copy the kit.'); toast('Kit copied: one more box to rent.'); return refreshAll(); }
  if (t.dataset.k === 'up' || t.dataset.k === 'down') { const i = S.kits.indexOf(k), j = i + (t.dataset.k === 'up' ? -1 : 1); const o = S.kits[j]; if (!o) return; const order = S.kits.map((x, n) => n === i ? o : n === j ? k : x); for (let n = 0; n < order.length; n++) if ((order[n].sort || 0) !== n + 1) await guard(api.saveKit({ ...order[n], sort: n + 1 }), 'Could not reorder.'); return refreshAll(); }
  if (t.dataset.k === 'edit') { editKit = k.id; $('#kn').value = k.name; $('#kdesc').value = k.description || ''; $('#kact').checked = k.active !== false; $('#kc').value = (k.contents || []).join('\n'); $('#kp').value = k.price; $('#kd').value = k.deposit; $('#kft').textContent = 'Edit ' + k.name; $('#ks').textContent = 'Save kit'; $('#kx').hidden = false; $('#kf').scrollIntoView({ behavior: 'smooth' }); return; }
  await guard(api.saveKit({ ...k, status: t.dataset.k === 'svc' ? 'available' : 'maintenance' }), 'Could not update the kit.'); await refreshAll();
});
const resetKf = () => { editKit = null; $('#kf').reset(); $('#kact').checked = true; $('#kft').textContent = 'Add a kit'; $('#ks').textContent = 'Add kit'; $('#kx').hidden = true; };
$('#kx').onclick = resetKf;
$('#kf').addEventListener('submit', async e => {
  e.preventDefault(); const name = $('#kn').value.trim(); if (!name) { toast('Give the kit a name.'); return; }
  const old = S.kits.find(k => k.id === editKit);
  const k = { id: old ? old.id : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + uid().slice(-4), name, contents: $('#kc').value.split('\n').map(s => s.trim()).filter(Boolean), price: Math.max(0, Math.round(+$('#kp').value || 0)), deposit: Math.max(0, Math.round(+$('#kd').value || 0)), description: $('#kdesc').value.trim(), active: $('#kact').checked, status: old ? old.status : 'available', sort: old ? old.sort : S.kits.length + 1 };
  await guard(api.saveKit(k), 'Could not save the kit.'); toast(old ? 'Kit saved.' : 'Kit added.'); resetKf(); await refreshAll();
});

/* ---------- admin: game shelf ---------- */
let editGame = null;
function renderGames() {
  const now = Date.now();
  $('#glist').innerHTML = S.games.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Game</th><th class="n">Price</th><th class="n">Copies</th><th class="n">Out now</th><th class="n">Times rented</th><th></th></tr></thead><tbody>${S.games.map((g, i) => {
    const out = S.all.filter(b => b.custom && b.status === 'out' && (b.items || []).includes(g.id)).length, n = S.all.filter(b => b.custom && b.status !== 'cancelled' && (b.items || []).includes(g.id)).length;
    return `<tr${g.active === false ? ' style="opacity:.6"' : ''}><td><b>${esc(g.name)}</b>${g.active === false ? ' <span class="tag">Hidden</span>' : ''}${+g.stock === 0 ? ' <span class="tag maintenance">None left</span>' : ''}</td><td class="n">${pkr(g.price)}</td><td class="n">${+g.stock || 0}</td><td class="n">${out}</td><td class="n">${n}</td>
     <td><div class="row"><button class="btn alt sm" data-gm="edit" data-id="${esc(g.id)}">Edit</button><button class="btn alt sm" data-gm="vis" data-id="${esc(g.id)}">${g.active === false ? 'Show' : 'Hide'}</button><button class="btn alt sm" data-gm="up" data-id="${esc(g.id)}" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button><button class="btn alt sm" data-gm="down" data-id="${esc(g.id)}" aria-label="Move down"${i === S.games.length - 1 ? ' disabled' : ''}>↓</button></div></td></tr>`; }).join('')}</tbody></table></div>`
    : `<div class="empty">No games yet. Add one below.</div>`;
}
$('#glist').addEventListener('click', async e => {
  const t = e.target.closest('button[data-gm]'); if (!t) return; const g = S.games.find(x => x.id === t.dataset.id); if (!g) return;
  if (t.dataset.gm === 'vis') { await guard(api.saveGame({ ...g, active: g.active === false }), 'Could not update the game.'); toast(g.active === false ? 'Game back on the shelf.' : 'Game hidden from customers.'); return refreshAll(); }
  if (t.dataset.gm === 'up' || t.dataset.gm === 'down') { const i = S.games.indexOf(g), j = i + (t.dataset.gm === 'up' ? -1 : 1); const o = S.games[j]; if (!o) return; const order = S.games.map((x, n) => n === i ? o : n === j ? g : x); for (let n = 0; n < order.length; n++) if ((order[n].sort || 0) !== n + 1) await guard(api.saveGame({ ...order[n], sort: n + 1 }), 'Could not reorder.'); return refreshAll(); }
  editGame = g.id; $('#gn').value = g.name; $('#gp').value = g.price; $('#gs').value = g.stock; $('#gact').checked = g.active !== false; $('#gft').textContent = 'Edit ' + g.name; $('#gsave').textContent = 'Save game'; $('#gx').hidden = false; $('#gf').scrollIntoView({ behavior: 'smooth' });
});
const resetGf = () => { editGame = null; $('#gf').reset(); $('#gact').checked = true; $('#gft').textContent = 'Add a game'; $('#gsave').textContent = 'Add game'; $('#gx').hidden = true; };
$('#gx').onclick = resetGf;
$('#gf').addEventListener('submit', async e => {
  e.preventDefault(); const name = $('#gn').value.trim(); if (!name) { toast('Give the game a name.'); return; }
  const old = S.games.find(g => g.id === editGame);
  const g = { id: old ? old.id : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + uid().slice(-4), name, price: Math.max(0, Math.round(+$('#gp').value || 0)), stock: Math.min(50, Math.max(0, Math.round(+$('#gs').value || 0))), active: $('#gact').checked, sort: old ? old.sort : S.games.length + 1 };
  await guard(api.saveGame(g), 'Could not save the game.'); toast(old ? 'Game saved.' : 'Game added to the shelf.'); resetGf(); await refreshAll();
});

/* ---------- waitlist and feedback ---------- */
const radio = n => document.querySelector(`input[name="${n}"]:checked`)?.value || null;
const ANS = { acceptable: 'Acceptable', too_high: 'Too high', too_low: 'Too low', instagram: 'Instagram', whatsapp: 'Hostel WhatsApp', friend: 'Friend or classmate', other: 'Other', yes: 'Yes', maybe: 'Maybe', no: 'No', not_sure: 'Not sure', this_week: 'This week', this_month: 'This month', later: 'Later' };
async function loadCount() { try { const n = await api.waitlistCount(); $('#wlcount').textContent = n ? `${n} group${n === 1 ? ' has' : 's have'} joined the waitlist.` : ''; } catch (e) { } }
let wKey = null, fKey = null;
$('#wf').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('#wMsg'); m.hidden = true;
  const w = { name: $('#wName').value.trim(), phone: $('#wPhone').value.trim(), hostel: $('#wHostel').value.trim(), group_size: +$('#wSize').value || null, group_name: $('#wGroup').value.trim() || null, when_play: $('#wWhen').value || null, accept_750: radio('w750'), price_change: $('#wPrice').value.trim() || null, games: $('#wGames').value.trim() || null, interviewed_m2: radio('wM2'), comments: $('#wComments').value.trim() || null, night: $('#wNight').value || null, kit_id: $('#wKit').value || null, heard: radio('wHeard'), consent: $('#wConsent').checked, email: S.user?.email || null };
  const miss = !w.name ? 'your name' : !w.phone ? 'your WhatsApp number' : !w.hostel ? 'your hostel' : !w.accept_750 ? 'whether PKR 750 is acceptable' : !w.consent ? 'your consent tick' : '';
  if (miss) { m.className = 'msg bad'; m.textContent = 'Please add ' + miss + '.'; m.hidden = false; return; }
  if (w.group_size && (w.group_size < 1 || w.group_size > 50)) { m.className = 'msg bad'; m.textContent = 'Group size should be between 1 and 50.'; m.hidden = false; return; }
  wKey ||= crypto.randomUUID?.() || uid() + uid(); w.client_key = wKey;
  $('#wGo').disabled = true; $('#wGo').textContent = 'Saving…';
  try { await api.joinWaitlist(w); wKey = null; $('#wf').reset(); m.className = 'msg'; m.textContent = "You're on the waitlist! We'll WhatsApp you when a slot opens. Want a kit sooner? You can book one now."; m.hidden = false; loadCount(); if (isAdmin()) refreshAll(); }
  catch (x) { m.className = 'msg bad'; m.textContent = isNet(x) ? 'Your connection dropped before we got it. Your answers are still here: tap Join the waitlist again.' : 'Could not save that: ' + x.message; m.hidden = false; report('Waitlist: ' + x.message); }
  finally { $('#wGo').disabled = false; $('#wGo').textContent = 'Join the waitlist'; }
});
$('#ff').addEventListener('submit', async e => {
  e.preventDefault(); const m = $('#fbMsg'); m.hidden = true;
  const f = { booking_ref: $('#fbRef').value.trim().toUpperCase() || null, rating: +radio('fbRate') || null, accept_750: radio('fb750'), price_change: $('#fbPrice').value.trim() || null, went_well: $('#fbGood').value.trim() || null, improve: $('#fbBad').value.trim() || null, features: $('#fbFeat').value.trim() || null, consent: $('#fbConsent').checked, book_again: radio('fbAgain') };
  if (!f.rating || !f.consent) { m.className = 'msg bad'; m.textContent = !f.rating ? 'Please pick a rating from 1 to 5.' : 'Please tick the consent box.'; m.hidden = false; return; }
  fKey ||= crypto.randomUUID?.() || uid() + uid(); f.client_key = fKey;
  $('#fbGo').disabled = true; $('#fbGo').textContent = 'Sending…';
  try { await api.sendFeedback(f); fKey = null; $('#ff').reset(); m.className = 'msg'; m.textContent = 'Thank you! Kitto read every word.'; m.hidden = false; if (isAdmin()) refreshAll(); }
  catch (x) { m.className = 'msg bad'; m.textContent = isNet(x) ? 'Your connection dropped before we got it. Your answers are still here: tap Send feedback again.' : 'Could not send that: ' + x.message; m.hidden = false; report('Feedback: ' + x.message); }
  finally { $('#fbGo').disabled = false; $('#fbGo').textContent = 'Send feedback'; }
});
function renderWaitlist() {
  const W = S.wl, F = S.fb, groups = new Set(real().filter(b => b.status !== 'cancelled').map(b => gcode(b.user_id || b.group_name)));
  const okP = v => v === 'acceptable' || v === 'yes'; const acc = W.filter(w => okP(w.accept_750)).length, resp = W.filter(w => w.accept_750).length;
  const fresh = W.filter(w => w.interviewed_m2 === 'no').length, rated = F.filter(f => f.rating), avg = rated.length ? (rated.reduce((t, f) => t + f.rating, 0) / rated.length).toFixed(1) : '–';
  $('#wltiles').innerHTML = [['k', W.length, 'Waitlist signups'], ['', new Set(W.map(w => (w.hostel || '').toUpperCase().replace(/\s/g, '')).filter(Boolean)).size, 'Hostels reached'], ['', W.reduce((t, w) => t + (+w.group_size || 0), 0), 'People in those groups'], ['', W.filter(w => w.night).length, 'Picked a night'], ['', `${acc} of ${resp}`, 'Find PKR 750 acceptable'], ['', fresh, 'New contacts'], ['', F.length, 'Feedback responses'], ['', avg, 'Average rating (out of 5)'], ['', F.filter(f => f.book_again === 'yes').length, 'Would book again']]
    .map(([c, v, l]) => `<div class="tile ${c}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
  for (const id of [...SEL]) if (!W.some(w => String(w.id) === id)) SEL.delete(id); renderSel();
  const done = W.filter(w => w.notified_at).length; $('#msgCount').textContent = W.length ? `${done} of ${W.length} messaged` : '';
  $('#wllist').innerHTML = W.length ? `<div class="scroll"><table class="stack"><thead><tr><th class="sel"><input type="checkbox" id="selAll" aria-label="Select everyone shown"${wlView().length && wlView().every(w => SEL.has(String(w.id))) ? ' checked' : ''}></th><th>Joined</th><th>Name</th><th>Contact</th><th>Hostel</th><th class="n">Size</th><th>Reservation</th><th>Heard via</th><th>PKR 750?</th><th>PKR 500 / 1,000</th><th>Comments</th><th>Spoke to us before</th><th>Message</th></tr></thead><tbody>${wlView().map(w => `<tr><td class="sel"><input type="checkbox" data-sel="${esc(w.id)}" aria-label="Select ${esc(w.name)}"${SEL.has(String(w.id)) ? ' checked' : ''}></td><td>${esc(fmtDT(w.created_at))}</td><td><b>${esc(w.name)}</b>${w.group_name ? `<br><span class="note">${esc(w.group_name)}</span>` : ''}${w.games ? `<br><span class="note">Wants: ${esc(w.games)}</span>` : ''}</td><td>${esc(w.phone || '–')}</td><td>${esc(w.hostel || '–')}</td><td class="n">${esc(w.group_size || '–')}</td><td>${w.night ? esc(fmtD(w.night)) : esc(ANS[w.when_play] || '–')}${w.kit_id ? `<br><span class="note">${esc(kitName(w.kit_id))}</span>` : ''}</td><td>${esc(ANS[w.heard] || '–')}</td><td>${esc(ANS[w.accept_750] || '–')}</td><td>${esc(w.price_change || '–')}</td><td>${esc(w.comments || '–')}</td><td>${esc(ANS[w.interviewed_m2] || '–')}</td><td>${waBtn(w)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${KITTO}No signups yet. Share ${esc(location.origin)}/#waitlist in hostel groups.</div>`;
  $('#fblist').innerHTML = F.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Booking</th><th class="n">Rating</th><th>PKR 750?</th><th>PKR 500 / 1,000</th><th>Went well</th><th>Improve</th><th>Add or remove</th><th>Again?</th></tr></thead><tbody>${F.map(f => `<tr><td>${esc(fmtDT(f.created_at))}</td><td>${esc(f.booking_ref || '–')}</td><td class="n">${esc(f.rating || '–')}</td><td>${esc(ANS[f.accept_750] || '–')}</td><td>${esc(f.price_change || '–')}</td><td>${esc(f.went_well || '–')}</td><td>${esc(f.improve || '–')}</td><td>${esc(f.features || '–')}</td><td>${esc(ANS[f.book_again] || '–')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">No feedback yet. Share ${esc(location.origin)}/#feedback after each game night.</div>`;
}
$('#wldl').onclick = () => {
  const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['record', 'id', 'person_code', 'hostel', 'group_size', 'preferred_night', 'preferred_kit', 'heard_via', 'consent', 'when', 'accept_750', 'price_500_1000', 'interviewed_m2', 'rating', 'went_well', 'improve', 'features', 'comments', 'book_again', 'booking_code', 'created_at'],
    ...S.wl.map(w => ['waitlist', w.id, gcode(w.phone || w.name), w.hostel, w.group_size, w.night, w.kit_id ? kitName(w.kit_id) : '', w.heard, w.consent ? 'yes' : 'no', w.when_play, w.accept_750, w.price_change, w.interviewed_m2, '', '', '', '', w.comments, '', '', w.created_at]),
    ...S.fb.map(f => ['feedback', f.id, f.user_id ? gcode(f.user_id) : '', '', '', '', '', '', f.consent ? 'yes' : 'no', '', f.accept_750, f.price_change, '', f.rating, f.went_well, f.improve, f.features, '', f.book_again, f.booking_ref, f.created_at])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = 'campuskit-waitlist-feedback-' + ymd(new Date()) + '.csv'; document.body.append(a); a.click(); a.remove();
};

/* ---------- admin: message the waitlist ---------- */
const MSG_KEY = 'campuskit-wl-message';
const DEFAULT_MSG = "Hi {name}! CampusKit bookings are open. Pick your night and build your game night kit here: {link} (PKR 750 for the full kit, pay at pickup). See you at game night!";
$('#msgText').value = localStorage.getItem(MSG_KEY) || DEFAULT_MSG;
$('#msgLink').value = localStorage.getItem(MSG_KEY + '-link') || location.origin + '/#book';
$('#msgText').addEventListener('input', () => { localStorage.setItem(MSG_KEY, $('#msgText').value); renderWaitlist(); });
$('#msgLink').addEventListener('input', () => { localStorage.setItem(MSG_KEY + '-link', $('#msgLink').value.trim()); renderWaitlist(); });
$('#wlShow').onchange = () => renderWaitlist();
const waNum = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); if (d.startsWith('0')) d = '92' + d.slice(1); else if (d.length === 10 && d.startsWith('3')) d = '92' + d; return d.length >= 11 ? d : ''; };
const msgFor = w => $('#msgText').value.replaceAll('{name}', String(w.name || '').trim().split(/\s+/)[0] || 'there').replaceAll('{link}', $('#msgLink').value.trim());
const SEL = new Set(); let selQueue = null;
const wlView = () => S.wl.filter(w => $('#wlShow').value === 'all' || ($('#wlShow').value === 'done') === !!w.notified_at);
function waBtn(w) {
  const n = waNum(w.phone);
  const link = n ? `<a class="btn sm${w.notified_at ? ' alt' : ''}" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(msgFor(w))}" data-wa="${esc(w.id)}">${w.notified_at ? 'Send again' : 'WhatsApp'}</a>` : '<span class="note">No valid number</span>';
  return `<div class="row" style="gap:6px">${link}${w.notified_at ? `<button class="linkbtn" data-unsent="${esc(w.id)}" title="Mark as not messaged">Sent ${esc(ago(w.notified_at))} ✓</button>` : ''}</div>`;
}
async function markSent(id, on) { const w = S.wl.find(x => String(x.id) === String(id)); if (!w) return; w.notified_at = on ? new Date().toISOString() : null; renderWaitlist(); try { await api.markNotified(w.id, on); } catch (e) { toast('Could not save that they were messaged.'); report('markNotified: ' + e.message); } }
$('#wllist').addEventListener('click', e => { const a = e.target.closest('[data-wa]'); if (a) { if (!S.wl.find(x => String(x.id) === a.dataset.wa)?.notified_at) setTimeout(() => markSent(a.dataset.wa, true), 300); return; } const u = e.target.closest('[data-unsent]'); if (u) markSent(u.dataset.unsent, false); });
$('#msgNext').onclick = () => { const w = S.wl.slice().reverse().find(x => !x.notified_at && waNum(x.phone)); if (!w) { toast('Everyone with a number has been messaged.'); return; } open(`https://wa.me/${waNum(w.phone)}?text=${encodeURIComponent(msgFor(w))}`, '_blank', 'noopener'); markSent(w.id, true); };
$('#copyNums').onclick = () => { const nums = wlView().map(w => waNum(w.phone)).filter(Boolean).map(n => '+' + n); nums.length ? copy(nums.join('\n')) : toast('No numbers to copy.'); };
$('#copyMsg').onclick = () => copy($('#msgText').value.replaceAll('{name}', 'there').replaceAll('{link}', $('#msgLink').value.trim()));
$('#wlContacts').onclick = () => {
  const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['joined', 'name', 'whatsapp', 'whatsapp_link', 'hostel', 'group_name', 'group_size', 'preferred_night', 'preferred_kit', 'when', 'pkr_750', 'price_500_1000', 'games', 'comments', 'spoke_to_us_before', 'heard_via', 'messaged_at'],
    ...S.wl.map(w => [w.created_at, w.name, w.phone, waNum(w.phone) ? 'https://wa.me/' + waNum(w.phone) : '', w.hostel, w.group_name, w.group_size, w.night, w.kit_id ? kitName(w.kit_id) : '', ANS[w.when_play] || '', ANS[w.accept_750] || '', w.price_change, w.games, w.comments, ANS[w.interviewed_m2] || '', ANS[w.heard] || '', w.notified_at || ''])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = 'campuskit-waitlist-contacts-' + ymd(new Date()) + '.csv'; document.body.append(a); a.click(); a.remove();
};

function renderSel() {
  const n = SEL.size; $('#selbar').hidden = !n; if (!n) { selQueue = null; return; }
  $('#selN').textContent = `${n} selected`;
  $('#selNext').textContent = selQueue && selQueue.i < selQueue.ids.length ? `Next: ${S.wl.find(w => String(w.id) === selQueue.ids[selQueue.i])?.name || ''} (${selQueue.i + 1} of ${selQueue.ids.length})` : selQueue ? 'All selected people done' : `Send to selected (${n})`;
}
$('#wllist').addEventListener('change', e => {
  if (e.target.id === 'selAll') { for (const w of wlView()) e.target.checked ? SEL.add(String(w.id)) : SEL.delete(String(w.id)); selQueue = null; renderWaitlist(); return; }
  const c = e.target.closest('[data-sel]'); if (!c) return; c.checked ? SEL.add(c.dataset.sel) : SEL.delete(c.dataset.sel); selQueue = null; renderWaitlist();
});
$('#selNext').onclick = () => {
  if (!selQueue) { const ids = S.wl.filter(w => SEL.has(String(w.id)) && waNum(w.phone)).map(w => String(w.id)); const skip = SEL.size - ids.length; if (!ids.length) { toast('None of the selected people has a valid WhatsApp number.'); return; } selQueue = { ids, i: 0 }; if (skip) toast(`${skip} selected ${skip === 1 ? 'person has' : 'people have'} no valid number and will be skipped.`); }
  if (selQueue.i >= selQueue.ids.length) { SEL.clear(); selQueue = null; renderWaitlist(); toast('Everyone selected has been messaged.'); return; }
  const w = S.wl.find(x => String(x.id) === selQueue.ids[selQueue.i]); selQueue.i++;
  open(`https://wa.me/${waNum(w.phone)}?text=${encodeURIComponent(msgFor(w))}`, '_blank', 'noopener'); markSent(w.id, true);
};
$('#selCopy').onclick = () => { const pick = S.wl.filter(w => SEL.has(String(w.id))); const nums = pick.map(w => waNum(w.phone)).filter(Boolean).map(n => '+' + n); copy(`Message:\n${$('#msgText').value.replaceAll('{name}', 'there').replaceAll('{link}', $('#msgLink').value.trim())}\n\nNumbers (${nums.length}):\n${nums.join('\n')}`); };
$('#selMark').onclick = async () => { const pick = S.wl.filter(w => SEL.has(String(w.id)) && !w.notified_at); for (const w of pick) await markSent(w.id, true); toast(`${pick.length} marked as messaged.`); SEL.clear(); renderWaitlist(); };
$('#selClear').onclick = () => { SEL.clear(); renderWaitlist(); };

/* ---------- admin: logs and metrics ---------- */
function metrics() {
  const B = real(), A = realA(), live = B.filter(b => b.status !== 'cancelled'), ret = B.filter(b => b.status === 'returned'), coll = B.filter(b => b.status === 'out' || b.status === 'returned');
  const groups = {}; for (const b of live) { const g = gcode(b.user_id || b.group_name); groups[g] = (groups[g] || 0) + 1; }
  const vc = +S.settings.var_cost || 0, rev = coll.reduce((s, b) => s + (+b.price || 0), 0), pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';
  return [['k', pct(B.length, B.length + A.length), `Requests confirmed (${B.length} of ${B.length + A.length})`], ['', Object.keys(groups).length, 'Distinct customer groups'], ['', Object.values(groups).filter(n => n > 1).length, 'Groups who booked again'],
    ['', A.filter(a => a.code === 'clash').length, 'Double bookings blocked'], ['', B.filter(b => b.status === 'cancelled').length, 'Cancellations'], ['', pct(coll.length, B.filter(b => b.status !== 'cancelled' && ms(b.start_at) < Date.now()).length), 'Pickup rate (no-shows excluded)'],
    ['', pct(ret.filter(b => !b.late).length, ret.length), `On-time returns (${ret.length} returned)`], ['', pct(ret.filter(b => !(b.missing || []).length && b.condition !== 'damaged').length, ret.length), 'Kits returned complete'],
    ['', pkr(rev), `Revenue collected (${coll.length} rentals)`], ['', coll.length ? pkr(rev / coll.length) : '–', 'Average price per rental'], ['', coll.length ? pkr(rev / coll.length - vc) : '–', 'Contribution per rental'], ['', pkr(rev - vc * coll.length), 'Total contribution'],
    ['', live.length ? (live.reduce((s, b) => s + (ms(b.start_at) - ms(b.created_at)), 0) / live.length / H).toFixed(1) + ' h' : '–', 'Average booking lead time']];
}
function renderLogs() {
  $('#ltiles').innerHTML = metrics().map(([c, v, l]) => `<div class="tile ${c}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
  const B = real().sort((a, b) => ms(a.start_at) - ms(b.start_at)), A = realA().sort((a, b) => ms(a.at) - ms(b.at));
  $('#ltab tbody').innerHTML = B.length ? B.map(b => `<tr><td>${esc(b.ref)}</td><td>${esc(gcode(b.user_id || b.group_name))}</td><td>${esc(b.hostel)}</td><td>${esc(kitName(b.kit_id))}</td><td>${esc(fmtD(b.night))}, ${fmtT(b.start_at)}</td><td class="n">${((ms(b.start_at) - ms(b.created_at)) / H).toFixed(1)}&nbsp;h</td><td>${esc(b.status)}</td><td>${b.status === 'returned' ? (b.late ? 'late' : 'on time') + ', ' + ((b.missing || []).length ? esc(b.missing.length) + ' missing' : 'complete') + ', ' + esc(b.condition) : ''}</td><td class="n">${pkr(b.price)}</td></tr>`).join('') : `<tr><td colspan="9" class="note">No real bookings yet.</td></tr>`;
  $('#atab tbody').innerHTML = A.length ? A.map(a => `<tr><td>${esc(fmtDT(a.at))}</td><td>${esc(a.user_id ? gcode(a.user_id) : '–')}</td><td>${esc(kitName(a.kit_id))}</td><td>${esc(fmtD(a.night))}, ${a.start_at ? fmtT(a.start_at) : ''} for ${esc(a.hours)}h</td><td>${esc(REASONS[a.code] || a.code)}</td></tr>`).join('') : `<tr><td colspan="5" class="note">No rejected requests yet.</td></tr>`;
}
function csv() {
  const q = v => { const s = String(v ?? '').replace(/ /g, ' '); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const iso = v => v ? new Date(ms(v)).toISOString() : '';
  const head = ['record', 'booking_code', 'group_code', 'hostel', 'kit', 'night', 'start', 'end', 'hours', 'lead_time_h', 'status', 'reject_reason', 'price_pkr', 'deposit_pkr', 'picked_up', 'returned_on_time', 'returned_complete', 'condition', 'missing_items', 'deposit_kept_pkr', 'created_at', 'games'];
  const rows = real().map(b => ['booking', b.ref, gcode(b.user_id || b.group_name), b.hostel, kitName(b.kit_id), b.night, iso(b.start_at), iso(b.end_at), b.hours, ((ms(b.start_at) - ms(b.created_at)) / H).toFixed(2), b.status, '', b.price, b.deposit, b.picked_at || b.status === 'returned' ? 'yes' : 'no', b.status === 'returned' ? (b.late ? 'no' : 'yes') : '', b.status === 'returned' ? ((b.missing || []).length || b.condition === 'damaged' ? 'no' : 'yes') : '', b.condition || '', (b.missing || []).length, b.deduction || 0, iso(b.created_at), (b.items || []).map(gameName).join('; ')]);
  const rej = realA().map(a => ['rejected', '', a.user_id ? gcode(a.user_id) : '', '', kitName(a.kit_id), a.night, iso(a.start_at), '', a.hours, '', 'rejected', a.code, '', '', '', '', '', '', '', '', iso(a.at), '']);
  return [head, ...rows, ...rej].map(r => r.map(q).join(',')).join('\n');
}
$('#lcopy').onclick = () => copy(csv());
$('#ldl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' })); a.download = 'campuskit-booking-log-' + ymd(new Date()) + '.csv'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
/* ---------- admin: customers ---------- */
function renderCustomers() {
  const q = $('#cq').value.trim().toLowerCase();
  const list = S.customers.filter(c => !q || [c.full_name, c.email, c.group_name, c.hostel, c.phone].join(' ').toLowerCase().includes(q));
  $('#clist').innerHTML = list.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Customer</th><th>Group</th><th>Contact</th><th class="n">Bookings</th><th>Last booking</th><th>Role</th></tr></thead><tbody>${list.map(c => {
    const bs = S.all.filter(b => b.user_id === c.id && b.status !== 'cancelled').sort((a, b) => ms(b.created_at) - ms(a.created_at)); const self = c.id === S.user?.id;
    return `<tr><td><b>${esc(c.full_name || '–')}</b><br><span class="note">${esc(c.email)}</span></td><td>${esc(c.group_name || '–')}${c.hostel ? ', ' + esc(c.hostel) : ''}</td><td>${esc(c.phone || '–')}</td><td class="n">${bs.length}</td><td>${bs[0] ? esc(bs[0].ref) + '<br><span class="note">' + esc(fmtD(bs[0].night)) + '</span>' : '–'}</td>
     <td>${c.is_admin ? '<span class="tag confirmed">Admin</span>' : '<span class="tag">Customer</span>'} ${self ? '<span class="note">you</span>' : `<button class="btn alt sm" data-adm="${esc(c.id)}" data-flag="${c.is_admin ? '0' : '1'}">${armed === 'adm' + c.id ? 'Tap again' : c.is_admin ? 'Remove admin' : 'Make admin'}</button>`}</td></tr>`; }).join('')}</tbody></table></div>`
    : `<div class="empty">${KITTO}${S.customers.length ? 'No customers match.' : 'No customers yet.'}</div>`;
}
$('#cq').oninput = renderCustomers;
$('#clist').addEventListener('click', async e => {
  const t = e.target.closest('[data-adm]'); if (!t) return; const key = 'adm' + t.dataset.adm;
  if (armed !== key) { armed = key; renderCustomers(); setTimeout(() => { if (armed === key) { armed = null; renderCustomers(); } }, 3000); return; }
  armed = null; const r = await guard(api.setAdmin(t.dataset.adm, t.dataset.flag === '1'), 'Could not change the role.');
  toast(r?.ok ? (t.dataset.flag === '1' ? 'Admin access given.' : 'Admin access removed.') : 'Could not change the role.'); await refreshAll();
});

/* ---------- admin: monitoring ---------- */
const EV = { created: 'New booking', picked_up: 'Picked up', returned: 'Returned', cancelled: 'Cancelled', confirmed: 'Confirmed', kit_added: 'Kit added', kit_edited: 'Kit edited', kit_maintenance: 'Kit taken off the shelf', kit_available: 'Kit back on the shelf', kit_hidden: 'Kit hidden', kit_shown: 'Kit shown', admin_added: 'Admin added', admin_removed: 'Admin removed', game_added: 'Game added to the shelf', game_edited: 'Game edited', game_hidden: 'Game hidden', game_shown: 'Game shown' };
const ago = v => { const m = Math.round((Date.now() - ms(v)) / 6e4); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : fmtDT(v); };
function renderMonitor() {
  const h = S.health || {}, now = Date.now(), errs24 = S.errors.filter(e => ms(e.at) > now - 24 * H).length;
  const lastOrder = S.all.reduce((m, b) => Math.max(m, ms(b.created_at) || 0), 0);
  const rt = api.realtime === 'connected';
  $('#mtiles').innerHTML = [[h.ok ? 'k' : 'c', h.ok ? 'Online' : 'Offline', 'Database' + (h.ms != null ? ` (${h.ms} ms)` : '')], [rt ? '' : 'c', rt ? 'Live' : 'Reconnecting', 'Real-time updates'], ['', h.at ? ago(h.at) : '–', 'Last checked'], ['', lastOrder ? ago(lastOrder) : '–', 'Last order'], [errs24 ? 'c' : '', errs24, 'Errors in the last 24 hours'], ['', S.customers.length, 'Accounts']]
    .map(([c, v, l]) => `<div class="tile ${c}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
  $('#feed').innerHTML = S.events.length ? `<div class="feed">${S.events.slice(0, 60).map(e => { const d = e.detail || {}; const who = e.actor ? S.customers.find(c => c.id === e.actor) : null;
    const what = e.ref ? `${esc(e.ref)} · ${esc(kitName(e.kit_id))}${d.group ? ' · ' + esc(d.group) : ''}${d.start_at ? ' · ' + esc(fmtD(d.night)) + ' ' + fmtT(d.start_at) : ''}${e.type === 'returned' ? ` · ${d.late ? 'late' : 'on time'}${d.missing ? ', ' + esc(d.missing) + ' missing' : ''}` : ''}${e.type === 'cancelled' && d.by_customer ? ' · by the customer' : ''}` : e.kit_id ? esc(d.name || kitName(e.kit_id)) + (d.price != null ? ' · ' + pkr(d.price) : '') : '';
    return `<div class="ev ${esc(e.type)}"><i></i><div><b>${esc(EV[e.type] || e.type)}</b> <small>${esc(ago(e.at))}${who ? ' · ' + esc(who.full_name || who.email) : ''}</small><br><small>${what}</small></div></div>`; }).join('')}</div>` : `<div class="empty">No activity yet.</div>`;
  $('#errs').innerHTML = S.errors.length ? `<div class="feed">${S.errors.slice(0, 30).map(e => `<div class="ev cancelled"><i></i><div><b>${esc(e.message)}</b><br><small>${esc(ago(e.at))} · ${esc(e.page || '')}</small></div></div>`).join('')}</div>` : `<div class="empty">No errors. All good.</div>`;
}

/* ---------- admin: settings ---------- */
const hourOpts = sel => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? ' selected' : ''}>${hourName(h)}</option>`).join('');
function renderSettings() {
  if (document.activeElement?.closest('#sf')) return;
  $('#sOpen').innerHTML = hourOpts(+S.settings.open_hour); $('#sClose').innerHTML = hourOpts(+S.settings.close_hour);
  $('#sMax').value = S.settings.max_hours ?? 6; $('#sVc').value = S.settings.var_cost ?? 175;
}
$('#sf').addEventListener('submit', async e => {
  e.preventDefault(); const v = { open_hour: +$('#sOpen').value, close_hour: +$('#sClose').value, max_hours: Math.min(12, Math.max(1, Math.round(+$('#sMax').value || 6))), var_cost: Math.max(0, Math.round(+$('#sVc').value || 0)) };
  if (v.open_hour === v.close_hour) { toast('Opening and closing time cannot be the same.'); return; }
  await guard(api.saveSettings(v), 'Could not save settings.'); S.settings = { ...S.settings, ...v }; setRules(S.settings); renderRules(); $('#sf').querySelector('button').blur(); toast('Settings saved.'); render();
});

/* ---------- admin: verification tests ---------- */
let ran = false, TR = [];
function runTests() {
  ran = true; const DR = DEFAULT_RULES, TN = '2026-12-10', ns = nightStart(TN, DR), now = ns - 24 * H;
  const kits = [{ id: 'K1', name: 'Test Kit 1', price: 500, deposit: 1000, status: 'available' }, { id: 'K2', name: 'Test Kit 2', price: 500, deposit: 1000, status: 'available' }, { id: 'K3', name: 'Test Kit 3', price: 500, deposit: 1000, status: 'maintenance' }];
  const bk = []; const R = (kit_id, t, h, night = TN) => ({ kit_id, night, start: toStart(night, t, DR), hours: h, group: 'Test group' });
  const book = r => { const c = check(r, kits, bk, now, DR); if (c.ok) { const b = { id: uid(), ref: newRef(), kit_id: r.kit_id, start_at: new Date(r.start).toISOString(), end_at: new Date(c.end).toISOString(), status: 'confirmed', deposit: c.kit.deposit }; bk.push(b); return [c, b]; } return [c, null]; };
  const T = []; const add = (id, name, input, expect, fn) => { let actual, pass; try { [actual, pass] = fn(); } catch (x) { actual = 'Error: ' + x.message; pass = false; } T.push({ id, name, input, expect, actual, pass }); };
  let first;
  add('TC-01', 'Successful booking', 'Kit 1, 10 Dec, 7 pm, 3 hours, kit free', 'Confirmed with a CK code', () => { const [c, b] = book(R('K1', '19:00', 3)); first = b; return [c.ok ? `Confirmed ${b.ref}, ends ${fmtT(b.end_at)}` : 'Rejected: ' + c.reason, c.ok && /^CK-/.test(b.ref) && ms(b.end_at) - ms(b.start_at) === 3 * H]; });
  add('TC-02', 'Double booking', 'Kit 1, 10 Dec, 8 pm, 2 hours (overlaps TC-01)', 'Rejected as a clash with TC-01', () => { const [c] = book(R('K1', '20:00', 2)); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.reason, !c.ok && c.code === 'clash' && c.clash === first]; });
  add('TC-03', 'Too little handover time', 'Kit 1, 10:15 pm (15 min after TC-01 ends)', 'Rejected, 30 min needed', () => { const [c] = book(R('K1', '22:15', 2)); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'clash']; });
  add('TC-04', 'Back-to-back at the 30-minute edge', 'Kit 1, 10:30 pm, 2 hours', 'Confirmed', () => { const [c, b] = book(R('K1', '22:30', 2)); return [c.ok ? 'Confirmed ' + b.ref : 'Rejected: ' + c.code, c.ok]; });
  add('TC-05', 'Same time, different kit', 'Kit 2, 10 Dec, 7 pm, 3 hours', 'Confirmed', () => { const [c, b] = book(R('K2', '19:00', 3)); return [c.ok ? 'Confirmed ' + b.ref : 'Rejected: ' + c.code, c.ok]; });
  add('TC-06', 'Kit being checked', 'Kit 3, 10 Dec, 7 pm', 'Rejected, not bookable', () => { const [c] = book(R('K3', '19:00', 2)); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'maintenance']; });
  add('TC-07', 'Start time in the past', 'Kit 2, 8 Dec, 7 pm', 'Rejected as past', () => { const [c] = book(R('K2', '19:00', 2, '2026-12-08')); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'past']; });
  add('TC-08', 'Outside opening hours', 'Kit 2, 3 am start, 2 hours (ends 5 am)', 'Rejected, kits back by 4 am', () => { const [c] = book(R('K2', '03:00', 2)); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'hours']; });
  add('TC-09', 'Return with a missing item (pilot: no deposit)', 'TC-01 kit back 5 min after end, 1 item missing, deposit PKR 0', 'On time, PKR 0 kept, kit off the shelf for checking', () => { const o = returnOutcome({ ...first, deposit: 0 }, { missing: ['Jenga set'], condition: 'good', at: ms(first.end_at) + 5 * 6e4 }); return [`${o.late ? 'Late' : 'On time'}, PKR ${o.deduction} kept, kit ${o.kitStatus}`, !o.late && o.deduction === 0 && o.kitStatus === 'maintenance']; });
  add('TC-10', 'Late but complete return', 'TC-01 kit back 40 min late, complete', 'Late, nothing kept, kit available', () => { const o = returnOutcome(first, { missing: [], condition: 'good', at: ms(first.end_at) + 40 * 6e4 }); return [`${o.late ? 'Late' : 'On time'}, PKR ${o.deduction} kept, kit ${o.kitStatus}`, o.late && o.deduction === 0 && o.kitStatus === 'available']; });
  add('TC-11', 'Cancelling frees the slot', 'Cancel TC-01, then book Kit 1 at 8 pm', 'Confirmed', () => { first.status = 'cancelled'; const [c] = book(R('K1', '20:00', 1)); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, c.ok]; });
  add('TC-12', 'Hidden kit', 'A kit hidden from the menu, 10 Dec, 7 pm', 'Rejected, not on the menu', () => { kits.push({ id: 'K4', name: 'Hidden', price: 500, deposit: 0, status: 'available', active: false }); const [c] = book(R('K4', '19:00', 2)); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'no_kit']; });
  add('TC-13', 'Longest-booking setting', 'Max set to 3 hours, request 4 hours', 'Rejected as outside booking hours', () => { const c = check(R('K2', '15:00', 4), kits, bk, now, { ...DR, max: 3 }); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'hours']; });
  const GK = [{ id: 'BYO', name: 'Build your own', price: 50, deposit: 0, status: 'available', custom: true }], GG = [{ id: 'ga', name: 'Game A', price: 100, stock: 1 }, { id: 'gb', name: 'Game B', price: 200, stock: 2 }];
  const gb = [{ game_id: 'ga', start_at: new Date(toStart(TN, '19:00', DR)).toISOString(), end_at: new Date(toStart(TN, '21:00', DR)).toISOString() }];
  add('TC-14', 'Build your own kit', 'Box with Game B, 10 Dec, 7 pm', 'Confirmed at base fee + game price (PKR 250)', () => { const c = check({ ...R('BYO', '19:00', 2), items: ['gb'] }, GK, [], now, DR, GG, gb); return [c.ok ? 'Confirmed, ' + pkr(c.price) : 'Rejected: ' + c.code, c.ok && c.price === 250]; });
  add('TC-15', 'Last copy already out', 'Box with Game A (1 copy, booked 7 to 9 pm), 8 pm', 'Rejected, Game A is out', () => { const c = check({ ...R('BYO', '20:00', 2), items: ['ga', 'gb'] }, GK, [], now, DR, GG, gb); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.reason, !c.ok && c.code === 'game_busy' && c.game === 'Game A']; });
  add('TC-16', 'Empty box', 'Build your own with no games', 'Rejected, add a game', () => { const c = check({ ...R('BYO', '19:00', 2), items: [] }, GK, [], now, DR, GG, gb); return [c.ok ? 'Confirmed' : 'Rejected: ' + c.code, !c.ok && c.code === 'no_items']; });
  TR = T; const p = T.filter(t => t.pass).length;
  $('#tsum').innerHTML = `<span class="tag ${p === T.length ? 'pass' : 'fail'}" style="font-size:16px;padding:4px 12px">${p} of ${T.length} passed</span><span class="note">Run ${esc(fmtDT(Date.now()))}</span>`;
  $('#ttab tbody').innerHTML = T.map(t => `<tr><td><b>${t.id}</b></td><td>${esc(t.name)}</td><td>${esc(t.input)}</td><td>${esc(t.expect)}</td><td>${esc(t.actual)}</td><td><span class="tag ${t.pass ? 'pass' : 'fail'}">${t.pass ? 'Pass' : 'Fail'}</span></td></tr>`).join('');
}
$('#trun').onclick = runTests;
$('#tcopy').onclick = () => copy(['ID\tScenario\tInput\tExpected\tActual\tResult', ...TR.map(t => [t.id, t.name, t.input, t.expect, t.actual, t.pass ? 'Pass' : 'Fail'].join('\t'))].join('\n').replace(/ /g, ' '));

/* ---------- start ---------- */
async function refreshAll() { await Promise.all([loadKits(), loadBusy(), loadMine(), loadAdmin()]).catch(() => { }); render(); }
setInterval(() => { if (!document.hidden && isAdmin() && location.hash === '#monitor') loadAdmin().then(renderMonitor).catch(() => { }); }, 15000);
$('#refresh').onclick = refreshAll;
let liveT = null;
function onLive(table, type, row) {
  if (table === 'status') { if (isAdmin()) renderMonitor(); return; }
  if (table === 'events') { if (isAdmin() && row) { S.events.unshift(row); renderMonitor(); } return; }
  if (table === 'waitlist' || table === 'feedback') { if (isAdmin()) { if (type === 'INSERT' && table === 'waitlist' && row?.name) toast(`New waitlist signup: ${row.name}${row.hostel ? ', ' + row.hostel : ''}`); loadAdmin().then(renderWaitlist).catch(() => { }); } loadCount(); return; }
  if (table === 'games') { loadKits().then(render).catch(() => { }); return; }
  if (table === 'bookings' && type === 'INSERT' && isAdmin() && row?.ref) toast(`New order ${row.ref}: ${row.group_name || 'a group'}, ${fmtD(row.night)}`);
  clearTimeout(liveT); liveT = setTimeout(() => { if (!$('#rp').innerHTML && !document.activeElement?.closest('#kf')) refreshAll(); else loadBusy().then(renderBoard).catch(() => { }); }, 400);
}
setInterval(() => { if (!document.hidden && !$('#v-book').hidden) loadBusy().then(() => { renderLive(); renderBoard(); }).catch(() => { }); }, 20000);
setInterval(() => { if (!document.hidden && isAdmin() && !$('#v-admin').hidden && !$('#rp').innerHTML && !document.activeElement?.closest('form')) refreshAll(); }, 30000);
$('#demo').hidden = api.live; $('#demoHint').hidden = api.live;
$('#fd').value = nightOf(Date.now());
renderRules();
route();
(async () => {
  await loadSettings().catch(() => { }); $('#fd').value = nightOf(Date.now());
  await Promise.all([loadKits(), loadBusy()]).catch(() => { }); S.loaded = true; loadCount();
  api.onAuth(u => { if ((u?.id || null) !== (S.user?.id || null)) setUser(u); });
  api.subscribe(onLive);
  await setUser(await api.session());
})();
}
