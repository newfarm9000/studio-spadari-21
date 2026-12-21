/* Gara in tempo reale: countdown sincronizzato col server, polling stato, invio offerte */
(function () {
  'use strict';
  var root = document.getElementById('live');
  if (!root) return;

  var $ = function (s) { return root.querySelector(s); };
  var fmtLeft = window.SP21.fmtLeft;
  var euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
  var money = function (c) { return euro.format(c / 100); };
  var plain = function (c) { return (c / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

  var state = JSON.parse(root.dataset.state);
  var offset = state.server_time - Date.now();
  var pollMs = Math.max(2, Number(root.dataset.poll || 3)) * 1000;
  var lastPhase = state.phase, busy = false, timer = null;

  var el = {
    badge: $('[data-phase-badge]'), count: $('[data-count]'), timer: $('[data-timer]'), timerLabel: $('[data-timer-label]'),
    timerSub: $('[data-timer-sub]'), ext: $('[data-ext]'), extN: $('[data-ext-n]'), best: $('[data-best]'), bestLabel: $('[data-best-label]'),
    bestWho: $('[data-best-who]'), fineTxt: $('[data-fine-txt]'), form: $('[data-bid-form]'), input: $('[data-bid-input]'), min: $('[data-min]'),
    msg: $('[data-bid-msg]'), submit: $('[data-bid-submit]'), confirm: $('[data-bid-confirm]'), waitOpen: $('[data-wait-open]')
  };
  var bidsList = document.querySelector('[data-bids]');

  function parseMoney(v) {
    v = String(v).replace(/[€\s]/g, '');
    if (/,/.test(v) || /^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.round(n * 100) : null;
  }
  function fmtDate(ms) {
    // orari sempre nel fuso dello Studio, indipendentemente dal dispositivo dell'utente
    var d = new Date(ms), tz = { timeZone: 'Europe/Rome' };
    return d.toLocaleDateString('it-IT', Object.assign({ day: '2-digit', month: '2-digit', year: 'numeric' }, tz)) + ' ' + d.toLocaleTimeString('it-IT', tz);
  }

  function render(s, fromBid) {
    var prevMin = state.min_next;
    state = s;
    el.badge.textContent = s.phase_label;
    el.badge.className = 'badge badge-' + (s.phase === 'in_corso' ? 'live' : s.phase === 'in_programma' ? 'soon' : (s.esito === 'aggiudicata' ? 'done' : 'off'));
    el.count.textContent = s.count;
    if (s.proroghe) { el.ext.hidden = false; el.extN.textContent = s.proroghe; }
    if (el.fineTxt) el.fineTxt.textContent = fmtDate(s.fine).slice(0, -3);

    if (s.phase === 'chiusa') {
      el.bestLabel.textContent = 'Esito';
      el.best.textContent = s.esito === 'aggiudicata' ? money(s.prezzo_aggiudicazione) : 'Asta deserta';
      el.bestWho.textContent = s.winner_mine ? 'Aggiudicata a te' : (s.esito === 'aggiudicata' ? s.best_label || '' : '');
    } else {
      el.bestLabel.textContent = s.best !== null ? 'Offerta più alta' : 'Offerta minima';
      el.best.textContent = money(s.best !== null ? s.best : s.min_next);
      el.bestWho.textContent = s.best_label || '';
      el.bestWho.classList.toggle('mine', !!s.best_mine);
    }

    if (el.form) {
      el.form.hidden = !s.can_bid;
      if (el.waitOpen) el.waitOpen.hidden = s.phase !== 'in_programma';
      el.min.textContent = money(s.min_next);
      var cur = parseMoney(el.input.value);
      if (!fromBid && document.activeElement !== el.input && (cur === null || cur < s.min_next || cur === prevMin)) el.input.value = plain(s.min_next);
      if (s.best_mine) { el.submit.disabled = true; if (!fromBid && el.msg.dataset.kind !== 'ok') setMsg('La tua offerta è la più alta.', 'ok'); }
      else { el.submit.disabled = busy; if (el.msg.dataset.kind === 'ok' && el.msg.textContent === 'La tua offerta è la più alta.') setMsg('', ''); }
    }

    if (bidsList) {
      bidsList.innerHTML = '';
      if (!s.offerte.length) { var li0 = document.createElement('li'); li0.className = 'empty-li'; li0.textContent = 'Nessuna offerta'; bidsList.appendChild(li0); }
      s.offerte.forEach(function (o, i) {
        var li = document.createElement('li');
        if (o.mine) li.className = 'mine';
        if (i === 0) li.classList.add('top');
        var a = document.createElement('span'); a.textContent = o.label + (o.prorogata ? ' ⟳' : '');
        var b = document.createElement('strong'); b.textContent = money(o.importo);
        var c = document.createElement('small'); c.textContent = o.quando;
        li.appendChild(a); li.appendChild(b); li.appendChild(c);
        bidsList.appendChild(li);
      });
    }
    if (lastPhase !== s.phase && (s.phase === 'chiusa' || (lastPhase === 'in_programma' && s.phase === 'in_corso'))) {
      lastPhase = s.phase;
      if (s.phase === 'chiusa') setTimeout(function () { location.reload(); }, 1500);
    }
    lastPhase = s.phase;
  }

  // Copie di stato fuori dal pannello (testata, barra dati, barra mobile)
  var dq = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  function mirror() {
    var now = Date.now() + offset, lbl = el.timerLabel.textContent;
    dq('[data-timer-mirror]').forEach(function (m) {
      m.textContent = m.tagName === 'SMALL' ? (state.phase === 'chiusa' ? 'Gara conclusa' : lbl + ' ' + el.timer.textContent) : el.timer.textContent;
    });
    dq('[data-timer-label-mirror]').forEach(function (m) { m.textContent = lbl; });
    var bl = state.phase === 'chiusa' ? 'Esito' : state.best !== null ? 'Offerta attuale' : 'Offerta minima';
    dq('[data-best-label-mirror]').forEach(function (m) { m.textContent = bl; });
    dq('[data-best-mirror]').forEach(function (m) {
      var t = el.best.textContent;
      if (m.textContent !== t) { m.textContent = t; m.classList.remove('flash-up'); void m.offsetWidth; m.classList.add('flash-up'); }
    });
    var bm = document.querySelector('[data-phase-mirror]');
    if (bm) {
      bm.className = el.badge.className;
      bm.innerHTML = (state.phase === 'in_corso' ? '<i class="dot"></i>' : '');
      bm.appendChild(document.createTextNode(state.phase_label));
    }
    var fm = document.querySelector('[data-fine-mirror]');
    if (fm && state.phase !== 'in_programma') fm.textContent = 'Chiusura ' + fmtDate(state.fine).slice(0, -3);
    var fs = document.querySelector('[data-fine-short]');
    if (fs && state.phase !== 'in_programma') fs.textContent = fmtDate(state.fine).slice(0, -3);
    var urgent = (state.phase === 'in_corso') && state.fine - now > 0 && state.fine - now < 5 * 60000;
    document.body.classList.toggle('lot-urgent', urgent);
  }

  function tick() {
    var now = Date.now() + offset;
    if (state.phase === 'in_programma') {
      el.timerLabel.textContent = 'Apertura gara tra';
      el.timer.textContent = fmtLeft(state.inizio - now);
      if (state.inizio - now <= 0) poll();
    } else if (state.phase === 'in_corso' || state.phase === 'da_chiudere') {
      var left = state.fine - now;
      el.timerLabel.textContent = left > 0 ? 'Chiusura tra' : 'Chiusura in corso…';
      el.timer.textContent = fmtLeft(left);
      el.timerSub.textContent = 'Chiusura: ' + fmtDate(state.fine);
      root.classList.toggle('urgent', left > 0 && left < 5 * 60000);
      if (left <= 0) poll();
    } else {
      el.timerLabel.textContent = 'Gara conclusa';
      el.timer.textContent = '—';
      root.classList.remove('urgent');
    }
    mirror();
  }

  var polling = false;
  function poll() {
    if (polling) return;
    polling = true;
    fetch(root.dataset.api, { credentials: 'same-origin', headers: { 'Accept': 'application/json' }, cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (s) { if (s && s.ok) { offset = s.server_time - Date.now(); render(s); } })
      .catch(function () {})
      .then(function () { polling = false; });
  }

  function setMsg(t, kind) { if (!el.msg) return; el.msg.textContent = t; el.msg.dataset.kind = kind; el.msg.className = 'bid-msg ' + kind; }

  if (el.form) {
    root.querySelectorAll('[data-quick] button').forEach(function (b) {
      b.addEventListener('click', function () {
        var base = state.best !== null ? state.best : state.min_next - state.rilancio;
        el.input.value = plain(Math.max(state.min_next, base + state.rilancio * Number(b.dataset.steps)));
        el.input.focus();
      });
    });
    el.form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (busy) return;
      var amount = parseMoney(el.input.value);
      if (amount === null) { setMsg('Importo non valido.', 'err'); return; }
      if (amount < state.min_next) { setMsg('L\'importo minimo è ' + money(state.min_next) + '.', 'err'); return; }
      if (!el.confirm.checked) { setMsg('Conferma che l\'offerta è vincolante.', 'err'); return; }
      if (amount >= state.min_next + state.rilancio * 20 && !confirm('Stai offrendo ' + money(amount) + ', molto sopra il minimo (' + money(state.min_next) + '). Confermi?')) return;
      if (!confirm('Confermi l\'offerta irrevocabile di ' + money(amount) + '?')) return;
      busy = true; el.submit.disabled = true; setMsg('Invio in corso…', '');
      var fd = new FormData();
      fd.append('asta_id', root.dataset.asta);
      fd.append('importo', plain(amount));
      fd.append('_csrf', root.dataset.csrf);
      fetch(root.dataset.bid, { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'Accept': 'application/json', 'X-CSRF-Token': root.dataset.csrf } })
        .then(function (r) { return r.json(); })
        .then(function (s) {
          if (s.ok) { offset = s.server_time - Date.now(); render(s, true); setMsg(s.message, 'ok'); el.confirm.checked = false; el.input.value = plain(s.min_next); }
          else { setMsg(s.error || 'Offerta non accettata.', 'err'); poll(); }
        })
        .catch(function () { setMsg('Connessione assente: verifica e riprova.', 'err'); })
        .then(function () { busy = false; if (!state.best_mine) el.submit.disabled = false; });
    });
  }

  render(state);
  tick();
  setInterval(tick, 250);
  timer = setInterval(function () { if (!document.hidden) poll(); }, pollMs);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
})();
