(function () {
  'use strict';

  // Header ombra allo scroll
  var header = document.querySelector('.site-header');
  var onScroll = function () { header.classList.toggle('scrolled', window.scrollY > 10); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Menu mobile
  var toggle = document.querySelector('.nav-toggle');
  var menu = document.getElementById('nav-menu');
  if (toggle && menu) {
    toggle.addEventListener('click', function () {
      var open = menu.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    menu.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () {
        menu.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Animazioni in ingresso
  var items = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add('in'); });
  }

  // Anno corrente
  var y = document.getElementById('year');
  if (y) y.textContent = new Date().getFullYear();

  // Modulo contatti
  var form = document.getElementById('contact-form');
  if (!form) return;
  var status = form.querySelector('.form-status');
  var btn = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    status.className = 'form-status';
    status.textContent = '';

    var ok = true;
    form.querySelectorAll('[required]').forEach(function (f) {
      var bad = f.type === 'checkbox' ? !f.checked : !f.value.trim();
      if (f.type === 'email' && f.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.value)) bad = true;
      f.classList.toggle('invalid', bad);
      if (bad) ok = false;
    });
    if (!ok) {
      status.classList.add('err');
      status.textContent = 'Compili i campi obbligatori e accetti l\u2019informativa privacy.';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Invio in corso…';

    fetch(form.action, {
      method: 'POST',
      body: new FormData(form),
      headers: { 'Accept': 'application/json' }
    })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (data) {
        if (data.ok) {
          form.reset();
          status.classList.add('ok');
          status.textContent = 'Grazie, la sua richiesta è stata inviata. La ricontatteremo a breve.';
        } else {
          throw new Error(data.error || 'send');
        }
      })
      .catch(function () {
        status.classList.add('err');
        status.textContent = 'Non è stato possibile inviare il messaggio. Ci contatti al +39 02 8718 9039.';
      })
      .finally(function () {
        btn.disabled = false;
        btn.textContent = 'Invia richiesta';
      });
  });
})();
