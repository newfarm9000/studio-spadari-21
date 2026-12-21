// Studio Spadari 21 – Worker: sito statico (public/) + aste telematiche (/aste) + modulo contatti.
import { Ctx } from './lib/core.js';
import { closeDue, expireDeposits } from './lib/auction.js';
import { now } from './lib/util.js';
import * as P from './pages/client.js';
import * as A from './pages/admin.js';
import * as S from './pages/sito.js';

const ROUTES = {
  '/aste': P.elenco, '/aste/': P.elenco,
  '/aste/accedi': P.accedi, '/aste/esci': P.esci, '/aste/cambia-password': P.cambiaPassword,
  '/aste/lotto': P.lotto, '/aste/partecipa': P.partecipa, '/aste/area': P.area, '/aste/regolamento': P.regolamento,
  '/aste/documento': P.documento, '/aste/api/stato': P.apiStato, '/aste/api/offerta': P.apiOfferta,
  '/aste/admin': A.dashboard, '/aste/admin/': A.dashboard, '/aste/admin/aste': A.aste, '/aste/admin/asta': A.asta,
  '/aste/admin/cauzioni': A.cauzioni, '/aste/admin/utenti': A.utenti, '/aste/admin/utente': A.utente,
  '/aste/admin/impostazioni': A.impostazioni, '/aste/admin/log': A.log, '/aste/admin/email': A.emailLog, '/aste/admin/export': A.exportCsv,
  '/aste/admin/sito': A.sito,
  '/': S.home, '/index.html': S.home,
  '/contact.php': P.contatti,
};

export default {
  async fetch(req, env, exec) {
    const url = new URL(req.url);
    const path = url.pathname;
    let handler = ROUTES[path];
    if (!handler && path.startsWith('/aste/media/')) handler = P.media;
    if (!handler && path.startsWith('/sito/foto/')) handler = S.foto;
    if (!handler) return env.ASSETS.fetch(req);

    const c = new Ctx(req, env, exec);
    try {
      // le richieste POST devono provenire dal sito stesso
      if (req.method === 'POST') {
        const origin = req.headers.get('Origin');
        if (origin && origin !== url.origin) return c.text('Origine non consentita.', 403);
      }
      if (handler === S.home || handler === S.foto) return await handler(c);
      await c.loadSession();
      const res = await handler(c);
      await c.saveSession();
      return res;
    } catch (err) {
      console.error(path, err && err.stack || err);
      return new Response('Si è verificato un errore temporaneo. Riprova tra qualche istante.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },

  // ogni minuto: chiude le aste scadute, fa scadere le finestre di pagamento, pulisce sessioni e tentativi
  async scheduled(event, env, exec) {
    const c = new Ctx(new Request('https://cron.local/'), env, exec);
    await c.settings();
    await closeDue(c);
    await expireDeposits(c);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessioni WHERE scade_il < ?').bind(now()),
      env.DB.prepare("DELETE FROM tentativi_accesso WHERE creato_il < datetime('now','-1 day')"),
    ]);
  },
};
