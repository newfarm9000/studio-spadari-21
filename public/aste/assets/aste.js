/* Studio Spadari 21 – Aste: comportamenti comuni (nessuno script inline, compatibile con la CSP del sito) */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtLeft(ms) {
    if (ms <= 0) return '00:00:00';
    var s = Math.floor(ms / 1000), d = Math.floor(s / 86400); s -= d * 86400;
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    return (d ? d + 'g ' : '') + pad(h) + ':' + pad(m) + ':' + pad(s);
  }
  window.SP21 = { fmtLeft: fmtLeft, pad: pad };

  // Countdown semplici (elenchi)
  var cds = $$('.js-countdown');
  if (cds.length) {
    var tick = function () {
      cds.forEach(function (el) {
        var off = el._off; if (off === undefined) off = el._off = Number(el.dataset.now) - Date.now();
        var left = Number(el.dataset.end) - (Date.now() + off);
        el.textContent = left > 0 ? 'tra ' + fmtLeft(left) : 'in chiusura';
      });
    };
    tick(); setInterval(tick, 1000);
  }

  // Select che inviano il form
  $$('.js-autosubmit').forEach(function (s) { s.addEventListener('change', function () { s.form.submit(); }); });

  // Copia negli appunti
  $$('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var src = b.parentNode.querySelector('[data-copy-src]');
      var txt = src.dataset.copyRaw || src.textContent.trim();
      var done = function () { b.classList.add('copied'); setTimeout(function () { b.classList.remove('copied'); }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, done);
      else { var t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (e) {} t.remove(); done(); }
    });
  });

  // Finestra di pagamento cauzione
  var pw = $('[data-paywindow]');
  if (pw) {
    var off = Number(pw.dataset.now) - Date.now(), end = Number(pw.dataset.end), total = Number(pw.dataset.total);
    var lbl = $('[data-pay-left]', pw), bar = $('[data-pay-bar]', pw);
    var t = setInterval(function () {
      var left = end - (Date.now() + off);
      if (left <= 0) {
        clearInterval(t); lbl.textContent = '00:00'; bar.value = 0;
        pw.classList.add('expired');
        setTimeout(function () { location.reload(); }, 61000); // tolleranza lato server 60 s
        return;
      }
      var s = Math.floor(left / 1000);
      lbl.textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60);
      bar.value = Math.round(left / 1000);
      pw.classList.toggle('urgent', left < 5 * 60000);
    }, 500);
  }

  // Persona fisica / giuridica
  $$('[data-tipo] input').forEach(function (r) {
    r.addEventListener('change', function () {
      var g = r.value === 'giuridica';
      $$('[data-show-giuridica]').forEach(function (el) { el.hidden = !g; });
      $$('[data-legend-persona]').forEach(function (el) { el.textContent = g ? 'Legale rappresentante' : 'Dati anagrafici'; });
    });
  });

  // Galleria: frecce, contatore, tastiera, swipe, schermo intero
  var g = $('[data-gallery]');
  if (g) {
    var main = $('[data-gallery-main]', g), cap = $('[data-gallery-caption]', g);
    var thumbs = $$('.gallery-thumbs button', g);
    var items = thumbs.length ? thumbs.map(function (b) { return { src: b.dataset.full, cap: b.dataset.caption || '' }; })
      : [{ src: main.getAttribute('src'), cap: cap ? cap.textContent : '' }];
    var lb = $('[data-lightbox]', g), lbImg = lb && $('[data-lb-img]', lb), lbCap = lb && $('[data-lb-caption]', lb);
    var idx = 0;
    var show = function (i) {
      idx = (i + items.length) % items.length;
      var it = items[idx];
      main.classList.add('fading');
      var im = new Image();
      im.onload = im.onerror = function () { main.src = it.src; main.classList.remove('fading'); };
      im.src = it.src;
      if (cap) { cap.textContent = it.cap; cap.hidden = !it.cap; }
      thumbs.forEach(function (x, k) { x.classList.toggle('on', k === idx); if (k === idx && x.scrollIntoView) x.parentNode.parentNode.scrollTo({ left: x.parentNode.offsetLeft - 40, behavior: 'smooth' }); });
      $$('[data-gal-index]', g).forEach(function (n) { n.textContent = idx + 1; });
      if (lb && !lb.hidden) { lbImg.src = it.src; lbCap.textContent = it.cap; }
    };
    thumbs.forEach(function (b, k) { b.addEventListener('click', function () { show(k); }); });
    $$('[data-gal-prev]', g).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); show(idx - 1); }); });
    $$('[data-gal-next]', g).forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); show(idx + 1); }); });
    var open = function () {
      if (!lb) return;
      lbImg.src = items[idx].src; lbCap.textContent = items[idx].cap;
      lb.hidden = false; document.body.classList.add('no-scroll');
      $('[data-lb-close]', lb).focus();
    };
    var close = function () { if (!lb) return; lb.hidden = true; document.body.classList.remove('no-scroll'); };
    main.addEventListener('click', open);
    $$('[data-gal-open]', g).forEach(function (b) { b.addEventListener('click', open); });
    if (lb) {
      $('[data-lb-close]', lb).addEventListener('click', close);
      lb.addEventListener('click', function (e) { if (e.target === lb) close(); });
    }
    document.addEventListener('keydown', function (e) {
      if (lb && !lb.hidden) {
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft') show(idx - 1);
        else if (e.key === 'ArrowRight') show(idx + 1);
      }
    });
    // swipe
    [main.parentNode, lb].forEach(function (zone) {
      if (!zone || items.length < 2) return;
      var x0 = null;
      zone.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
      zone.addEventListener('touchend', function (e) {
        if (x0 === null) return;
        var dx = e.changedTouches[0].clientX - x0; x0 = null;
        if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1));
      });
    });
  }

  // Barra mobile: "Rilancia" porta al campo offerta
  var mb = $('[data-mbar-bid]');
  if (mb) mb.addEventListener('click', function (e) {
    var inp = document.querySelector('[data-bid-input]');
    if (inp) { e.preventDefault(); inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(function () { inp.focus(); inp.select(); }, 400); }
  });

  // Conferme
  $$('form[data-confirm]').forEach(function (f) {
    f.addEventListener('submit', function (e) { if (!confirm(f.dataset.confirm)) e.preventDefault(); });
  });
  $$('form[data-prompt]').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      var v = prompt(f.dataset.prompt);
      if (v === null || !v.trim()) { e.preventDefault(); return; }
      f.querySelector('[name=motivo]').value = v.trim();
    });
  });
  $$('[data-print]').forEach(function (b) { b.addEventListener('click', function () { window.print(); }); });

  // Mostra/nascondi password
  $$('[data-pw-toggle]').forEach(function (b) {
    b.addEventListener('click', function () {
      var i = b.parentNode.querySelector('input'); var show = i.type === 'password';
      i.type = show ? 'text' : 'password'; b.textContent = show ? 'Nascondi' : 'Mostra';
    });
  });

  // Maiuscolo automatico
  $$('input.upper').forEach(function (i) { i.addEventListener('blur', function () { i.value = i.value.toUpperCase(); }); });
})();
