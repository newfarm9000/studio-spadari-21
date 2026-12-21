// File su R2: validazione del contenuto (magic bytes), salvataggio, download protetto.
import { randomHex } from './util.js';

const MAX_MB = 15;
export const KIND_IMAGE = ['image/jpeg', 'image/png', 'image/webp'];
export const KIND_RECEIPT = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const KIND_DOC = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/zip', 'application/msword', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/pkcs7-mime'];
const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/zip': 'zip', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/pkcs7-mime': 'p7m' };

/** Riconosce il tipo reale dai primi byte (non dall'estensione dichiarata). */
export function sniff(bytes, name = '') {
  const b = bytes, ext = String(name).toLowerCase().split('.').pop();
  const starts = (...sig) => sig.every((v, i) => b[i] === v);
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (starts(0x50, 0x4b, 0x03, 0x04)) return ext === 'docx' ? EXT_REV.docx : ext === 'xlsx' ? EXT_REV.xlsx : 'application/zip';
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return ext === 'xls' ? 'application/vnd.ms-excel' : 'application/msword';
  if (b[0] === 0x30 && ext === 'p7m') return 'application/pkcs7-mime';
  return null;
}
const EXT_REV = Object.fromEntries(Object.entries(EXT).map(([k, v]) => [v, k]));

/**
 * Salva un File in R2 sotto il prefisso indicato.
 * @returns {Promise<{ok:boolean,error?:string,key?:string,mime?:string,name?:string,size?:number}>}
 */
export async function storeFile(env, file, prefix, allowed) {
  if (!file || !file.size) return { ok: false, error: 'file mancante' };
  if (file.size > MAX_MB * 1048576) return { ok: false, error: `file oltre ${MAX_MB} MB` };
  const buf = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(buf.subarray(0, 16), file.name);
  if (!mime || !allowed.includes(mime)) return { ok: false, error: 'formato non ammesso' };
  const key = `${prefix.replace(/\/$/, '')}/${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomHex(12)}.${EXT[mime]}`;
  await env.FILES.put(key, buf, { httpMetadata: { contentType: mime } });
  return { ok: true, key, mime, name: String(file.name || 'file').slice(0, 200), size: file.size };
}

export async function deleteFile(env, key) { if (key) await env.FILES.delete(key); }

/** Risposta con il file (privato: no-store; immagini pubbliche: cache lunga) */
export async function serveFile(env, key, { name, inline = true, publicCache = false } = {}) {
  const obj = key ? await env.FILES.get(key) : null;
  if (!obj) return new Response('File non trovato.', { status: 404 });
  const type = obj.httpMetadata?.contentType || 'application/octet-stream';
  const h = new Headers({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(obj.size) });
  if (publicCache) h.set('Cache-Control', 'public, max-age=31536000, immutable');
  else {
    h.set('Cache-Control', 'private, no-store');
    h.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
    const disp = inline && /^(application\/pdf|image\/)/.test(type) ? 'inline' : 'attachment';
    const safe = String(name || 'documento').replace(/[^\w.\- ]+/g, '_');
    h.set('Content-Disposition', `${disp}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(name || 'documento')}`);
  }
  return new Response(obj.body, { headers: h });
}
