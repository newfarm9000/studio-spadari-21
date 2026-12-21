// Password (PBKDF2-SHA256 via WebCrypto), login con protezione brute-force, generatori credenziali.
import { now, plusMinutes, ts, randomInt, slugAscii } from './util.js';
import { isStaff } from './core.js';

const ITER = 100000; // massimo supportato da Workers
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(password, salt, ITER))}`;
}
export async function verifyPassword(password, stored) {
  const [alg, iter, salt, hash] = String(stored || '').split('$');
  if (alg !== 'pbkdf2' || !hash) return false;
  const got = new Uint8Array(await derive(password, unb64(salt), Number(iter)));
  const exp = unb64(hash);
  if (got.length !== exp.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ exp[i];
  return diff === 0;
}

export function passwordProblem(p) {
  if (String(p).length < 10) return 'La password deve contenere almeno 10 caratteri.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'La password deve contenere lettere e numeri.';
  return null;
}

const MAX_ATTEMPTS = 5, LOCK_MIN = 15;

export async function attemptLogin(c, ident, password) {
  ident = String(ident || '').trim();
  if (!ident || !password) return { ok: false, error: 'Inserisci nome utente e password.' };
  const since = plusMinutes(-LOCK_MIN);
  const byIp = await c.val('SELECT COUNT(*) AS n FROM tentativi_accesso WHERE chiave = ? AND creato_il > ?', 'ip:' + c.ip, since);
  const byId = await c.val('SELECT COUNT(*) AS n FROM tentativi_accesso WHERE chiave = ? AND creato_il > ?', 'id:' + ident.toLowerCase(), since);
  if (byIp >= MAX_ATTEMPTS * 4 || byId >= MAX_ATTEMPTS) return { ok: false, error: `Troppi tentativi. Riprova tra ${LOCK_MIN} minuti.` };

  const u = await c.first('SELECT * FROM utenti WHERE username = ? OR email = ?', ident.toLowerCase(), ident.toLowerCase());
  if (u && u.bloccato_fino && ts(u.bloccato_fino) > Date.now()) return { ok: false, error: 'Account temporaneamente bloccato per troppi tentativi. Riprova più tardi.' };
  if (!u || !(await verifyPassword(password, u.password_hash))) {
    await c.db.batch([
      c.stmt('INSERT INTO tentativi_accesso (chiave, creato_il) VALUES (?, ?)', 'ip:' + c.ip, now()),
      c.stmt('INSERT INTO tentativi_accesso (chiave, creato_il) VALUES (?, ?)', 'id:' + ident.toLowerCase(), now()),
    ]);
    if (u) {
      const f = u.login_falliti + 1;
      const lock = f >= MAX_ATTEMPTS ? plusMinutes(LOCK_MIN) : null;
      await c.update('utenti', { login_falliti: lock ? 0 : f, bloccato_fino: lock }, 'id = ?', u.id);
    }
    return { ok: false, error: 'Credenziali non corrette.' };
  }
  if (u.stato !== 'attivo') return { ok: false, error: 'Account sospeso. Contatta lo Studio.' };
  await c.regenerate(u);
  await c.update('utenti', { ultimo_accesso: now(), login_falliti: 0, bloccato_fino: null }, 'id = ?', u.id);
  await c.audit('login', 'utente', u.id);
  return { ok: true, user: u };
}

export async function setPassword(c, uid, plain, mustChange) {
  const h = await hashPassword(plain);
  await c.update('utenti', { password_hash: h, deve_cambiare_password: mustChange ? 1 : 0, aggiornato_il: now() }, 'id = ?', uid);
  // invalida le altre sessioni dell'utente
  await c.run('DELETE FROM sessioni WHERE utente_id = ? AND id <> ?', uid, c.session?.id || '');
  if (c.session && c.session.utente_id === uid) { c.session.pwv = h.slice(-16); c.sessionDirty = true; }
  return h;
}

export function generatePassword(len = 12) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%*?-'];
  const all = sets.join('');
  const p = sets.map((s) => s[randomInt(0, s.length - 1)]);
  while (p.length < len) p.push(all[randomInt(0, all.length - 1)]);
  for (let i = p.length - 1; i > 0; i--) { const j = randomInt(0, i); [p[i], p[j]] = [p[j], p[i]]; }
  return p.join('');
}

export async function generateUsername(c, nome, cognome, ragione = '') {
  let base = ragione ? slugAscii(ragione).slice(0, 14) : slugAscii(nome).slice(0, 1) + slugAscii(cognome).slice(0, 13);
  if (base.length < 3) base = 'cliente';
  for (let i = 0; i < 50; i++) {
    const u = base + randomInt(100, 9999);
    if (!(await c.val('SELECT COUNT(*) AS n FROM utenti WHERE username = ?', u))) return u;
  }
  return base + Date.now().toString(36);
}

// ------------------------------------------------------------ guardie (restituiscono una Response se bloccano)
export function needLogin(c) {
  if (!c.user) {
    const back = c.url.pathname + c.url.search;
    c.ensureSession(); c.sset('after_login', back);
    const m = c.url.pathname === '/aste/lotto' && c.url.searchParams.get('id');
    return c.redirect('/aste/accedi' + (m ? '?asta=' + Number(m) : ''));
  }
  if (c.user.deve_cambiare_password && !['/aste/cambia-password', '/aste/esci'].includes(c.url.pathname)) {
    return c.redirect('/aste/cambia-password');
  }
  return null;
}
export function needStaff(c) {
  const r = needLogin(c); if (r) return r;
  if (!isStaff(c.user)) return c.text('Accesso non consentito.', 403);
  return null;
}
export function needAdmin(c) {
  const r = needLogin(c); if (r) return r;
  if (c.user.ruolo !== 'admin') return c.text('Operazione riservata agli amministratori.', 403);
  return null;
}
