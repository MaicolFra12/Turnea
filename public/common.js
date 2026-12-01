// Utilidades compartidas (panel del encargado y vista del empleado)
const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const DAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MONTHS_LONG = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEKDAY_LOWER = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function parseDate(str) { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d); }
function toISO(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function addDays(date, n) { const d = new Date(date); d.setDate(d.getDate() + n); return d; }
function mondayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return addDays(d, -((d.getDay() + 6) % 7));
}
function dayDate(startISO, i) { return addDays(parseDate(startISO), i); }
// "lunes 30 de noviembre"
function longDate(date) { return `${WEEKDAY_LOWER[date.getDay()]} ${date.getDate()} de ${MONTHS_LONG[date.getMonth()]}`; }
function shortDate(date) { return `${date.getDate()} ${MONTHS[date.getMonth()]}`; }
function weekLabel(startISO) {
  const a = parseDate(startISO), b = addDays(a, 6);
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} de ${MONTHS_LONG[b.getMonth()]} ${b.getFullYear()}`;
  return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
}
// "del lunes 7 al domingo 13 de diciembre"
function weekRangeText(startISO) {
  const a = parseDate(startISO), b = addDays(a, 6);
  let start = `${a.getDate()}`;
  if (a.getFullYear() !== b.getFullYear()) start += ` de ${MONTHS_LONG[a.getMonth()]} de ${a.getFullYear()}`;
  else if (a.getMonth() !== b.getMonth()) start += ` de ${MONTHS_LONG[a.getMonth()]}`;
  return `del lunes ${start} al domingo ${b.getDate()} de ${MONTHS_LONG[b.getMonth()]}`;
}
// Periodo de una ausencia: "el lunes 7 de diciembre" o "del lunes 7 al domingo 13 de diciembre"
function rangeText(startISO, endISO) {
  const a = parseDate(startISO), b = parseDate(endISO);
  const thisYear = new Date().getFullYear();
  const yr = (d) => (d.getFullYear() !== thisYear ? ` de ${d.getFullYear()}` : '');
  if (startISO === endISO) return `el ${longDate(a)}${yr(a)}`;
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  const from = sameMonth ? `${WEEKDAY_LOWER[a.getDay()]} ${a.getDate()}` : longDate(a) + (a.getFullYear() !== b.getFullYear() ? yr(a) : '');
  return `del ${from} al ${longDate(b)}${yr(b)}`;
}
const timeRange = (s) => `${s.start_time}–${s.end_time}`;
function hoursText(h) {
  const r = Math.round(h * 100) / 100;
  return `${String(r).replace('.', ',')} h`;
}
function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1];
}
// Enlace de WhatsApp a una persona concreta (si hay teléfono) o para elegir contacto
function waLink(phone, text) {
  let num = String(phone || '').replace(/[^\d]/g, '');
  if (num.length === 9) num = '34' + num; // número español sin prefijo
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

async function api(path, options = {}) {
  const opts = { credentials: 'same-origin', ...options, headers: { ...(options.headers || {}) } };
  if (opts.body !== undefined && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
    opts.headers['Content-Type'] = 'application/json';
  }
  let res;
  try { res = await fetch(path, opts); }
  catch { const e = new Error('Sin conexión. Revisa tu internet e inténtalo de nuevo.'); e.status = 0; throw e; }
  let data = {};
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) {
    const err = new Error(data.error || 'Algo salió mal. Inténtalo de nuevo.');
    err.status = res.status;
    throw err;
  }
  return data;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

let toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = el('div', { class: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}

async function copyText(text, okMsg = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch { prompt('Copia este texto:', text); }
}

// Instalación como app (acceso directo en la pantalla de inicio)
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
window.addEventListener('appinstalled', () => { installPrompt = null; });
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function installCard(text) {
  if (isInstalled()) return null;
  const body = el('div');
  if (isIOS()) {
    body.append(el('ol', { class: 'install-steps' },
      el('li', {}, 'Abre esta página en ', el('b', {}, 'Safari'), '.'),
      el('li', {}, 'Pulsa ', el('b', {}, 'Compartir'), ' (el cuadrado con una flecha).'),
      el('li', {}, 'Elige ', el('b', {}, 'Añadir a pantalla de inicio'), '.')));
  } else {
    const btn = el('button', {
      type: 'button', class: 'btn-sm', onclick: async () => {
        if (!installPrompt) return;
        installPrompt.prompt();
        const { outcome } = await installPrompt.userChoice;
        installPrompt = null;
        if (outcome === 'accepted') { card.remove(); toast('¡Instalada!'); }
      },
    }, 'Instalar');
    const sync = () => { btn.hidden = !installPrompt; };
    sync();
    window.addEventListener('beforeinstallprompt', sync);
    body.append(el('div', { class: 'row', style: 'margin-bottom:8px' }, btn),
      el('p', { class: 'muted small', style: 'margin:0' }, 'Si no aparece el botón: menú del navegador (⋮) → ', el('b', {}, 'Instalar aplicación'), '.'));
  }
  const card = el('div', { class: 'card' },
    el('div', { class: 'row', style: 'gap:12px;margin-bottom:10px;flex-wrap:nowrap' },
      el('img', { src: '/icons/icon-192.png', alt: '', class: 'install-icon' }),
      el('div', { style: 'min-width:0' },
        el('h2', { style: 'margin:0' }, 'Tenla en tu móvil'),
        el('p', { class: 'muted small', style: 'margin:2px 0 0' }, text))),
    body);
  return card;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// Botón con un ojo en cada campo de contraseña para ver lo que se escribe.
// Se añade solo a todos los <input type="password">, también a los que se crean después.
const EYE_OPEN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function addPasswordToggle(input) {
  if (input.dataset.pwToggle || !input.parentNode) return;
  input.dataset.pwToggle = '1';
  const wrap = el('span', { class: 'pw-wrap' });
  input.replaceWith(wrap);
  const btn = el('button', { type: 'button', class: 'pw-toggle', 'aria-label': 'Mostrar contraseña', 'aria-pressed': 'false' });
  btn.innerHTML = EYE_OPEN;
  const set = (show) => {
    input.type = show ? 'text' : 'password';
    btn.innerHTML = show ? EYE_SHUT : EYE_OPEN;
    btn.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    btn.setAttribute('aria-pressed', String(show));
  };
  btn.addEventListener('click', () => { set(input.type === 'password'); input.focus(); });
  // Al enviar, vuelve a ocultarse (y el navegador la reconoce para guardarla)
  if (input.form) input.form.addEventListener('submit', () => set(false));
  wrap.append(input, btn);
}
function addPasswordToggles(node) {
  if (!(node instanceof Element)) return;
  if (node.matches('input[type=password]')) addPasswordToggle(node);
  node.querySelectorAll('input[type=password]').forEach(addPasswordToggle);
}
new MutationObserver((records) => {
  for (const r of records) r.addedNodes.forEach(addPasswordToggles);
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', () => addPasswordToggles(document.body));
