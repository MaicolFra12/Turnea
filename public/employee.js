// Turnea — vista del empleado (enlace personal, sin contraseña)
(function () {
  const root = document.getElementById('root');
  const parts = location.pathname.split('/').filter(Boolean);
  // /e/<token>. Si se abre como app instalada (/e/), se usa el enlace guardado en este móvil.
  let token = parts[0] === 'e' && parts[1] ? parts[1] : null;
  try {
    if (token) localStorage.setItem('turnea:token', token);
    else token = localStorage.getItem('turnea:token');
  } catch {}

  const state = { tab: 'turnos', week: null, data: null };
  const mount = (node) => root.replaceChildren(node);
  const errorBox = (msg) => el('div', { class: 'alert alert-error', role: 'alert' }, msg);
  const base = () => `/api/e/${encodeURIComponent(token)}`;

  function fatal(msg) {
    mount(el('main', { class: 'wrap narrow' },
      el('div', { class: 'brand', style: 'margin:8px 0 18px' }, el('img', { src: '/icons/icon-192.png', alt: '' }), el('span', {}, 'Turnea')),
      el('div', { class: 'card' }, el('p', { style: 'margin:0' }, msg))));
  }

  async function load() {
    if (!token) return fatal('Abre el enlace personal que te envió tu encargado.');
    try { state.data = await api(base()); render(); }
    catch (e) {
      if (e.status === 404) { try { localStorage.removeItem('turnea:token'); } catch {} }
      fatal(e.message);
    }
  }

  function render() {
    const d = state.data;
    const pendingCount = d.absences.filter((a) => a.status === 'pendiente').length;
    let seen = '';
    try { seen = localStorage.getItem('turnea:changesSeen:' + token) || ''; } catch {}
    const shiftNews = d.changes.filter((c) => c.at > seen).length + d.swaps.open.length;
    // Aviso solo si la próxima semana abierta está sin responder (no agobiar con todas)
    const nextOpen = d.weeks.find((w) => w.accepting);
    const openWeeks = nextOpen && !nextOpen.my_availability ? 1 : 0;
    const tab = (id, label, count) => el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(state.tab === id),
      onclick: () => { state.tab = id; render(); },
    }, el('span', { class: 'tab-label', style: 'display:inline' }, label), count ? el('span', { class: 'tab-badge' }, String(count)) : null);
    const view = el('div');
    mount(el('main', { class: 'wrap narrow' },
      el('div', { class: 'brand', style: 'margin:8px 0 4px' }, el('img', { src: '/icons/icon-192.png', alt: '' }), el('span', {}, d.team.name)),
      el('p', { class: 'muted', style: 'margin:0 0 14px' }, `Hola, ${d.member.name} 👋`),
      el('nav', { class: 'tabs', role: 'tablist' },
        tab('turnos', '🗓️ Mis turnos', shiftNews), tab('disp', '✅ Disponibilidad', openWeeks), tab('aus', '🏖️ Ausencias', pendingCount)),
      view));
    if (state.tab === 'disp') renderAvailability(view);
    else if (state.tab === 'aus') renderAbsences(view);
    else renderShifts(view);
  }

  // ---------- Mis turnos ----------
  const dayShort = (iso) => DAY_SHORT[(parseDate(iso).getDay() + 6) % 7];
  const hm = (isoStr) => { const d = new Date(isoStr); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  async function refresh() { state.data = await api(base()); render(); }

  function clockCard() {
    const c = state.data.clock;
    if (!c || !c.enabled) return null;
    const LABEL = { entrada: 'Fichar entrada', pausa: 'Empezar pausa', vuelta: 'Volver de la pausa', salida: 'Fichar salida' };
    const KIND = { entrada: 'Entrada', pausa: 'Pausa', vuelta: 'Vuelta', salida: 'Salida' };
    const STATE = { fuera: 'Fuera de turno', trabajando: 'Trabajando', en_pausa: 'En pausa' };
    const btns = el('div', { class: 'clock-buttons' }, c.next.map((k, i) => el('button', {
      type: 'button', class: (i === 0 ? 'btn-primary' : 'btn-secondary') + ' btn-block clock-btn', onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        try { const r = await api(`${base()}/clock`, { method: 'POST', body: { kind: k } }); toast(`${KIND[k]} registrada a las ${hm(r.at)}`); await refresh(); }
        catch (e) { toast(e.message); ev.currentTarget.disabled = false; }
      },
    }, LABEL[k])));
    return el('div', { class: 'card clock-card is-' + c.state },
      el('div', { class: 'row', style: 'margin-bottom:10px' },
        el('h2', { style: 'margin:0' }, '⏱️ Fichaje'),
        el('span', { class: 'badge ' + (c.state === 'trabajando' ? 'badge-ok' : c.state === 'en_pausa' ? 'badge-warn' : '') },
          STATE[c.state] + (c.state !== 'fuera' && c.since ? ` desde las ${hm(c.since)}` : '')),
        el('span', { class: 'spacer' }),
        el('span', { class: 'muted small' }, `Esta semana: ${hoursText(c.week_hours)}`)),
      c.forgot ? el('p', { class: 'alert alert-error small' }, `Parece que no fichaste la salida del ${shortDate(new Date(c.since))}. Avisa a tu encargado para que lo corrija.`) : null,
      btns,
      c.today.length ? el('p', { class: 'muted small', style: 'margin:10px 0 0' }, 'Hoy: ' + c.today.map((e) => `${KIND[e.kind]} ${hm(e.at)}`).join(' · ')) : null);
  }

  function changesCard() {
    const d = state.data;
    let seen = '';
    try { seen = localStorage.getItem('turnea:changesSeen:' + token) || ''; } catch {}
    const fresh = d.changes.filter((c) => c.at > seen);
    if (!fresh.length) return null;
    return el('div', { class: 'card changes-card' },
      el('h2', {}, '🔔 Ha cambiado tu horario'),
      el('ul', { class: 'plain-list' }, fresh.map((c) => el('li', {},
        el('b', {}, c.action === 'añadido' ? 'Nuevo turno: ' : 'Ya no trabajas: '),
        `${dayShort(c.date)} ${shortDate(parseDate(c.date))} · ${c.shift_name} ${c.start_time}–${c.end_time}`))),
      el('button', {
        type: 'button', class: 'btn-secondary btn-sm', onclick: () => {
          try { localStorage.setItem('turnea:changesSeen:' + token, fresh[0].at); } catch {}
          render();
        },
      }, 'Entendido'));
  }

  function renderShifts(view) {
    const d = state.data;
    const today = toISO(new Date());
    const offerOf = (s) => d.swaps.mine.find((o) => o.date === s.date && o.shift_id === s.shift_id);
    const mineList = () => {
      const byDate = new Map();
      for (const s of d.schedule) { if (!byDate.has(s.date)) byDate.set(s.date, []); byDate.get(s.date).push(s); }
      return [...byDate].map(([date, list]) => el('li', { class: 'my-day' + (date === today ? ' is-today' : '') },
        el('div', { class: 'my-date' }, el('b', {}, dayShort(date)), el('span', {}, String(parseDate(date).getDate())), el('small', {}, MONTHS[parseDate(date).getMonth()])),
        el('div', { style: 'flex:1;min-width:0' }, list.map((s) => {
          const offer = offerOf(s);
          return el('div', { class: 'my-shift', style: `--shift:${s.color}` },
            el('div', {}, el('b', {}, s.shift_name), ' ', el('span', { class: 'muted' }, `${s.start_time}–${s.end_time}`),
              date === today ? el('span', { class: 'badge badge-ok', style: 'margin-left:6px' }, 'Hoy') : null),
            s.coworkers.length ? el('div', { class: 'muted small' }, 'Con ' + joinNames(s.coworkers)) : null,
            s.note ? el('div', { class: 'small note-line' }, '★ ' + s.note) : null,
            offer ? el('div', { class: 'row small', style: 'gap:6px;margin-top:4px' },
              el('span', { class: 'badge badge-warn' }, offer.status === 'pendiente' ? `${offer.to_name} lo coge · falta que lo apruebe tu encargado` : 'Ofrecido a tus compañeros'),
              el('button', {
                type: 'button', class: 'btn-ghost btn-sm', onclick: async () => {
                  if (!confirm('¿Retirar la oferta? El turno seguirá siendo tuyo.')) return;
                  try { await api(`${base()}/swaps/${offer.id}`, { method: 'DELETE' }); toast('Oferta retirada'); await refresh(); } catch (e) { toast(e.message); }
                },
              }, 'Retirar'))
              : date > today || date === today ? el('button', {
                type: 'button', class: 'btn-ghost btn-sm give-btn', onclick: async () => {
                  const note = prompt(`¿Quieres ceder tu turno del ${dayShort(date)} ${shortDate(parseDate(date))} (${s.shift_name})?\nLo verán tus compañeros y tu encargado tendrá que aprobar el cambio.\n\nMotivo (opcional):`, '');
                  if (note === null) return;
                  try { await api(`${base()}/swaps`, { method: 'POST', body: { date, shift_id: s.shift_id, note } }); toast('Turno ofrecido a tus compañeros'); await refresh(); } catch (e) { toast(e.message); }
                },
              }, '↔ Ceder este turno') : null);
        }))));
    };
    const teamList = () => {
      const byDate = new Map();
      for (const s of d.team_schedule) { if (!byDate.has(s.date)) byDate.set(s.date, []); byDate.get(s.date).push(s); }
      return [...byDate].map(([date, list]) => el('li', { class: 'my-day' + (date === today ? ' is-today' : '') },
        el('div', { class: 'my-date' }, el('b', {}, dayShort(date)), el('span', {}, String(parseDate(date).getDate())), el('small', {}, MONTHS[parseDate(date).getMonth()])),
        el('div', { style: 'flex:1;min-width:0' }, list.map((s) => el('div', { class: 'my-shift', style: `--shift:${s.color}` },
          el('div', {}, el('b', {}, s.shift_name), ' ', el('span', { class: 'muted' }, `${s.start_time}–${s.end_time}`)),
          el('div', { class: 'small' }, s.names.map((n, i) => [i ? ', ' : '', n === d.member.name ? el('b', {}, n) : n])))))));
    };
    const isTeam = state.view === 'team';
    const items = isTeam ? teamList() : mineList();
    const toggle = el('div', { class: 'mode-switch', role: 'radiogroup', 'aria-label': 'Qué turnos ver', style: 'margin-bottom:12px' },
      ...[['mine', 'Mis turnos'], ['team', 'Todo el equipo']].map(([v, label]) => el('label', {},
        el('input', { type: 'radio', name: 'view', value: v, checked: (state.view || 'mine') === v, onchange: () => { state.view = v; render(); } }),
        el('span', {}, label))));

    const unpublished = d.weeks.filter((w) => !w.published && w.start_date >= toISO(mondayOf(new Date()))).slice(0, 2);
    const takeCard = d.swaps.open.length || d.swaps.taken.length ? el('div', { class: 'card' },
      el('h2', {}, 'Turnos que puedes coger'),
      el('p', { class: 'muted small' }, 'Compañeros que no pueden ir. Si lo coges, tu encargado tiene que aprobarlo.'),
      el('ul', { class: 'absence-list' },
        d.swaps.taken.map((o) => el('li', {},
          el('div', { class: 'info' }, el('div', {}, el('b', {}, `${dayShort(o.date)} ${shortDate(parseDate(o.date))} · ${o.shift_name}`), ` ${o.start_time}–${o.end_time}`),
            el('div', { class: 'small' }, `De ${o.from_name}`), el('span', { class: 'badge badge-warn' }, 'Lo has cogido · pendiente de aprobar')),
          el('button', {
            type: 'button', class: 'btn-ghost btn-sm', onclick: async () => {
              try { await api(`${base()}/swaps/${o.id}`, { method: 'DELETE' }); toast('Hecho: ya no lo coges'); await refresh(); } catch (e) { toast(e.message); }
            },
          }, 'Ya no puedo'))),
        d.swaps.open.map((o) => el('li', {},
          el('div', { class: 'info' }, el('div', {}, el('b', {}, `${dayShort(o.date)} ${shortDate(parseDate(o.date))} · ${o.shift_name}`), ` ${o.start_time}–${o.end_time}`),
            el('div', { class: 'small' }, `Lo ofrece ${o.from_name}`), o.note ? el('div', { class: 'muted small' }, o.note) : null),
          el('button', {
            type: 'button', class: 'btn-sm btn-primary', onclick: async () => {
              if (!confirm(`¿Coger el turno de ${o.from_name} el ${dayShort(o.date)} ${shortDate(parseDate(o.date))} (${o.shift_name} ${o.start_time}–${o.end_time})?`)) return;
              try { await api(`${base()}/swaps/${o.id}/take`, { method: 'POST' }); toast('¡Hecho! Falta que lo apruebe tu encargado'); await refresh(); } catch (e) { toast(e.message); }
            },
          }, 'Lo cojo'))))) : null;

    const httpsUrl = `${d.public_url || location.origin}/e/${token}/turnos.ics`;
    const webcal = httpsUrl.replace(/^https?:/, 'webcal:');
    view.replaceChildren(...[
      changesCard(),
      clockCard(),
      el('div', { class: 'card' },
        el('h2', {}, 'Próximos turnos'),
        toggle,
        items.length ? el('ul', { class: 'my-list' }, items)
          : el('p', { class: 'empty', style: 'margin:0' }, isTeam ? 'Aún no hay cuadrante publicado.' : 'Aún no hay turnos publicados para ti.'),
        unpublished.length ? el('p', { class: 'muted small', style: 'margin:12px 0 0' },
          `Tu encargado aún no ha publicado la semana ${weekRangeText(unpublished[0].start_date)}.`) : null),
      takeCard,
      el('div', { class: 'card' },
        el('h2', {}, 'Tus turnos en tu calendario'),
        el('p', { class: 'muted small' }, 'Suscríbete una vez y tus turnos aparecerán solos en el calendario del móvil (Google, Apple u Outlook), con su aviso.'),
        el('div', { class: 'row' },
          el('a', { class: 'btn btn-secondary btn-sm', href: webcal }, '📲 Añadir al calendario'),
          el('button', { type: 'button', class: 'btn-ghost btn-sm', onclick: () => copyText(httpsUrl, 'Enlace del calendario copiado') }, 'Copiar enlace')),
        el('details', { class: 'muted small', style: 'margin-top:10px' }, el('summary', {}, 'Cómo hacerlo en Google Calendar'),
          el('p', { style: 'margin:8px 0 0' }, 'Copia el enlace. En el ordenador, abre Google Calendar → «Otros calendarios» → «＋» → «Desde URL» y pégalo.'))),
      installCard('Instálala y tendrás tus turnos a un toque.'),
    ].filter(Boolean));
  }

  // ---------- Disponibilidad ----------
  function renderAvailability(view) {
    const d = state.data;
    const weeks = d.weeks.filter((w) => w.accepting || w.my_availability);
    if (!weeks.length) {
      view.replaceChildren(el('div', { class: 'card' }, el('h2', {}, 'Disponibilidad'),
        el('p', { class: 'muted', style: 'margin:0' }, 'Ahora mismo no hay semanas abiertas para enviar disponibilidad.')));
      return;
    }
    if (!state.week || !weeks.some((w) => w.start_date === state.week)) {
      state.week = (weeks.find((w) => w.accepting && !w.my_availability) || weeks.find((w) => w.accepting) || weeks[0]).start_date;
    }
    const w = weeks.find((x) => x.start_date === state.week);
    const picker = el('div', { class: 'week-pills', role: 'radiogroup', 'aria-label': 'Semana' }, weeks.map((x) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(x.start_date === state.week), class: 'week-pill',
      onclick: () => { state.week = x.start_date; renderAvailability(view); },
    }, el('b', {}, weekLabel(x.start_date).replace(/ \d{4}$/, '')),
      el('small', {}, x.my_availability ? '✓ Enviada' : x.accepting ? 'Pendiente' : 'Cerrada'))));

    const card = el('div', { class: 'card' });
    const head = [el('h2', { style: 'margin-bottom:2px' }, 'Semana ' + weekRangeText(w.start_date)),
      el('p', { class: 'muted small' }, w.accepting
        ? `Puedes enviarla o cambiarla hasta el ${longDate(parseDate(w.deadline))} a las 23:59.`
        : w.published ? 'Esta semana ya está publicada. Para cambios, habla con tu encargado.'
          : 'El plazo de esta semana ya terminó. Para cambios, habla con tu encargado.')];

    // Estado editable: día → Set(idTurno)
    const sel = {};
    const saved = w.my_availability?.slots || {};
    for (let i = 0; i < 7; i++) sel[i] = new Set(saved[i] || []);
    const shiftsOn = (day) => d.shifts.filter((s) => s.days.includes(day));
    const disabled = !w.accepting;

    const daysBox = el('div', { class: 'avail-days' });
    function drawDays() {
      daysBox.replaceChildren(...DAY_NAMES.map((name, i) => {
        const list = shiftsOn(i);
        const note = w.notes[i];
        return el('div', { class: 'avail-day' + (sel[i].size ? ' has' : '') },
          el('div', { class: 'avail-day-head' },
            el('b', {}, name), el('span', { class: 'muted small' }, shortDate(dayDate(w.start_date, i))),
            note ? el('span', { class: 'badge badge-note' }, note) : null),
          list.length ? el('div', { class: 'chips' }, list.map((s) => el('button', {
            type: 'button', class: 'chip shift-chip', style: `--shift:${s.color}`, disabled,
            'aria-pressed': String(sel[i].has(s.id)),
            onclick: () => { if (sel[i].has(s.id)) sel[i].delete(s.id); else sel[i].add(s.id); drawDays(); },
          }, sel[i].has(s.id) ? '✓ ' : '', s.name, el('span', { class: 'chip-time' }, `${s.start_time}–${s.end_time}`))))
            : el('span', { class: 'empty small' }, 'No hay turnos este día'));
      }));
    }
    drawDays();

    const notes = el('textarea', { id: 'notes', maxlength: 500, placeholder: 'Ej.: el miércoles puedo a partir de las 11', disabled });
    notes.value = w.my_availability?.notes || '';
    const alertSlot = el('div');
    const saveBtn = el('button', { type: 'submit', class: 'btn-block' }, w.my_availability ? 'Guardar cambios' : 'Enviar disponibilidad');
    const form = el('form', { novalidate: true }, alertSlot,
      !disabled ? el('div', { class: 'row', style: 'margin-bottom:10px' },
        el('button', { type: 'button', class: 'btn-secondary btn-sm', onclick: () => { for (let i = 0; i < 7; i++) sel[i] = new Set(shiftsOn(i).map((s) => s.id)); drawDays(); } }, 'Marcar todo'),
        el('button', { type: 'button', class: 'btn-ghost btn-sm', onclick: () => { for (let i = 0; i < 7; i++) sel[i].clear(); drawDays(); } }, 'Borrar todo')) : null,
      daysBox,
      el('div', { class: 'field', style: 'margin-top:14px' }, el('label', { for: 'notes' }, 'Notas ', el('span', { class: 'muted', style: 'font-weight:400' }, '(opcional)')), notes),
      !disabled ? saveBtn : null,
      w.my_availability ? el('p', { class: 'muted small center', style: 'margin:10px 0 0' }, 'Ya la enviaste. Puedes cambiarla mientras esté abierta.') : null);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      const slots = {};
      for (let i = 0; i < 7; i++) if (sel[i].size) slots[i] = [...sel[i]];
      if (!Object.keys(slots).length && !confirm('No has marcado ningún turno. ¿Enviar que no puedes ningún día de esta semana?')) return;
      saveBtn.disabled = true;
      try {
        await api(`${base()}/availability/${w.start_date}`, { method: 'PUT', body: { slots, notes: notes.value } });
        toast('¡Disponibilidad enviada! 🙌');
        state.data = await api(base());
        render();
      } catch (e) { alertSlot.replaceChildren(errorBox(e.message)); saveBtn.disabled = false; }
    });
    card.append(...head, form);
    view.replaceChildren(weeks.length > 1 ? picker : el('span'), card);
  }

  // ---------- Ausencias ----------
  function renderAbsences(view) {
    const d = state.data;
    const STATUS = { pendiente: ['Pendiente', 'badge-warn'], aprobada: ['Aprobada', 'badge-ok'], rechazada: ['Rechazada', 'badge-danger'] };
    const list = d.absences.map((a) => el('li', {},
      el('div', { class: 'info' },
        el('div', {}, el('span', { class: 'badge ' + STATUS[a.status][1] }, STATUS[a.status][0])),
        el('div', { class: 'small' }, rangeText(a.start_date, a.end_date)),
        a.reason ? el('div', { class: 'muted small' }, a.reason) : null),
      a.status === 'pendiente' ? el('button', {
        type: 'button', class: 'btn-ghost btn-sm', onclick: async () => {
          if (!confirm('¿Retirar esta solicitud?')) return;
          try { await api(`${base()}/absences/${a.id}`, { method: 'DELETE' }); state.data = await api(base()); render(); }
          catch (e) { toast(e.message); }
        },
      }, 'Retirar') : null));

    const today = toISO(new Date());
    const from = el('input', { type: 'date', id: 'from', min: today });
    const to = el('input', { type: 'date', id: 'to', min: today });
    from.addEventListener('change', () => { to.min = from.value || today; if (!to.value || to.value < from.value) to.value = from.value; });
    const reason = el('input', { type: 'text', id: 'reason', maxlength: 300, placeholder: 'Vacaciones, médico, examen…', autocomplete: 'off' });
    const alertSlot = el('div');
    const btn = el('button', { type: 'submit', class: 'btn-block' }, 'Enviar solicitud');
    const form = el('form', { novalidate: true }, alertSlot,
      el('div', { class: 'date-range' },
        el('div', { class: 'field' }, el('label', { for: 'from' }, 'Desde'), from),
        el('div', { class: 'field' }, el('label', { for: 'to' }, 'Hasta ', el('span', { class: 'muted', style: 'font-weight:400' }, '(incluido)')), to)),
      el('div', { class: 'field' }, el('label', { for: 'reason' }, 'Motivo ', el('span', { class: 'muted', style: 'font-weight:400' }, '(opcional)')), reason),
      btn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      if (!from.value || !to.value) { alertSlot.replaceChildren(errorBox('Indica desde qué día y hasta qué día.')); return; }
      btn.disabled = true;
      try {
        await api(`${base()}/absences`, { method: 'POST', body: { start_date: from.value, end_date: to.value, reason: reason.value } });
        toast('Solicitud enviada. Tu encargado la revisará.');
        state.data = await api(base());
        render();
      } catch (e) { alertSlot.replaceChildren(errorBox(e.message)); btn.disabled = false; }
    });

    view.replaceChildren(
      el('div', { class: 'card' }, el('h2', {}, 'Pedir días libres'),
        el('p', { class: 'muted small' }, 'Vacaciones, citas, exámenes… Tu encargado la aprobará o rechazará y lo verás aquí.'), form),
      el('div', { class: 'card' }, el('h2', {}, 'Mis solicitudes'),
        list.length ? el('ul', { class: 'absence-list' }, list) : el('p', { class: 'empty', style: 'margin:0' }, 'No tienes solicitudes.')));
  }

  load();
})();
