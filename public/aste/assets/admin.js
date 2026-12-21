/* Pannello admin aste */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // Righe caratteristiche
  var rows = $('[data-car-rows]'), tpl = $('[data-car-tpl]');
  if (rows && tpl) {
    $('[data-car-add]').addEventListener('click', function () {
      rows.appendChild(tpl.content.cloneNode(true));
      rows.lastElementChild.querySelector('input').focus();
    });
    rows.addEventListener('click', function (e) {
      var b = e.target.closest('[data-car-del]');
      if (!b) return;
      if (rows.children.length > 1) b.parentNode.remove();
      else b.parentNode.querySelectorAll('input').forEach(function (i) { i.value = ''; });
    });
  }

  // Calcolo cauzione
  var form = $('[data-asta-form]');
  if (form) {
    var out = $('[data-cau-out]', form), pb = $('[data-prezzo-base]', form);
    var perc = $('[name=cauzione_perc]', form), fissa = $('[name=cauzione_fissa]', form);
    var fmt = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
    var parse = function (v) {
      v = String(v || '').replace(/[€\s]/g, '');
      if (/,/.test(v) || /^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
      var n = Number(v); return isFinite(n) ? n : 0;
    };
    var calc = function () {
      var tipo = ($('[name=cauzione_tipo]:checked', form) || {}).value;
      $('[data-cau-perc]', form).hidden = tipo === 'fissa';
      $('[data-cau-fissa]', form).hidden = tipo !== 'fissa';
      var val = tipo === 'fissa' ? parse(fissa.value) : Math.round(parse(pb.value) * parse(perc.value)) / 100;
      out.textContent = val > 0 ? fmt.format(val) : 'Nessuna cauzione';
    };
    form.addEventListener('input', calc);
    form.addEventListener('change', calc);
    calc();

    // IBAN a gruppi di 4
    var iban = $('[data-iban]', form);
    if (iban) iban.addEventListener('blur', function () {
      iban.value = iban.value.replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
    });

    // Evita uscita con modifiche non salvate
    var dirty = false;
    form.addEventListener('input', function () { dirty = true; });
    form.addEventListener('submit', function () { dirty = false; });
    window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  }
})();

/* Ridimensionamento immagini nel browser prima dell'invio (Workers non ha librerie grafiche):
   immagine max 2000 px + miniatura 640 px, JPEG, orientamento corretto, metadati rimossi. */
(function () {
  'use strict';
  var forms = Array.prototype.slice.call(document.querySelectorAll('form')).filter(function (f) { return f.querySelector('input[type=file][data-resize]'); });
  function resize(file, max, q) {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
      var r = Math.min(1, max / Math.max(bmp.width, bmp.height));
      var w = Math.round(bmp.width * r), h = Math.round(bmp.height * r);
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
      return new Promise(function (res) { cv.toBlob(function (b) { res({ blob: b, w: w, h: h }); }, 'image/jpeg', q); });
    });
  }
  forms.forEach(function (form) {
    form.addEventListener('submit', function (ev) {
      var input = form.querySelector('input[type=file][data-resize]');
      if (!input.files.length || !window.createImageBitmap || form.dataset.sending) return;
      ev.preventDefault();
      form.dataset.sending = '1';
      var btn = ev.submitter || form.querySelector('[type=submit]');
      if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Preparazione immagini…'; }
      var fd = new FormData(form);
      if (ev.submitter && ev.submitter.name) fd.set(ev.submitter.name, ev.submitter.value);
      fd.delete(input.name);
      var files = Array.prototype.slice.call(input.files);
      files.reduce(function (p, f, i) {
        return p.then(function () {
          return Promise.all([resize(f, 2000, 0.84), resize(f, 640, 0.78)]).then(function (r) {
            var base = (f.name || 'foto').replace(/\.[^.]+$/, '');
            fd.append('images', r[0].blob, base + '.jpg'); fd.append('thumbs', r[1].blob, base + '_t.jpg');
            fd.append('img_w', r[0].w); fd.append('img_h', r[0].h);
            if (btn) btn.textContent = 'Caricamento ' + (i + 1) + '/' + files.length + '…';
          });
        });
      }, Promise.resolve()).then(function () {
        return fetch(form.getAttribute('action') || location.href, { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-Upload-Fetch': '1', 'Accept': 'application/json' } });
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (d) { location.href = d.redirect || location.href; })
        .catch(function (err) {
          alert('Salvataggio non riuscito (' + (err && err.message || 'errore di rete') + '). Riprova; se il problema continua, prova senza immagini e aggiungile dopo dalla scheda "Immagini e documenti".');
          delete form.dataset.sending; if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label; }
        });
    });
  });

  // Filtro elenco clienti
  Array.prototype.forEach.call(document.querySelectorAll('[data-filter-list]'), function (inp) {
    var list = document.getElementById(inp.dataset.filterList);
    inp.addEventListener('input', function () {
      var q = inp.value.trim().toLowerCase();
      Array.prototype.forEach.call(list.querySelectorAll('[data-filter-text]'), function (el) { el.hidden = q && el.dataset.filterText.indexOf(q) < 0; });
    });
  });
})();
