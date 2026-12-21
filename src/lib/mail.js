// Email transazionali: invio tramite Resend (https://resend.com) se è impostato il segreto RESEND_API_KEY,
// altrimenti solo registrazione in email_log (consultabile in Admin → Email).
import { now } from './util.js';
import { displayName } from './core.js';

export async function sendMail(c, to, subject, text, { logBody } = {}) {
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return false;
  const body = `${text}\n\n--\nStudio Spadari 21 – Aste telematiche\n${c.absUrl('/aste/accedi')}\nMessaggio automatico: non rispondere a questo indirizzo.`;
  let esito = 'registrata', errore = null;
  const key = c.env.RESEND_API_KEY;
  if (key) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: c.env.MAIL_FROM, to: [to], subject, text: body, reply_to: (await c.setting('email_notifiche')) || undefined }),
      });
      esito = r.ok ? 'inviata' : 'errore';
      if (!r.ok) errore = (await r.text()).slice(0, 500);
    } catch (err) { esito = 'errore'; errore = String(err).slice(0, 500); }
  }
  await c.insert('email_log', { destinatario: to, oggetto: subject, corpo: (logBody ?? body).slice(0, 4000), esito, errore, creato_il: now() });
  return esito !== 'errore';
}

/** Spedisce la mail senza rallentare la risposta (continua dopo l'invio della pagina). */
export function sendLater(c, to, subject, text, opts) {
  const p = sendMail(c, to, subject, text, opts).catch((err) => console.error('mail', err));
  if (c.exec?.waitUntil) c.exec.waitUntil(p); else return p;
}

export async function notifyAdmin(c, subject, text) {
  const to = await c.setting('email_notifiche');
  if (to) sendLater(c, to, '[Aste] ' + subject, text);
}

export const loginLink = (c, astaId = 0) => c.absUrl('/aste/accedi' + (astaId ? '?asta=' + astaId : ''));

export async function mailCredentials(c, u, plain, astaId = 0) {
  const intro = `Gentile ${displayName(u)},\n\nLo Studio Le ha riservato l'accesso alla piattaforma di aste telematiche.\n\n`;
  const tail = `Pagina di accesso alla gara: ${loginLink(c, astaId)}\nNome utente: ${u.username}\n`;
  const text = intro + tail + `Password provvisoria: ${plain}\n\nAl primo accesso Le sarà chiesto di impostare una password personale.`;
  // nel registro la password non viene conservata
  return sendMail(c, u.email, 'Credenziali di accesso – Aste telematiche', text, { logBody: intro + tail + 'Password provvisoria: ••••••••' });
}
