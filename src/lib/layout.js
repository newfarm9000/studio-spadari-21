// Layout HTML: area clienti (stile del sito) e pannello admin.
import { e } from './util.js';
import { isStaff, isAdmin, displayName } from './core.js';
import { phase, phaseLabel, STATI_CAUZIONE } from './auction.js';

const V = 'v=5';
const FONTS = '<link rel="preconnect" href="https://fonts.bunny.net"><link rel="stylesheet" href="https://fonts.bunny.net/css?family=libre-caslon-text:400,400i,700|inter:400,500,600&display=swap">';

export const SPRITE = `<svg width="0" height="0" class="sprite" aria-hidden="true"><defs>
<symbol id="i-arrow" viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6"/></symbol>
<symbol id="i-gavel" viewBox="0 0 24 24"><path d="M14 4l6 6M11.5 6.5l6 6M13 5l-5 5 6 6 5-5M10.5 12.5L3 20M3 21h9"/></symbol>
<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></symbol>
<symbol id="i-pin" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-12a7 7 0 0114 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/></symbol>
<symbol id="i-doc" viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 15h7M9 18h4"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V8a4 4 0 018 0v3"/></symbol>
<symbol id="i-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></symbol>
<symbol id="i-bank" viewBox="0 0 24 24"><path d="M3 10h18L12 4zM5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/></symbol>
<symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></symbol>
<symbol id="i-upload" viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></symbol>
<symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></symbol>
<symbol id="i-columns" viewBox="0 0 24 24"><path d="M3 21h18M4 18h16M5.5 18v-8M9.8 18v-8M14.2 18v-8M18.5 18v-8M3 10h18L12 4z"/></symbol>
<symbol id="i-mail" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 7l9 6 9-6"/></symbol>
<symbol id="i-chev-l" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></symbol>
<symbol id="i-chev-r" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></symbol>
<symbol id="i-expand" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></symbol>
<symbol id="i-tag" viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/></symbol>
<symbol id="i-trend" viewBox="0 0 24 24"><path d="M3 18l6-6 4 4 8-8M15 8h6v6"/></symbol>
<symbol id="i-cal" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="1"/><path d="M3 10h18M8 3v4M16 3v4"/></symbol>
<symbol id="i-ruler" viewBox="0 0 24 24"><path d="M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2"/></symbol>
<symbol id="i-engine" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></symbol>
<symbol id="i-home" viewBox="0 0 24 24"><path d="M3 11l9-7 9 7M5.5 9.5V20h13V9.5M10 20v-5h4v5"/></symbol>
<symbol id="i-building" viewBox="0 0 24 24"><path d="M4 21V3h10v18M14 9h6v12M2 21h20M7 7h1M10 7h1M7 11h1M10 11h1M7 15h1M10 15h1"/></symbol>
<symbol id="i-bolt" viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></symbol>
</defs></svg>`;

export function flashesHtml(c, wrap = true) {
  const f = c.takeFlashes();
  if (!f.length) return '';
  const inner = f.map(([t, m]) => `<div class="flash flash-${e(t)}" role="status">${e(m)}</div>`).join('');
  return wrap ? `<div class="container flash-wrap">${inner}</div>` : `<div class="flash-wrap">${inner}</div>`;
}

export function page(c, title, body, o = {}) {
  const u = c.user;
  const nav = u ? `<nav class="nav" aria-label="Navigazione aste">
      <button class="nav-toggle" aria-expanded="false" aria-controls="nav-menu"><span class="sr-only">Apri menu</span><span></span><span></span><span></span></button>
      <ul id="nav-menu">
        ${isStaff(u) ? '<li><a href="/aste/admin/">Amministrazione</a></li>' : ''}
        <li><a href="/aste/"${o.active === 'aste' ? ' aria-current="page"' : ''}>Le mie aste</a></li>
        <li><a href="/aste/regolamento"${o.active === 'regole' ? ' aria-current="page"' : ''}>Regolamento</a></li>
        <li><a href="/aste/area" class="btn btn-sm"><svg class="ic"><use href="#i-user"/></svg> ${e(displayName(u))}</a></li>
      </ul></nav>`
    : '<span class="nav-private"><svg class="ic"><use href="#i-lock"/></svg> Area riservata</span>';
  const hero = o.hero ? `<section class="aste-hero"><div class="container">
      ${o.crumbs ? `<nav class="crumbs" aria-label="Percorso">${o.crumbs.map(([l, h]) => `<a href="${e(h)}">${e(l)}</a><span aria-hidden="true">/</span>`).join('')}<span>${e(o.hero.crumb || title)}</span></nav>` : ''}
      <p class="eyebrow eyebrow-light">${e(o.hero.eyebrow || 'Aste telematiche')}</p>
      <h1>${o.hero.titleHtml ?? e(title)}</h1>
      ${o.hero.lead ? `<p class="lead">${e(o.hero.lead)}</p>` : ''}</div></section>` : '';
  return c.html(`<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)} | Aste – Studio Spadari 21</title><meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#16243f">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">${FONTS}
<link rel="stylesheet" href="/assets/css/style.css"><link rel="stylesheet" href="/aste/assets/aste.css?${V}"></head>
<body class="aste ${e(o.bodyClass || '')}"><a class="skip" href="#main">Vai al contenuto</a>${SPRITE}
<header class="site-header" id="top"><div class="container header-inner">
  <a href="/" class="brand" aria-label="Studio Spadari 21 – home"><img src="/assets/img/logo.svg" alt="Studio Spadari 21 – Società tra Avvocati a r.l." width="300" height="52" class="logo"></a>
  ${nav}</div></header>
<main id="main">${hero}${flashesHtml(c)}${body}</main>
<footer class="site-footer"><div class="container footer-grid">
  <div><img src="/assets/img/logo-white.svg" alt="Studio Spadari 21" width="280" height="48" class="footer-logo"></div>
  <div class="legal"><p>Via Privata del Gonfalone, 3 – 20123 Milano (MI)<br>Tel. +39 02 8718 9039 · PEC <a href="mailto:legale@pec.studiospadari21.it">legale@pec.studiospadari21.it</a><br>P. IVA 14762250968</p></div>
  <nav class="footer-nav" aria-label="Note legali"><a href="/aste/regolamento">Regolamento aste</a><a href="/privacy.html">Privacy policy</a><a href="/cookie.html">Cookie policy</a></nav></div>
  <div class="container footer-bottom"><p>© ${new Date().getFullYear()} Studio Spadari 21 – Società tra Avvocati a r.l. Orari riferiti al fuso Europe/Rome.</p></div></footer>
<script src="/assets/js/main.js" defer></script><script src="/aste/assets/aste.js?${V}" defer></script>
${(o.scripts || []).map((s) => `<script src="${s}?${V}" defer></script>`).join('')}
</body></html>`, o.status || 200);
}

export async function adminPage(c, title, active, body, actions = {}) {
  const u = c.user;
  const pendDep = await c.val("SELECT COUNT(*) AS n FROM cauzioni WHERE stato = 'da_verificare'");
  const nav = [['dash', '/aste/admin/', 'Dashboard', 'i-columns', 0], ['aste', '/aste/admin/aste', 'Aste', 'i-gavel', 0], ['cauz', '/aste/admin/cauzioni', 'Cauzioni', 'i-bank', pendDep],
    ['utenti', '/aste/admin/utenti', 'Clienti e utenti', 'i-user', 0], ['sito', '/aste/admin/sito', 'Foto del sito', 'i-upload', 0], ['email', '/aste/admin/email', 'Email inviate', 'i-mail', 0], ['log', '/aste/admin/log', 'Registro attività', 'i-doc', 0]];
  if (isAdmin(u)) nav.push(['imp', '/aste/admin/impostazioni', 'Impostazioni', 'i-lock', 0]);
  return c.html(`<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${e(title)} | Admin aste – Studio Spadari 21</title><link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">${FONTS}
<link rel="stylesheet" href="/assets/css/style.css"><link rel="stylesheet" href="/aste/assets/aste.css?${V}"></head>
<body class="aste admin">${SPRITE}
<div class="adm"><aside class="adm-side">
  <a class="adm-brand" href="/aste/admin/"><img src="/assets/img/logo-white.svg" alt="Studio Spadari 21" width="200" height="34"></a>
  <p class="adm-sub">Aste telematiche</p>
  <nav>${nav.map(([k, h, l, ic, b]) => `<a href="${h}" class="${active === k ? 'on' : ''}"><svg class="ic"><use href="#${ic}"/></svg>${e(l)}${b ? `<b class="cnt">${b}</b>` : ''}</a>`).join('')}</nav>
  <div class="adm-foot"><a href="/aste/accedi" target="_blank">Pagina di accesso clienti ↗</a><span>${e(displayName(u))} · ${e(u.ruolo)}</span>
    <a href="/aste/cambia-password">Cambia password</a>
    <form method="post" action="/aste/esci">${c.csrfField()}<button type="submit" class="linklike">Esci</button></form></div>
</aside><div class="adm-main">
  <header class="adm-top"><h1>${e(title)}</h1><div class="adm-actions">${Object.entries(actions).map(([l, h]) => `<a class="btn btn-sm${l.startsWith('+') ? ' btn-gold' : ' btn-ghost'}" href="${e(h)}">${e(l.replace(/^\+\s*/, ''))}</a>`).join('')}</div></header>
  ${flashesHtml(c, false)}<div class="adm-body">${body}</div>
</div></div>
<script src="/aste/assets/admin.js?${V}" defer></script><script src="/aste/assets/aste.js?${V}" defer></script>
</body></html>`);
}

export function phaseBadge(a) {
  const p = phase(a);
  const cls = { in_corso: 'live', in_programma: 'soon', chiusa: a.esito === 'aggiudicata' ? 'done' : 'off' }[p] || 'off';
  return `<span class="badge badge-${cls}">${p === 'in_corso' ? '<i class="dot"></i>' : ''}${e(phaseLabel(p, a))}</span>`;
}
export function depositBadge(s) {
  const cls = { approvata: 'done', da_verificare: 'soon', attesa_pagamento: 'soon', respinta: 'bad', scaduta: 'bad' }[s] || 'off';
  return `<span class="badge badge-${cls}">${e(STATI_CAUZIONE[s] || s)}</span>`;
}
export const statCard = (label, value, href = '', tone = '') => href
  ? `<a href="${e(href)}" class="stat ${tone}"><span>${e(label)}</span><strong>${e(value)}</strong></a>`
  : `<div class="stat ${tone}"><span>${e(label)}</span><strong>${e(value)}</strong></div>`;
export const mediaUrl = (key) => '/aste/media/' + key.replace(/^media\//, '');
export const copyRow = (label, value, raw, cls = '') => `<div><dt>${e(label)}</dt><dd class="${cls}"><span data-copy-src${raw !== undefined ? ` data-copy-raw="${e(raw)}"` : ''}>${e(value)}</span> <button type="button" class="copy" data-copy aria-label="Copia ${e(label)}"><svg class="ic"><use href="#i-copy"/></svg></button></dd></div>`;
