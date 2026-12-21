// Utilità comuni: escape HTML, denaro (centesimi), date (UTC ↔ Europe/Rome), validazioni.

export const TZ = 'Europe/Rome';

export function e(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function nl2p(txt) {
  return String(txt || '').replace(/\r/g, '').trim().split(/\n\s*\n/).filter(Boolean)
    .map((p) => '<p>' + e(p).replace(/\n/g, '<br>') + '</p>').join('');
}

// ---------------------------------------------------------------- denaro
export function parseMoney(v) {
  let s = String(v ?? '').replace(/[€\s\u00a0]/g, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s) || s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [i, d = '0'] = s.split('.');
  return Number(i) * 100 + Number((d + '0').slice(0, 2));
}
const euroFmt = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
export function money(c, symbol = true) {
  if (c === null || c === undefined) return '—';
  const s = euroFmt.format(Number(c) / 100);
  return symbol ? '€ ' + s : s;
}
export const moneyInput = (c) => (c === null || c === undefined ? '' : euroFmt.format(Number(c) / 100));

// ---------------------------------------------------------------- date
const pad = (n) => String(n).padStart(2, '0');
export function toSql(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
export const now = () => toSql(new Date());
export const plusMinutes = (min, from) => toSql(new Date((from ? ts(from) : Date.now()) + min * 60000));
/** 'YYYY-MM-DD HH:MM:SS' UTC → epoch ms */
export function ts(s) { return s ? Date.parse(String(s).replace(' ', 'T') + 'Z') : 0; }

const romeParts = (ms) => {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
};
export function fmtDt(s, sec = false) {
  if (!s) return '—';
  const p = romeParts(ts(s));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}${sec ? ':' + p.second : ''}`;
}
export function fmtD(s) {
  if (!s) return '—';
  const [y, m, d] = String(s).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}
export function fmtTime(s) { const p = romeParts(ts(s)); return `${p.hour}:${p.minute}:${p.second}`; }
/** valore per <input type=datetime-local> nell'ora di Roma */
export function dtLocal(s) {
  if (!s) return '';
  const p = romeParts(ts(s));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** '2026-12-31T10:00' (ora di Roma) → stringa UTC */
export function parseDtLocal(v) {
  const m = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const p = romeParts(guess);
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    guess = wall - (asUtc - guess);
  }
  return toSql(new Date(guess));
}
export function todayRome() { const p = romeParts(Date.now()); return `${p.year}-${p.month}-${p.day}`; }

// ---------------------------------------------------------------- validazioni
export const normIban = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();
export const fmtIban = (s) => normIban(s).replace(/(.{4})/g, '$1 ').trim();
export function validIban(s) {
  const iban = normIban(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith('IT') && iban.length !== 27) return false;
  const r = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let mod = 0;
  for (const ch of r) mod = (mod * 10 + Number(ch)) % 97;
  return mod === 1;
}
export function validCf(cf) {
  cf = String(cf || '').toUpperCase().trim();
  if (/^\d{11}$/.test(cf)) return true;
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(cf)) return false;
  const odd = { 0: 1, 1: 0, 2: 5, 3: 7, 4: 9, 5: 13, 6: 15, 7: 17, 8: 19, 9: 21, A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23 };
  let s = 0;
  for (let i = 0; i < 15; i++) {
    const c = cf[i];
    s += i % 2 === 0 ? odd[c] : (/\d/.test(c) ? Number(c) : c.charCodeAt(0) - 65);
  }
  return String.fromCharCode(65 + (s % 26)) === cf[15];
}
export function validPiva(p) {
  if (!/^\d{11}$/.test(p)) return false;
  let s = 0;
  for (let i = 0; i < 10; i++) { let n = Number(p[i]); if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } s += n; }
  return (10 - (s % 10)) % 10 === Number(p[10]);
}
export const validEmail = (s) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(s || ''));

// ---------------------------------------------------------------- vari
export function randomHex(bytes = 16) {
  const a = new Uint8Array(bytes); crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function randomInt(min, max) {
  const a = new Uint32Array(1); crypto.getRandomValues(a);
  return min + (a[0] % (max - min + 1));
}
export function humanSize(b) {
  return b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
}
export function slugAscii(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}
