// Anagrafica clienti: lettura dal form, validazione, rendering dei campi.
import { e, normIban, validCf, validPiva, validIban, validEmail, ts } from './util.js';

export const USER_FIELDS = ['tipo', 'nome', 'cognome', 'codice_fiscale', 'data_nascita', 'luogo_nascita', 'indirizzo', 'cap', 'citta', 'provincia', 'nazione',
  'telefono', 'email', 'pec', 'ragione_sociale', 'partita_iva', 'sede_legale', 'doc_tipo', 'doc_numero', 'doc_scadenza', 'iban_rimborso', 'intestatario_rimborso'];
export const PROFILE_EDITABLE = ['indirizzo', 'cap', 'citta', 'provincia', 'nazione', 'telefono', 'pec', 'iban_rimborso', 'intestatario_rimborso'];
const DOC_TIPI = ["Carta d'identità", 'Passaporto', 'Patente di guida', 'Permesso di soggiorno'];

export async function userInput(c, only = USER_FIELDS) {
  const d = {};
  for (const f of only) d[f] = await c.p(f);
  if ('email' in d) d.email = d.email.toLowerCase();
  if ('codice_fiscale' in d) d.codice_fiscale = d.codice_fiscale.replace(/\s/g, '').toUpperCase();
  if ('provincia' in d) d.provincia = d.provincia.toUpperCase();
  if ('iban_rimborso' in d) d.iban_rimborso = normIban(d.iban_rimborso);
  if ('partita_iva' in d) d.partita_iva = d.partita_iva.replace(/\D/g, '');
  for (const k of ['data_nascita', 'doc_scadenza']) if (k in d && !d[k]) d[k] = null;
  if ('tipo' in d && !['fisica', 'giuridica'].includes(d.tipo)) d.tipo = 'fisica';
  return d;
}

export async function userValidate(c, d, excludeId = 0, strict = true) {
  const err = {};
  const req = (k, l) => { if (k in d && !String(d[k] ?? '').trim()) err[k] = `${l} obbligatorio.`; };
  if ('email' in d) {
    if (!validEmail(d.email)) err.email = 'Email non valida.';
    else if (await c.val('SELECT COUNT(*) AS n FROM utenti WHERE email = ? AND id <> ?', d.email, excludeId)) err.email = 'Email già registrata.';
  }
  if (strict) {
    req('nome', 'Nome'); req('cognome', 'Cognome'); req('codice_fiscale', 'Codice fiscale'); req('telefono', 'Telefono');
    if (d.tipo === 'giuridica') { req('ragione_sociale', 'Ragione sociale'); req('partita_iva', 'Partita IVA'); }
  }
  if (d.codice_fiscale && !validCf(d.codice_fiscale)) err.codice_fiscale = 'Codice fiscale non valido.';
  if (d.partita_iva && !validPiva(d.partita_iva)) err.partita_iva = 'Partita IVA non valida.';
  if (d.pec && !validEmail(d.pec)) err.pec = 'PEC non valida.';
  if (d.iban_rimborso && !validIban(d.iban_rimborso)) err.iban_rimborso = 'IBAN non valido.';
  if (d.provincia && !/^[A-Z]{2}$/.test(d.provincia)) err.provincia = 'Sigla di 2 lettere.';
  if (d.cap && (d.nazione || 'Italia') === 'Italia' && !/^\d{5}$/.test(d.cap)) err.cap = 'CAP non valido.';
  for (const [k, l] of [['data_nascita', 'Data di nascita'], ['doc_scadenza', 'Scadenza documento']]) if (d[k] && !/^\d{4}-\d{2}-\d{2}$/.test(d[k])) err[k] = `${l} non valida.`;
  if (d.data_nascita && ts(d.data_nascita + ' 00:00:00') > Date.now() - 18 * 365.25 * 86400000) err.data_nascita = 'È richiesta la maggiore età.';
  return err;
}

export function userFormFields(d, err = {}, lock = [], only = USER_FIELDS) {
  const has = (k) => only.includes(k);
  const ro = (k) => (lock.includes(k) ? ' readonly' : '');
  const f = (k, label, type = 'text', a = {}) => {
    if (!has(k)) return '';
    const extra = Object.entries(a).filter(([x]) => !['wrap', 'cls'].includes(x)).map(([x, v]) => ` ${x}="${e(v)}"`).join('');
    return `<div class="field ${a.wrap || ''}${err[k] ? ' has-error' : ''}"><label for="f-${k}">${e(label)}</label>
      <input type="${type}" id="f-${k}" name="${k}" value="${e(d[k] ?? '')}" class="${a.cls || ''}"${extra}${ro(k)}>${err[k] ? `<small class="err">${e(err[k])}</small>` : ''}</div>`;
  };
  const tipo = d.tipo || 'fisica';
  const dis = lock.includes('tipo') ? ' disabled' : '';
  return `
  ${has('tipo') ? `<fieldset class="form-section full"><legend>Tipo di soggetto</legend><div class="seg seg-radio" data-tipo>
    <label><input type="radio" name="tipo" value="fisica"${tipo === 'fisica' ? ' checked' : ''}${dis}> Persona fisica</label>
    <label><input type="radio" name="tipo" value="giuridica"${tipo === 'giuridica' ? ' checked' : ''}${dis}> Società / ente</label></div></fieldset>` : ''}
  ${has('ragione_sociale') ? `<fieldset class="form-section full" data-show-giuridica ${tipo === 'giuridica' ? '' : 'hidden'}><legend>Dati della società</legend><div class="form-grid">
    ${f('ragione_sociale', 'Ragione sociale *', 'text', { wrap: 'full', maxlength: 190 })}${f('partita_iva', 'Partita IVA *', 'text', { maxlength: 13, inputmode: 'numeric' })}${f('sede_legale', 'Sede legale', 'text', { maxlength: 255 })}</div></fieldset>` : ''}
  <fieldset class="form-section full"><legend data-legend-persona>${tipo === 'giuridica' ? 'Legale rappresentante' : 'Dati anagrafici'}</legend><div class="form-grid">
    ${f('nome', 'Nome *', 'text', { maxlength: 100 })}${f('cognome', 'Cognome *', 'text', { maxlength: 100 })}
    ${f('codice_fiscale', 'Codice fiscale *', 'text', { maxlength: 16, cls: 'mono upper' })}${f('data_nascita', 'Data di nascita', 'date')}${f('luogo_nascita', 'Luogo di nascita', 'text', { maxlength: 120 })}</div></fieldset>
  <fieldset class="form-section full"><legend>Residenza e contatti</legend><div class="form-grid">
    ${f('indirizzo', 'Indirizzo', 'text', { wrap: 'full', maxlength: 190 })}${f('cap', 'CAP', 'text', { maxlength: 10 })}${f('citta', 'Città', 'text', { maxlength: 120 })}
    ${f('provincia', 'Provincia', 'text', { maxlength: 2, cls: 'upper' })}${f('nazione', 'Nazione', 'text', { maxlength: 60 })}
    ${f('telefono', 'Telefono *', 'tel', { maxlength: 40 })}${f('email', 'Email *', 'email', { maxlength: 190 })}${f('pec', 'PEC', 'email', { maxlength: 190 })}</div></fieldset>
  ${has('doc_tipo') ? `<fieldset class="form-section full"><legend>Documento di identità</legend><div class="form-grid">
    <div class="field"><label for="f-doc_tipo">Tipo documento</label><select id="f-doc_tipo" name="doc_tipo"><option value="">—</option>${DOC_TIPI.map((t) => `<option${d.doc_tipo === t ? ' selected' : ''}>${e(t)}</option>`).join('')}</select></div>
    ${f('doc_numero', 'Numero documento', 'text', { maxlength: 60, cls: 'upper' })}${f('doc_scadenza', 'Scadenza', 'date')}</div></fieldset>` : ''}
  ${has('iban_rimborso') ? `<fieldset class="form-section full"><legend>Conto per la restituzione della cauzione</legend><div class="form-grid">
    ${f('iban_rimborso', 'IBAN', 'text', { wrap: 'full', maxlength: 42, cls: 'mono upper', placeholder: 'IT00 X000 0000 0000 0000 0000 000' })}
    ${f('intestatario_rimborso', 'Intestatario del conto', 'text', { wrap: 'full', maxlength: 190 })}</div></fieldset>` : ''}`;
}
