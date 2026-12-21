// Contesto di richiesta: database D1, sessione su D1 con cookie, CSRF, flash, risposte, impostazioni, audit.
import { now, plusMinutes, randomHex, ts } from './util.js';

export const DEFAULT_SETTINGS = {
  iban: '',
  intestatario: 'Studio Spadari 21 – Società tra Avvocati a r.l.',
  banca: '',
  bic: '',
  finestra_cauzione_min: '40',
  causale_prefisso: 'CAUZIONE',
  email_notifiche: 'aste@studiospadari21.it',
  notifica_superamento: '1',
  regolamento: "1. La partecipazione è riservata ai clienti abilitati dallo Studio per il singolo lotto.\n2. Per partecipare è richiesto il versamento della cauzione indicata nella scheda del lotto, mediante bonifico all'IBAN mostrato, entro la finestra di pagamento.\n3. L'abilitazione alla gara avviene dopo la verifica della contabile da parte dello Studio.\n4. La prima offerta non può essere inferiore all'offerta minima; ogni rilancio non può essere inferiore al rilancio minimo.\n5. Le offerte sono vincolanti e irrevocabili.\n6. Un'offerta presentata negli ultimi minuti proroga la chiusura secondo quanto indicato nella scheda del lotto.\n7. Ai non aggiudicatari la cauzione è restituita sull'IBAN indicato nel profilo.",
};

const SESSION_COOKIE = 'sp21s';
const SESSION_IDLE_MIN = 60;

export class Ctx {
  constructor(req, env, exec) {
    this.req = req;
    this.env = env;
    this.exec = exec;
    this.url = new URL(req.url);
    this.ip = req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For') || '';
    this.ua = (req.headers.get('User-Agent') || '').slice(0, 255);
    this.cookies = [];
    this.session = null;
    this.sessionDirty = false;
    this.user = null;
    this._settings = null;
    this._form = null;
  }

  // ------------------------------------------------------------ database
  get db() { return this.env.DB; }
  async all(sql, ...p) { return (await this.db.prepare(sql).bind(...p).all()).results; }
  async first(sql, ...p) { return (await this.db.prepare(sql).bind(...p).first()) || null; }
  async val(sql, ...p) { const r = await this.db.prepare(sql).bind(...p).first(); return r ? Object.values(r)[0] : null; }
  async run(sql, ...p) { return this.db.prepare(sql).bind(...p).run(); }
  stmt(sql, ...p) { return this.db.prepare(sql).bind(...p); }
  async insert(table, data) {
    const cols = Object.keys(data);
    const r = await this.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((k) => data[k] ?? null));
    return r.meta.last_row_id;
  }
  async update(table, data, where, ...wp) {
    const cols = Object.keys(data);
    const r = await this.run(`UPDATE ${table} SET ${cols.map((c) => c + ' = ?').join(', ')} WHERE ${where}`, ...cols.map((k) => data[k] ?? null), ...wp);
    return r.meta.changes;
  }

  // ------------------------------------------------------------ query / form
  q(k, d = '') { return (this.url.searchParams.get(k) ?? d).trim(); }
  async form() {
    if (this._form) return this._form;
    const ct = this.req.headers.get('Content-Type') || '';
    this._form = ct.includes('multipart/form-data') || ct.includes('application/x-www-form-urlencoded') ? await this.req.formData() : new FormData();
    return this._form;
  }
  async p(k, d = '') { const v = (await this.form()).get(k); return typeof v === 'string' ? v.replace(/\0/g, '').trim() : d; }
  async pAll(k) { return (await this.form()).getAll(k).filter((v) => typeof v === 'string'); }
  async files(k) { return (await this.form()).getAll(k).filter((f) => f && typeof f === 'object' && 'arrayBuffer' in f && f.size > 0); }
  get isPost() { return this.req.method === 'POST'; }
  get wantsJson() { return (this.req.headers.get('Accept') || '').includes('application/json'); }

  // ------------------------------------------------------------ impostazioni
  async settings() {
    if (!this._settings) {
      this._settings = { ...DEFAULT_SETTINGS };
      for (const r of await this.all('SELECT chiave, valore FROM impostazioni')) this._settings[r.chiave] = r.valore;
    }
    return this._settings;
  }
  async setting(k) { return (await this.settings())[k] ?? ''; }
  async saveSetting(k, v) {
    await this.run('INSERT INTO impostazioni (chiave, valore) VALUES (?, ?) ON CONFLICT(chiave) DO UPDATE SET valore = excluded.valore', k, v);
    this._settings = null;
  }

  // ------------------------------------------------------------ sessione
  cookie(name) {
    const m = (this.req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? decodeURIComponent(m[1]) : null;
  }
  setCookie(name, value, maxAge) {
    this.cookies.push(`${name}=${encodeURIComponent(value)}; Path=/aste; HttpOnly; SameSite=Lax${this.url.protocol === 'https:' ? '; Secure' : ''}${maxAge !== undefined ? '; Max-Age=' + maxAge : ''}`);
  }
  async loadSession() {
    const id = this.cookie(SESSION_COOKIE);
    if (!id || !/^[a-f0-9]{64}$/.test(id)) return;
    const s = await this.first('SELECT * FROM sessioni WHERE id = ?', id);
    if (!s) return;
    if (ts(s.scade_il) < Date.now()) {
      await this.run('DELETE FROM sessioni WHERE id = ?', id);
      if (s.utente_id) { this.session = await this.newSession(); this.flash('info', 'Sessione scaduta per inattività: accedi di nuovo.'); }
      return;
    }
    this.session = { ...s, dati: JSON.parse(s.dati || '{}') };
    // scorrimento della scadenza (al più una scrittura al minuto)
    if (ts(s.scade_il) - Date.now() < (SESSION_IDLE_MIN - 1) * 60000) this.sessionDirty = true;
    if (s.utente_id) {
      const u = await this.first('SELECT * FROM utenti WHERE id = ?', s.utente_id);
      if (u && u.stato === 'attivo' && u.password_hash.slice(-16) === s.pwv) this.user = u;
      else { this.session.utente_id = null; this.sessionDirty = true; }
    }
  }
  async newSession() {
    const s = { id: randomHex(32), utente_id: null, pwv: null, csrf: randomHex(32), dati: {}, creato_il: now(), scade_il: plusMinutes(SESSION_IDLE_MIN), _new: true };
    this.session = s;
    this.sessionDirty = true;
    this.setCookie(SESSION_COOKIE, s.id);
    return s;
  }
  async ensureSession() { return this.session || this.newSession(); }
  async regenerate(user) {
    if (this.session && !this.session._new) await this.run('DELETE FROM sessioni WHERE id = ?', this.session.id);
    const dati = this.session?.dati || {};
    await this.newSession();
    this.session.dati = dati;
    if (user) { this.session.utente_id = user.id; this.session.pwv = user.password_hash.slice(-16); this.user = user; }
  }
  async destroySession() {
    if (this.session) await this.run('DELETE FROM sessioni WHERE id = ?', this.session.id);
    this.session = null; this.user = null;
    this.setCookie(SESSION_COOKIE, '', 0);
  }
  sget(k) { return this.session?.dati?.[k]; }
  sset(k, v) { if (!this.session) return; if (v === undefined) delete this.session.dati[k]; else this.session.dati[k] = v; this.sessionDirty = true; }
  async saveSession() {
    const s = this.session;
    if (!s || !this.sessionDirty) return;
    s.scade_il = plusMinutes(SESSION_IDLE_MIN);
    await this.run(`INSERT INTO sessioni (id, utente_id, pwv, csrf, dati, creato_il, scade_il) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET utente_id = excluded.utente_id, pwv = excluded.pwv, dati = excluded.dati, scade_il = excluded.scade_il`,
      s.id, s.utente_id, s.pwv, s.csrf, JSON.stringify(s.dati), s.creato_il, s.scade_il);
  }

  // ------------------------------------------------------------ CSRF e flash
  get csrf() { return this.session?.csrf || ''; }
  csrfField() { return `<input type="hidden" name="_csrf" value="${this.csrf}">`; }
  async csrfOk() {
    const t = (await this.p('_csrf')) || this.req.headers.get('X-CSRF-Token') || '';
    return !!this.session && t.length === 64 && t === this.session.csrf;
  }
  flash(type, msg) { if (!this.session) return; (this.session.dati.flash ||= []).push([type, msg]); this.sessionDirty = true; }
  takeFlashes() { const f = this.session?.dati?.flash || []; if (f.length) { delete this.session.dati.flash; this.sessionDirty = true; } return f; }

  // ------------------------------------------------------------ risposte
  headers(extra = {}) {
    const h = new Headers({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store, private', ...extra,
    });
    for (const c of this.cookies) h.append('Set-Cookie', c);
    return h;
  }
  html(body, status = 200) {
    return new Response(body, { status, headers: this.headers({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.bunny.net; font-src https://fonts.bunny.net; img-src 'self' data: blob:; script-src 'self'; form-action 'self'; frame-src 'self' https://maps.google.com https://www.google.com; frame-ancestors 'self'; base-uri 'self'",
    }) });
  }
  redirect(loc, status = 303) {
    // upload con ridimensionamento immagini (fetch): il browser deve navigare lui, così messaggi e dati del modulo non vanno persi
    if (this.req.headers.get('X-Upload-Fetch') === '1') return this.json({ redirect: loc });
    return new Response(null, { status, headers: this.headers({ Location: loc }) });
  }
  json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: this.headers({ 'Content-Type': 'application/json; charset=utf-8' }) }); }
  text(t, status = 200) { return new Response(t, { status, headers: this.headers({ 'Content-Type': 'text/plain; charset=utf-8' }) }); }

  // ------------------------------------------------------------ audit
  async audit(azione, oggetto = '', id = null, dettaglio = null) {
    try {
      await this.insert('log_attivita', { utente_id: this.user?.id ?? null, azione, oggetto, oggetto_id: id, dettaglio: dettaglio && typeof dettaglio === 'object' ? JSON.stringify(dettaglio) : dettaglio, ip: this.ip, creato_il: now() });
    } catch (err) { console.error('audit', err); }
  }

  /** URL assoluto per le email: BASE_URL se impostato, altrimenti il dominio da cui si sta usando il sito. */
  absUrl(path) {
    const origin = this.env.BASE_URL || (this.url.hostname === 'cron.local' ? this._settings?.origine : this.url.origin) || '';
    return origin.replace(/\/$/, '') + path;
  }
}

export const isStaff = (u) => !!u && (u.ruolo === 'admin' || u.ruolo === 'operatore');
export const isAdmin = (u) => !!u && u.ruolo === 'admin';
export const displayName = (u) => (u.tipo === 'giuridica' && u.ragione_sociale ? u.ragione_sociale : `${u.nome || ''} ${u.cognome || ''}`.trim() || u.username);
