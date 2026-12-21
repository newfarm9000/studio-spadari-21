// Area clienti: accesso, elenco aste assegnate, scheda/gara, cauzione, area personale, API live.
import { e, nl2p, money, moneyInput, fmtDt, fmtD, ts, fmtIban, normIban, parseMoney, humanSize, todayRome, validIban, now } from '../lib/util.js';
import { isStaff, displayName } from '../lib/core.js';
import { attemptLogin, passwordProblem, verifyPassword, setPassword, needLogin } from '../lib/auth.js';
import { page, phaseBadge, depositBadge, mediaUrl, copyRow } from '../lib/layout.js';
import { CATEGORIE, STATI_CAUZIONE, phase, phaseLabel, getAuction, cover, bestBid, closeDue, isInvited, userDeposit, depositOpenProblem,
  openDeposit, auctionState, placeBid, clientLanding, expireDeposits } from '../lib/auction.js';
import { storeFile, serveFile, KIND_RECEIPT } from '../lib/files.js';
import { notifyAdmin } from '../lib/mail.js';
import { userInput, userValidate, userFormFields, PROFILE_EDITABLE } from '../lib/users.js';

const notFound = (c) => page(c, 'Non trovato', `<section class="section-tight"><div class="container narrow"><div class="panel center"><h2>Pagina non disponibile</h2><p>Il lotto richiesto non esiste o non è tra le aste a cui sei autorizzato.</p><a class="btn" href="/aste/">Le mie aste</a></div></div></section>`, { status: 404 });

// ================================================================ ACCESSO
export async function accedi(c) {
  await c.ensureSession();
  const astaId = Number(c.q('asta') || (await c.p('asta')) || 0) || 0;
  if (astaId) c.sset('landing_asta', astaId);
  if (c.user) return c.redirect(await clientLanding(c, c.user, c.sget('landing_asta') || 0));
  let error = '';
  if (c.isPost) {
    if (!(await c.csrfOk())) error = 'Sessione scaduta: riprova.';
    else {
      const r = await attemptLogin(c, await c.p('ident'), (await c.form()).get('password') || '');
      if (r.ok) {
        if (r.user.deve_cambiare_password) return c.redirect('/aste/cambia-password');
        const dest = await clientLanding(c, r.user, c.sget('landing_asta') || 0);
        c.sset('landing_asta'); c.sset('after_login');
        return c.redirect(dest);
      }
      error = r.error;
    }
  }
  const lot = astaId ? await c.first("SELECT * FROM aste WHERE id = ? AND stato IN ('pubblicata','sospesa','chiusa')", astaId) : null;
  const cv = lot ? await cover(c, lot) : null;
  const ph = lot ? phase(lot) : '';
  return page(c, 'Accesso area gara', `<div class="container"><form method="post" action="/aste/accedi" class="login-card" autocomplete="on">
    ${c.csrfField()}<input type="hidden" name="asta" value="${astaId || ''}">
    <p class="eyebrow">Aste telematiche</p><h1>Accesso alla gara</h1>
    <p class="sub">Inserisci le credenziali che hai ricevuto dallo Studio.</p>
    ${lot ? `<div class="login-lot">${cv ? `<img src="${mediaUrl(cv.thumb)}" alt="" width="84" height="58">` : ''}<p><span class="muted">${e(lot.codice)}</span><strong>${e(lot.titolo)}</strong>${ph === 'in_programma' ? 'Apertura gara ' + fmtDt(lot.inizio) : e(phaseLabel(ph, lot))}</p></div>` : ''}
    ${error ? `<div class="flash flash-error">${e(error)}</div>` : ''}
    <div class="form-grid">
      <div class="field full"><label for="ident">Nome utente o email</label><input id="ident" name="ident" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${e(c.isPost ? await c.p('ident') : c.q('u'))}" autofocus></div>
      <div class="field full"><label for="password">Password</label><div class="pw-wrap"><input type="password" id="password" name="password" autocomplete="current-password" required>
        <button type="button" class="pw-toggle" data-pw-toggle aria-label="Mostra password">Mostra</button></div></div>
      <div class="field full"><button class="btn btn-gold btn-block" type="submit"><svg class="ic"><use href="#i-lock"/></svg> Entra nella gara</button></div>
    </div>
    <p class="login-help">Al primo accesso ti sarà chiesto di scegliere una password personale.<br>Credenziali smarrite? Contatta lo Studio: tel. +39 02 8718 9039.</p>
  </form></div>`, { bodyClass: 'login-page' });
}

export async function esci(c) {
  if (c.isPost && (await c.csrfOk())) { await c.audit('logout', 'utente', c.user?.id); await c.destroySession(); }
  return c.redirect('/aste/accedi');
}

export async function cambiaPassword(c) {
  const g = needLogin(c); if (g) return g;
  const forced = !!c.user.deve_cambiare_password;
  const err = {};
  if (c.isPost) {
    if (!(await c.csrfOk())) return c.text('Sessione scaduta: ricarica la pagina.', 419);
    const f = await c.form();
    const old = f.get('attuale') || '', nu = f.get('nuova') || '';
    if (!(await verifyPassword(old, c.user.password_hash))) err.attuale = 'Password attuale non corretta.';
    else if (passwordProblem(nu)) err.nuova = passwordProblem(nu);
    else if (old === nu) err.nuova = 'La nuova password deve essere diversa da quella attuale.';
    else if (nu !== (f.get('nuova2') || '')) err.nuova2 = 'Le password non coincidono.';
    if (!Object.keys(err).length) {
      await setPassword(c, c.user.id, nu, false);
      await c.audit('password_cambiata', 'utente', c.user.id);
      const fresh = await c.first('SELECT * FROM utenti WHERE id = ?', c.user.id);
      await c.regenerate(fresh);
      c.flash('success', 'Password aggiornata.');
      const dest = await clientLanding(c, fresh, c.sget('landing_asta') || 0);
      c.sset('landing_asta');
      return c.redirect(dest);
    }
  }
  const fields = [['attuale', forced ? 'Password provvisoria' : 'Password attuale'], ['nuova', 'Nuova password'], ['nuova2', 'Ripeti nuova password']];
  return page(c, 'Cambio password', `<section class="section-tight"><div class="container narrow-sm">
    <form method="post" class="panel form-grid">${c.csrfField()}
    ${fields.map(([k, l]) => `<div class="field full${err[k] ? ' has-error' : ''}"><label for="${k}">${l}</label><input type="password" id="${k}" name="${k}" required autocomplete="${k === 'attuale' ? 'current-password' : 'new-password'}">
      ${err[k] ? `<small class="err">${e(err[k])}</small>` : k === 'nuova' ? '<small class="muted">Almeno 10 caratteri, lettere e numeri.</small>' : ''}</div>`).join('')}
    <div class="field full"><button class="btn btn-block" type="submit">Salva password</button></div></form>
    <form method="post" action="/aste/esci" class="center small">${c.csrfField()}<button class="linklike" type="submit">Esci</button></form>
  </div></section>`, { hero: { titleHtml: forced ? 'Imposta la tua <em>password</em>' : 'Cambio <em>password</em>', lead: forced ? 'Stai usando una password provvisoria: scegline una personale per continuare.' : '' } });
}

// ================================================================ ELENCO (solo aste assegnate)
export async function elenco(c) {
  const g = needLogin(c); if (g) return g;
  if (isStaff(c.user)) return c.redirect('/aste/admin/');
  await closeDue(c);
  const aste = await c.all(`SELECT a.* FROM aste a JOIN aste_inviti i ON i.asta_id = a.id WHERE i.utente_id = ? AND a.stato IN ('pubblicata','sospesa','chiusa')
    ORDER BY CASE a.stato WHEN 'chiusa' THEN 1 ELSE 0 END, a.fine`, c.user.id);
  const cards = [];
  for (const a of aste) {
    const cv = await cover(c, a); const best = await bestBid(c, a.id); const ph = phase(a);
    cards.push(`<article class="lot-card">
      <a href="/aste/lotto?id=${a.id}" class="lot-media">${cv ? `<img src="${mediaUrl(cv.thumb)}" alt="${e(a.titolo)}" loading="lazy" width="640" height="420">` : '<span class="lot-noimg"><svg class="ic-lg"><use href="#i-gavel"/></svg></span>'}${phaseBadge(a)}</a>
      <div class="lot-body"><p class="lot-meta">${e(a.codice)} · ${e(CATEGORIE[a.categoria] || '')}</p>
        <h2 class="lot-title"><a href="/aste/lotto?id=${a.id}">${e(a.titolo)}</a></h2>
        ${a.ubicazione ? `<p class="lot-place"><svg class="ic"><use href="#i-pin"/></svg>${e(a.ubicazione)}</p>` : ''}
        <dl class="lot-figures"><div><dt>Prezzo base</dt><dd>${money(a.prezzo_base)}</dd></div>
          ${ph === 'chiusa' ? `<div><dt>Aggiudicazione</dt><dd>${a.esito === 'aggiudicata' ? money(a.prezzo_aggiudicazione) : 'Deserta'}</dd></div>`
            : `<div><dt>${best ? 'Offerta attuale' : 'Offerta minima'}</dt><dd>${money(best ? best.importo : a.offerta_minima)}</dd></div>`}</dl>
        <p class="lot-time"><svg class="ic"><use href="#i-clock"/></svg>${ph === 'in_programma' ? 'Apertura ' + fmtDt(a.inizio)
          : ph === 'in_corso' ? `Chiude <span class="js-countdown" data-end="${ts(a.fine)}" data-now="${Date.now()}">${fmtDt(a.fine)}</span>` : 'Chiusa il ' + fmtDt(a.chiusa_il || a.fine)}</p>
      </div></article>`);
  }
  return page(c, 'Le mie aste', `<section class="section-tight"><div class="container">
    ${cards.length ? `<div class="lot-grid">${cards.join('')}</div>` : '<div class="empty"><svg class="ic-lg"><use href="#i-gavel"/></svg><p>Non ci sono aste assegnate al tuo profilo. Per informazioni contatta lo Studio.</p></div>'}
  </div></section>`, { active: 'aste', hero: { eyebrow: 'Area riservata', titleHtml: 'Le tue <em>aste</em>', lead: 'Le aste a cui lo Studio ti ha autorizzato a partecipare.' } });
}

// ================================================================ SCHEDA LOTTO / GARA
export async function lotto(c) {
  const g = needLogin(c); if (g) return g;
  const id = Number(c.q('id')) || 0;
  const a = id ? await getAuction(c, id) : null;
  const u = c.user;
  if (!a || (a.stato === 'bozza' && !isStaff(u)) || !(await isInvited(c, id, u))) return notFound(c);
  const ph = phase(a);
  const imgs = await c.all('SELECT * FROM aste_immagini WHERE asta_id = ? ORDER BY ordine, id', id);
  const car = await c.all('SELECT * FROM aste_caratteristiche WHERE asta_id = ? ORDER BY ordine, id', id);
  const docs = await c.all('SELECT * FROM aste_documenti WHERE asta_id = ? ORDER BY ordine, id', id);
  const dep = isStaff(u) ? null : await userDeposit(c, id, u.id);
  const approved = dep?.stato === 'approvata';
  const st = await auctionState(c, a, u);
  const problem = await depositOpenProblem(c, a, u);
  const win = await c.setting('finestra_cauzione_min');

  const n = imgs.length;
  const gallery = n ? `<div class="gallery" data-gallery>
      <figure class="gallery-main">
        <img src="${mediaUrl(imgs[0].file)}" alt="${e(imgs[0].didascalia || a.titolo)}" width="${imgs[0].larghezza}" height="${imgs[0].altezza}" data-gallery-main>
        <figcaption data-gallery-caption ${imgs[0].didascalia ? '' : 'hidden'}>${e(imgs[0].didascalia)}</figcaption>
        ${n > 1 ? `<button type="button" class="gal-nav prev" data-gal-prev aria-label="Foto precedente"><svg class="ic"><use href="#i-chev-l"/></svg></button>
        <button type="button" class="gal-nav next" data-gal-next aria-label="Foto successiva"><svg class="ic"><use href="#i-chev-r"/></svg></button>` : ''}
        <span class="gal-count"><span data-gal-index>1</span> / ${n}</span>
        <button type="button" class="gal-expand" data-gal-open aria-label="Apri a schermo intero"><svg class="ic"><use href="#i-expand"/></svg> Schermo intero</button>
      </figure>
      ${n > 1 ? `<ul class="gallery-thumbs">${imgs.map((im, i) => `<li><button type="button" class="${i ? '' : 'on'}" data-full="${mediaUrl(im.file)}" data-caption="${e(im.didascalia)}" aria-label="Immagine ${i + 1}"><img src="${mediaUrl(im.thumb)}" alt="" loading="lazy" width="160" height="110"></button></li>`).join('')}</ul>` : ''}
      <div class="lightbox" data-lightbox hidden role="dialog" aria-modal="true" aria-label="Galleria fotografica">
        <button type="button" class="lb-close" data-lb-close aria-label="Chiudi"><svg class="ic"><use href="#i-x"/></svg></button>
        ${n > 1 ? '<button type="button" class="lb-nav prev" data-gal-prev aria-label="Foto precedente"><svg class="ic"><use href="#i-chev-l"/></svg></button><button type="button" class="lb-nav next" data-gal-next aria-label="Foto successiva"><svg class="ic"><use href="#i-chev-r"/></svg></button>' : ''}
        <figure><img alt="" data-lb-img><figcaption><span data-lb-caption></span><span class="lb-count"><span data-gal-index>1</span> / ${n}</span></figcaption></figure>
      </div>
    </div>` : '';
  const docVisible = (d) => d.visibilita !== 'partecipanti' || approved || isStaff(u);
  const docsHtml = docs.length ? `<div class="block"><h2>Documentazione</h2><ul class="docs">${docs.map((d) => {
    const v = docVisible(d);
    return `<li><svg class="ic"><use href="#i-${v ? 'doc' : 'lock'}"/></svg>${v ? `<a href="/aste/documento?d=${d.id}" target="_blank" rel="noopener">${e(d.titolo)}</a>` : `<span>${e(d.titolo)}</span>`}
      <small>${e(d.nome_originale.split('.').pop().toUpperCase())} · ${humanSize(d.dimensione)}${v ? '' : ' · disponibile dopo l\'abilitazione alla gara'}</small></li>`;
  }).join('')}</ul></div>` : '';

  let part = '';
  if (ph === 'chiusa') part = st.winner_mine ? '<div class="flash flash-success">La tua offerta è risultata la più alta. Lo Studio ti contatterà per gli adempimenti successivi.</div>' : '';
  else if (isStaff(u)) part = `<a class="btn btn-ghost" href="/aste/admin/asta?id=${id}">Gestisci asta</a>`;
  else if (approved) part = `<p class="ok-line"><svg class="ic"><use href="#i-check"/></svg> Abilitato come <strong>Offerente n. ${dep.numero_offerente}</strong></p>
    <form class="bid-form" data-bid-form ${ph === 'in_corso' ? '' : 'hidden'}>
      <label for="bid-amount">La tua offerta (€)</label>
      <div class="bid-input"><span>€</span><input id="bid-amount" name="importo" inputmode="decimal" autocomplete="off" required value="${moneyInput(st.min_next)}" data-bid-input></div>
      <p class="hint">Minimo ammesso: <strong data-min>${money(st.min_next)}</strong></p>
      <div class="quick" data-quick><button type="button" data-steps="1">+1 rilancio</button><button type="button" data-steps="2">+2</button><button type="button" data-steps="5">+5</button></div>
      <label class="check"><input type="checkbox" required data-bid-confirm> Confermo che l'offerta è vincolante e irrevocabile</label>
      <button class="btn btn-gold btn-block" type="submit" data-bid-submit><svg class="ic"><use href="#i-gavel"/></svg> Invia offerta</button>
      <p class="bid-msg" data-bid-msg role="status" aria-live="polite"></p></form>
    <p class="muted" data-wait-open ${ph === 'in_programma' ? '' : 'hidden'}>Potrai presentare offerte dall'apertura della gara.</p>`;
  else if (dep?.stato === 'attesa_pagamento') part = `<p>Hai una finestra di pagamento aperta.</p><a class="btn btn-gold btn-block" href="/aste/partecipa?c=${dep.id}"><svg class="ic"><use href="#i-bank"/></svg> Completa il versamento</a>`;
  else if (dep?.stato === 'da_verificare') part = `<p>${depositBadge('da_verificare')}</p><p class="muted">Lo Studio sta verificando la contabile. Riceverai un'email all'abilitazione.</p>`;
  else {
    if (dep?.stato === 'respinta') part += `<div class="flash flash-error">Cauzione non accettata${dep.motivo_rifiuto ? ': ' + e(dep.motivo_rifiuto) : ''}</div>`;
    if (dep?.stato === 'scaduta') part += '<div class="flash flash-info">La precedente finestra di pagamento è scaduta senza contabile.</div>';
    part += problem ? `<p class="muted">${e(problem)}</p>` : `<form method="post" action="/aste/partecipa">${c.csrfField()}<input type="hidden" name="asta_id" value="${id}">
      ${a.cauzione_importo ? `<p class="muted">Cliccando apri una finestra di <strong>${e(win)} minuti</strong> per effettuare il bonifico della cauzione di <strong>${money(a.cauzione_importo)}</strong> e caricare la contabile.</p>` : ''}
      <label class="check"><input type="checkbox" name="accetto" value="1" required> <span>Ho letto il <a href="/aste/regolamento" target="_blank">regolamento</a> e le condizioni di vendita</span></label>
      <button class="btn btn-gold btn-block" type="submit"><svg class="ic"><use href="#i-gavel"/></svg> Partecipa all'asta</button></form>`;
  }

  const bestTxt = ph === 'chiusa' ? (a.esito === 'aggiudicata' ? money(a.prezzo_aggiudicazione) : 'Asta deserta') : money(st.best ?? a.offerta_minima);
  const bestLbl = ph === 'chiusa' ? 'Esito' : st.best !== null ? 'Offerta attuale' : 'Offerta minima';
  const cv = imgs.find((im) => im.id === a.copertina_id) || imgs[0];
  const timerLbl = ph === 'in_programma' ? 'Apertura gara tra' : ph === 'in_corso' ? 'Chiusura tra' : 'Gara conclusa';
  const badgeCls = ph === 'in_corso' ? 'live' : ph === 'in_programma' ? 'soon' : a.esito === 'aggiudicata' ? 'done' : 'off';

  // ---- testata con foto e countdown
  const hero = `<section class="lot-hero${cv ? ' has-photo' : ''}">
    ${cv ? `<img class="lot-hero-bg" src="${mediaUrl(cv.file)}" alt="" aria-hidden="true">` : ''}
    <div class="container lot-hero-grid">
      <div class="lot-hero-copy">
        <nav class="crumbs" aria-label="Percorso"><a href="/aste/">Le mie aste</a><span aria-hidden="true">/</span><span>${e(a.codice)}</span></nav>
        <p class="eyebrow eyebrow-light">${e(a.codice)} · ${e(CATEGORIE[a.categoria] || '')}</p>
        <h1>${e(a.titolo)}</h1>
        ${a.sottotitolo ? `<p class="lead">${e(a.sottotitolo)}</p>` : ''}
        ${a.ubicazione ? `<p class="lot-hero-place"><svg class="ic"><use href="#i-pin"/></svg>${e(a.ubicazione)}</p>` : ''}
      </div>
      <div class="lot-hero-clock">
        <span class="badge badge-${badgeCls}" data-phase-mirror>${ph === 'in_corso' ? '<i class="dot"></i>' : ''}${e(st.phase_label)}</span>
        <p class="lbl" data-timer-label-mirror>${timerLbl}</p>
        <p class="clock" data-timer-mirror>—</p>
        <p class="sub" data-fine-mirror>${ph === 'in_programma' ? 'Apertura ' + fmtDt(a.inizio) : 'Chiusura ' + fmtDt(a.fine)}</p>
      </div>
    </div>
  </section>
  <div class="lot-facts-wrap"><div class="container"><ul class="lot-facts">
    <li class="hl"><svg class="ic"><use href="#i-trend"/></svg><div><span data-best-label-mirror>${bestLbl}</span><strong data-best-mirror>${bestTxt}</strong></div></li>
    <li><svg class="ic"><use href="#i-tag"/></svg><div><span>Prezzo base</span><strong>${money(a.prezzo_base)}</strong></div></li>
    <li><svg class="ic"><use href="#i-gavel"/></svg><div><span>Rilancio minimo</span><strong>${money(a.rilancio_minimo)}</strong></div></li>
    <li><svg class="ic"><use href="#i-bank"/></svg><div><span>Cauzione</span><strong>${a.cauzione_importo ? money(a.cauzione_importo) : 'Non richiesta'}</strong></div></li>
    <li><svg class="ic"><use href="#i-cal"/></svg><div><span>${ph === 'in_programma' ? 'Apertura gara' : 'Chiusura'}</span><strong data-fine-short>${ph === 'in_programma' ? fmtDt(a.inizio) : fmtDt(a.fine)}</strong></div></li>
  </ul></div></div>`;

  // ---- caratteristiche con icone
  const carIcon = (l) => {
    const t = l.toLowerCase();
    if (/superfic|mq|metri quadr|lunghez|larghez|dimension|pescaggio|altezz/.test(t)) return 'i-ruler';
    if (/anno|costruz|immatricol|data|refit/.test(t)) return 'i-cal';
    if (/motor|potenz|\bcv\b|\bhp\b|kw|ore|cilindr|velocit/.test(t)) return 'i-engine';
    if (/cabin|vani|locali|camer|posti|bagn|stanz/.test(t)) return 'i-home';
    if (/piano|ascensor|edificio|condomin/.test(t)) return 'i-building';
    if (/cantiere|marca|modello|costrutt/.test(t)) return 'i-tag';
    if (/bandiera|targa|matricol|registro|catast/.test(t)) return 'i-doc';
    if (/energ|classe|consum|carbur/.test(t)) return 'i-bolt';
    return 'i-check';
  };
  const carCards = [
    ...(a.procedura_rif ? [{ etichetta: 'Procedura', valore: a.procedura_rif, ic: 'i-doc' }] : []),
    ...car.map((x) => ({ ...x, ic: carIcon(x.etichetta) })),
    ...(a.referente ? [{ etichetta: 'Referente', valore: a.referente, ic: 'i-user' }] : []),
  ];
  const carHtml = carCards.length ? `<div class="block"><h2>Caratteristiche</h2><ul class="car-grid">${carCards.map((x) =>
    `<li><svg class="ic"><use href="#${x.ic}"/></svg><div><span>${e(x.etichetta)}</span><strong>${e(x.valore)}</strong></div></li>`).join('')}</ul></div>` : '';
  const mapHtml = a.ubicazione ? `<div class="block"><h2>Ubicazione</h2><p class="lot-place-line"><svg class="ic"><use href="#i-pin"/></svg>${e(a.ubicazione)}</p>
    <div class="map-frame"><iframe src="https://maps.google.com/maps?q=${encodeURIComponent(a.ubicazione)}&z=13&output=embed" loading="lazy" title="Mappa: ${e(a.ubicazione)}" referrerpolicy="no-referrer-when-downgrade"></iframe></div>
    <p class="small"><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.ubicazione)}" target="_blank" rel="noopener">Apri in Google Maps ↗</a></p></div>` : '';

  // ---- percorso del cliente (4 passi)
  let steps = '';
  if (!isStaff(u)) {
    const ds = dep?.stato;
    const cauzioneOk = ds === 'da_verificare' || ds === 'approvata';
    const s2 = cauzioneOk ? 'done' : 'current';
    const s3 = ds === 'approvata' ? 'done' : ds === 'da_verificare' ? 'current' : 'todo';
    const s4 = ph === 'chiusa' && ds === 'approvata' ? 'done' : ds === 'approvata' ? 'current' : 'todo';
    const stp = (cls, n, l) => `<li class="${cls}"><span class="n">${cls === 'done' ? '<svg class="ic"><use href="#i-check"/></svg>' : n}</span><span class="l">${l}</span></li>`;
    steps = `<ol class="steps-bar">${stp('done', 1, 'Autorizzato')}${stp(s2, 2, a.cauzione_importo ? 'Cauzione' : 'Iscrizione')}${stp(s3, 3, 'Verifica')}${stp(s4, 4, 'Gara')}</ol>`;
  }

  // ---- barra fissa su telefono
  let mAction = '';
  if (ph !== 'chiusa' && !isStaff(u)) {
    if (approved && ph === 'in_corso') mAction = '<a class="btn btn-gold btn-sm" href="#live" data-mbar-bid>Rilancia</a>';
    else if (dep?.stato === 'attesa_pagamento') mAction = `<a class="btn btn-gold btn-sm" href="/aste/partecipa?c=${dep.id}">Versa cauzione</a>`;
    else if (!problem) mAction = '<a class="btn btn-gold btn-sm" href="#live">Partecipa</a>';
  }
  const mbar = `<div class="mbar" data-mbar><div><span data-best-label-mirror>${bestLbl}</span><strong data-best-mirror>${bestTxt}</strong><small data-timer-mirror>—</small></div>${mAction}</div>`;

  const body = `${hero}<section class="section-tight"><div class="container lot-layout"><div class="lot-main">
    ${a.stato === 'bozza' ? '<div class="flash flash-info">Anteprima: il lotto è in bozza.</div>' : ''}
    ${a.stato === 'sospesa' ? '<div class="flash flash-error">La gara è temporaneamente sospesa.</div>' : ''}
    ${gallery}
    ${a.descrizione ? `<div class="block"><h2>Descrizione del bene</h2><div class="prose">${nl2p(a.descrizione)}</div></div>` : ''}
    ${carHtml}
    ${mapHtml}
    ${docsHtml}
    ${a.condizioni ? `<div class="block"><h2>Condizioni di vendita</h2><div class="prose">${nl2p(a.condizioni)}</div></div>` : ''}
  </div>
  <aside class="lot-side">
    <div class="panel live" id="live" data-asta="${id}" data-api="/aste/api/stato?id=${id}" data-bid="/aste/api/offerta" data-csrf="${c.csrf}" data-poll="3" data-state="${e(JSON.stringify(st))}">
      ${steps}
      <div class="live-head"><span class="badge" data-phase-badge>${e(st.phase_label)}</span><span class="live-count"><span data-count>${st.count}</span> offerte</span></div>
      <div class="live-timer"><p class="live-timer-label" data-timer-label>${timerLbl}</p>
        <p class="live-timer-value" data-timer>—</p><p class="live-timer-sub" data-timer-sub>${ph === 'in_programma' ? fmtDt(a.inizio) : 'Chiusura: ' + fmtDt(a.fine, true)}</p>
        <p class="live-ext" data-ext ${a.proroghe ? '' : 'hidden'}>Prorogata <span data-ext-n>${a.proroghe}</span> volte</p></div>
      <div class="live-price"><p class="lbl" data-best-label>${st.best !== null ? 'Offerta più alta' : ph === 'chiusa' ? 'Esito' : 'Offerta minima'}</p>
        <p class="big" data-best>${bestTxt}</p><p class="who" data-best-who>${e(st.best_label || '')}</p></div>
      <dl class="kv">
        ${a.offerta_minima !== a.prezzo_base ? `<div><dt>Offerta minima</dt><dd>${money(a.offerta_minima)}</dd></div>` : ''}
        <div><dt>Iscrizioni entro</dt><dd>${fmtDt(a.termine_iscrizione)}</dd></div><div><dt>Apertura gara</dt><dd>${fmtDt(a.inizio)}</dd></div>
        <div><dt>Chiusura prevista</dt><dd data-fine-txt>${fmtDt(a.fine)}</dd></div>
        ${a.proroga_min && a.proroga_soglia_min ? `<div class="full"><dt>Proroga</dt><dd>Offerte negli ultimi ${a.proroga_soglia_min} min prorogano di ${a.proroga_min} min${a.proroga_max ? ' (max ' + a.proroga_max + ')' : ''}</dd></div>` : ''}</dl>
      <div class="participate">${part}</div>
    </div>
    <div class="panel"><h3>Registro offerte</h3><ol class="bids" data-bids>
      ${st.offerte.length ? st.offerte.map((o) => `<li class="${o.mine ? 'mine' : ''}"><span>${e(o.label)}</span><strong>${money(o.importo)}</strong><small>${e(o.quando)}</small></li>`).join('') : '<li class="empty-li">Nessuna offerta</li>'}</ol>
      <p class="muted small">Gli offerenti sono identificati da un numero per garantire la riservatezza della gara.</p></div>
  </aside></div></section>${mbar}`;
  return page(c, a.titolo, body, { active: 'aste', bodyClass: 'lot-page', scripts: ['/aste/assets/live.js'] });
}

// ================================================================ CAUZIONE (finestra di pagamento)
export async function partecipa(c) {
  const g = needLogin(c); if (g) return g;
  const u = c.user;
  if (c.isPost && (await c.p('asta_id'))) {
    if (!(await c.csrfOk())) return c.text('Sessione scaduta: ricarica la pagina.', 419);
    const a = await getAuction(c, Number(await c.p('asta_id')));
    if (!a || !(await isInvited(c, a.id, u))) return notFound(c);
    if ((await c.p('accetto')) !== '1') { c.flash('error', 'Devi accettare il regolamento per partecipare.'); return c.redirect('/aste/lotto?id=' + a.id); }
    const r = await openDeposit(c, a, u);
    if (!r.ok) { c.flash('error', r.error); return c.redirect('/aste/lotto?id=' + a.id); }
    if (!a.cauzione_importo) { c.flash('success', 'Sei abilitato alla gara.'); return c.redirect('/aste/lotto?id=' + a.id); }
    return c.redirect('/aste/partecipa?c=' + r.id);
  }
  await expireDeposits(c);
  const cid = Number(c.q('c') || (await c.p('c'))) || 0;
  let d = await c.first('SELECT * FROM cauzioni WHERE id = ? AND utente_id = ?', cid, u.id);
  if (!d) { c.flash('error', 'Richiesta non trovata.'); return c.redirect('/aste/area'); }
  const a = await getAuction(c, d.asta_id);
  const errors = [];
  let cro = '', dataB = todayRome(), ibanOrd = u.iban_rimborso;
  if (c.isPost) {
    if (!(await c.csrfOk())) return c.text('Sessione scaduta: ricarica la pagina.', 419);
    const files = await c.files('contabile');
    cro = await c.p('cro'); dataB = await c.p('data_bonifico'); ibanOrd = await c.p('iban_ordinante');
    if (!files.length) errors.push('Allega la contabile del bonifico (PDF o immagine).');
    if (!cro) errors.push('Indica il codice CRO / TRN del bonifico.');
    if (dataB && !/^\d{4}-\d{2}-\d{2}$/.test(dataB)) errors.push('Data del bonifico non valida.');
    if (ibanOrd && !validIban(ibanOrd)) errors.push('IBAN ordinante non valido.');
    if (d.stato !== 'attesa_pagamento') errors.push('Questa richiesta non accetta più contabili.');
    else if (Date.now() > ts(d.scade_il) + 60000) errors.push('La finestra di pagamento è scaduta. Apri una nuova richiesta di partecipazione.');
    if (!errors.length) {
      const s = await storeFile(c.env, files[0], `private/contabili/${d.asta_id}`, KIND_RECEIPT);
      if (!s.ok) errors.push('Contabile: ' + s.error);
      else {
        const ch = await c.update('cauzioni', { stato: 'da_verificare', contabile_file: s.key, contabile_nome: s.name, contabile_mime: s.mime, cro_trn: cro.slice(0, 60),
          data_bonifico: dataB || null, iban_ordinante: normIban(ibanOrd), caricata_il: now() }, "id = ? AND stato = 'attesa_pagamento'", d.id);
        if (ch) {
          await c.audit('contabile_caricata', 'cauzione', d.id);
          await notifyAdmin(c, `Contabile da verificare – ${a.codice}`, `Cliente: ${displayName(u)} (${u.email})\nLotto: ${a.codice} – ${a.titolo}\nImporto: ${money(d.importo)}\nCausale: ${d.causale}\nCRO/TRN: ${cro}\n\nVerifica: ${c.absUrl('/aste/admin/cauzioni?id=' + d.id)}`);
          c.flash('success', "Contabile ricevuta. Lo Studio la verificherà e riceverai un'email con l'esito.");
          return c.redirect('/aste/partecipa?c=' + d.id);
        }
        errors.push('Questa richiesta non accetta più contabili.');
      }
    }
    d = await c.first('SELECT * FROM cauzioni WHERE id = ?', d.id);
  }
  const remaining = Math.max(0, Math.floor((ts(d.scade_il) - Date.now()) / 1000));
  const win = Math.max(1, (ts(d.scade_il) - ts(d.aperta_il)) / 1000);
  let body;
  if (d.stato === 'attesa_pagamento') {
    body = `<div class="panel pay-window" data-paywindow data-end="${ts(d.scade_il)}" data-now="${Date.now()}" data-total="${win * 1000}">
      <div class="pay-timer"><div><p class="lbl">Tempo rimanente per caricare la contabile</p><p class="big mono" data-pay-left>${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}</p></div>
        <progress max="${win}" value="${remaining}" data-pay-bar></progress>
        <p class="muted small">Scadenza: ${fmtDt(d.scade_il, true)}. Allo scadere la richiesta decade e potrai aprirne una nuova entro il termine iscrizioni (${fmtDt(a.termine_iscrizione)}).</p></div>
      <h2>1. Effettua il bonifico</h2>
      <dl class="bank">${copyRow('Beneficiario', d.intestatario)}${copyRow('IBAN', fmtIban(d.iban), d.iban, 'mono')}
        ${d.banca ? `<div><dt>Banca</dt><dd>${e(d.banca)}</dd></div>` : ''}${d.bic ? copyRow('BIC / SWIFT', d.bic, undefined, 'mono') : ''}
        ${copyRow('Importo', money(d.importo), moneyInput(d.importo), 'strong')}${copyRow('Causale', d.causale, undefined, 'mono strong')}</dl>
      <p class="muted small">Riporta la causale esattamente come indicata: serve ad abbinare il versamento alla tua richiesta. Si consiglia il bonifico istantaneo.</p>
      <h2>2. Carica la contabile</h2>
      <form method="post" action="/aste/partecipa" enctype="multipart/form-data" class="form-grid">${c.csrfField()}<input type="hidden" name="c" value="${d.id}">
        <div class="field full"><label for="contabile">Contabile del bonifico (PDF, JPG, PNG – max 15 MB) *</label><input type="file" id="contabile" name="contabile" accept="application/pdf,image/jpeg,image/png,image/webp" required></div>
        <div class="field"><label for="cro">Codice CRO / TRN *</label><input id="cro" name="cro" maxlength="60" required value="${e(cro)}"></div>
        <div class="field"><label for="data_bonifico">Data del bonifico</label><input type="date" id="data_bonifico" name="data_bonifico" value="${e(dataB)}" max="${todayRome()}"></div>
        <div class="field full"><label for="iban_ordinante">IBAN del conto ordinante</label><input id="iban_ordinante" name="iban_ordinante" maxlength="42" class="mono" value="${e(ibanOrd)}"></div>
        <div class="field full"><button class="btn btn-gold" type="submit"><svg class="ic"><use href="#i-upload"/></svg> Invia contabile</button></div></form></div>`;
  } else if (d.stato === 'da_verificare') {
    body = `<div class="panel center"><svg class="ic-lg gold"><use href="#i-clock"/></svg><h2>Contabile in verifica</h2>
      <p>Abbiamo ricevuto la contabile del ${fmtDt(d.caricata_il)} (${e(d.contabile_nome)}, CRO/TRN ${e(d.cro_trn)}).</p>
      <p class="muted">Ti invieremo un'email non appena lo Studio avrà verificato l'accredito.</p>
      <div class="btn-row center"><a class="btn" href="/aste/lotto?id=${a.id}">Torna alla gara</a></div></div>`;
  } else if (d.stato === 'approvata') {
    body = `<div class="panel center"><svg class="ic-lg gold"><use href="#i-check"/></svg><h2>Sei abilitato alla gara</h2><p>Partecipi come <strong>Offerente n. ${d.numero_offerente}</strong>.</p><a class="btn btn-gold" href="/aste/lotto?id=${a.id}">Vai alla gara</a></div>`;
  } else {
    const can = !(await depositOpenProblem(c, a, u));
    body = `<div class="panel center"><svg class="ic-lg"><use href="#i-x"/></svg><h2>${e(STATI_CAUZIONE[d.stato] || d.stato)}</h2>
      ${d.stato === 'respinta' && d.motivo_rifiuto ? `<p>Motivo: ${e(d.motivo_rifiuto)}</p>` : ''}
      ${d.stato === 'scaduta' ? '<p>La finestra di pagamento si è chiusa senza che fosse caricata la contabile.</p>' : ''}
      ${can ? `<form method="post" action="/aste/partecipa">${c.csrfField()}<input type="hidden" name="asta_id" value="${a.id}"><input type="hidden" name="accetto" value="1"><button class="btn btn-gold" type="submit">Apri una nuova finestra di pagamento</button></form>`
        : `<a class="btn" href="/aste/lotto?id=${a.id}">Torna alla gara</a>`}</div>`;
  }
  return page(c, 'Versamento cauzione', `<section class="section-tight"><div class="container narrow">${errors.map((x) => `<div class="flash flash-error">${e(x)}</div>`).join('')}${body}</div></section>`,
    { crumbs: [['Le mie aste', '/aste/'], [a.codice, '/aste/lotto?id=' + a.id]], hero: { eyebrow: 'Partecipazione · ' + a.codice, titleHtml: 'Versamento della <em>cauzione</em>', lead: a.titolo, crumb: 'Cauzione' } });
}

// ================================================================ AREA PERSONALE
export async function area(c) {
  const g = needLogin(c); if (g) return g;
  if (isStaff(c.user)) return c.redirect('/aste/admin/');
  await expireDeposits(c);
  let u = c.user, err = {};
  if (c.isPost) {
    if (!(await c.csrfOk())) return c.text('Sessione scaduta: ricarica la pagina.', 419);
    const d = await userInput(c, PROFILE_EDITABLE);
    err = await userValidate(c, d, u.id, false);
    if (!Object.keys(err).length) {
      await c.update('utenti', { ...d, aggiornato_il: now() }, 'id = ?', u.id);
      await c.audit('profilo_aggiornato', 'utente', u.id);
      c.flash('success', 'Profilo aggiornato.');
      return c.redirect('/aste/area');
    }
    u = { ...u, ...d };
  }
  const part = await c.all(`SELECT ca.*, a.codice, a.titolo, a.stato AS asta_stato, a.inizio, a.fine, a.esito, a.aggiudicatario_id, a.prezzo_aggiudicazione
    FROM cauzioni ca JOIN aste a ON a.id = ca.asta_id WHERE ca.utente_id = ? ORDER BY ca.id DESC`, u.id);
  const rows = part.map((p) => {
    const ph = phase({ stato: p.asta_stato, inizio: p.inizio, fine: p.fine });
    return `<tr><td><a href="/aste/lotto?id=${p.asta_id}"><strong>${e(p.codice)}</strong><br><span class="muted small">${e(p.titolo)}</span></a></td>
      <td>${money(p.importo)}<br><span class="muted small mono">${e(p.causale)}</span></td>
      <td>${depositBadge(p.stato)}${p.stato === 'approvata' ? `<br><span class="small">Offerente n. ${p.numero_offerente}</span>` : ''}${p.stato === 'respinta' && p.motivo_rifiuto ? `<br><span class="small err">${e(p.motivo_rifiuto)}</span>` : ''}</td>
      <td class="small">${p.asta_stato === 'chiusa' ? (p.aggiudicatario_id === u.id ? `<strong>Aggiudicata a te</strong> – ${money(p.prezzo_aggiudicazione)}` : 'Conclusa') : `${e(phaseLabel(ph))}<br>${ph === 'in_programma' ? 'apre ' + fmtDt(p.inizio) : 'chiude ' + fmtDt(p.fine)}`}</td>
      <td>${p.stato === 'attesa_pagamento' ? `<a class="btn btn-sm btn-gold" href="/aste/partecipa?c=${p.id}">Completa</a>` : p.contabile_file ? `<a class="small" href="/aste/documento?contabile=${p.id}" target="_blank">Contabile</a>` : ''}</td></tr>`;
  }).join('');
  return page(c, 'Area riservata', `<section class="section-tight"><div class="container"><div class="area-grid"><div>
    <div class="panel"><div class="panel-head"><h2>Le mie partecipazioni</h2><a class="btn btn-sm btn-ghost" href="/aste/">Le mie aste</a></div>
      ${part.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Lotto</th><th>Cauzione</th><th>Stato</th><th>Gara</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">Non hai ancora richiesto di partecipare ad alcuna asta.</p>'}</div>
    <form method="post" class="panel form-grid" id="profilo"><div class="panel-head full"><h2>Il mio profilo</h2></div>${c.csrfField()}
      <p class="full muted small">Per modificare dati anagrafici, codice fiscale o email contatta lo Studio.</p>
      ${userFormFields(u, err, ['nome', 'cognome', 'codice_fiscale', 'email', 'ragione_sociale', 'partita_iva'], ['nome', 'cognome', 'codice_fiscale', 'email', ...PROFILE_EDITABLE, ...(u.tipo === 'giuridica' ? ['ragione_sociale', 'partita_iva'] : [])])}
      <div class="field full"><button class="btn" type="submit">Salva modifiche</button></div></form>
  </div><aside><div class="panel"><h3>Account</h3><dl class="kv kv-1">
    <div><dt>Nome utente</dt><dd class="mono">${e(u.username)}</dd></div><div><dt>Email</dt><dd>${e(u.email)}</dd></div><div><dt>Ultimo accesso</dt><dd>${fmtDt(u.ultimo_accesso)}</dd></div></dl>
    <div class="btn-row"><a class="btn btn-sm btn-ghost" href="/aste/cambia-password">Cambia password</a><form method="post" action="/aste/esci">${c.csrfField()}<button class="btn btn-sm" type="submit">Esci</button></form></div></div></aside>
  </div></div></section>`, { hero: { eyebrow: 'Area riservata', titleHtml: 'Benvenuto, <em>' + e(displayName(u)) + '</em>', lead: 'Nome utente: ' + u.username } });
}

export async function regolamento(c) {
  const win = await c.setting('finestra_cauzione_min');
  return page(c, 'Regolamento delle aste telematiche', `<section class="section-tight"><div class="container narrow">
    <ol class="howto"><li><strong>Accesso</strong><span>Lo Studio crea il tuo profilo e ti invia le credenziali con il link alla gara.</span></li>
      <li><strong>Cauzione</strong><span>Dalla scheda del lotto apri la finestra di pagamento di ${e(win)} minuti: bonifico all'IBAN indicato con la causale univoca e caricamento della contabile.</span></li>
      <li><strong>Abilitazione</strong><span>Verificato l'accredito, sei abilitato alla gara con un numero di offerente riservato.</span></li>
      <li><strong>Gara</strong><span>All'orario di apertura presenti offerte in tempo reale, nel rispetto dell'offerta minima e del rilancio minimo.</span></li></ol>
    <div class="panel prose">${nl2p(await c.setting('regolamento'))}</div></div></section>`, { active: 'regole', hero: { titleHtml: 'Regolamento delle <em>aste</em>', lead: 'Come si partecipa alle vendite competitive on line gestite dallo Studio.' } });
}

// ================================================================ FILE
export async function documento(c) {
  const u = c.user;
  if (!u) return c.text('Accesso negato.', 403);
  if (c.q('d')) {
    const d = await c.first('SELECT d.*, a.stato AS asta_stato FROM aste_documenti d JOIN aste a ON a.id = d.asta_id WHERE d.id = ?', Number(c.q('d')));
    if (!d || (d.asta_stato === 'bozza' && !isStaff(u)) || !(await isInvited(c, d.asta_id, u))) return c.text('Documento non trovato.', 404);
    if (d.visibilita === 'partecipanti' && !isStaff(u) && !(await c.val("SELECT COUNT(*) AS n FROM cauzioni WHERE asta_id = ? AND utente_id = ? AND stato = 'approvata'", d.asta_id, u.id))) return c.text('Documento riservato ai partecipanti abilitati.', 403);
    return serveFile(c.env, d.file, { name: d.titolo.replace(/\.[^.]+$/, '') + '.' + d.nome_originale.split('.').pop() });
  }
  if (c.q('contabile')) {
    const d = await c.first('SELECT * FROM cauzioni WHERE id = ?', Number(c.q('contabile')));
    if (!d || !d.contabile_file || !(isStaff(u) || d.utente_id === u.id)) return c.text('Accesso negato.', 403);
    return serveFile(c.env, d.contabile_file, { name: `contabile-${d.id}.${d.contabile_file.split('.').pop()}` });
  }
  if (c.q('identita')) {
    const x = await c.first('SELECT id, doc_file FROM utenti WHERE id = ?', Number(c.q('identita')));
    if (!x || !x.doc_file || !(isStaff(u) || u.id === x.id)) return c.text('Accesso negato.', 403);
    return serveFile(c.env, x.doc_file, { name: `documento-cliente-${x.id}.${x.doc_file.split('.').pop()}` });
  }
  return c.text('Documento non trovato.', 404);
}

/** Immagini dei lotti: visibili solo a chi è autenticato (staff o invitati all'asta). */
export async function media(c) {
  const key = 'media/' + c.url.pathname.replace(/^\/aste\/media\//, '');
  const m = key.match(/^media\/lotti\/(\d+)\/[a-f0-9]+(_t)?\.(jpg|png|webp)$/);
  if (!m || !c.user || !(await isInvited(c, Number(m[1]), c.user))) return c.text('Non trovato.', 404);
  const r = await serveFile(c.env, key, { publicCache: false, inline: true });
  r.headers.set('Cache-Control', 'private, max-age=86400');
  r.headers.delete('Content-Disposition');
  return r;
}

// ================================================================ API LIVE
export async function apiStato(c) {
  if (!c.user) return c.json({ ok: false, error: 'Sessione scaduta: accedi di nuovo.' }, 401);
  const a = await getAuction(c, Number(c.q('id')) || 0);
  if (!a || (a.stato === 'bozza' && !isStaff(c.user)) || !(await isInvited(c, a.id, c.user))) return c.json({ ok: false, error: 'Asta non trovata' }, 404);
  return c.json(await auctionState(c, a, c.user));
}

export async function apiOfferta(c) {
  if (!c.isPost) return c.json({ ok: false, error: 'Metodo non consentito' }, 405);
  if (!(await c.csrfOk())) return c.json({ ok: false, error: 'Sessione scaduta, ricarica la pagina.' }, 419);
  const u = c.user;
  if (!u) return c.json({ ok: false, error: 'Sessione scaduta: accedi di nuovo.' }, 401);
  if (u.deve_cambiare_password) return c.json({ ok: false, error: 'Imposta la nuova password prima di partecipare.' }, 403);
  const last = c.sget('last_bid') || 0;
  if (Date.now() - last < 1000) return c.json({ ok: false, error: 'Attendi un istante prima di un nuovo rilancio.' }, 429);
  c.sset('last_bid', Date.now());
  const astaId = Number(await c.p('asta_id')) || 0;
  const importo = parseMoney(await c.p('importo'));
  if (!astaId || !importo) return c.json({ ok: false, error: 'Importo non valido.' }, 422);
  const r = await placeBid(c, astaId, u, importo);
  if (!r.ok) return c.json(r, 409);
  const a = await getAuction(c, astaId, false);
  return c.json({ ...(await auctionState(c, a, u)), message: r.message });
}

// ================================================================ MODULO CONTATTI DEL SITO
export async function contatti(c) {
  if (!c.isPost) return c.json({ ok: false, error: 'method' }, 405);
  const f = await c.form();
  const field = (k, max) => String(f.get(k) || '').replace(/[\r\0]/g, '').trim().slice(0, max);
  if (field('website', 200)) return c.json({ ok: true });
  const nome = field('nome', 120), societa = field('societa', 160), email = field('email', 160), telefono = field('telefono', 40), areaT = field('area', 80), messaggio = field('messaggio', 4000);
  if (!nome || !messaggio || f.get('privacy') !== '1') return c.json({ ok: false, error: 'required' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ ok: false, error: 'email' }, 400);
  if ([nome, email, telefono, societa, areaT].some((v) => /\n/.test(v))) return c.json({ ok: false, error: 'invalid' }, 400);
  const recent = await c.val("SELECT COUNT(*) AS n FROM tentativi_accesso WHERE chiave = ? AND creato_il > datetime('now','-30 seconds')", 'contatti:' + c.ip);
  if (recent) return c.json({ ok: false, error: 'rate' }, 429);
  await c.insert('tentativi_accesso', { chiave: 'contatti:' + c.ip, creato_il: now() });
  const { sendMail } = await import('../lib/mail.js');
  const body = `Nuova richiesta di contatto dal sito\n${'-'.repeat(48)}\nNome:      ${nome}\nSocietà:   ${societa || '—'}\nEmail:     ${email}\nTelefono:  ${telefono || '—'}\nArea:      ${areaT || '—'}\nPrivacy:   consenso prestato\n${'-'.repeat(48)}\n\n${messaggio}`;
  const ok = await sendMail(c, c.env.CONTACT_TO, 'Nuova richiesta dal sito – ' + nome, body);
  return c.json({ ok }, ok ? 200 : 500);
}
