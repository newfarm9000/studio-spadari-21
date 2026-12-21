// Pannello di amministrazione.
import { e, money, moneyInput, parseMoney, fmtDt, fmtD, ts, now, plusMinutes, dtLocal, parseDtLocal, fmtIban, normIban, validIban, validEmail, humanSize, randomHex } from '../lib/util.js';
import { isAdmin, displayName } from '../lib/core.js';
import { needStaff, needAdmin, hashPassword, setPassword, generatePassword, generateUsername } from '../lib/auth.js';
import { adminPage, phaseBadge, depositBadge, statCard, mediaUrl, copyRow } from '../lib/layout.js';
import { CATEGORIE, STATI_CAUZIONE, phase, getAuction, bestBid, nextMin, bidsCount, closeDue, closeIfDue, expireDeposits, approveDeposit, rejectDeposit, cauzioneAmount } from '../lib/auction.js';
import { storeFile, deleteFile, KIND_DOC, KIND_IMAGE, KIND_RECEIPT } from '../lib/files.js';
import { sendLater, mailCredentials, loginLink } from '../lib/mail.js';
import { userInput, userValidate, userFormFields } from '../lib/users.js';
import { SLOTS, photoSettings } from './sito.js';

const post419 = (c) => c.text('Sessione scaduta o richiesta non valida. Torna indietro e ricarica la pagina.', 419);
const userBadge = (s) => `<span class="badge badge-${s === 'attivo' ? 'done' : 'bad'}">${e(s)}</span>`;

// ============================================================== DASHBOARD
export async function dashboard(c) {
  const g = needStaff(c); if (g) return g;
  if ((await c.setting('origine')) !== c.url.origin) await c.saveSetting('origine', c.url.origin); // per i link nelle email inviate dal cron
  await closeDue(c); await expireDeposits(c);
  const t = now();
  const live = await c.all("SELECT * FROM aste WHERE stato = 'pubblicata' AND inizio <= ? AND fine > ? ORDER BY fine", t, t);
  const soon = await c.all("SELECT * FROM aste WHERE stato = 'pubblicata' AND inizio > ? ORDER BY inizio LIMIT 10", t);
  const deps = await c.all(`SELECT ca.*, a.codice, a.titolo, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username FROM cauzioni ca
    JOIN aste a ON a.id = ca.asta_id JOIN utenti u ON u.id = ca.utente_id WHERE ca.stato = 'da_verificare' ORDER BY ca.caricata_il LIMIT 15`);
  const open = await c.val("SELECT COUNT(*) AS n FROM cauzioni WHERE stato = 'attesa_pagamento'");
  const clienti = await c.val("SELECT COUNT(*) AS n FROM utenti WHERE ruolo = 'cliente' AND stato = 'attivo'");
  const closed = await c.all(`SELECT a.*, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username FROM aste a LEFT JOIN utenti u ON u.id = a.aggiudicatario_id
    WHERE a.stato = 'chiusa' ORDER BY a.chiusa_il DESC LIMIT 5`);
  const liveRows = [];
  for (const a of live) {
    const b = await bestBid(c, a.id);
    liveRows.push(`<tr><td><a href="/aste/admin/asta?id=${a.id}&tab=gara"><strong>${e(a.codice)}</strong> ${e(a.titolo)}</a></td><td>${b ? money(b.importo) + ` <span class="muted small">n.${b.numero_offerente}</span>` : '—'}</td>
      <td>${await bidsCount(c, a.id)}</td><td><span class="js-countdown" data-end="${ts(a.fine)}" data-now="${Date.now()}">${fmtDt(a.fine)}</span></td></tr>`);
  }
  return adminPage(c, 'Dashboard', 'dash', `
  <div class="stats">${statCard('Gare in corso', live.length, '/aste/admin/aste?f=in_corso', 'live')}${statCard('In programma', soon.length, '/aste/admin/aste?f=in_programma')}
    ${statCard('Contabili da verificare', deps.length, '/aste/admin/cauzioni', deps.length ? 'warn' : '')}${statCard('Finestre di pagamento aperte', open, '/aste/admin/cauzioni?stato=attesa_pagamento')}
    ${statCard('Clienti attivi', clienti, '/aste/admin/utenti')}</div>
  <div class="grid-2">
    <section class="panel"><div class="panel-head"><h2>Contabili da verificare</h2><a href="/aste/admin/cauzioni">Tutte</a></div>
      ${deps.length ? `<table class="table compact"><thead><tr><th>Caricata</th><th>Cliente</th><th>Lotto</th><th>Importo</th><th></th></tr></thead><tbody>${deps.map((d) =>
        `<tr><td>${fmtDt(d.caricata_il)}</td><td>${e(displayName(d))}</td><td>${e(d.codice)}</td><td>${money(d.importo)}</td><td><a class="btn btn-sm" href="/aste/admin/cauzioni?id=${d.id}">Verifica</a></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nessuna contabile in attesa.</p>'}</section>
    <section class="panel"><div class="panel-head"><h2>Gare in corso</h2></div>
      ${liveRows.length ? `<table class="table compact"><thead><tr><th>Lotto</th><th>Offerta attuale</th><th>Offerte</th><th>Chiusura</th></tr></thead><tbody>${liveRows.join('')}</tbody></table>` : '<p class="muted">Nessuna gara aperta in questo momento.</p>'}</section>
    <section class="panel"><div class="panel-head"><h2>Prossime aperture e ultime chiusure</h2></div><table class="table compact"><tbody>
      ${soon.map((a) => `<tr><td><a href="/aste/admin/asta?id=${a.id}">${e(a.codice)}</a></td><td>${e(a.titolo)}</td><td>apre ${fmtDt(a.inizio)}</td></tr>`).join('')}
      ${closed.map((a) => `<tr><td><a href="/aste/admin/asta?id=${a.id}&tab=gara">${e(a.codice)}</a></td><td>${e(a.titolo)}</td><td>${a.esito === 'aggiudicata' ? money(a.prezzo_aggiudicazione) + ' – ' + e(displayName(a)) : 'Deserta'}</td></tr>`).join('')}
      ${!soon.length && !closed.length ? '<tr><td class="muted">Nessun dato.</td></tr>' : ''}</tbody></table></section>
  </div>`, { '+ Nuova asta': '/aste/admin/asta', '+ Nuovo cliente': '/aste/admin/utente' });
}

// ============================================================== ELENCO ASTE
export async function aste(c) {
  const g = needStaff(c); if (g) return g;
  await closeDue(c);
  const f = c.q('f'), s = c.q('s'), t = now();
  const where = ['1=1'], p = [];
  if (['bozza', 'sospesa', 'annullata', 'chiusa'].includes(f)) { where.push('stato = ?'); p.push(f); }
  if (f === 'in_corso') { where.push("stato = 'pubblicata' AND inizio <= ? AND fine > ?"); p.push(t, t); }
  if (f === 'in_programma') { where.push("stato = 'pubblicata' AND inizio > ?"); p.push(t); }
  if (s) { where.push('(codice LIKE ? OR titolo LIKE ? OR procedura_rif LIKE ?)'); p.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  const list = await c.all(`SELECT a.*, (SELECT COUNT(*) FROM aste_inviti i WHERE i.asta_id = a.id) AS invitati,
      (SELECT COUNT(*) FROM cauzioni x WHERE x.asta_id = a.id AND x.stato = 'approvata') AS abilitati,
      (SELECT COUNT(*) FROM cauzioni x WHERE x.asta_id = a.id AND x.stato = 'da_verificare') AS daverif
    FROM aste a WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT 300`, ...p);
  const rows = [];
  for (const a of list) {
    const b = await bestBid(c, a.id);
    rows.push(`<tr><td class="mono">${e(a.codice)}</td><td><a href="/aste/admin/asta?id=${a.id}"><strong>${e(a.titolo)}</strong></a><br><span class="muted small">${e(CATEGORIE[a.categoria] || '')}</span></td>
      <td>${phaseBadge(a)}</td><td>${money(a.prezzo_base)}</td><td>${a.stato === 'chiusa' ? (a.esito === 'aggiudicata' ? money(a.prezzo_aggiudicazione) : 'Deserta') : b ? money(b.importo) : '—'}</td>
      <td><a href="/aste/admin/asta?id=${a.id}&tab=clienti">${a.invitati}</a> / ${a.abilitati}${a.daverif ? ` <a class="badge badge-soon" href="/aste/admin/cauzioni?asta=${a.id}">${a.daverif} da verificare</a>` : ''}</td>
      <td class="small">${fmtDt(a.inizio)}<br>${fmtDt(a.fine)}</td><td class="nowrap"><a class="btn btn-sm btn-ghost" href="/aste/admin/asta?id=${a.id}">Apri</a></td></tr>`);
  }
  const segs = [['', 'Tutte'], ['bozza', 'Bozze'], ['in_programma', 'In programma'], ['in_corso', 'In corso'], ['chiusa', 'Chiuse'], ['sospesa', 'Sospese'], ['annullata', 'Annullate']];
  return adminPage(c, 'Aste', 'aste', `<form class="toolbar" method="get"><div class="seg">${segs.map(([k, l]) => `<a href="?f=${k}" class="${f === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <input type="hidden" name="f" value="${e(f)}"><input type="search" name="s" value="${e(s)}" placeholder="Cerca codice, titolo, procedura"></form>
    <div class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Codice</th><th>Lotto</th><th>Stato</th><th>Prezzo base</th><th>Offerta attuale</th><th>Clienti / abilitati</th><th>Apertura / chiusura</th><th></th></tr></thead>
    <tbody>${rows.join('') || '<tr><td colspan="8" class="muted">Nessuna asta.</td></tr>'}</tbody></table></div></div>`, { '+ Nuova asta': '/aste/admin/asta' });
}

// ============================================================== SCHEDA ASTA
async function saveMedia(c, id) {
  const msgs = [];
  const imgs = await c.files('images'), thumbs = await c.files('thumbs');
  const ws = await c.pAll('img_w'), hs = await c.pAll('img_h');
  let ord = (await c.val('SELECT COALESCE(MAX(ordine), -1) AS n FROM aste_immagini WHERE asta_id = ?', id)) ?? -1;
  for (let i = 0; i < imgs.length; i++) {
    const base = `media/lotti/${id}/${randomHex(10)}`;
    const full = await storeFile(c.env, imgs[i], `tmp`, KIND_IMAGE);
    if (!full.ok) { msgs.push(`${imgs[i].name}: ${full.error}`); continue; }
    // rinomina con chiave stabile (immagine + miniatura)
    const ext = full.key.split('.').pop();
    const obj = await c.env.FILES.get(full.key);
    await c.env.FILES.put(`${base}.${ext}`, obj.body, { httpMetadata: { contentType: full.mime } });
    await c.env.FILES.delete(full.key);
    let thumbKey = `${base}.${ext}`;
    if (thumbs[i]) {
      const th = await storeFile(c.env, thumbs[i], 'tmp', KIND_IMAGE);
      if (th.ok) {
        const text = th.key.split('.').pop(); const to = await c.env.FILES.get(th.key);
        thumbKey = `${base}_t.${text}`;
        await c.env.FILES.put(thumbKey, to.body, { httpMetadata: { contentType: th.mime } }); await c.env.FILES.delete(th.key);
      }
    }
    await c.insert('aste_immagini', { asta_id: id, file: `${base}.${ext}`, thumb: thumbKey, didascalia: '', larghezza: Number(ws[i]) || 0, altezza: Number(hs[i]) || 0, ordine: ++ord, creato_il: now() });
  }
  const docs = await c.files('docs');
  const vis = (await c.p('doc_vis')) === 'partecipanti' ? 'partecipanti' : 'invitati';
  let dord = (await c.val('SELECT COALESCE(MAX(ordine), -1) AS n FROM aste_documenti WHERE asta_id = ?', id)) ?? -1;
  const titleOne = await c.p('doc_title_one');
  for (const f of docs) {
    const s = await storeFile(c.env, f, `private/docs/${id}`, KIND_DOC);
    if (!s.ok) { msgs.push(`${f.name}: ${s.error}`); continue; }
    const title = (docs.length === 1 && titleOne) || f.name.replace(/\.[^.]+$/, '');
    await c.insert('aste_documenti', { asta_id: id, titolo: title.slice(0, 190), file: s.key, nome_originale: s.name, mime: s.mime, dimensione: s.size, visibilita: vis, ordine: ++dord, creato_il: now() });
    await c.audit('documento_caricato', 'asta', id, title);
  }
  return msgs;
}

export async function asta(c) {
  const g = needStaff(c); if (g) return g;
  let id = Number(c.q('id') || (await c.p('id'))) || 0;
  const a = id ? await getAuction(c, id) : null;
  if (id && !a) { c.flash('error', 'Asta non trovata.'); return c.redirect('/aste/admin/aste'); }
  const tab = c.q('tab', 'scheda');
  const nBids = a ? await bidsCount(c, id) : 0;
  const activeDeps = a ? await c.val("SELECT COUNT(*) AS n FROM cauzioni WHERE asta_id = ? AND stato IN ('attesa_pagamento','da_verificare','approvata')", id) : 0;
  const ph = a ? phase(a) : 'bozza';
  const lockPrice = !!a && (nBids > 0 || ['in_corso', 'chiusa'].includes(ph));
  const lockDep = !!a && activeDeps > 0;
  const lockAll = !!a && ['chiusa', 'annullata'].includes(a.stato);
  const back = (t = 'scheda') => c.redirect(`/aste/admin/asta?id=${id}&tab=${t}`);

  if (c.isPost) {
    if (!(await c.csrfOk())) return post419(c);
    const act = await c.p('action');

    if (act === 'save') {
      if (lockAll) { c.flash('error', 'Asta conclusa o annullata: dati non modificabili.'); return back(); }
      const P = (k) => c.p(k);
      const d = {
        codice: (await P('codice')).toUpperCase(), titolo: await P('titolo'), categoria: await P('categoria'), sottotitolo: await P('sottotitolo'),
        descrizione: await P('descrizione'), condizioni: await P('condizioni'), ubicazione: await P('ubicazione'), procedura_rif: await P('procedura_rif'),
        referente: await P('referente'), note_interne: await P('note_interne'),
        proroga_soglia_min: Math.max(0, Number(await P('proroga_soglia_min')) || 0), proroga_min: Math.max(0, Number(await P('proroga_min')) || 0), proroga_max: Math.max(0, Number(await P('proroga_max')) || 0),
      };
      const errs = [];
      if (!/^[A-Z0-9/._-]{2,40}$/.test(d.codice)) errs.push('Codice lotto non valido (lettere, numeri, / . _ -).');
      else if (await c.val('SELECT COUNT(*) AS n FROM aste WHERE codice = ? AND id <> ?', d.codice, id)) errs.push('Codice lotto già utilizzato.');
      if (!d.titolo) errs.push('Titolo obbligatorio.');
      if (!CATEGORIE[d.categoria]) d.categoria = 'altro';
      let pb = a?.prezzo_base;
      if (!lockPrice) {
        pb = parseMoney(await P('prezzo_base'));
        const om = (await P('offerta_minima')) === '' ? pb : parseMoney(await P('offerta_minima'));
        const rm = parseMoney(await P('rilancio_minimo'));
        if (!pb) errs.push('Prezzo base non valido.');
        if (!om) errs.push('Offerta minima non valida.'); else if (pb && om > pb) errs.push("L'offerta minima non può superare il prezzo base.");
        if (!rm) errs.push('Rilancio minimo non valido.');
        Object.assign(d, { prezzo_base: pb, offerta_minima: om, rilancio_minimo: rm, inizio: parseDtLocal(await P('inizio')) });
        if (!d.inizio) errs.push('Data di apertura non valida.');
      } else d.inizio = a.inizio;
      d.fine = parseDtLocal(await P('fine'));
      d.termine_iscrizione = parseDtLocal(await P('termine_iscrizione')) || d.inizio;
      if (!d.fine) errs.push('Data di chiusura non valida.');
      else if (d.inizio && ts(d.fine) <= ts(d.inizio)) errs.push("La chiusura deve essere successiva all'apertura.");
      if (lockPrice && d.fine && ts(d.fine) < ts(a.fine)) errs.push('Con gara avviata la chiusura può solo essere posticipata.');
      if (d.termine_iscrizione && d.fine && ts(d.termine_iscrizione) > ts(d.fine)) errs.push('Il termine iscrizioni non può essere successivo alla chiusura.');
      if (!lockDep) {
        const tipo = (await P('cauzione_tipo')) === 'fissa' ? 'fissa' : 'percentuale';
        const perc = Math.round(parseFloat(String(await P('cauzione_perc')).replace(',', '.') || '0') * 100);
        const fisso = parseMoney(await P('cauzione_fissa'));
        if (tipo === 'percentuale' && (!(perc >= 0) || perc > 10000)) errs.push('Percentuale cauzione non valida.');
        if (tipo === 'fissa' && fisso === null) errs.push('Importo cauzione non valido.');
        const iban = normIban(await P('iban'));
        const imp = cauzioneAmount(d.prezzo_base ?? pb ?? 0, tipo, perc, fisso);
        if (imp > 0 && !validIban(iban)) errs.push(iban ? 'IBAN per il deposito cauzione non valido.' : 'Inserisci l\'IBAN su cui versare la cauzione (puoi impostarne uno predefinito in Impostazioni).');
        Object.assign(d, { cauzione_tipo: tipo, cauzione_perc: perc, cauzione_importo: imp, iban, intestatario: await P('intestatario'), banca: await P('banca'), bic: (await P('bic')).toUpperCase() });
        if (imp > 0 && !d.intestatario) errs.push("Indica l'intestatario del conto.");
      }
      const publish = (await P('publish')) === '1';
      if (errs.length) {
        errs.forEach((x) => c.flash('error', x));
        const f = await c.form(); const keep = {};
        for (const [k, v] of f.entries()) if (typeof v === 'string' && k !== '_csrf') (keep[k] ||= []).push(v);
        c.sset('asta_form', keep);
        return c.redirect('/aste/admin/asta' + (id ? '?id=' + id : ''));
      }
      if (id) {
        if (!lockPrice && ts(d.fine) !== ts(a.fine)) d.fine_originale = d.fine;
        if (publish && a.stato === 'bozza') d.stato = 'pubblicata';
        await c.update('aste', { ...d, aggiornato_il: now() }, 'id = ?', id);
        await c.audit('asta_modificata', 'asta', id);
      } else {
        id = await c.insert('aste', { ...d, fine_originale: d.fine, stato: publish ? 'pubblicata' : 'bozza', creato_da: c.user.id, creato_il: now() });
        await c.audit('asta_creata', 'asta', id, d.codice);
      }
      const ks = await c.pAll('car_k'), vs = await c.pAll('car_v');
      const ops = [c.stmt('DELETE FROM aste_caratteristiche WHERE asta_id = ?', id)];
      let o = 0;
      ks.forEach((k, i) => { k = k.trim(); const v = (vs[i] || '').trim(); if (k || v) ops.push(c.stmt('INSERT INTO aste_caratteristiche (asta_id, etichetta, valore, ordine) VALUES (?,?,?,?)', id, k.slice(0, 120), v.slice(0, 500), o++)); });
      await c.db.batch(ops);
      (await saveMedia(c, id)).forEach((m) => c.flash('error', m));
      c.sset('asta_form');
      c.flash('success', publish ? 'Asta salvata e pubblicata. Ora assegna i clienti che possono partecipare.' : 'Asta salvata.');
      return c.redirect(`/aste/admin/asta?id=${id}${publish && !a ? '&tab=clienti' : ''}`);
    }
    if (!a) return c.redirect('/aste/admin/aste');

    if (act === 'upload') { (await saveMedia(c, id)).forEach((m) => c.flash('error', m)); c.flash('success', 'Caricamento completato.'); return back('media'); }
    if (act === 'media_save') {
      const f = await c.form(); const ops = [];
      for (const [k, v] of f.entries()) {
        let m = k.match(/^img_cap_(\d+)$/); if (m) ops.push(c.stmt('UPDATE aste_immagini SET didascalia = ? WHERE id = ? AND asta_id = ?', String(v).slice(0, 255), Number(m[1]), id));
        m = k.match(/^img_ord_(\d+)$/); if (m) ops.push(c.stmt('UPDATE aste_immagini SET ordine = ? WHERE id = ? AND asta_id = ?', Number(v) || 0, Number(m[1]), id));
        m = k.match(/^doc_tit_(\d+)$/); if (m) ops.push(c.stmt('UPDATE aste_documenti SET titolo = ? WHERE id = ? AND asta_id = ?', String(v).trim().slice(0, 190) || 'Documento', Number(m[1]), id));
        m = k.match(/^doc_vis_(\d+)$/); if (m) ops.push(c.stmt('UPDATE aste_documenti SET visibilita = ? WHERE id = ? AND asta_id = ?', v === 'partecipanti' ? 'partecipanti' : 'invitati', Number(m[1]), id));
        m = k.match(/^doc_ord_(\d+)$/); if (m) ops.push(c.stmt('UPDATE aste_documenti SET ordine = ? WHERE id = ? AND asta_id = ?', Number(v) || 0, Number(m[1]), id));
      }
      const cov = Number(await c.p('cover')); if (cov) ops.push(c.stmt('UPDATE aste SET copertina_id = ? WHERE id = ?', cov, id));
      if (ops.length) await c.db.batch(ops);
      c.flash('success', 'Media aggiornati.'); return back('media');
    }
    if (act === 'img_delete') {
      const im = await c.first('SELECT * FROM aste_immagini WHERE id = ? AND asta_id = ?', Number(await c.p('img_id')), id);
      if (im) { await deleteFile(c.env, im.file); if (im.thumb !== im.file) await deleteFile(c.env, im.thumb); await c.run('DELETE FROM aste_immagini WHERE id = ?', im.id);
        if (a.copertina_id === im.id) await c.run('UPDATE aste SET copertina_id = NULL WHERE id = ?', id); c.flash('success', 'Immagine eliminata.'); }
      return back('media');
    }
    if (act === 'doc_delete') {
      const d = await c.first('SELECT * FROM aste_documenti WHERE id = ? AND asta_id = ?', Number(await c.p('doc_id')), id);
      if (d) { await deleteFile(c.env, d.file); await c.run('DELETE FROM aste_documenti WHERE id = ?', d.id); await c.audit('documento_eliminato', 'asta', id, d.titolo); c.flash('success', 'Documento eliminato.'); }
      return back('media');
    }
    // ---------- clienti autorizzati
    if (act === 'invite') {
      const ids = (await c.pAll('utenti')).map(Number).filter(Boolean);
      const ops = ids.map((u) => c.stmt("INSERT OR IGNORE INTO aste_inviti (asta_id, utente_id, creato_da, creato_il) SELECT ?, id, ?, ? FROM utenti WHERE id = ? AND ruolo = 'cliente'", id, c.user.id, now(), u));
      if (ops.length) { await c.db.batch(ops); await c.audit('clienti_autorizzati', 'asta', id, ids); }
      if ((await c.p('notifica')) === '1') {
        for (const uid of ids) {
          const u = await c.first('SELECT * FROM utenti WHERE id = ?', uid);
          if (u) sendLater(c, u.email, `Invito alla gara – ${a.codice}`, `Gentile ${displayName(u)},\n\nLo Studio La ha autorizzata a partecipare all'asta ${a.codice} – ${a.titolo}.\nApertura gara: ${fmtDt(a.inizio)}\nTermine iscrizioni: ${fmtDt(a.termine_iscrizione)}\n\nAccesso: ${loginLink(c, a.id)}\nNome utente: ${u.username}`);
        }
      }
      c.flash('success', ids.length ? `${ids.length} clienti autorizzati.` : 'Nessun cliente selezionato.');
      return back('clienti');
    }
    if (act === 'uninvite') {
      const uid = Number(await c.p('utente_id'));
      if (await c.val("SELECT COUNT(*) AS n FROM cauzioni WHERE asta_id = ? AND utente_id = ? AND stato IN ('attesa_pagamento','da_verificare','approvata')", id, uid)) {
        c.flash('error', 'Il cliente ha una richiesta di partecipazione attiva: respingila prima da Cauzioni.');
      } else { await c.run('DELETE FROM aste_inviti WHERE asta_id = ? AND utente_id = ?', id, uid); await c.audit('cliente_rimosso', 'asta', id, uid); c.flash('success', 'Autorizzazione revocata.'); }
      return back('clienti');
    }
    // ---------- stato gara
    if (act === 'status') {
      const to = await c.p('to');
      let ok = (to === 'pubblicata' && ['bozza', 'sospesa'].includes(a.stato)) || (to === 'sospesa' && a.stato === 'pubblicata') || (to === 'annullata' && ['bozza', 'pubblicata', 'sospesa'].includes(a.stato));
      if (to === 'pubblicata' && ts(a.fine) <= Date.now()) { c.flash('error', 'La data di chiusura è già passata: aggiornala prima di pubblicare.'); return back(); }
      if (!ok) { c.flash('error', 'Cambio di stato non consentito.'); return back(); }
      await c.update('aste', { stato: to, aggiornato_il: now() }, 'id = ?', id);
      await c.audit('asta_stato', 'asta', id, `${a.stato} → ${to} ${await c.p('motivo')}`);
      c.flash('success', 'Stato aggiornato: ' + to + '.'); return back('gara');
    }
    if (act === 'close_now' && a.stato === 'pubblicata' && ph === 'in_corso') {
      await c.update('aste', { fine: now() }, 'id = ?', id);
      await c.audit('asta_chiusura_anticipata', 'asta', id, await c.p('motivo'));
      await closeIfDue(c, id); c.flash('success', 'Gara chiusa.'); return back('gara');
    }
    if (act === 'bid_cancel') {
      const motivo = await c.p('motivo');
      if (a.stato === 'chiusa') { c.flash('error', 'Gara già chiusa: le offerte non possono essere annullate.'); return back('gara'); }
      if (!motivo) { c.flash('error', "Indica il motivo dell'annullamento."); return back('gara'); }
      const n = await c.update('offerte', { annullata: 1, annullata_motivo: motivo.slice(0, 255) }, 'id = ? AND asta_id = ? AND annullata = 0', Number(await c.p('bid_id')), id);
      if (n) { await c.audit('offerta_annullata', 'asta', id, { offerta: Number(await c.p('bid_id')), motivo }); c.flash('success', 'Offerta annullata.'); }
      return back('gara');
    }
    if (act === 'delete') {
      if (a.stato !== 'bozza' || (await c.val('SELECT COUNT(*) AS n FROM cauzioni WHERE asta_id = ?', id))) { c.flash('error', 'Si possono eliminare solo bozze senza partecipanti. Usa "Annulla".'); return back(); }
      for (const im of await c.all('SELECT * FROM aste_immagini WHERE asta_id = ?', id)) { await deleteFile(c.env, im.file); await deleteFile(c.env, im.thumb); }
      for (const d of await c.all('SELECT * FROM aste_documenti WHERE asta_id = ?', id)) await deleteFile(c.env, d.file);
      await c.db.batch(['aste_immagini', 'aste_documenti', 'aste_caratteristiche', 'aste_inviti'].map((t) => c.stmt(`DELETE FROM ${t} WHERE asta_id = ?`, id)).concat([c.stmt('DELETE FROM aste WHERE id = ?', id)]));
      await c.audit('asta_eliminata', 'asta', id, a.codice);
      c.flash('success', 'Bozza eliminata.'); return c.redirect('/aste/admin/aste');
    }
    return back();
  }

  // -------------------------------------------------------------- VISTA
  const form = c.sget('asta_form'); if (form) c.sset('asta_form');
  const defaults = a || { codice: `SP21-${new Date().getFullYear()}-${String(((await c.val('SELECT COUNT(*) AS n FROM aste WHERE codice LIKE ?', `SP21-${new Date().getFullYear()}-%`)) || 0) + 1).padStart(2, '0')}`,
    categoria: 'altro', iban: await c.setting('iban'), intestatario: await c.setting('intestatario'), banca: await c.setting('banca'), bic: await c.setting('bic'),
    proroga_soglia_min: 5, proroga_min: 5, proroga_max: 0, cauzione_tipo: 'percentuale', cauzione_perc: 1000 };
  const v = (k) => (form && form[k] ? form[k][0] : defaults[k] ?? '');
  const mv = (k) => (form && form[k] ? form[k][0] : a ? moneyInput(a[k]) : '');
  const dv = (k) => (form && form[k] ? form[k][0] : a ? dtLocal(a[k]) : '');
  const dis = (b) => (b ? ' disabled' : '');
  let car = a ? await c.all('SELECT * FROM aste_caratteristiche WHERE asta_id = ? ORDER BY ordine, id', id) : [];
  if (form?.car_k) car = form.car_k.map((k, i) => ({ etichetta: k, valore: form.car_v?.[i] || '' }));
  const imgs = a ? await c.all('SELECT * FROM aste_immagini WHERE asta_id = ? ORDER BY ordine, id', id) : [];
  const docs = a ? await c.all('SELECT * FROM aste_documenti WHERE asta_id = ? ORDER BY ordine, id', id) : [];
  const nInv = a ? await c.val('SELECT COUNT(*) AS n FROM aste_inviti WHERE asta_id = ?', id) : 0;
  const hidden = `${c.csrfField()}<input type="hidden" name="id" value="${id}">`;
  let body = '';

  if (a) {
    body += `<div class="asta-head">${phaseBadge(a)}<span class="muted">Clienti autorizzati: <strong>${nInv}</strong> · Partecipanti attivi: <strong>${activeDeps}</strong> · Offerte: <strong>${nBids}</strong> · Proroghe: <strong>${a.proroghe}</strong></span></div>
      <nav class="tabs">${[['scheda', 'Scheda e regole'], ['media', `Immagini e documenti (${imgs.length}/${docs.length})`], ['clienti', `Clienti autorizzati (${nInv})`], ['gara', 'Partecipanti e offerte']]
        .map(([k, l]) => `<a href="?id=${id}&tab=${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</nav>`;
    if (!nInv && a.stato !== 'bozza' && tab !== 'clienti') body += `<div class="flash flash-info">Nessun cliente è ancora autorizzato a questa asta: <a href="?id=${id}&tab=clienti">assegna i clienti</a>.</div>`;
  }

  if (!a || tab === 'scheda') {
    const carRow = (k = '', val = '') => `<div class="car-row"><input name="car_k" placeholder="es. Superficie" value="${e(k)}"><input name="car_v" placeholder="es. 120 mq" value="${e(val)}"><button type="button" class="icon-btn" data-car-del aria-label="Rimuovi"><svg class="ic"><use href="#i-x"/></svg></button></div>`;
    const tipoC = v('cauzione_tipo');
    const percV = form?.cauzione_perc?.[0] ?? (Number(v('cauzione_perc') || 1000) / 100).toFixed(2).replace('.', ',');
    body += `<form method="post" action="/aste/admin/asta" enctype="multipart/form-data" class="asta-form" data-asta-form>${hidden}<input type="hidden" name="action" value="save">
    ${lockAll ? `<div class="flash flash-info">Asta ${e(a.stato)}: la scheda è in sola lettura.</div>` : ''}
    <section class="panel form-grid"><div class="panel-head full"><h2>Il bene</h2></div>
      <div class="field"><label>Codice lotto *</label><input name="codice" required maxlength="40" class="mono upper" value="${e(v('codice'))}"></div>
      <div class="field"><label>Categoria</label><select name="categoria">${Object.entries(CATEGORIE).map(([k, l]) => `<option value="${k}"${v('categoria') === k ? ' selected' : ''}>${e(l)}</option>`).join('')}</select></div>
      <div class="field full"><label>Titolo *</label><input name="titolo" required maxlength="190" value="${e(v('titolo'))}"></div>
      <div class="field full"><label>Sottotitolo</label><input name="sottotitolo" maxlength="255" value="${e(v('sottotitolo'))}"></div>
      <div class="field"><label>Ubicazione</label><input name="ubicazione" maxlength="255" value="${e(v('ubicazione'))}"></div>
      <div class="field"><label>Procedura / riferimento</label><input name="procedura_rif" maxlength="255" value="${e(v('procedura_rif'))}"></div>
      <div class="field full"><label>Referente (visibile ai clienti)</label><input name="referente" maxlength="190" value="${e(v('referente'))}"></div>
      <div class="field full"><label>Descrizione</label><textarea name="descrizione" rows="8">${e(v('descrizione'))}</textarea><small class="muted">Righe vuote = nuovo paragrafo.</small></div>
      <div class="field full"><label>Caratteristiche del bene</label><div class="car-rows" data-car-rows>${(car.length ? car : [{}]).map((x) => carRow(x.etichetta, x.valore)).join('')}</div>
        <template data-car-tpl>${carRow()}</template><button type="button" class="btn btn-sm btn-ghost" data-car-add>+ Aggiungi caratteristica</button></div>
      <div class="field full"><label>Condizioni di vendita specifiche</label><textarea name="condizioni" rows="5">${e(v('condizioni'))}</textarea></div></section>
    <section class="panel form-grid"><div class="panel-head full"><h2>Regole di gara</h2>${lockPrice ? '<span class="badge badge-soon">Bloccate: gara avviata o offerte presenti</span>' : ''}</div>
      <div class="field"><label>Prezzo base (€) *</label><input name="prezzo_base" inputmode="decimal" required value="${e(mv('prezzo_base'))}"${dis(lockPrice)} data-prezzo-base></div>
      <div class="field"><label>Offerta minima (€)</label><input name="offerta_minima" inputmode="decimal" value="${e(mv('offerta_minima'))}"${dis(lockPrice)} placeholder="= prezzo base"><small class="muted">Prima offerta ammessa. Vuoto = prezzo base.</small></div>
      <div class="field"><label>Rilancio minimo (€) *</label><input name="rilancio_minimo" inputmode="decimal" required value="${e(mv('rilancio_minimo'))}"${dis(lockPrice)}></div>
      <div class="field"><label>Termine iscrizioni (cauzione)</label><input type="datetime-local" name="termine_iscrizione" value="${e(dv('termine_iscrizione'))}"><small class="muted">Vuoto = apertura gara. Orari di Roma.</small></div>
      <div class="field"><label>Apertura gara *</label><input type="datetime-local" name="inizio" required value="${e(dv('inizio'))}"${dis(lockPrice)}></div>
      <div class="field"><label>Chiusura gara *</label><input type="datetime-local" name="fine" required value="${e(dv('fine'))}"></div>
      <div class="field"><label>Proroga: soglia finale (min)</label><input type="number" min="0" max="120" name="proroga_soglia_min" value="${e(v('proroga_soglia_min'))}"></div>
      <div class="field"><label>Proroga: durata (min)</label><input type="number" min="0" max="120" name="proroga_min" value="${e(v('proroga_min'))}"><small class="muted">0 = nessuna proroga.</small></div>
      <div class="field"><label>Numero massimo proroghe</label><input type="number" min="0" name="proroga_max" value="${e(v('proroga_max'))}"><small class="muted">0 = illimitate.</small></div></section>
    <section class="panel form-grid"><div class="panel-head full"><h2>Cauzione e coordinate per il deposito</h2>${lockDep ? '<span class="badge badge-soon">Bloccata: ci sono partecipanti attivi</span>' : ''}</div>
      <div class="field full"><div class="seg seg-radio" data-cau-tipo>
        <label><input type="radio" name="cauzione_tipo" value="percentuale"${tipoC !== 'fissa' ? ' checked' : ''}${dis(lockDep)}> Percentuale del prezzo base</label>
        <label><input type="radio" name="cauzione_tipo" value="fissa"${tipoC === 'fissa' ? ' checked' : ''}${dis(lockDep)}> Importo fisso</label></div></div>
      <div class="field" data-cau-perc><label>Percentuale (%)</label><input name="cauzione_perc" inputmode="decimal" value="${e(percV)}"${dis(lockDep)}></div>
      <div class="field" data-cau-fissa><label>Importo fisso (€)</label><input name="cauzione_fissa" inputmode="decimal" value="${e(form?.cauzione_fissa?.[0] ?? (a && a.cauzione_tipo === 'fissa' ? moneyInput(a.cauzione_importo) : ''))}"${dis(lockDep)}></div>
      <div class="field"><label>Cauzione risultante</label><output class="strong" data-cau-out>${a ? money(a.cauzione_importo) : '—'}</output></div>
      <div class="field full"><label>IBAN per il versamento *</label><input name="iban" class="mono upper" maxlength="42" value="${e(fmtIban(v('iban')))}"${dis(lockDep)} data-iban></div>
      <div class="field full"><label>Intestatario del conto *</label><input name="intestatario" maxlength="190" value="${e(v('intestatario'))}"${dis(lockDep)}></div>
      <div class="field"><label>Banca</label><input name="banca" maxlength="190" value="${e(v('banca'))}"${dis(lockDep)}></div>
      <div class="field"><label>BIC / SWIFT</label><input name="bic" maxlength="11" class="mono upper" value="${e(v('bic'))}"${dis(lockDep)}></div>
      <p class="full muted small">Il cliente vede queste coordinate con una causale univoca e ha ${e(await c.setting('finestra_cauzione_min'))} minuti per caricare la contabile. Se la cauzione è 0 l'abilitazione è immediata.</p></section>
    ${!a ? `<section class="panel form-grid"><div class="panel-head full"><h2>Immagini e documenti</h2></div>
      <div class="field full"><label>Immagini (JPG, PNG, WebP – anche multiple, ridimensionate automaticamente)</label><input type="file" name="images" multiple accept="image/jpeg,image/png,image/webp" data-resize></div>
      <div class="field full"><label>Documenti (perizia, planimetrie, avviso di vendita…)</label><input type="file" name="docs" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.p7m,image/*"></div>
      <div class="field"><label>Visibilità documenti</label><select name="doc_vis"><option value="invitati">Tutti i clienti autorizzati</option><option value="partecipanti">Solo partecipanti abilitati (cauzione approvata)</option></select></div></section>` : ''}
    <section class="panel form-grid"><div class="field full"><label>Note interne (non visibili ai clienti)</label><textarea name="note_interne" rows="3">${e(v('note_interne'))}</textarea></div></section>
    ${!lockAll ? `<div class="sticky-actions"><button class="btn" type="submit" name="publish" value="0">${a && a.stato !== 'bozza' ? 'Salva modifiche' : 'Salva bozza'}</button>
      ${!a || a.stato === 'bozza' ? '<button class="btn btn-gold" type="submit" name="publish" value="1">Salva e pubblica</button>' : ''}</div>` : ''}
    </form>
    ${a && a.stato === 'bozza' ? `<form method="post" action="/aste/admin/asta" class="danger-zone" data-confirm="Eliminare definitivamente questa bozza?">${hidden}<input type="hidden" name="action" value="delete"><button class="linklike danger" type="submit">Elimina bozza</button></form>` : ''}`;
  }

  if (a && tab === 'media') {
    body += `<div class="grid-2">
      <form method="post" action="/aste/admin/asta" enctype="multipart/form-data" class="panel form-grid">${hidden}<input type="hidden" name="action" value="upload">
        <div class="panel-head full"><h2>Carica immagini</h2></div><div class="field full"><input type="file" name="images" multiple accept="image/jpeg,image/png,image/webp" required data-resize></div>
        <p class="full muted small">Le immagini vengono ridimensionate nel browser (max 2000 px) e ripulite dai metadati prima dell'invio.</p>
        <div class="field full"><button class="btn btn-sm" type="submit"><svg class="ic"><use href="#i-upload"/></svg> Carica</button></div></form>
      <form method="post" action="/aste/admin/asta" enctype="multipart/form-data" class="panel form-grid">${hidden}<input type="hidden" name="action" value="upload">
        <div class="panel-head full"><h2>Carica documento</h2></div>
        <div class="field full"><label>Titolo</label><input name="doc_title_one" placeholder="es. Perizia di stima" maxlength="190"></div>
        <div class="field"><label>Visibilità</label><select name="doc_vis"><option value="invitati">Tutti i clienti autorizzati</option><option value="partecipanti">Solo partecipanti abilitati</option></select></div>
        <div class="field"><label>File</label><input type="file" name="docs" required accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.p7m,image/*"></div>
        <div class="field full"><button class="btn btn-sm" type="submit"><svg class="ic"><use href="#i-upload"/></svg> Carica</button></div></form></div>
    <form method="post" action="/aste/admin/asta" class="panel">${hidden}<input type="hidden" name="action" value="media_save">
      <div class="panel-head"><h2>Immagini (${imgs.length})</h2></div>${imgs.length ? '' : '<p class="muted">Nessuna immagine.</p>'}
      <div class="img-admin">${imgs.map((im, i) => `<div class="img-item"><img src="${mediaUrl(im.thumb)}" alt="" width="320" height="210" loading="lazy">
        <label class="check small"><input type="radio" name="cover" value="${im.id}"${a.copertina_id === im.id || (!a.copertina_id && i === 0) ? ' checked' : ''}> Copertina</label>
        <input name="img_cap_${im.id}" placeholder="Didascalia" value="${e(im.didascalia)}" maxlength="255">
        <div class="row-mini"><label class="small">Ordine <input type="number" name="img_ord_${im.id}" value="${im.ordine}" class="w-ord"></label><button class="linklike danger small" type="submit" form="del-img-${im.id}">Elimina</button></div></div>`).join('')}</div>
      <div class="panel-head"><h2>Documenti (${docs.length})</h2></div>
      ${docs.length ? `<table class="table compact"><thead><tr><th>Titolo</th><th>File</th><th>Visibilità</th><th>Ordine</th><th></th></tr></thead><tbody>${docs.map((d) => `<tr>
        <td><input name="doc_tit_${d.id}" value="${e(d.titolo)}" maxlength="190"></td><td class="small"><a href="/aste/documento?d=${d.id}" target="_blank">${e(d.nome_originale)}</a><br>${humanSize(d.dimensione)}</td>
        <td><select name="doc_vis_${d.id}"><option value="invitati"${d.visibilita !== 'partecipanti' ? ' selected' : ''}>Clienti autorizzati</option><option value="partecipanti"${d.visibilita === 'partecipanti' ? ' selected' : ''}>Partecipanti abilitati</option></select></td>
        <td><input type="number" name="doc_ord_${d.id}" value="${d.ordine}" class="w-ord"></td><td><button class="linklike danger small" type="submit" form="del-doc-${d.id}">Elimina</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nessun documento.</p>'}
      ${imgs.length || docs.length ? '<div class="sticky-actions"><button class="btn" type="submit">Salva didascalie, ordine e visibilità</button></div>' : ''}</form>
    ${imgs.map((im) => `<form method="post" action="/aste/admin/asta" id="del-img-${im.id}" data-confirm="Eliminare l'immagine?" hidden>${hidden}<input type="hidden" name="action" value="img_delete"><input type="hidden" name="img_id" value="${im.id}"></form>`).join('')}
    ${docs.map((d) => `<form method="post" action="/aste/admin/asta" id="del-doc-${d.id}" data-confirm="Eliminare il documento?" hidden>${hidden}<input type="hidden" name="action" value="doc_delete"><input type="hidden" name="doc_id" value="${d.id}"></form>`).join('')}`;
  }

  if (a && tab === 'clienti') {
    const inv = await c.all(`SELECT u.*, i.creato_il AS invitato_il,
        (SELECT stato FROM cauzioni x WHERE x.asta_id = ? AND x.utente_id = u.id ORDER BY x.id DESC LIMIT 1) AS cstato
      FROM aste_inviti i JOIN utenti u ON u.id = i.utente_id WHERE i.asta_id = ? ORDER BY u.cognome, u.ragione_sociale`, id, id);
    const avail = await c.all(`SELECT * FROM utenti WHERE ruolo = 'cliente' AND stato = 'attivo' AND id NOT IN (SELECT utente_id FROM aste_inviti WHERE asta_id = ?)
      ORDER BY cognome, nome, ragione_sociale`, id);
    body += `<div class="panel"><div class="panel-head"><h2>Link di accesso per i clienti</h2></div>
      <dl class="bank">${copyRow('Pagina di accesso', loginLink(c, id), undefined, 'mono')}</dl>
      <p class="small muted">Invia questo link con le credenziali: dopo il login il cliente entra direttamente in questa gara. Possono accedere solo i clienti autorizzati qui sotto.</p></div>
    <div class="grid-2 wide-left">
      <section class="panel"><div class="panel-head"><h2>Clienti autorizzati (${inv.length})</h2></div>
        ${inv.length ? `<table class="table compact"><thead><tr><th>Cliente</th><th>Username</th><th>Partecipazione</th><th></th></tr></thead><tbody>${inv.map((u) => `<tr>
          <td><a href="/aste/admin/utente?id=${u.id}">${e(displayName(u))}</a><br><span class="muted small">${e(u.email)}</span></td><td class="mono small">${e(u.username)}</td>
          <td>${u.cstato ? depositBadge(u.cstato) : '<span class="muted small">non ancora richiesta</span>'}</td>
          <td><form method="post" action="/aste/admin/asta" data-confirm="Revocare l'accesso a questa asta?">${hidden}<input type="hidden" name="action" value="uninvite"><input type="hidden" name="utente_id" value="${u.id}"><button class="linklike danger small">Revoca</button></form></td></tr>`).join('')}</tbody></table>`
          : '<p class="muted">Nessun cliente autorizzato: nessuno può vedere questa asta.</p>'}</section>
      <form method="post" action="/aste/admin/asta" class="panel form-grid">${hidden}<input type="hidden" name="action" value="invite">
        <div class="panel-head full"><h2>Autorizza clienti</h2><a class="btn btn-sm btn-ghost" href="/aste/admin/utente?asta=${id}">+ Nuovo cliente</a></div>
        ${avail.length ? `<div class="field full"><input type="search" placeholder="Filtra per nome, email, CF" data-filter-list="inv-list"></div>
          <div class="check-list full" id="inv-list">${avail.map((u) => `<label class="check" data-filter-text="${e((displayName(u) + ' ' + u.email + ' ' + u.codice_fiscale + ' ' + u.username).toLowerCase())}"><input type="checkbox" name="utenti" value="${u.id}"> <span>${e(displayName(u))} <small class="muted">${e(u.email)}</small></span></label>`).join('')}</div>
          <label class="check full"><input type="checkbox" name="notifica" value="1" checked> Invia email di invito con il link di accesso</label>
          <div class="field full"><button class="btn btn-gold" type="submit">Autorizza selezionati</button></div>`
          : '<p class="full muted">Tutti i clienti attivi sono già autorizzati. Crea un nuovo cliente per aggiungerlo.</p>'}</form></div>`;
  }

  if (a && tab === 'gara') {
    const deps = await c.all('SELECT ca.*, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username, u.email FROM cauzioni ca JOIN utenti u ON u.id = ca.utente_id WHERE ca.asta_id = ? ORDER BY ca.id DESC', id);
    const bids = await c.all('SELECT o.*, ca.numero_offerente, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username FROM offerte o JOIN cauzioni ca ON ca.id = o.cauzione_id JOIN utenti u ON u.id = o.utente_id WHERE o.asta_id = ? ORDER BY o.id DESC', id);
    const best = await bestBid(c, id);
    const promptForm = (action, label, prompt, extra = '', cls = 'btn btn-sm btn-ghost') => `<form method="post" action="/aste/admin/asta" data-prompt="${e(prompt)}">${hidden}<input type="hidden" name="action" value="${action}">${extra}<input type="hidden" name="motivo"><button class="${cls}">${label}</button></form>`;
    body += `<div class="stats">${statCard('Offerta più alta', best ? money(best.importo) : '—', '', 'live')}${statCard('Minimo prossimo rilancio', money(nextMin(a, best)))}${statCard('Chiusura', fmtDt(a.fine, true))}
      ${a.stato === 'chiusa' ? statCard('Esito', a.esito === 'aggiudicata' ? 'Aggiudicata ' + money(a.prezzo_aggiudicazione) : 'Deserta', '', 'warn') : ''}</div>
    <div class="panel"><div class="panel-head"><h2>Azioni sulla gara</h2><a class="btn btn-sm btn-ghost" href="/aste/admin/export?asta=${id}">Esporta verbale offerte (CSV)</a></div><div class="btn-row">
      ${['bozza', 'sospesa'].includes(a.stato) ? `<form method="post" action="/aste/admin/asta">${hidden}<input type="hidden" name="action" value="status"><input type="hidden" name="to" value="pubblicata"><button class="btn btn-sm btn-gold">${a.stato === 'bozza' ? 'Pubblica' : 'Riprendi gara'}</button></form>` : ''}
      ${a.stato === 'pubblicata' ? promptForm('status', 'Sospendi', 'Motivo della sospensione', '<input type="hidden" name="to" value="sospesa">') : ''}
      ${a.stato === 'pubblicata' && ph === 'in_corso' ? promptForm('close_now', 'Chiudi ora', 'Motivo della chiusura anticipata (la gara verrà chiusa ora e aggiudicata al miglior offerente)') : ''}
      ${['bozza', 'pubblicata', 'sospesa'].includes(a.stato) ? promptForm('status', 'Annulla asta', "Motivo dell'annullamento dell'asta", '<input type="hidden" name="to" value="annullata">', 'btn btn-sm btn-ghost danger') : ''}</div></div>
    <div class="panel"><div class="panel-head"><h2>Partecipanti (${deps.length})</h2></div><div class="table-wrap"><table class="table compact">
      <thead><tr><th>N.</th><th>Cliente</th><th>Cauzione</th><th>Causale</th><th>Stato</th><th>Aperta / caricata</th><th></th></tr></thead><tbody>
      ${deps.map((d) => `<tr><td>${d.numero_offerente || '—'}</td><td><a href="/aste/admin/utente?id=${d.utente_id}">${e(displayName(d))}</a><br><span class="muted small">${e(d.email)}</span></td>
        <td>${money(d.importo)}</td><td class="mono small">${e(d.causale)}</td><td>${depositBadge(d.stato)}</td><td class="small">${fmtDt(d.aperta_il)}<br>${fmtDt(d.caricata_il)}</td>
        <td><a class="btn btn-sm btn-ghost" href="/aste/admin/cauzioni?id=${d.id}">Apri</a></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nessun partecipante.</td></tr>'}</tbody></table></div></div>
    <div class="panel"><div class="panel-head"><h2>Offerte (${bids.length})</h2></div><div class="table-wrap"><table class="table compact">
      <thead><tr><th>Data e ora</th><th>Offerente</th><th>Importo</th><th>IP</th><th>Note</th><th></th></tr></thead><tbody>
      ${bids.map((b) => `<tr class="${b.annullata ? 'strike' : ''}"><td class="mono small">${fmtDt(b.creato_il, true)}.${String(b.creato_ms).padStart(3, '0')}</td>
        <td>n. ${b.numero_offerente} – ${e(displayName(b))}</td><td class="strong">${money(b.importo)}</td><td class="mono small">${e(b.ip)}</td>
        <td class="small">${b.prorogata ? 'Ha prorogato la chiusura. ' : ''}${b.annullata ? 'Annullata: ' + e(b.annullata_motivo) : ''}</td>
        <td>${!b.annullata && a.stato !== 'chiusa' ? promptForm('bid_cancel', 'Annulla', "Motivo dell'annullamento dell'offerta", `<input type="hidden" name="bid_id" value="${b.id}">`, 'linklike danger small') : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nessuna offerta.</td></tr>'}</tbody></table></div></div>`;
  }
  return adminPage(c, a ? `${a.codice} – ${a.titolo}` : 'Nuova asta', 'aste', body, a ? { 'Anteprima cliente': '/aste/lotto?id=' + id } : {});
}

// ============================================================== CAUZIONI
export async function cauzioni(c) {
  const g = needStaff(c); if (g) return g;
  await expireDeposits(c);
  const id = Number(c.q('id') || (await c.p('id'))) || 0;
  if (c.isPost && id) {
    if (!(await c.csrfOk())) return post419(c);
    const act = await c.p('action');
    const d = await c.first('SELECT * FROM cauzioni WHERE id = ?', id);
    if (!d) return c.redirect('/aste/admin/cauzioni');
    if (act === 'approve') { const r = await approveDeposit(c, id, await c.p('note')); c.flash(r.ok ? 'success' : 'error', r.ok ? 'Cauzione approvata: cliente abilitato alla gara.' : r.error); }
    else if (act === 'reject') {
      const m = await c.p('motivo');
      if (!m) c.flash('error', "Indica il motivo del rifiuto (verrà comunicato al cliente).");
      else { const r = await rejectDeposit(c, id, m); c.flash(r.ok ? 'success' : 'error', r.ok ? 'Cauzione respinta, cliente avvisato.' : r.error); }
    } else if (act === 'refund' || act === 'retain') {
      const a = await c.first('SELECT stato FROM aste WHERE id = ?', d.asta_id);
      if (d.stato !== 'approvata' || !['chiusa', 'annullata'].includes(a.stato)) c.flash('error', 'Possibile solo per cauzioni approvate su aste chiuse o annullate.');
      else {
        await c.update('cauzioni', { stato: act === 'refund' ? 'restituita' : 'trattenuta', restituita_il: now(), note_admin: `${d.note_admin || ''}\n${await c.p('note')}`.trim() }, 'id = ?', id);
        await c.audit(act === 'refund' ? 'cauzione_restituita' : 'cauzione_trattenuta', 'cauzione', id, await c.p('note'));
        c.flash('success', act === 'refund' ? 'Cauzione segnata come restituita.' : 'Cauzione segnata come trattenuta.');
      }
    } else if (act === 'extend' && d.stato === 'attesa_pagamento') {
      const min = Math.max(5, Math.min(1440, Number(await c.p('min')) || 20));
      await c.update('cauzioni', { scade_il: plusMinutes(min, ts(d.scade_il) > Date.now() ? d.scade_il : null) }, 'id = ?', id);
      await c.audit('cauzione_prorogata', 'cauzione', id); c.flash('success', 'Finestra di pagamento prorogata.');
    } else if (act === 'note') { await c.update('cauzioni', { note_admin: await c.p('note') }, 'id = ?', id); c.flash('success', 'Nota salvata.'); }
    return c.redirect('/aste/admin/cauzioni?id=' + id);
  }

  if (id) {
    const d = await c.first(`SELECT ca.*, a.codice, a.titolo, a.stato AS asta_stato, a.aggiudicatario_id, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username, u.email,
        u.telefono, u.codice_fiscale, u.partita_iva, u.iban_rimborso, u.doc_file, u.doc_tipo, u.doc_numero
      FROM cauzioni ca JOIN aste a ON a.id = ca.asta_id JOIN utenti u ON u.id = ca.utente_id WHERE ca.id = ?`, id);
    if (!d) { c.flash('error', 'Cauzione non trovata.'); return c.redirect('/aste/admin/cauzioni'); }
    const ver = d.verificata_da ? await c.first('SELECT * FROM utenti WHERE id = ?', d.verificata_da) : null;
    const h = `${c.csrfField()}<input type="hidden" name="id" value="${id}">`;
    const isImg = d.contabile_mime.startsWith('image/');
    return adminPage(c, 'Cauzione ' + d.causale, 'cauz', `<div class="grid-2 wide-left"><div>
      <section class="panel"><div class="panel-head"><h2>Contabile</h2>${depositBadge(d.stato)}</div>
        ${d.contabile_file ? `<div class="receipt">${isImg ? `<a href="/aste/documento?contabile=${id}" target="_blank"><img src="/aste/documento?contabile=${id}" alt="Contabile"></a>` : `<iframe src="/aste/documento?contabile=${id}" title="Contabile"></iframe>`}</div>
          <p class="small"><a href="/aste/documento?contabile=${id}" target="_blank">Apri in una nuova scheda</a> · ${e(d.contabile_nome)}</p>`
          : `<p class="muted">Nessuna contabile caricata.${d.stato === 'attesa_pagamento' ? ' Finestra aperta fino alle ' + fmtDt(d.scade_il, true) + '.' : ''}</p>`}</section>
      <section class="panel"><h2>Dati del versamento</h2><table class="specs">
        <tr><th>Lotto</th><td><a href="/aste/admin/asta?id=${d.asta_id}&tab=gara">${e(d.codice)} – ${e(d.titolo)}</a></td></tr>
        <tr><th>Importo atteso</th><td class="strong">${money(d.importo)}</td></tr><tr><th>Causale attesa</th><td class="mono strong">${e(d.causale)}</td></tr>
        <tr><th>Conto beneficiario</th><td class="mono">${e(fmtIban(d.iban))}<br><span class="small">${e(d.intestatario)}</span></td></tr>
        <tr><th>CRO / TRN dichiarato</th><td class="mono">${e(d.cro_trn) || '—'}</td></tr><tr><th>Data bonifico</th><td>${fmtD(d.data_bonifico)}</td></tr>
        <tr><th>IBAN ordinante</th><td class="mono">${d.iban_ordinante ? e(fmtIban(d.iban_ordinante)) : '—'}</td></tr>
        <tr><th>Finestra</th><td>${fmtDt(d.aperta_il, true)} → ${fmtDt(d.scade_il, true)}</td></tr><tr><th>Contabile caricata</th><td>${fmtDt(d.caricata_il, true)}</td></tr>
        ${d.verificata_il ? `<tr><th>Verificata</th><td>${fmtDt(d.verificata_il)}${ver ? ' da ' + e(displayName(ver)) : ''}</td></tr>` : ''}
        ${d.motivo_rifiuto ? `<tr><th>Motivo rifiuto</th><td>${e(d.motivo_rifiuto)}</td></tr>` : ''}${d.numero_offerente ? `<tr><th>Numero offerente</th><td>${d.numero_offerente}</td></tr>` : ''}</table></section>
    </div><div>
      <section class="panel"><h2>Esito verifica</h2>
        ${['da_verificare', 'attesa_pagamento', 'respinta', 'scaduta'].includes(d.stato) ? `<form method="post" action="/aste/admin/cauzioni" class="form-grid">${h}<input type="hidden" name="action" value="approve">
          <div class="field full"><label>Nota interna (facoltativa)</label><input name="note" maxlength="500" placeholder="es. accredito verificato su estratto conto"></div>
          <div class="field full"><button class="btn btn-gold btn-block" type="submit"><svg class="ic"><use href="#i-check"/></svg> Approva e abilita alla gara</button></div></form>` : ''}
        ${['da_verificare', 'attesa_pagamento', 'approvata'].includes(d.stato) ? `<form method="post" action="/aste/admin/cauzioni" class="form-grid">${h}<input type="hidden" name="action" value="reject">
          <div class="field full"><label>Motivo del rifiuto (inviato al cliente)</label><textarea name="motivo" rows="2" maxlength="500" required placeholder="es. importo non corrispondente / accredito non pervenuto"></textarea></div>
          <div class="field full"><button class="btn btn-ghost btn-block danger" type="submit">Respingi</button></div></form>` : ''}
        ${d.stato === 'attesa_pagamento' ? `<form method="post" action="/aste/admin/cauzioni" class="inline-form">${h}<input type="hidden" name="action" value="extend"><label class="small">Proroga finestra di <input type="number" name="min" value="20" min="5" max="1440" class="w-ord"> min</label> <button class="btn btn-sm btn-ghost">Proroga</button></form>` : ''}
        ${d.stato === 'approvata' && ['chiusa', 'annullata'].includes(d.asta_stato) ? `<p class="small">${d.aggiudicatario_id === d.utente_id ? '<strong>Aggiudicatario</strong>: la cauzione va normalmente imputata al prezzo.' : 'Non aggiudicatario: restituire la cauzione.'}</p>
          <form method="post" action="/aste/admin/cauzioni" class="form-grid">${h}<div class="field full"><label>Nota (es. CRO del rimborso)</label><input name="note" maxlength="300"></div>
          <div class="btn-row full"><button class="btn btn-sm" name="action" value="refund">Segna come restituita</button><button class="btn btn-sm btn-ghost" name="action" value="retain">Segna come trattenuta</button></div></form>` : ''}</section>
      <section class="panel"><h2>Cliente</h2><table class="specs">
        <tr><th>Nominativo</th><td><a href="/aste/admin/utente?id=${d.utente_id}">${e(displayName(d))}</a></td></tr>
        ${d.tipo === 'giuridica' ? `<tr><th>Legale rappr.</th><td>${e(d.nome + ' ' + d.cognome)}</td></tr><tr><th>P. IVA</th><td>${e(d.partita_iva)}</td></tr>` : ''}
        <tr><th>Codice fiscale</th><td class="mono">${e(d.codice_fiscale)}</td></tr><tr><th>Email</th><td>${e(d.email)}</td></tr><tr><th>Telefono</th><td>${e(d.telefono)}</td></tr>
        <tr><th>IBAN rimborso</th><td class="mono">${d.iban_rimborso ? e(fmtIban(d.iban_rimborso)) : '—'}</td></tr>
        <tr><th>Documento</th><td>${d.doc_file ? `<a href="/aste/documento?identita=${d.utente_id}" target="_blank">${e(d.doc_tipo + ' ' + d.doc_numero)}</a>` : '—'}</td></tr></table></section>
      <form method="post" action="/aste/admin/cauzioni" class="panel form-grid">${h}<input type="hidden" name="action" value="note">
        <div class="field full"><label>Note interne</label><textarea name="note" rows="3">${e(d.note_admin || '')}</textarea></div><div class="field full"><button class="btn btn-sm btn-ghost">Salva nota</button></div></form>
    </div></div>`, { "Torna all'elenco": '/aste/admin/cauzioni' });
  }

  const stato = c.q('stato', 'da_verificare'), astaF = Number(c.q('asta')) || 0;
  const where = ['1=1'], p = [];
  if (stato !== 'tutte' && STATI_CAUZIONE[stato]) { where.push('ca.stato = ?'); p.push(stato); }
  if (astaF) { where.push('ca.asta_id = ?'); p.push(astaF); }
  const list = await c.all(`SELECT ca.*, a.codice, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username, u.email FROM cauzioni ca JOIN aste a ON a.id = ca.asta_id JOIN utenti u ON u.id = ca.utente_id
    WHERE ${where.join(' AND ')} ORDER BY COALESCE(ca.caricata_il, ca.aperta_il) DESC LIMIT 300`, ...p);
  const counts = Object.fromEntries((await c.all('SELECT stato, COUNT(*) AS n FROM cauzioni GROUP BY stato')).map((r) => [r.stato, r.n]));
  const segs = [['da_verificare', 'Da verificare'], ['attesa_pagamento', 'Finestre aperte'], ['approvata', 'Approvate'], ['respinta', 'Respinte'], ['scaduta', 'Scadute'], ['restituita', 'Restituite'], ['tutte', 'Tutte']];
  return adminPage(c, 'Cauzioni', 'cauz', `<div class="toolbar"><div class="seg">${segs.map(([k, l]) => `<a href="?stato=${k}${astaF ? '&asta=' + astaF : ''}" class="${stato === k ? 'on' : ''}">${l}${counts[k] ? ` <b class="cnt-in">${counts[k]}</b>` : ''}</a>`).join('')}</div></div>
    <div class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Data</th><th>Cliente</th><th>Lotto</th><th>Importo</th><th>Causale</th><th>Stato</th><th></th></tr></thead><tbody>
    ${list.map((d) => `<tr><td class="small">${fmtDt(d.caricata_il || d.aperta_il)}</td><td>${e(displayName(d))}<br><span class="muted small">${e(d.email)}</span></td>
      <td><a href="/aste/admin/asta?id=${d.asta_id}&tab=gara">${e(d.codice)}</a></td><td>${money(d.importo)}</td><td class="mono small">${e(d.causale)}</td>
      <td>${depositBadge(d.stato)}${d.stato === 'attesa_pagamento' ? `<br><span class="small">scade <span class="js-countdown" data-end="${ts(d.scade_il)}" data-now="${Date.now()}">${fmtDt(d.scade_il)}</span></span>` : ''}</td>
      <td><a class="btn btn-sm${d.stato === 'da_verificare' ? '' : ' btn-ghost'}" href="?id=${d.id}">${d.stato === 'da_verificare' ? 'Verifica' : 'Apri'}</a></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nessuna cauzione in questo stato.</td></tr>'}</tbody></table></div></div>`);
}

// ============================================================== UTENTI
export async function utenti(c) {
  const g = needStaff(c); if (g) return g;
  const ruolo = c.q('ruolo', 'cliente'), s = c.q('s');
  const where = ['1=1'], p = [];
  if (ruolo === 'staff') where.push("ruolo IN ('admin','operatore')"); else if (ruolo === 'cliente') where.push("ruolo = 'cliente'");
  if (s) { where.push('(nome LIKE ?1 OR cognome LIKE ?1 OR ragione_sociale LIKE ?1 OR email LIKE ?1 OR username LIKE ?1 OR codice_fiscale LIKE ?1 OR partita_iva LIKE ?1)'); p.push(`%${s}%`); }
  const list = await c.all(`SELECT u.*, (SELECT COUNT(*) FROM aste_inviti i WHERE i.utente_id = u.id) AS inviti,
    (SELECT COUNT(*) FROM cauzioni x WHERE x.utente_id = u.id AND x.stato = 'approvata') AS abil FROM utenti u WHERE ${where.join(' AND ')} ORDER BY u.id DESC LIMIT 500`, ...p);
  return adminPage(c, 'Clienti e utenti', 'utenti', `<form class="toolbar" method="get"><div class="seg">${[['cliente', 'Clienti'], ['staff', 'Staff'], ['tutti', 'Tutti']].map(([k, l]) => `<a href="?ruolo=${k}" class="${ruolo === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <input type="hidden" name="ruolo" value="${e(ruolo)}"><input type="search" name="s" value="${e(s)}" placeholder="Nome, email, CF, P. IVA, username"></form>
    <div class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Nominativo</th><th>Username</th><th>CF / P. IVA</th><th>Contatti</th><th>Stato</th><th>Aste assegnate</th><th>Creato</th><th></th></tr></thead><tbody>
    ${list.map((x) => `<tr><td><a href="/aste/admin/utente?id=${x.id}"><strong>${e(displayName(x))}</strong></a>${x.ruolo !== 'cliente' ? ` <span class="badge badge-off">${e(x.ruolo)}</span>` : ''}</td>
      <td class="mono small">${e(x.username)}</td><td class="mono small">${e(x.codice_fiscale)}${x.partita_iva ? '<br>' + e(x.partita_iva) : ''}</td>
      <td class="small">${e(x.email)}<br>${e(x.telefono)}</td><td>${userBadge(x.stato)}</td><td>${x.ruolo === 'cliente' ? `${x.inviti} <span class="muted small">(${x.abil} abilitazioni)</span>` : '—'}</td>
      <td class="small">${fmtD(x.creato_il)}</td><td><a class="btn btn-sm btn-ghost" href="/aste/admin/utente?id=${x.id}">Apri</a></td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nessun utente.</td></tr>'}</tbody></table></div></div>`, { '+ Nuovo cliente': '/aste/admin/utente' });
}

export async function utente(c) {
  const g = needStaff(c); if (g) return g;
  const me = c.user;
  let id = Number(c.q('id') || (await c.p('id'))) || 0;
  const x = id ? await c.first('SELECT * FROM utenti WHERE id = ?', id) : null;
  if (id && !x) { c.flash('error', 'Utente non trovato.'); return c.redirect('/aste/admin/utenti'); }
  if (x && x.ruolo !== 'cliente' && !isAdmin(me) && x.id !== me.id) return c.text("Solo un amministratore può gestire gli account dello staff.", 403);
  let err = {}, d = x || { tipo: 'fisica', nazione: 'Italia', ruolo: 'cliente', stato: 'attivo' };
  const presetAsta = Number(c.q('asta')) || 0;

  if (c.isPost) {
    if (!(await c.csrfOk())) return post419(c);
    const act = await c.p('action', 'save');
    if (act === 'save') {
      d = { ...(await userInput(c)), note_admin: await c.p('note_admin') };
      let ruolo = ['cliente', 'operatore', 'admin'].includes(await c.p('ruolo')) ? await c.p('ruolo') : 'cliente';
      if (!isAdmin(me)) ruolo = x?.ruolo || 'cliente';
      const stato = (await c.p('stato')) === 'sospeso' ? 'sospeso' : 'attivo';
      const strict = ruolo === 'cliente' && (await c.p('anagrafica_completa')) === '1';
      err = await userValidate(c, d, id, strict);
      if (x && x.id === me.id && (stato !== 'attivo' || ruolo !== x.ruolo)) err.stato = 'Non puoi modificare ruolo o stato del tuo account.';
      const username = (await c.p('username')).toLowerCase();
      if (username && !/^[a-z0-9._-]{3,40}$/.test(username)) err.username = 'Username: 3-40 caratteri (lettere, numeri, . _ -).';
      else if (username && (await c.val('SELECT COUNT(*) AS n FROM utenti WHERE username = ? AND id <> ?', username, id))) err.username = 'Username già in uso.';
      const docF = await c.files('doc_file');
      if (!Object.keys(err).length && docF.length) {
        const s = await storeFile(c.env, docF[0], 'private/identita', KIND_RECEIPT);
        if (!s.ok) err.doc_file = s.error; else { if (x?.doc_file) await deleteFile(c.env, x.doc_file); d.doc_file = s.key; d.doc_mime = s.mime; }
      }
      d.ruolo = ruolo; d.stato = stato;
      if (!Object.keys(err).length) {
        if (x) {
          if (username) d.username = username;
          await c.update('utenti', { ...d, aggiornato_il: now() }, 'id = ?', id);
          if (stato === 'sospeso') await c.run('DELETE FROM sessioni WHERE utente_id = ?', id);
          await c.audit('utente_modificato', 'utente', id);
          c.flash('success', 'Profilo salvato.'); return c.redirect('/aste/admin/utente?id=' + id);
        }
        const plain = generatePassword(12);
        d.username = username || (await generateUsername(c, d.nome, d.cognome, d.tipo === 'giuridica' ? d.ragione_sociale : ''));
        id = await c.insert('utenti', { ...d, password_hash: await hashPassword(plain), deve_cambiare_password: 1, creato_da: me.id, creato_il: now() });
        await c.audit('utente_creato', 'utente', id, { username: d.username, ruolo });
        const linkAsta = Number(await c.p('link_asta')) || 0;
        if (linkAsta && ruolo === 'cliente') await c.run('INSERT OR IGNORE INTO aste_inviti (asta_id, utente_id, creato_da, creato_il) VALUES (?,?,?,?)', linkAsta, id, me.id, now());
        const nu = await c.first('SELECT * FROM utenti WHERE id = ?', id);
        const sent = (await c.p('invia_email')) === '1' ? await mailCredentials(c, nu, plain, linkAsta) : false;
        c.sset('cred', { id, username: nu.username, password: plain, email: nu.email, sent, asta: linkAsta });
        return c.redirect('/aste/admin/utente?id=' + id);
      }
      d = { ...(x || {}), ...d };
    }
    if (x && act === 'reset_password') {
      if (x.id === me.id) { c.flash('error', 'Per il tuo account usa "Cambia password".'); return c.redirect('/aste/admin/utente?id=' + id); }
      const plain = generatePassword(12);
      await setPassword(c, id, plain, true);
      await c.update('utenti', { login_falliti: 0, bloccato_fino: null }, 'id = ?', id);
      await c.audit('password_reset_admin', 'utente', id);
      const linkAsta = Number(await c.p('link_asta')) || 0;
      const sent = (await c.p('invia_email')) === '1' ? await mailCredentials(c, x, plain, linkAsta) : false;
      c.sset('cred', { id, username: x.username, password: plain, email: x.email, sent, asta: linkAsta, reset: true });
      return c.redirect('/aste/admin/utente?id=' + id);
    }
    if (x && (act === 'activate' || act === 'suspend')) {
      if (x.id === me.id) { c.flash('error', 'Operazione non consentita sul tuo account.'); return c.redirect('/aste/admin/utente?id=' + id); }
      const to = act === 'activate' ? 'attivo' : 'sospeso';
      await c.update('utenti', { stato: to, aggiornato_il: now() }, 'id = ?', id);
      if (to === 'sospeso') await c.run('DELETE FROM sessioni WHERE utente_id = ?', id);
      await c.audit('utente_' + to, 'utente', id, await c.p('motivo'));
      c.flash('success', to === 'attivo' ? 'Utente riattivato.' : 'Utente sospeso: non può più accedere.');
      return c.redirect('/aste/admin/utente?id=' + id);
    }
    if (x && act === 'unlock') {
      await c.update('utenti', { login_falliti: 0, bloccato_fino: null }, 'id = ?', id);
      await c.run('DELETE FROM tentativi_accesso WHERE chiave = ? OR chiave = ?', 'id:' + x.email, 'id:' + x.username);
      c.flash('success', 'Blocco accessi rimosso.'); return c.redirect('/aste/admin/utente?id=' + id);
    }
    if (x && act === 'assign') {
      const ids = (await c.pAll('aste')).map(Number).filter(Boolean);
      if (ids.length) await c.db.batch(ids.map((a) => c.stmt('INSERT OR IGNORE INTO aste_inviti (asta_id, utente_id, creato_da, creato_il) VALUES (?,?,?,?)', a, id, me.id, now())));
      await c.audit('aste_assegnate', 'utente', id, ids);
      c.flash('success', ids.length ? 'Aste assegnate.' : 'Nessuna asta selezionata.');
      return c.redirect('/aste/admin/utente?id=' + id);
    }
  }

  const cred = c.sget('cred'); if (cred) c.sset('cred');
  const credBox = cred && cred.id === id ? `<div class="cred-box"><h2>${cred.reset ? 'Nuova password provvisoria' : 'Profilo creato – credenziali generate'}</h2>
    <p>Comunica queste credenziali al cliente. <strong>La password non sarà più visualizzabile</strong> dopo aver lasciato questa pagina; al primo accesso il cliente dovrà sceglierne una personale.</p>
    <dl class="bank">${copyRow('Pagina di accesso', loginLink(c, cred.asta), undefined, 'mono')}${copyRow('Nome utente', cred.username, undefined, 'mono strong')}${copyRow('Password', cred.password, undefined, 'mono strong')}</dl>
    <p class="small">${cred.sent ? 'Credenziali inviate via email a ' + e(cred.email) + '.' : 'Email non inviata.'} <button type="button" class="linklike" data-print>Stampa</button></p></div>` : '';
  const asteAperte = await c.all("SELECT id, codice, titolo FROM aste WHERE stato IN ('pubblicata','sospesa','bozza') ORDER BY inizio DESC");
  const h = `${c.csrfField()}<input type="hidden" name="id" value="${id}">`;
  const fieldErr = (k) => (err[k] ? `<small class="err">${e(err[k])}</small>` : '');
  let side = '';
  if (x) {
    const inv = await c.all(`SELECT a.*, (SELECT stato FROM cauzioni ca WHERE ca.asta_id = a.id AND ca.utente_id = ? ORDER BY ca.id DESC LIMIT 1) AS cstato
      FROM aste_inviti i JOIN aste a ON a.id = i.asta_id WHERE i.utente_id = ? ORDER BY a.inizio DESC`, id, id);
    const notInv = asteAperte.filter((a) => !inv.some((i) => i.id === a.id));
    side = `<div><section class="panel"><h2>Azioni</h2><dl class="kv kv-1">
        <div><dt>Stato</dt><dd>${userBadge(x.stato)}</dd></div><div><dt>Creato</dt><dd>${fmtDt(x.creato_il)}</dd></div><div><dt>Ultimo accesso</dt><dd>${fmtDt(x.ultimo_accesso)}</dd></div>
        ${x.bloccato_fino && ts(x.bloccato_fino) > Date.now() ? `<div><dt>Accesso bloccato fino</dt><dd>${fmtDt(x.bloccato_fino)}</dd></div>` : ''}</dl>
      <div class="btn-col">
        ${x.id !== me.id ? (x.stato === 'attivo'
          ? `<form method="post" action="/aste/admin/utente" data-prompt="Motivo della sospensione">${h}<input type="hidden" name="action" value="suspend"><input type="hidden" name="motivo"><button class="btn btn-sm btn-ghost btn-block danger">Sospendi</button></form>`
          : `<form method="post" action="/aste/admin/utente">${h}<input type="hidden" name="action" value="activate"><button class="btn btn-sm btn-gold btn-block">Riattiva</button></form>`) : ''}
        ${x.id !== me.id ? `<form method="post" action="/aste/admin/utente" data-confirm="Generare una nuova password provvisoria? Quella attuale smetterà di funzionare.">${h}<input type="hidden" name="action" value="reset_password">
          <select name="link_asta" class="small"><option value="0">Link di accesso generico</option>${inv.map((a) => `<option value="${a.id}">Link a ${e(a.codice)}</option>`).join('')}</select>
          <label class="check small"><input type="checkbox" name="invia_email" value="1" checked> invia via email</label><button class="btn btn-sm btn-ghost btn-block">Rigenera credenziali</button></form>` : ''}
        ${x.bloccato_fino ? `<form method="post" action="/aste/admin/utente">${h}<input type="hidden" name="action" value="unlock"><button class="btn btn-sm btn-ghost btn-block">Sblocca accessi</button></form>` : ''}</div></section>
      ${x.ruolo === 'cliente' ? `<section class="panel"><h2>Aste assegnate (${inv.length})</h2>
        ${inv.length ? `<table class="table compact"><tbody>${inv.map((a) => `<tr><td><a href="/aste/admin/asta?id=${a.id}&tab=clienti">${e(a.codice)}</a><br><span class="small muted">${e(a.titolo)}</span></td><td>${a.cstato ? depositBadge(a.cstato) : '<span class="small muted">—</span>'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nessuna asta assegnata.</p>'}
        ${notInv.length ? `<form method="post" action="/aste/admin/utente" class="form-grid">${h}<input type="hidden" name="action" value="assign">
          <div class="check-list full">${notInv.map((a) => `<label class="check"><input type="checkbox" name="aste" value="${a.id}"> <span>${e(a.codice)} – ${e(a.titolo)}</span></label>`).join('')}</div>
          <div class="field full"><button class="btn btn-sm">Assegna selezionate</button></div></form>` : ''}</section>` : ''}</div>`;
  }
  return adminPage(c, x ? displayName(x) : 'Nuovo cliente', 'utenti', `${credBox}<div class="grid-2 wide-left">
    <form method="post" action="/aste/admin/utente" enctype="multipart/form-data" class="panel form-grid" novalidate>${h}<input type="hidden" name="action" value="save">
      ${Object.keys(err).length ? '<div class="flash flash-error full">Controlla i campi evidenziati.</div>' : ''}
      <fieldset class="form-section full"><legend>Account</legend><div class="form-grid">
        <div class="field${err.username ? ' has-error' : ''}"><label for="username">Nome utente</label><input id="username" name="username" class="mono" maxlength="40" value="${e(x?.username || '')}" placeholder="${x ? '' : 'automatico se vuoto'}">${fieldErr('username')}</div>
        <div class="field${err.stato ? ' has-error' : ''}"><label for="stato">Stato</label><select id="stato" name="stato"><option value="attivo">Attivo</option><option value="sospeso"${d.stato === 'sospeso' ? ' selected' : ''}>Sospeso</option></select>${fieldErr('stato')}</div>
        ${isAdmin(me) ? `<div class="field"><label for="ruolo">Ruolo</label><select id="ruolo" name="ruolo">${[['cliente', 'Cliente (partecipa alle aste)'], ['operatore', 'Operatore dello Studio'], ['admin', 'Amministratore']].map(([k, l]) => `<option value="${k}"${(d.ruolo || 'cliente') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
        ${!x ? `<div class="field full"><label for="link_asta">Autorizza subito a un'asta</label><select id="link_asta" name="link_asta"><option value="0">Nessuna (si può assegnare dopo)</option>${asteAperte.map((a) => `<option value="${a.id}"${presetAsta === a.id ? ' selected' : ''}>${e(a.codice + ' – ' + a.titolo)}</option>`).join('')}</select>
            <small class="muted">Il cliente viene autorizzato all'asta e il link nelle credenziali lo porta direttamente nella gara.</small></div>
          <div class="field full"><label class="check"><input type="checkbox" name="invia_email" value="1" checked> Invia le credenziali al cliente via email</label>
            <label class="check"><input type="checkbox" name="anagrafica_completa" value="1" checked> Verifica completezza anagrafica (deseleziona per creare un profilo con dati minimi)</label>
            <small class="muted">Username e password provvisoria vengono generati automaticamente. Al primo accesso il cliente imposta la propria password.</small></div>`
          : `<input type="hidden" name="anagrafica_completa" value="${x.ruolo === 'cliente' ? '1' : '0'}">`}
      </div></fieldset>
      ${userFormFields(d, err)}
      <div class="field full${err.doc_file ? ' has-error' : ''}"><label for="doc_file">Copia documento di identità${x?.doc_file ? ` – <a href="/aste/documento?identita=${id}" target="_blank">visualizza attuale</a>` : ''}</label>
        <input type="file" id="doc_file" name="doc_file" accept="application/pdf,image/jpeg,image/png,image/webp">${fieldErr('doc_file')}</div>
      <div class="field full"><label for="note_admin">Note interne</label><textarea id="note_admin" name="note_admin" rows="3">${e(d.note_admin || '')}</textarea></div>
      <div class="sticky-actions full"><button class="btn btn-gold" type="submit">${x ? 'Salva profilo' : 'Crea cliente e genera credenziali'}</button></div></form>
    ${side}</div>`, { 'Torna agli utenti': '/aste/admin/utenti' });
}

// ============================================================== IMPOSTAZIONI, LOG, EMAIL, EXPORT
export async function impostazioni(c) {
  const g = needAdmin(c); if (g) return g;
  if (c.isPost) {
    if (!(await c.csrfOk())) return post419(c);
    const iban = normIban(await c.p('iban')); const win = Number(await c.p('finestra_cauzione_min'));
    const errs = [];
    if (iban && !validIban(iban)) errs.push('IBAN non valido.');
    if (!(win >= 5 && win <= 1440)) errs.push('La finestra di pagamento deve essere tra 5 e 1440 minuti.');
    const mail = await c.p('email_notifiche'); if (mail && !validEmail(mail)) errs.push('Email notifiche non valida.');
    if (!errs.length) {
      const vals = { iban, intestatario: await c.p('intestatario'), banca: await c.p('banca'), bic: (await c.p('bic')).toUpperCase(), finestra_cauzione_min: String(win),
        causale_prefisso: (await c.p('causale_prefisso')).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CAUZIONE', email_notifiche: mail,
        notifica_superamento: (await c.p('notifica_superamento')) === '1' ? '1' : '0', regolamento: await c.p('regolamento') };
      for (const [k, v] of Object.entries(vals)) await c.saveSetting(k, v);
      await c.audit('impostazioni_salvate', 'impostazioni');
      c.flash('success', 'Impostazioni salvate. Le coordinate bancarie valgono come predefinite per le nuove aste.');
      return c.redirect('/aste/admin/impostazioni');
    }
    errs.forEach((x) => c.flash('error', x));
  }
  const s = await c.settings();
  return adminPage(c, 'Impostazioni', 'imp', `<form method="post" action="/aste/admin/impostazioni" class="asta-form">${c.csrfField()}
    <section class="panel form-grid"><div class="panel-head full"><h2>Coordinate bancarie predefinite per le cauzioni</h2></div>
      <div class="field full"><label>IBAN</label><input name="iban" class="mono upper" maxlength="42" value="${e(fmtIban(s.iban))}"></div>
      <div class="field full"><label>Intestatario</label><input name="intestatario" maxlength="190" value="${e(s.intestatario)}"></div>
      <div class="field"><label>Banca</label><input name="banca" maxlength="190" value="${e(s.banca)}"></div><div class="field"><label>BIC / SWIFT</label><input name="bic" maxlength="11" class="mono upper" value="${e(s.bic)}"></div>
      <p class="full muted small">Ogni asta conserva le proprie coordinate: cambiare questi valori non modifica le aste esistenti.</p></section>
    <section class="panel form-grid"><div class="panel-head full"><h2>Partecipazione</h2></div>
      <div class="field"><label>Finestra di pagamento cauzione (minuti)</label><input type="number" name="finestra_cauzione_min" min="5" max="1440" value="${e(s.finestra_cauzione_min)}"></div>
      <div class="field"><label>Prefisso causale</label><input name="causale_prefisso" maxlength="20" class="mono upper" value="${e(s.causale_prefisso)}"></div>
      <div class="field full"><label>Email che riceve le notifiche (contabili, esiti)</label><input type="email" name="email_notifiche" value="${e(s.email_notifiche)}"></div>
      <div class="field full"><label class="check"><input type="checkbox" name="notifica_superamento" value="1"${s.notifica_superamento === '1' ? ' checked' : ''}> Avvisa via email l'offerente superato</label></div>
      <p class="full muted small">Invio email: ${c.env.RESEND_API_KEY ? 'attivo (Resend).' : 'non configurato – le email sono solo registrate in "Email inviate". Imposta il segreto RESEND_API_KEY per inviarle.'}</p></section>
    <section class="panel form-grid"><div class="panel-head full"><h2>Regolamento generale</h2></div>
      <div class="field full"><textarea name="regolamento" rows="12">${e(s.regolamento)}</textarea><small class="muted">Righe vuote = nuovo paragrafo.</small></div></section>
    <div class="sticky-actions"><button class="btn btn-gold" type="submit">Salva impostazioni</button></div></form>`);
}

export async function log(c) {
  const g = needStaff(c); if (g) return g;
  const az = c.q('azione');
  const list = await c.all(`SELECT l.*, u.username FROM log_attivita l LEFT JOIN utenti u ON u.id = l.utente_id ${az ? 'WHERE l.azione = ?' : ''} ORDER BY l.id DESC LIMIT 300`, ...(az ? [az] : []));
  const azioni = (await c.all('SELECT DISTINCT azione FROM log_attivita ORDER BY azione')).map((r) => r.azione);
  return adminPage(c, 'Registro attività', 'log', `<form class="toolbar" method="get"><select name="azione" class="js-autosubmit"><option value="">Tutte le azioni</option>${azioni.map((x) => `<option${az === x ? ' selected' : ''}>${e(x)}</option>`).join('')}</select></form>
    <div class="panel"><div class="table-wrap"><table class="table compact"><thead><tr><th>Data</th><th>Utente</th><th>Azione</th><th>Oggetto</th><th>Dettaglio</th><th>IP</th></tr></thead><tbody>
    ${list.map((l) => `<tr><td class="small mono">${fmtDt(l.creato_il, true)}</td><td class="small">${e(l.username || '—')}</td><td>${e(l.azione)}</td><td class="small">${e(l.oggetto)}${l.oggetto_id ? ' #' + l.oggetto_id : ''}</td><td class="small wrap">${e(String(l.dettaglio || '').slice(0, 200))}</td><td class="small mono">${e(l.ip)}</td></tr>`).join('')}</tbody></table></div></div>`);
}

export async function emailLog(c) {
  const g = needStaff(c); if (g) return g;
  const list = await c.all('SELECT * FROM email_log ORDER BY id DESC LIMIT 200');
  return adminPage(c, 'Email inviate', 'email', `${c.env.RESEND_API_KEY ? '' : '<div class="flash flash-info">Invio email non configurato: i messaggi sono registrati qui ma non spediti. Vedi README → Email.</div>'}
    <div class="panel"><div class="table-wrap"><table class="table compact"><thead><tr><th>Data</th><th>Destinatario</th><th>Oggetto</th><th>Esito</th></tr></thead><tbody>
    ${list.map((m) => `<tr><td class="small mono">${fmtDt(m.creato_il, true)}</td><td class="small">${e(m.destinatario)}</td><td><details><summary>${e(m.oggetto)}</summary><pre class="mail-body">${e(m.corpo)}</pre></details></td>
      <td><span class="badge badge-${m.esito === 'inviata' ? 'done' : m.esito === 'errore' ? 'bad' : 'off'}">${e(m.esito)}</span>${m.errore ? `<br><span class="small err">${e(m.errore.slice(0, 120))}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nessuna email.</td></tr>'}</tbody></table></div></div>`);
}

export async function exportCsv(c) {
  const g = needStaff(c); if (g) return g;
  const a = await getAuction(c, Number(c.q('asta')) || 0);
  if (!a) return c.text('Asta non trovata', 404);
  await c.audit('verbale_esportato', 'asta', a.id);
  const q = (v) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const out = [];
  const put = (r) => out.push(r.map(q).join(';'));
  put(['Verbale delle operazioni di gara']); put(['Lotto', a.codice, a.titolo]);
  put(['Prezzo base', money(a.prezzo_base, false), 'Offerta minima', money(a.offerta_minima, false), 'Rilancio minimo', money(a.rilancio_minimo, false)]);
  put(['Apertura', fmtDt(a.inizio, true), 'Chiusura prevista', fmtDt(a.fine_originale, true), 'Chiusura effettiva', fmtDt(a.chiusa_il || a.fine, true), 'Proroghe', a.proroghe]);
  put(['Stato', a.stato, 'Esito', a.esito || '', 'Prezzo aggiudicazione', a.prezzo_aggiudicazione !== null ? money(a.prezzo_aggiudicazione, false) : '']);
  put([]); put(['PARTECIPANTI']); put(['N. offerente', 'Nominativo', 'Codice fiscale', 'P. IVA', 'Email', 'Cauzione', 'Causale', 'CRO/TRN', 'Stato cauzione', 'Abilitato il']);
  for (const r of await c.all('SELECT ca.*, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username, u.codice_fiscale, u.partita_iva, u.email FROM cauzioni ca JOIN utenti u ON u.id = ca.utente_id WHERE ca.asta_id = ? ORDER BY ca.numero_offerente, ca.id', a.id)) {
    put([r.numero_offerente, displayName(r), r.codice_fiscale, r.partita_iva, r.email, money(r.importo, false), r.causale, r.cro_trn, r.stato, fmtDt(r.verificata_il, true)]);
  }
  put([]); put(['OFFERTE (ordine cronologico)']); put(['Data e ora', 'Millisecondi', 'N. offerente', 'Nominativo', 'Importo', 'IP', 'Proroga', 'Annullata', 'Motivo annullamento']);
  for (const o of await c.all('SELECT o.*, ca.numero_offerente, u.nome, u.cognome, u.ragione_sociale, u.tipo, u.username FROM offerte o JOIN cauzioni ca ON ca.id = o.cauzione_id JOIN utenti u ON u.id = o.utente_id WHERE o.asta_id = ? ORDER BY o.id', a.id)) {
    put([fmtDt(o.creato_il, true), String(o.creato_ms).padStart(3, '0'), o.numero_offerente, displayName(o), money(o.importo, false), o.ip, o.prorogata ? 'sì' : '', o.annullata ? 'sì' : '', o.annullata_motivo]);
  }
  const fn = `verbale-${a.codice.replace(/[^A-Za-z0-9_-]/g, '_')}.csv`;
  return new Response('\ufeff' + out.join('\r\n'), { headers: c.headers({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fn}"` }) });
}

// ============================================================== FOTO DEL SITO
export async function sito(c) {
  const g = needStaff(c); if (g) return g;
  if (c.isPost) {
    if (!(await c.csrfOk())) return post419(c);
    const slot = await c.p('slot');
    if (!SLOTS[slot]) return c.redirect('/aste/admin/sito');
    const act = await c.p('action');
    const old = await c.setting('foto_' + slot);
    if (act === 'upload') {
      const f = (await c.files('images'))[0];
      if (!f) { c.flash('error', 'Seleziona una foto.'); return c.redirect('/aste/admin/sito'); }
      const s = await storeFile(c.env, f, 'tmp', KIND_IMAGE);
      if (!s.ok) { c.flash('error', 'Foto: ' + s.error); return c.redirect('/aste/admin/sito'); }
      const key = `sito/${slot}-${randomHex(6)}.${s.key.split('.').pop()}`;
      const obj = await c.env.FILES.get(s.key);
      await c.env.FILES.put(key, obj.body, { httpMetadata: { contentType: s.mime } });
      await c.env.FILES.delete(s.key);
      await c.saveSetting('foto_' + slot, key);
      if (old) await deleteFile(c.env, old);
      await c.audit('foto_sito_caricata', 'impostazioni', null, slot);
      c.flash('success', `${SLOTS[slot].label} pubblicata sul sito.`);
    } else if (act === 'pos') {
      const pos = await c.p('pos');
      await c.saveSetting('foto_' + slot + '_pos', ['top', 'center', 'bottom'].includes(pos) ? pos : 'center');
      c.flash('success', 'Inquadratura aggiornata.');
    } else if (act === 'remove' && old) {
      await deleteFile(c.env, old);
      await c.saveSetting('foto_' + slot, '');
      await c.audit('foto_sito_rimossa', 'impostazioni', null, slot);
      c.flash('success', 'Foto rimossa: sul sito torna l\'immagine predefinita.');
    }
    return c.redirect('/aste/admin/sito');
  }
  const p = await photoSettings(c);
  const card = (slot) => {
    const d = SLOTS[slot], cur = p[slot];
    const h = `${c.csrfField()}<input type="hidden" name="slot" value="${slot}">`;
    const preview = cur
      ? `<img src="${e(cur.url)}" alt="" class="site-photo ${slot === 'fondatore' ? 'tall' : 'wide'} pos-${cur.pos}">`
      : `<div class="site-photo-empty ${slot === 'fondatore' ? 'tall' : 'wide'}">${d.fallback ? `<img src="${d.fallback}" alt="">` : '<span>LR</span>'}<small>Immagine predefinita</small></div>`;
    return `<section class="panel"><div class="panel-head"><h2>${e(d.label)}</h2>${cur ? '<span class="badge badge-done">Pubblicata</span>' : '<span class="badge badge-off">Non caricata</span>'}</div>
      <p class="muted small">${e(d.where)} · formato consigliato ${e(d.ratio)}, almeno 1200 px sul lato lungo.</p>
      <div class="site-photo-wrap">${preview}</div>
      <form method="post" action="/aste/admin/sito" enctype="multipart/form-data" class="form-grid">${h}<input type="hidden" name="action" value="upload">
        <div class="field full"><label>${cur ? 'Sostituisci foto' : 'Carica foto'} (JPG, PNG, WebP)</label><input type="file" name="images" accept="image/jpeg,image/png,image/webp" required data-resize></div>
        <div class="field full"><button class="btn btn-gold" type="submit"><svg class="ic"><use href="#i-upload"/></svg> Pubblica sul sito</button></div></form>
      ${cur ? `<form method="post" action="/aste/admin/sito" class="inline-form">${h}<input type="hidden" name="action" value="pos">
          <label class="small">Inquadratura <select name="pos">${[['top', 'In alto'], ['center', 'Centrata'], ['bottom', 'In basso']].map(([k, l]) => `<option value="${k}"${cur.pos === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <button class="btn btn-sm btn-ghost">Salva</button></form>
        <form method="post" action="/aste/admin/sito" data-confirm="Rimuovere la foto? Sul sito tornerà l'immagine predefinita.">${h}<input type="hidden" name="action" value="remove"><button class="linklike danger small">Rimuovi foto</button></form>` : ''}
    </section>`;
  };
  return adminPage(c, 'Foto del sito', 'sito', `<p class="muted">Le foto caricate qui compaiono subito sulla home di <a href="/" target="_blank">studiospadari21.it</a>. Vengono ridimensionate automaticamente prima dell'invio.</p>
    <div class="grid-2">${card('team')}${card('fondatore')}</div>`, { 'Vedi il sito ↗': '/' });
}
