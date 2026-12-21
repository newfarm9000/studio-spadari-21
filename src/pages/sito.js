// Foto del sito istituzionale gestite da Admin → Foto del sito.
// Le foto stanno su R2 (sito/<slot>-<id>.<ext>); la home viene servita dal Worker che, se una foto
// è stata caricata, la inserisce al posto dell'illustrazione/monogramma predefiniti (HTMLRewriter).
import { e } from '../lib/util.js';

export const SLOTS = {
  team: { label: 'Foto del team', where: 'Sezione "Lo Studio" – «Una sola squadra per tutte le questioni legali dell\'azienda.»', ratio: 'orizzontale (circa 7:5)', alt: 'Il team di Studio Spadari 21', fallback: '/assets/img/galleria.svg' },
  fondatore: { label: 'Foto dell\'Avv. Luigi Russo', where: 'Sezione "Il Fondatore"', ratio: 'verticale (4:5)', alt: 'Avv. Luigi Russo, socio fondatore di Studio Spadari 21', fallback: null },
};
const POS = ['top', 'center', 'bottom'];

export async function photoSettings(c) {
  const s = await c.settings();
  const out = {};
  for (const k of Object.keys(SLOTS)) {
    out[k] = s['foto_' + k] ? { key: s['foto_' + k], pos: POS.includes(s['foto_' + k + '_pos']) ? s['foto_' + k + '_pos'] : 'center', url: '/sito/foto/' + s['foto_' + k].replace(/^sito\//, '') } : null;
  }
  return out;
}

/** Home page: inserisce le foto caricate. */
export async function home(c) {
  const res = await c.env.ASSETS.fetch(new Request(new URL('/', c.url), c.req));
  let p;
  try { p = await photoSettings(c); } catch (err) { console.error('home foto', err); return res; } // il sito resta online anche se il DB non risponde
  if (!p.team && !p.fondatore) return res;
  let rw = new HTMLRewriter();
  if (p.team) {
    rw = rw.on('figure.art-frame img', {
      element(el) {
        el.setAttribute('src', p.team.url);
        el.setAttribute('alt', SLOTS.team.alt);
        el.setAttribute('class', 'photo pos-' + p.team.pos);
        el.setAttribute('width', '1440'); el.setAttribute('height', '1040');
      },
    });
  }
  if (p.fondatore) {
    rw = rw.on('.portrait-mono', {
      element(el) {
        el.replace(`<img src="${e(p.fondatore.url)}" alt="${e(SLOTS.fondatore.alt)}" width="800" height="1000" class="photo pos-${p.fondatore.pos}">`, { html: true });
      },
    });
  }
  const out = rw.transform(res);
  const h = new Headers(out.headers);
  h.set('Cache-Control', 'public, max-age=60');
  return new Response(out.body, { status: out.status, headers: h });
}

/** /sito/foto/<file>: foto pubbliche (nomi univoci → cache lunga). */
export async function foto(c) {
  const name = c.url.pathname.replace(/^\/sito\/foto\//, '');
  if (!/^(team|fondatore)-[a-f0-9]{12}\.(jpg|png|webp)$/.test(name)) return new Response('Non trovato', { status: 404 });
  const obj = await c.env.FILES.get('sito/' + name);
  if (!obj) return new Response('Non trovato', { status: 404 });
  return new Response(obj.body, { headers: { 'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
}
