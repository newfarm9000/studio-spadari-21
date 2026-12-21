// Logica delle aste: fasi, inviti, chiusura, cauzioni, offerte atomiche su D1.
import { now, plusMinutes, ts, money, fmtDt, fmtTime, normIban, randomHex } from './util.js';
import { isStaff, displayName } from './core.js';
import { sendLater, notifyAdmin } from './mail.js';

export const CATEGORIE = { immobile: 'Immobile', imbarcazione: 'Imbarcazione', veicolo: 'Veicolo', beni_mobili: 'Beni mobili', azienda: "Azienda / ramo d'azienda", crediti: 'Crediti e partecipazioni', altro: 'Altro' };
export const STATI_CAUZIONE = {
  attesa_pagamento: 'In attesa di contabile', da_verificare: 'Contabile in verifica', approvata: 'Approvata – abilitato alla gara',
  respinta: 'Respinta', scaduta: 'Finestra scaduta', restituita: 'Restituita', trattenuta: 'Trattenuta',
};

export function phase(a) {
  if (['bozza', 'sospesa', 'annullata', 'chiusa'].includes(a.stato)) return a.stato;
  const t = Date.now();
  if (t < ts(a.inizio)) return 'in_programma';
  if (t < ts(a.fine)) return 'in_corso';
  return 'da_chiudere';
}
export function phaseLabel(p, a = {}) {
  return ({ bozza: 'Bozza', in_programma: 'Di prossima apertura', in_corso: 'Gara in corso', da_chiudere: 'In chiusura', sospesa: 'Sospesa', annullata: 'Annullata' })[p]
    || (a.esito === 'aggiudicata' ? 'Aggiudicata' : a.esito === 'deserta' ? 'Deserta' : 'Chiusa');
}
export const registrationsOpen = (a) => ['in_programma', 'in_corso'].includes(phase(a)) && Date.now() <= ts(a.termine_iscrizione);
export const cauzioneAmount = (base, tipo, perc, fisso) => (tipo === 'fissa' ? Math.max(0, fisso || 0) : Math.round((base * perc) / 10000));
export const bidderLabel = (n, mine) => (mine ? 'La tua offerta' : n ? 'Offerente n. ' + n : 'Offerente');

// ------------------------------------------------------------ lettura
export async function getAuction(c, id, finalize = true) {
  if (finalize) await closeIfDue(c, id);
  return c.first('SELECT * FROM aste WHERE id = ?', id);
}
export async function cover(c, a) {
  if (a.copertina_id) { const r = await c.first('SELECT * FROM aste_immagini WHERE id = ? AND asta_id = ?', a.copertina_id, a.id); if (r) return r; }
  return c.first('SELECT * FROM aste_immagini WHERE asta_id = ? ORDER BY ordine, id LIMIT 1', a.id);
}
export const bestBid = (c, id) => c.first(`SELECT o.*, ca.numero_offerente FROM offerte o JOIN cauzioni ca ON ca.id = o.cauzione_id
  WHERE o.asta_id = ? AND o.annullata = 0 ORDER BY o.importo DESC, o.id ASC LIMIT 1`, id);
export const nextMin = (a, best) => (best ? best.importo + a.rilancio_minimo : a.offerta_minima);
export const bidsCount = (c, id) => c.val('SELECT COUNT(*) AS n FROM offerte WHERE asta_id = ? AND annullata = 0', id);

/** Il cliente è stato autorizzato dall'admin a questa asta? */
export async function isInvited(c, astaId, u) {
  if (!u) return false;
  if (isStaff(u)) return true;
  return !!(await c.val('SELECT COUNT(*) AS n FROM aste_inviti WHERE asta_id = ? AND utente_id = ?', astaId, u.id));
}

// ------------------------------------------------------------ chiusura (atomica)
export async function closeDue(c) {
  for (const r of await c.all("SELECT id FROM aste WHERE stato = 'pubblicata' AND fine <= ?", now())) await closeIfDue(c, r.id);
}
export async function closeIfDue(c, id) {
  const t = now();
  const best = `(SELECT %s FROM offerte WHERE asta_id = aste.id AND annullata = 0 ORDER BY importo DESC, id ASC LIMIT 1)`;
  const r = await c.run(`UPDATE aste SET stato = 'chiusa', chiusa_il = ?, aggiornato_il = ?,
      aggiudicatario_id = ${best.replace('%s', 'utente_id')},
      prezzo_aggiudicazione = ${best.replace('%s', 'importo')},
      esito = CASE WHEN EXISTS (SELECT 1 FROM offerte WHERE asta_id = aste.id AND annullata = 0) THEN 'aggiudicata' ELSE 'deserta' END
    WHERE id = ? AND stato = 'pubblicata' AND fine <= ?`, t, t, id, t);
  if (!r.meta.changes) return;
  const a = await c.first('SELECT * FROM aste WHERE id = ?', id);
  await c.audit('asta_chiusa', 'asta', id, { esito: a.esito, prezzo: a.prezzo_aggiudicazione });
  if (a.esito === 'aggiudicata') {
    const w = await c.first('SELECT * FROM utenti WHERE id = ?', a.aggiudicatario_id);
    if (w) sendLater(c, w.email, `Esito asta ${a.codice}: aggiudicazione provvisoria`,
      `Gentile ${displayName(w)},\n\nla gara relativa al lotto ${a.codice} – ${a.titolo} si è chiusa il ${fmtDt(a.chiusa_il)}.\nLa Sua offerta di ${money(a.prezzo_aggiudicazione)} è risultata la più alta.\n\nLo Studio La contatterà per gli adempimenti successivi.`);
    await notifyAdmin(c, `Asta ${a.codice} chiusa – aggiudicata`, `Lotto: ${a.titolo}\nPrezzo: ${money(a.prezzo_aggiudicazione)}\nAggiudicatario: ${w ? displayName(w) + ' (' + w.email + ')' : '#' + a.aggiudicatario_id}`);
  } else {
    await notifyAdmin(c, `Asta ${a.codice} chiusa – deserta`, `Lotto: ${a.titolo}\nNessuna offerta valida.`);
  }
}

// ------------------------------------------------------------ cauzioni
export const expireDeposits = (c) => c.run("UPDATE cauzioni SET stato = 'scaduta' WHERE stato = 'attesa_pagamento' AND scade_il < ?", plusMinutes(-1));
export async function userDeposit(c, astaId, uid) {
  await expireDeposits(c);
  return c.first('SELECT * FROM cauzioni WHERE asta_id = ? AND utente_id = ? ORDER BY id DESC LIMIT 1', astaId, uid);
}
export const depositActive = (d) => !!d && ['attesa_pagamento', 'da_verificare', 'approvata'].includes(d.stato);

export async function depositOpenProblem(c, a, u) {
  if (!u) return 'Accedi per partecipare.';
  if (isStaff(u)) return 'Gli account dello Studio non possono partecipare alle gare.';
  if (!(await isInvited(c, a.id, u))) return 'Non sei autorizzato a questa asta.';
  if (!registrationsOpen(a)) return 'Le iscrizioni a questa asta sono chiuse.';
  if (a.cauzione_importo > 0 && !normIban(a.iban)) return 'Coordinate bancarie non ancora disponibili: riprova più tardi.';
  if (depositActive(await userDeposit(c, a.id, u.id))) return 'Hai già una richiesta di partecipazione attiva per questa asta.';
  return null;
}

export async function openDeposit(c, a, u) {
  const existing = await userDeposit(c, a.id, u.id);
  if (depositActive(existing) && !isStaff(u)) return { ok: true, id: existing.id }; // doppio click o richiesta già aperta
  const err = await depositOpenProblem(c, a, u);
  if (err) return { ok: false, error: err };
  const codice = a.codice.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const prefix = (await c.setting('causale_prefisso')).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CAUZIONE';
  const win = Math.max(5, Number(await c.setting('finestra_cauzione_min')) || 40);
  const zero = a.cauzione_importo === 0;
  for (let i = 0; i < 5; i++) {
    const causale = `${prefix} ${codice} U${u.id} ${randomHex(2).toUpperCase()}`;
    try {
      const r = await c.run(`INSERT INTO cauzioni (asta_id, utente_id, importo, causale, iban, intestatario, banca, bic, stato, aperta_il, scade_il, numero_offerente)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, ${zero ? '(SELECT COALESCE(MAX(numero_offerente),0)+1 FROM cauzioni WHERE asta_id = ?)' : 'NULL'})`,
        a.id, u.id, a.cauzione_importo, causale, normIban(a.iban), a.intestatario, a.banca, a.bic, zero ? 'approvata' : 'attesa_pagamento', now(), plusMinutes(win), ...(zero ? [a.id] : []));
      await c.audit('cauzione_aperta', 'cauzione', r.meta.last_row_id, a.codice);
      return { ok: true, id: r.meta.last_row_id };
    } catch (err) {
      if (String(err).includes('ux_cau_attiva') || String(err).includes('cauzioni.asta_id')) {
        const d = await userDeposit(c, a.id, u.id); // doppio click: riusa la richiesta esistente
        if (depositActive(d)) return { ok: true, id: d.id };
      }
      if (!String(err).includes('UNIQUE')) throw err;
    }
  }
  return { ok: false, error: 'Riprova tra qualche istante.' };
}

export async function approveDeposit(c, id, note = '') {
  const r = await c.run(`UPDATE cauzioni SET stato = 'approvata', verificata_da = ?, verificata_il = ?, motivo_rifiuto = '',
      note_admin = CASE WHEN ? <> '' THEN ? ELSE note_admin END,
      numero_offerente = COALESCE(numero_offerente, (SELECT COALESCE(MAX(c2.numero_offerente),0)+1 FROM cauzioni c2 WHERE c2.asta_id = cauzioni.asta_id))
    WHERE id = ? AND stato IN ('da_verificare','attesa_pagamento','respinta','scaduta')`, c.user.id, now(), note, note, id).catch((err) => ({ err }));
  if (r.err) return { ok: false, error: 'Il cliente ha già un\'altra richiesta attiva per questa asta.' };
  if (!r.meta.changes) return { ok: false, error: "Stato della cauzione non compatibile con l'approvazione." };
  await c.audit('cauzione_approvata', 'cauzione', id);
  const d = await c.first('SELECT * FROM cauzioni WHERE id = ?', id);
  const a = await c.first('SELECT * FROM aste WHERE id = ?', d.asta_id);
  const u = await c.first('SELECT * FROM utenti WHERE id = ?', d.utente_id);
  sendLater(c, u.email, `Abilitazione alla gara – ${a.codice}`,
    `Gentile ${displayName(u)},\n\nla cauzione per il lotto ${a.codice} – ${a.titolo} è stata verificata.\nÈ abilitato alla gara come Offerente n. ${d.numero_offerente}.\n\nApertura gara: ${fmtDt(a.inizio)}\nChiusura prevista: ${fmtDt(a.fine)}\n\nAccesso: ${c.absUrl('/aste/accedi?asta=' + a.id)}`);
  return { ok: true };
}

export async function rejectDeposit(c, id, motivo) {
  const d = await c.first('SELECT * FROM cauzioni WHERE id = ?', id);
  if (!d || !['da_verificare', 'attesa_pagamento', 'approvata'].includes(d.stato)) return { ok: false, error: 'Stato non compatibile.' };
  if (d.stato === 'approvata' && (await c.val('SELECT COUNT(*) AS n FROM offerte WHERE cauzione_id = ? AND annullata = 0', id))) {
    return { ok: false, error: "L'offerente ha già presentato offerte: annulla prima le offerte dalla scheda dell'asta." };
  }
  await c.update('cauzioni', { stato: 'respinta', motivo_rifiuto: motivo.slice(0, 500), verificata_da: c.user.id, verificata_il: now() }, 'id = ?', id);
  await c.audit('cauzione_respinta', 'cauzione', id, motivo);
  const a = await c.first('SELECT * FROM aste WHERE id = ?', d.asta_id);
  const u = await c.first('SELECT * FROM utenti WHERE id = ?', d.utente_id);
  sendLater(c, u.email, `Cauzione non accettata – ${a.codice}`,
    `Gentile ${displayName(u)},\n\nla contabile caricata per il lotto ${a.codice} – ${a.titolo} non è stata accettata.\nMotivo: ${motivo}\n\n` +
    (registrationsOpen(a) ? `Può presentare una nuova richiesta di partecipazione: ${c.absUrl('/aste/accedi?asta=' + a.id)}` : 'Il termine per le iscrizioni è scaduto.'));
  return { ok: true };
}

// ------------------------------------------------------------ offerte
/**
 * Registra un'offerta. Tutti i controlli critici (gara aperta, importo minimo, non già primo)
 * sono nella stessa istruzione INSERT … SELECT … WHERE: D1 serializza le scritture, quindi due
 * offerte simultanee non possono essere entrambe accettate. Proroga e marcatura nella stessa batch (transazione).
 */
export async function placeBid(c, astaId, u, importo) {
  if (isStaff(u)) return { ok: false, error: 'Gli account dello Studio non possono presentare offerte.' };
  const a = await c.first('SELECT * FROM aste WHERE id = ?', astaId);
  if (!a) return { ok: false, error: 'Asta inesistente.' };
  const ph = phase(a);
  if (ph === 'in_programma') return { ok: false, error: 'La gara non è ancora aperta.' };
  if (ph !== 'in_corso') return { ok: false, error: 'La gara è chiusa: offerta non accettata.' };
  const dep = await c.first("SELECT * FROM cauzioni WHERE asta_id = ? AND utente_id = ? AND stato = 'approvata' ORDER BY id DESC LIMIT 1", astaId, u.id);
  if (!dep || !(await isInvited(c, astaId, u))) return { ok: false, error: 'Non sei abilitato a questa gara: la cauzione deve essere approvata.' };
  const cur = await bestBid(c, astaId);
  if (cur && cur.utente_id === u.id) return { ok: false, error: 'La tua offerta è già la più alta.', min: nextMin(a, cur) };
  if (importo < nextMin(a, cur)) return { ok: false, error: `Offerta insufficiente: l'importo minimo è ${money(nextMin(a, cur))}.`, min: nextMin(a, cur) };
  if (importo % 100 !== 0 && a.rilancio_minimo % 100 === 0) return { ok: false, error: 'Inserisci un importo in euro senza centesimi.' };

  const t = Date.now(), tNow = now(), rif = randomHex(12);
  const soglia = plusMinutes(a.proroga_soglia_min);
  const nuovaFine = plusMinutes(a.proroga_min);
  const prorogaAttiva = a.proroga_soglia_min > 0 && a.proroga_min > 0;
  const ops = [
    c.stmt(`INSERT INTO offerte (asta_id, utente_id, cauzione_id, importo, creato_il, creato_ms, ip, user_agent, rif)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
      WHERE EXISTS (SELECT 1 FROM aste WHERE id = ?1 AND stato = 'pubblicata' AND inizio <= ?5 AND fine > ?5)
        AND ?4 >= COALESCE((SELECT MAX(importo) FROM offerte WHERE asta_id = ?1 AND annullata = 0) + (SELECT rilancio_minimo FROM aste WHERE id = ?1),
                           (SELECT offerta_minima FROM aste WHERE id = ?1))
        AND COALESCE((SELECT utente_id FROM offerte WHERE asta_id = ?1 AND annullata = 0 ORDER BY importo DESC, id ASC LIMIT 1), 0) <> ?2`,
      astaId, u.id, dep.id, importo, tNow, t % 1000, c.ip, c.ua, rif),
  ];
  if (prorogaAttiva) {
    ops.push(c.stmt(`UPDATE aste SET fine = MAX(fine, ?2), proroghe = proroghe + 1, aggiornato_il = ?4
      WHERE id = ?1 AND fine <= ?3 AND (proroga_max = 0 OR proroghe < proroga_max)
        AND EXISTS (SELECT 1 FROM offerte WHERE rif = ?5)`, astaId, nuovaFine, soglia, tNow, rif));
    ops.push(c.stmt(`UPDATE offerte SET prorogata = 1 WHERE rif = ?1 AND (SELECT proroghe FROM aste WHERE id = ?2) > ?3`, rif, astaId, a.proroghe));
  }
  const res = await c.db.batch(ops);
  if (!res[0].meta.changes) {
    // offerta rifiutata: spiega il motivo con lo stato attuale
    const fresh = await c.first('SELECT * FROM aste WHERE id = ?', astaId);
    const best = await bestBid(c, astaId);
    const min = nextMin(fresh, best);
    if (phase(fresh) !== 'in_corso') return { ok: false, error: 'La gara è chiusa: offerta non accettata.' };
    if (best && best.utente_id === u.id) return { ok: false, error: 'La tua offerta è già la più alta.', min };
    return { ok: false, error: `Offerta insufficiente: l'importo minimo è ${money(min)}.`, min };
  }
  const prorogata = prorogaAttiva && res[1].meta.changes > 0;
  const fresh = await c.first('SELECT * FROM aste WHERE id = ?', astaId);
  await c.audit('offerta', 'asta', astaId, { importo, prorogata });

  // avviso all'offerente superato
  if ((await c.setting('notifica_superamento')) === '1') {
    const prev = await c.first('SELECT o.utente_id, o.importo FROM offerte o WHERE o.asta_id = ? AND o.annullata = 0 AND o.rif <> ? ORDER BY o.importo DESC, o.id ASC LIMIT 1', astaId, rif);
    if (prev && prev.utente_id !== u.id) {
      const pu = await c.first('SELECT * FROM utenti WHERE id = ?', prev.utente_id);
      if (pu) sendLater(c, pu.email, `La tua offerta è stata superata – ${a.codice}`,
        `Gentile ${displayName(pu)},\n\nla Sua offerta di ${money(prev.importo)} sul lotto ${a.codice} – ${a.titolo} è stata superata.\nNuova offerta più alta: ${money(importo)}\nChiusura: ${fmtDt(fresh.fine)}\n\nRilancia: ${c.absUrl('/aste/accedi?asta=' + astaId)}`);
    }
  }
  return { ok: true, importo, prorogata, fine: fresh.fine, message: `Offerta di ${money(importo)} registrata${prorogata ? ' – chiusura prorogata alle ' + fmtTime(fresh.fine) : ''}.` };
}

/** Stato della gara per la pagina live (JSON). Nessun dato personale degli altri offerenti. */
export async function auctionState(c, a, u) {
  const best = await bestBid(c, a.id);
  const ph = phase(a);
  const list = await c.all(`SELECT o.utente_id, o.importo, o.creato_il, o.prorogata, ca.numero_offerente FROM offerte o JOIN cauzioni ca ON ca.id = o.cauzione_id
    WHERE o.asta_id = ? AND o.annullata = 0 ORDER BY o.importo DESC, o.id ASC LIMIT 25`, a.id);
  const uid = u?.id || 0;
  const dep = u && !isStaff(u) ? await userDeposit(c, a.id, uid) : null;
  return {
    ok: true,
    server_time: Date.now(),
    phase: ph, phase_label: phaseLabel(ph, a),
    inizio: ts(a.inizio), fine: ts(a.fine), proroghe: a.proroghe,
    prezzo_base: a.prezzo_base,
    best: best ? best.importo : null,
    best_label: best ? bidderLabel(best.numero_offerente, best.utente_id === uid) : null,
    best_mine: !!best && best.utente_id === uid,
    min_next: nextMin(a, best),
    rilancio: a.rilancio_minimo,
    count: await bidsCount(c, a.id),
    esito: a.esito,
    prezzo_aggiudicazione: a.prezzo_aggiudicazione,
    winner_mine: a.esito === 'aggiudicata' && a.aggiudicatario_id === uid,
    can_bid: ph === 'in_corso' && !!dep && dep.stato === 'approvata',
    deposit: dep ? dep.stato : null,
    offerte: list.map((o) => ({ label: bidderLabel(o.numero_offerente, o.utente_id === uid), mine: o.utente_id === uid, importo: o.importo, quando: fmtDt(o.creato_il, true), prorogata: !!o.prorogata })),
  };
}

/** Destinazione del cliente dopo l'accesso: asta del link → unica asta assegnata → area riservata. */
export async function clientLanding(c, u, astaId = 0) {
  if (isStaff(u)) return '/aste/admin/';
  if (astaId && (await isInvited(c, astaId, u)) && (await c.val("SELECT COUNT(*) AS n FROM aste WHERE id = ? AND stato IN ('pubblicata','sospesa','chiusa')", astaId))) {
    return '/aste/lotto?id=' + astaId;
  }
  const ids = await c.all(`SELECT a.id FROM aste_inviti i JOIN aste a ON a.id = i.asta_id WHERE i.utente_id = ?
    AND (a.stato IN ('pubblicata','sospesa') OR (a.stato = 'chiusa' AND a.chiusa_il > ?))`, u.id, plusMinutes(-7 * 1440));
  if (ids.length === 1) return '/aste/lotto?id=' + ids[0].id;
  return '/aste/';
}
