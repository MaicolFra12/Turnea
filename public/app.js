// Turnea — panel del encargado
(function () {
  const root = document.getElementById('root');
  const state = {
    me: null, team: null, pending: 0, publicUrl: null, clockFrom: null,
    tab: 'plan', monday: toISO(addDays(mondayOf(new Date()), 7)), // por defecto, la semana que viene
  };
  try {
    const t = localStorage.getItem('turnea:tab');
    if (['plan', 'team', 'absences', 'clock', 'settings'].includes(t)) state.tab = t;
  } catch {}

  const mount = (node) => root.replaceChildren(node);
  const errorBox = (msg) => el('div', { class: 'alert alert-error', role: 'alert' }, msg);
  const okBox = (msg) => el('div', { class: 'alert alert-ok', role: 'status' }, msg);
  const memberLink = (m) => `${state.publicUrl || location.origin}/e/${m.token}`;

  function handleAuthError(e) {
    if (e.status === 401) { renderAuth('login'); return true; }
    return false;
  }
  function fail(e) { if (!handleAuthError(e)) toast(e.message); }

  // Vuelta de Google: ?google_error=… o ?google_signup=1 (se quitan de la barra de direcciones)
  const params = new URLSearchParams(location.search);
  const googleError = params.get('google_error');
  const googleSignup = params.get('google_signup') === '1';
  if (googleError || googleSignup) history.replaceState(null, '', location.pathname + location.hash);

  async function start() {
    if (googleSignup && !state.googleSignupShown) { state.googleSignupShown = true; return renderGoogleSignup(); }
    try {
      const me = await api('/api/me');
      Object.assign(state, {
        me: me.user, team: me.team, pending: me.pending_absences + me.pending_swaps, publicUrl: me.public_url,
        isAdmin: !!me.is_admin, hasPassword: me.has_password !== false, googleLinked: !!me.google_linked,
      });
      if (state.tab === 'clock' && !me.team.clock_enabled) state.tab = 'plan';
      renderApp();
    } catch (e) {
      if (e.status === 401) return renderAuth('login', googleError);
      mount(el('div', { class: 'center-screen' }, el('div', { class: 'wrap narrow' }, errorBox(e.message),
        el('button', { type: 'button', onclick: start }, 'Reintentar'))));
    }
  }
  async function refreshMe() {
    try {
      const me = await api('/api/me');
      Object.assign(state, { me: me.user, team: me.team, pending: me.pending_absences + me.pending_swaps });
      const badge = document.querySelector('[data-pending]');
      if (badge) { badge.textContent = state.pending; badge.hidden = !state.pending; }
    } catch (e) { handleAuthError(e); }
  }

  // ---------- Acceso: iniciar sesión / crear equipo ----------
  const field = (label, attrs, hint) => el('div', { class: 'field' },
    el('label', { for: attrs.id }, label), el('input', attrs), hint ? el('div', { class: 'hint' }, hint) : null);

  const GOOGLE_G = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  function googleButton(label) {
    const a = el('a', { class: 'btn btn-google btn-block', href: '/api/auth/google/start' });
    a.innerHTML = GOOGLE_G;
    a.append(el('span', {}, label));
    return el('div', {}, a, el('div', { class: 'or-divider' }, el('span', {}, 'o con tu correo')));
  }

  async function renderAuth(mode, initialError) {
    let signupOpen = true, google = false;
    try { ({ signup_open: signupOpen, google } = await api('/api/config')); } catch {}
    if (!signupOpen) mode = 'login';
    const isSignup = mode === 'signup';
    const alertSlot = el('div');
    if (initialError) alertSlot.replaceChildren(errorBox(initialError));
    const btn = el('button', { type: 'submit', class: 'btn-block' }, isSignup ? 'Crear mi equipo' : 'Entrar');
    const fields = isSignup ? [
      field('Nombre de tu negocio o equipo', { id: 'team_name', name: 'team_name', type: 'text', maxlength: 80, required: true, placeholder: 'Ej.: Tienda Centro, Urgencias planta 2' }),
      field('Tu nombre', { id: 'name', name: 'name', type: 'text', autocomplete: 'name', maxlength: 80, required: true }),
      field('Correo electrónico', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true }),
      field('Contraseña', { id: 'password', name: 'password', type: 'password', autocomplete: 'new-password', minlength: 8, required: true }, 'Mínimo 8 caracteres.'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'accept', value: '1' }),
        el('span', {}, 'Acepto las ', el('a', { href: '/condiciones', target: '_blank' }, 'condiciones del servicio'), ' y la ', el('a', { href: '/privacidad', target: '_blank' }, 'política de privacidad'), '.')),
    ] : [
      field('Correo electrónico', { id: 'email', name: 'email', type: 'email', autocomplete: 'username', required: true }),
      field('Contraseña', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true }),
    ];
    const form = el('form', { class: 'card', novalidate: true },
      el('h1', {}, isSignup ? 'Crea tu equipo' : 'Inicia sesión'),
      el('p', { class: 'muted' }, isSignup
        ? 'Gratis. Tus empleados no necesitan cuenta: cada uno recibe su enlace personal.'
        : 'Acceso para encargados.'),
      alertSlot, google ? googleButton(isSignup ? 'Registrarme con Google' : 'Continuar con Google') : null, ...fields, btn,
      google && !isSignup ? el('p', { class: 'hint center', style: 'margin:10px 0 0' }, '¿Creaste tu cuenta con Google? Usa el botón de Google.') : null);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      btn.disabled = true;
      const data = Object.fromEntries(new FormData(form));
      if (isSignup) data.accept = data.accept === '1';
      try {
        await api(isSignup ? '/api/signup' : '/api/login', { method: 'POST', body: data });
        if (isSignup) { state.tab = 'team'; state.justCreated = true; }
        start();
      } catch (e) { alertSlot.replaceChildren(errorBox(e.message)); btn.disabled = false; }
    });
    const switchLink = signupOpen ? el('p', { class: 'center small', style: 'margin-top:14px' },
      isSignup ? '¿Ya tienes cuenta? ' : '¿Primera vez? ',
      el('a', { href: '#', onclick: (e) => { e.preventDefault(); renderAuth(isSignup ? 'login' : 'signup'); } },
        isSignup ? 'Inicia sesión' : 'Crea tu equipo gratis')) : null;
    mount(el('div', { class: 'center-screen' }, el('div', { class: 'wrap narrow' },
      el('div', { class: 'brand brand-lg' }, el('img', { src: '/icons/icon-192.png', alt: '' }), el('span', {}, 'Turnea')),
      el('p', { class: 'tagline' }, 'Los turnos de tu equipo, sin perseguir a nadie por WhatsApp.'),
      form, switchLink)));
    form.querySelector('input')?.focus();
  }

  // Registro con Google: Google ya nos dio el correo; falta el negocio y aceptar la privacidad
  async function renderGoogleSignup() {
    let pending;
    try { pending = await api('/api/auth/google/pending'); }
    catch (e) { return renderAuth('signup', e.message); }
    const alertSlot = el('div');
    const btn = el('button', { type: 'submit', class: 'btn-block' }, 'Crear mi equipo');
    const form = el('form', { class: 'card', novalidate: true },
      el('h1', {}, 'Último paso'),
      el('p', { class: 'muted' }, 'Vas a entrar con la cuenta de Google ', el('strong', {}, pending.email), '.'),
      alertSlot,
      field('Nombre de tu negocio o equipo', { id: 'team_name', name: 'team_name', type: 'text', maxlength: 80, required: true, placeholder: 'Ej.: Tienda Centro, Urgencias planta 2' }),
      field('Tu nombre', { id: 'name', name: 'name', type: 'text', autocomplete: 'name', maxlength: 80, required: true, value: pending.name || '' }),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'accept', value: '1' }),
        el('span', {}, 'Acepto las ', el('a', { href: '/condiciones', target: '_blank' }, 'condiciones del servicio'), ' y la ', el('a', { href: '/privacidad', target: '_blank' }, 'política de privacidad'), '.')),
      btn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      btn.disabled = true;
      const data = Object.fromEntries(new FormData(form));
      data.accept = data.accept === '1';
      try {
        await api('/api/auth/google/signup', { method: 'POST', body: data });
        state.tab = 'team'; state.justCreated = true;
        start();
      } catch (e) { alertSlot.replaceChildren(errorBox(e.message)); btn.disabled = false; }
    });
    mount(el('div', { class: 'center-screen' }, el('div', { class: 'wrap narrow' },
      el('div', { class: 'brand brand-lg' }, el('img', { src: '/icons/icon-192.png', alt: '' }), el('span', {}, 'Turnea')),
      form,
      el('p', { class: 'center small', style: 'margin-top:14px' },
        el('a', { href: '/', onclick: (e) => { e.preventDefault(); renderAuth('login'); } }, 'Cancelar')))));
    form.querySelector('#team_name')?.focus();
  }

  // ---------- Estructura principal ----------
  function renderApp() {
    const content = el('main', { class: 'wrap' });
    const tabBtn = (id, icon, label, extra) => el('button', {
      type: 'button', role: 'tab', 'aria-selected': String(state.tab === id),
      onclick: () => { state.tab = id; try { localStorage.setItem('turnea:tab', id); } catch {} renderApp(); },
    }, el('span', { class: 'tab-icon', 'aria-hidden': 'true' }, icon), el('span', { class: 'tab-label' }, label), extra || null);
    const header = el('header', { class: 'topbar' }, el('div', { class: 'wrap' },
      el('div', { class: 'brand' }, el('img', { src: '/icons/icon-192.png', alt: '' }),
        el('span', { class: 'team-name' }, state.team.name)),
      el('span', { class: 'spacer' }),
      el('span', { class: 'muted small user-name' }, state.me.name)));
    const pendingBadge = el('span', { class: 'tab-badge', 'data-pending': '', hidden: !state.pending }, String(state.pending));
    const nav = el('nav', { class: 'tabs', role: 'tablist' },
      tabBtn('plan', '🗓️', 'Planificar'),
      tabBtn('team', '👥', 'Equipo'),
      tabBtn('absences', '📥', 'Solicitudes', pendingBadge),
      state.team.clock_enabled ? tabBtn('clock', '⏱️', 'Fichajes') : null,
      tabBtn('settings', '⚙️', 'Ajustes'));
    const view = el('div');
    content.append(nav, view);
    mount(el('div', {}, header, content));
    ({ plan: renderPlan, team: renderTeam, absences: renderAbsences, clock: renderClock, settings: renderSettings })[state.tab](view);
  }

  // =====================================================================
  // PLANIFICAR
  // =====================================================================
  async function renderPlan(view) {
    view.replaceChildren(el('p', { class: 'muted' }, 'Cargando semana…'));
    let data;
    try { data = await api('/api/weeks/' + state.monday); }
    catch (e) { if (!handleAuthError(e)) view.replaceChildren(errorBox(e.message)); return; }
    const { week, shifts, members } = data;
    const reload = () => renderPlan(view);

    const move = (n) => { state.monday = toISO(addDays(parseDate(state.monday), 7 * n)); reload(); };
    const thisMonday = toISO(mondayOf(new Date()));
    const nav = el('div', { class: 'week-nav' },
      el('button', { type: 'button', class: 'btn-secondary', 'aria-label': 'Semana anterior', onclick: () => move(-1) }, '‹'),
      el('div', { class: 'title' }, weekLabel(state.monday),
        el('div', { class: 'muted small' }, state.monday === thisMonday ? 'Esta semana'
          : state.monday === toISO(addDays(parseDate(thisMonday), 7)) ? 'La semana que viene' : '')),
      el('button', { type: 'button', class: 'btn-secondary', 'aria-label': 'Semana siguiente', onclick: () => move(1) }, '›'));

    if (!shifts.length || !members.some((m) => m.active)) {
      view.replaceChildren(nav, el('div', { class: 'card center' },
        el('h2', {}, 'Primero, prepara tu equipo'),
        el('p', { class: 'muted' }, !shifts.length ? 'Crea al menos un turno (por ejemplo «Mañana 9:00–15:00»).' : 'Añade a las personas de tu equipo.'),
        el('button', { type: 'button', onclick: () => { state.tab = 'team'; renderApp(); } }, 'Ir a Equipo')));
      return;
    }

    // Índices para consultar rápido
    const byId = new Map(members.map((m) => [m.id, m]));
    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const avail = new Map(week.availability.map((a) => [a.member_id, a]));
    const assigned = new Set(week.assignments.map((a) => `${a.day}|${a.shift_id}|${a.member_id}`));
    const key = (d, s, m) => `${d}|${s}|${m}`;
    const shiftsOn = (day) => shifts.filter((s) => (s.active && s.days.includes(day)) || week.assignments.some((a) => a.day === day && a.shift_id === s.id));
    const assignedTo = (day, shiftId) => members.filter((m) => assigned.has(key(day, shiftId, m.id)));
    const absenceOn = (memberId, day) => {
      const iso = toISO(dayDate(week.start_date, day));
      return week.absences.find((a) => a.member_id === memberId && a.start_date <= iso && a.end_date >= iso) || null;
    };
    const canDo = (memberId, day, shiftId) => (avail.get(memberId)?.slots[day] || []).includes(shiftId);
    const overlaps = (a, b) => {
      const span = (s) => { const x = toMin(s.start_time); let y = toMin(s.end_time); if (y <= x) y += 1440; return [x, y]; };
      const [a1, a2] = span(a), [b1, b2] = span(b);
      return a1 < b2 && b1 < a2;
    };
    const conflictOn = (memberId, day, shiftId) => {
      const s = shiftById.get(shiftId);
      return shifts.some((o) => o.id !== shiftId && assigned.has(key(day, o.id, memberId)) && overlaps(s, o));
    };
    const hoursOf = (memberId) => week.assignments.filter((a) => a.member_id === memberId)
      .reduce((sum, a) => sum + (shiftById.get(a.shift_id)?.hours || 0), 0);

    async function toggle(day, shiftId, memberId, on) {
      const k = key(day, shiftId, memberId);
      if (on) assigned.add(k); else assigned.delete(k);
      week.assignments = [...assigned].map((x) => { const [d, s, m] = x.split('|').map(Number); return { day: d, shift_id: s, member_id: m }; });
      redraw(day);
      try {
        await api(`/api/weeks/${week.start_date}/assign`, { method: 'PUT', body: { day, shift_id: shiftId, member_id: memberId, assigned: on } });
        if (!week.id) week.id = -1; // ya existe en el servidor
      } catch (e) {
        if (on) assigned.delete(k); else assigned.add(k);
        week.assignments = [...assigned].map((x) => { const [d, s, m] = x.split('|').map(Number); return { day: d, shift_id: s, member_id: m }; });
        redraw(day);
        fail(e);
      }
    }

    // ----- Estado de la semana -----
    const activeMembers = members.filter((m) => m.active);
    const answered = activeMembers.filter((m) => avail.has(m.id));
    const missing = activeMembers.filter((m) => !avail.has(m.id));
    const published = !!week.published_at;
    const deadlineTxt = `${longDate(parseDate(week.deadline))} a las 23:59`;
    const statusLine = published
      ? 'Publicada: tu equipo ya ve sus turnos. Si cambias algo, lo verán al momento.'
      : week.accepting ? `Recibiendo disponibilidad hasta el ${deadlineTxt}.`
        : !week.open && week.before_deadline ? 'Cerraste la recogida de disponibilidad antes de tiempo.'
          : `La recogida de disponibilidad terminó el ${deadlineTxt}.`;

    const statusCard = el('div', { class: 'card' },
      el('div', { class: 'row', style: 'margin-bottom:6px' },
        el('h2', { style: 'margin:0' }, 'Estado de la semana'),
        el('span', { class: 'badge ' + (published ? 'badge-ok' : 'badge-draft') }, published ? 'Publicada' : 'Borrador'),
        el('span', { class: 'spacer' }),
        el('span', { class: 'muted small' }, `${answered.length} de ${activeMembers.length} han respondido`)),
      el('p', { class: 'muted small', style: 'margin:0 0 12px' }, statusLine),
      el('div', { class: 'row' },
        el('button', {
          type: 'button', class: published ? 'btn-secondary' : 'btn-primary', onclick: async () => {
            if (!published) {
              const empty = [];
              for (let d = 0; d < 7; d++) for (const s of shiftsOn(d)) if (assignedTo(d, s.id).length < s.needed) empty.push(`${DAY_SHORT[d]} ${s.name}`);
              if (empty.length && !confirm(`Hay ${empty.length} turno(s) con menos personas de las necesarias (${empty.slice(0, 4).join(', ')}${empty.length > 4 ? '…' : ''}). ¿Publicar igualmente?`)) return;
            } else if (!confirm('Si quitas la publicación, tu equipo dejará de ver estos turnos. ¿Continuar?')) return;
            try { await api('/api/weeks/' + week.start_date, { method: 'PATCH', body: { published: !published } }); toast(published ? 'Publicación retirada' : '¡Semana publicada!'); reload(); }
            catch (e) { fail(e); }
          },
        }, published ? 'Quitar publicación' : '✅ Publicar semana'),
        el('button', {
          type: 'button', class: 'btn-secondary', onclick: async () => {
            if (week.assignments.length && !confirm('Se sustituirán las asignaciones de esta semana por las de la semana anterior. ¿Continuar?')) return;
            try {
              const r = await api(`/api/weeks/${week.start_date}/copy-previous`, { method: 'POST', body: {} });
              toast(`Copiados ${r.copied} turnos` + (r.skipped ? ` (${r.skipped} saltados por ausencia)` : ''));
              reload();
            } catch (e) { fail(e); }
          },
        }, '⧉ Copiar semana anterior'),
        !published && week.before_deadline ? el('button', {
          type: 'button', class: 'btn-ghost', onclick: async () => {
            try { await api('/api/weeks/' + week.start_date, { method: 'PATCH', body: { open: !week.open } }); reload(); }
            catch (e) { fail(e); }
          },
        }, week.open ? 'Cerrar respuestas ya' : 'Volver a abrir respuestas') : null));

    // ----- Quién falta por responder -----
    const reminder = (m) => `Hola ${m.name} 👋 Recuerda indicar tu disponibilidad para la semana ${weekRangeText(week.start_date)} en ${state.team.name}. Tienes hasta el ${deadlineTxt}:\n${memberLink(m)}`;
    const missingCard = !published && week.accepting && missing.length ? el('div', { class: 'card' },
      el('h2', {}, `Faltan por responder (${missing.length})`),
      el('ul', { class: 'plain-list' }, missing.map((m) => el('li', { class: 'row' },
        el('span', { style: 'flex:1;min-width:0' }, el('b', {}, m.name), m.position ? el('span', { class: 'muted small' }, ' · ' + m.position) : null),
        el('a', { class: 'btn btn-wa btn-sm', href: waLink(m.phone, reminder(m)), target: '_blank', rel: 'noopener' }, 'Recordar'))))) : null;

    // ----- Cambios hechos después de publicar: avisar a cada persona -----
    const changesBy = new Map();
    for (const c of week.changes || []) { if (!changesBy.has(c.member_id)) changesBy.set(c.member_id, []); changesBy.get(c.member_id).push(c); }
    const changeText = (c) => `${c.action === 'añadido' ? '➕' : '➖'} ${DAY_NAMES[(parseDate(c.date).getDay() + 6) % 7]} ${shortDate(parseDate(c.date))}: ${c.shift_name} ${timeRange(c)}`;
    const changesCard = changesBy.size ? el('div', { class: 'card changes-card' },
      el('h2', {}, 'Cambios después de publicar'),
      el('p', { class: 'muted small' }, 'Cada persona ya lo ve en su enlace, marcado como cambio. Si quieres asegurarte, avísale por WhatsApp.'),
      el('ul', { class: 'plain-list' }, [...changesBy].map(([mid, list]) => {
        const m = byId.get(mid);
        if (!m) return null;
        const msg = `Hola ${m.name} 👋 Ha cambiado tu horario de la semana ${weekRangeText(week.start_date)}:\n${list.map(changeText).join('\n')}\nPuedes verlo aquí: ${memberLink(m)}`;
        return el('li', { class: 'row' },
          el('div', { style: 'flex:1;min-width:0' }, el('b', {}, m.name), el('div', { class: 'muted small' }, list.map(changeText).join(' · '))),
          el('a', { class: 'btn btn-wa btn-sm', href: waLink(m.phone, msg), target: '_blank', rel: 'noopener' }, 'Avisar'));
      }))) : null;

    // ----- Notas que dejaron con su disponibilidad -----
    const withNotes = week.availability.filter((a) => a.notes);
    const notesCard = withNotes.length ? el('div', { class: 'card' },
      el('h2', {}, 'Notas del equipo'),
      el('ul', { class: 'notes-list', style: 'margin:0' }, withNotes.map((a) =>
        el('li', {}, el('b', {}, (byId.get(a.member_id)?.name || '¿?') + ': '), a.notes)))) : null;

    // ----- Días -----
    const dayNodes = [];
    function dayCard(day) {
      const date = dayDate(week.start_date, day);
      const list = shiftsOn(day);
      const card = el('div', { class: 'card day-card' });
      const noteIn = el('input', { type: 'text', class: 'day-note', maxlength: 80, value: week.notes[day] || '', placeholder: 'Nota del día (festivo, inventario…)', 'aria-label': `Nota del ${DAY_NAMES[day]}` });
      noteIn.addEventListener('change', async () => {
        try { const r = await api(`/api/weeks/${week.start_date}/notes/${day}`, { method: 'PUT', body: { note: noteIn.value } }); week.notes[day] = r.note; refreshImage(); toast('Nota guardada'); }
        catch (e) { fail(e); }
      });
      card.append(el('div', { class: 'day-head' },
        el('h3', {}, DAY_NAMES[day]), el('span', { class: 'muted small' }, shortDate(date))), noteIn);
      if (!list.length) card.append(el('p', { class: 'empty', style: 'margin:8px 0 0' }, 'Sin turnos este día.'));

      for (const s of list) {
        const inShift = assignedTo(day, s.id);
        const n = inShift.length;
        const cls = n === s.needed ? 'badge-ok' : n < s.needed ? 'badge-danger' : 'badge-warn';
        const block = el('div', { class: 'shift-block', style: `--shift:${s.color}` },
          el('div', { class: 'shift-head' },
            el('span', { class: 'shift-name' }, s.name), el('span', { class: 'muted small' }, timeRange(s)),
            el('span', { class: 'spacer' }), el('span', { class: 'badge ' + cls }, `${n}/${s.needed}`)));
        const chips = el('div', { class: 'chips' });
        const availableHere = members.filter((m) => m.active && canDo(m.id, day, s.id));
        const shown = [...new Set([...availableHere, ...inShift])];
        for (const m of shown) {
          const on = assigned.has(key(day, s.id, m.id));
          const abs = absenceOn(m.id, day);
          const warn = [];
          if (abs) warn.push(abs.status === 'aprobada' ? 'Ausencia aprobada' : 'Pidió ausencia (pendiente)');
          if (on && !canDo(m.id, day, s.id)) warn.push('No marcó disponibilidad');
          if (on && conflictOn(m.id, day, s.id)) warn.push('Se solapa con otro turno');
          const over = m.max_hours && hoursOf(m.id) > m.max_hours;
          if (over && on) warn.push(`Supera sus ${m.max_hours} h`);
          chips.append(el('button', {
            type: 'button', class: 'chip' + (canDo(m.id, day, s.id) ? '' : ' extra') + (abs ? ' is-absent' : ''),
            'aria-pressed': String(on), title: warn.join(' · ') || (on ? 'Toca para quitar' : 'Toca para asignar'),
            onclick: () => toggle(day, s.id, m.id, !on),
          }, on ? '✓ ' : '', m.name, warn.length ? el('span', { class: 'chip-warn', 'aria-label': warn.join(', ') }, '!') : null));
        }
        if (!shown.length) chips.append(el('span', { class: 'empty' }, 'Nadie ha marcado este turno.'));
        // Añadir a cualquiera del equipo
        const others = members.filter((m) => m.active && !shown.includes(m));
        if (others.length) {
          const sel = el('select', { class: 'add-select', 'aria-label': `Añadir a alguien a ${s.name} el ${DAY_NAMES[day]}` },
            el('option', { value: '' }, '+ Añadir…'),
            others.map((m) => el('option', { value: m.id }, m.name + (absenceOn(m.id, day) ? ' (ausente)' : ''))));
          sel.addEventListener('change', () => { if (sel.value) toggle(day, s.id, Number(sel.value), true); });
          chips.append(sel);
        }
        block.append(chips);
        const warnList = shown.filter((m) => assigned.has(key(day, s.id, m.id)) && absenceOn(m.id, day));
        if (warnList.length) block.append(el('p', { class: 'absent-line warn' }, '⚠️ Asignado con ausencia: ' + warnList.map((m) => m.name).join(', ')));
        card.append(block);
      }
      return card;
    }
    const grid = el('div', { class: 'days-grid' });
    for (let d = 0; d < 7; d++) { dayNodes[d] = dayCard(d); grid.append(dayNodes[d]); }

    // ----- Horas por persona -----
    let hoursNode = hoursCard();
    function hoursCard() {
      const rows = activeMembers.map((m) => ({ m, h: hoursOf(m.id) })).sort((a, b) => b.h - a.h || a.m.name.localeCompare(b.m.name));
      return el('div', { class: 'card' },
        el('h2', {}, 'Horas de la semana'),
        el('table', { class: 'list' },
          el('thead', {}, el('tr', {}, el('th', {}, 'Persona'), el('th', { class: 'num' }, 'Horas'), el('th', { class: 'num' }, 'Máx.'))),
          el('tbody', {}, rows.map(({ m, h }) => el('tr', { class: m.max_hours && h > m.max_hours ? 'over' : '' },
            el('td', {}, m.name, !avail.has(m.id) ? el('span', { class: 'muted small' }, ' · sin respuesta') : null),
            el('td', { class: 'num' }, hoursText(h)),
            el('td', { class: 'num muted' }, m.max_hours ? hoursText(m.max_hours) : '—'))))));
    }

    function redraw(day) {
      const fresh = dayCard(day);
      dayNodes[day].replaceWith(fresh);
      dayNodes[day] = fresh;
      // Las horas y los avisos de máximo afectan a otros días
      for (let d = 0; d < 7; d++) if (d !== day) { const f = dayCard(d); dayNodes[d].replaceWith(f); dayNodes[d] = f; }
      const h = hoursCard(); hoursNode.replaceWith(h); hoursNode = h;
      refreshImage();
    }

    // ----- Imagen / texto para compartir -----
    const shareData = () => ({ team: state.team, week, shifts, members, assigned: [...assigned] });
    let previewImg, currentBlob;
    function refreshImage() {
      if (!previewImg) return;
      renderScheduleImage(shareData()).toBlob((blob) => {
        currentBlob = blob;
        if (previewImg.dataset.url) URL.revokeObjectURL(previewImg.dataset.url);
        const u = URL.createObjectURL(blob);
        previewImg.dataset.url = u;
        previewImg.src = u;
      }, 'image/png');
    }
    previewImg = el('img', { class: 'preview', alt: 'Vista previa del cuadrante' });
    const filename = `cuadrante-${week.start_date}.png`;
    const download = () => {
      if (!currentBlob) return;
      const a = el('a', { href: URL.createObjectURL(currentBlob), download: filename });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    const share = async () => {
      if (!currentBlob) return;
      const file = new File([currentBlob], filename, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], text: `Cuadrante · ${weekLabel(week.start_date)}` }); }
        catch (e) { if (e.name !== 'AbortError') toast('No se pudo compartir'); }
      } else {
        download();
        toast('Imagen descargada. Adjúntala en WhatsApp.');
        window.open('https://wa.me/?text=' + encodeURIComponent(scheduleText(shareData())), '_blank', 'noopener');
      }
    };
    const shareCard = el('div', { class: 'card' },
      el('h2', {}, 'Compartir el cuadrante'),
      el('p', { class: 'muted small' }, 'Cada persona ya ve sus turnos en su enlace cuando publicas. Si además quieres mandarlo al grupo:'),
      previewImg,
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'btn-wa', onclick: share }, 'Compartir imagen'),
        el('button', { type: 'button', class: 'btn-secondary', onclick: download }, 'Descargar'),
        el('button', { type: 'button', class: 'btn-ghost', onclick: () => copyText(scheduleText(shareData()), 'Texto copiado') }, 'Copiar como texto')));
    queueMicrotask(refreshImage);

    view.replaceChildren(...[nav, statusCard, changesCard, missingCard, notesCard,
      el('section', {}, el('h2', { class: 'section-title' }, 'Asignar turnos'),
        el('p', { class: 'muted small' }, 'Aparecen quienes marcaron cada turno. Toca un nombre para asignarlo. Con «+ Añadir…» puedes poner a cualquiera del equipo. El «!» avisa de ausencias, solapes o exceso de horas.'),
        grid),
      hoursNode, shareCard].filter(Boolean));
  }
  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

  // =====================================================================
  // EQUIPO: personas y turnos
  // =====================================================================
  async function renderTeam(view) {
    view.replaceChildren(el('p', { class: 'muted' }, 'Cargando…'));
    let members, shifts;
    try { [{ members }, { shifts }] = await Promise.all([api('/api/members'), api('/api/shifts')]); }
    catch (e) { if (!handleAuthError(e)) view.replaceChildren(errorBox(e.message)); return; }
    const reload = () => renderTeam(view);
    const welcome = state.justCreated ? el('div', { class: 'card welcome' },
      el('h2', {}, '¡Bienvenido a Turnea! 👋'),
      el('ol', { class: 'steps' },
        el('li', {}, el('b', {}, 'Revisa los turnos'), ' de abajo (te hemos puesto Mañana y Tarde de ejemplo).'),
        el('li', {}, el('b', {}, 'Añade a tu equipo'), ' y envía a cada uno su enlace por WhatsApp.'),
        el('li', {}, 'En ', el('b', {}, 'Planificar'), ' verás quién puede cada turno, asignas y publicas.'))) : null;
    state.justCreated = false;
    view.replaceChildren(...[welcome, membersCard(members, reload), shiftsCard(shifts, reload)].filter(Boolean));
  }

  function membersCard(members, reload) {
    const welcomeMsg = (m) => `Hola ${m.name} 👋 Este es tu enlace personal de ${state.team.name} para indicar tu disponibilidad, pedir días libres y ver tus turnos. Guárdalo y no lo compartas:\n${memberLink(m)}`;
    const items = members.map((m) => {
      const actions = el('div', { class: 'row actions' },
        el('a', { class: 'btn btn-wa btn-sm', href: waLink(m.phone, welcomeMsg(m)), target: '_blank', rel: 'noopener' }, 'Enviar enlace'),
        el('button', { type: 'button', class: 'btn-secondary btn-sm', onclick: () => copyText(memberLink(m), 'Enlace copiado') }, 'Copiar enlace'),
        el('details', { class: 'more' }, el('summary', { class: 'btn btn-ghost btn-sm' }, 'Más'),
          el('div', { class: 'more-menu' },
            el('button', { type: 'button', class: 'btn-ghost btn-sm', onclick: () => editMember(m, reload) }, '✏️ Editar'),
            el('button', {
              type: 'button', class: 'btn-ghost btn-sm', onclick: async () => {
                if (!confirm(`Se creará un enlace nuevo para ${m.name} y el anterior dejará de funcionar. ¿Continuar?`)) return;
                try { await api('/api/members/' + m.id, { method: 'PATCH', body: { new_link: true } }); toast('Enlace nuevo creado. Envíaselo.'); reload(); } catch (e) { fail(e); }
              },
            }, '🔑 Nuevo enlace'),
            el('button', {
              type: 'button', class: 'btn-ghost btn-sm', onclick: async () => {
                try { await api('/api/members/' + m.id, { method: 'PATCH', body: { active: !m.active } }); reload(); } catch (e) { fail(e); }
              },
            }, m.active ? '⏸️ Desactivar' : '▶️ Reactivar'),
            el('button', {
              type: 'button', class: 'btn-ghost btn-sm danger', onclick: async () => {
                if (!confirm(`¿Eliminar a ${m.name} y todo su historial (disponibilidad, turnos, ausencias)? No se puede deshacer.\n\nSi solo deja de trabajar un tiempo, mejor «Desactivar».`)) return;
                try { await api('/api/members/' + m.id, { method: 'DELETE' }); reload(); } catch (e) { fail(e); }
              },
            }, '🗑️ Eliminar'))));
      return el('li', { class: 'member-row' + (m.active ? '' : ' inactive') },
        el('div', { class: 'row', style: 'gap:8px' },
          el('div', { class: 'avatar', 'aria-hidden': 'true' }, initials(m.name)),
          el('div', { style: 'flex:1;min-width:0' },
            el('b', {}, m.name), !m.active ? el('span', { class: 'badge', style: 'margin-left:6px' }, 'Inactivo') : null,
            el('div', { class: 'muted small' }, [m.position, m.phone, m.max_hours ? `máx. ${hoursText(m.max_hours)}/sem` : ''].filter(Boolean).join(' · ') || 'Sin datos extra'))),
        actions);
    });

    const alertSlot = el('div');
    const form = el('form', { novalidate: true, class: 'add-form' }, alertSlot,
      el('div', { class: 'grid-2' },
        field('Nombre', { id: 'm-name', name: 'name', type: 'text', maxlength: 60, autocomplete: 'off', required: true }),
        field('Puesto (opcional)', { id: 'm-pos', name: 'position', type: 'text', maxlength: 60, autocomplete: 'off', placeholder: 'Caja, Enfermería…' }),
        field('Móvil (opcional)', { id: 'm-phone', name: 'phone', type: 'tel', maxlength: 30, autocomplete: 'off', placeholder: '600 123 456' }, 'Para enviarle su enlace por WhatsApp.'),
        field('Horas máx. por semana (opcional)', { id: 'm-max', name: 'max_hours', type: 'number', min: 1, max: 168, step: '0.5', inputmode: 'decimal' })),
      el('button', { type: 'submit' }, 'Añadir persona'));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      try {
        const r = await api('/api/members', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
        toast(`${r.member.name} añadido. Envíale su enlace.`);
        reload();
      } catch (e) { if (!handleAuthError(e)) alertSlot.replaceChildren(errorBox(e.message)); }
    });

    return el('div', { class: 'card' },
      el('h2', {}, `Personas (${members.filter((m) => m.active).length})`),
      el('p', { class: 'muted small' }, 'No necesitan cuenta ni contraseña: cada persona tiene un enlace privado para dar su disponibilidad, pedir ausencias y ver sus turnos.'),
      members.length ? el('ul', { class: 'member-list' }, items) : el('p', { class: 'empty' }, 'Todavía no has añadido a nadie.'),
      el('details', { class: 'add-block', open: !members.length }, el('summary', {}, '＋ Añadir persona'), form));
  }

  function initials(name) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  }

  function dialog(title, body, onSave, saveLabel = 'Guardar') {
    const alertSlot = el('div');
    const dlg = el('dialog', {},
      el('form', { method: 'dialog', novalidate: true },
        el('h2', {}, title), alertSlot, body,
        el('div', { class: 'row', style: 'margin-top:8px' }, el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'btn-secondary', onclick: () => dlg.close() }, 'Cancelar'),
          el('button', {
            type: 'button', onclick: async (ev) => {
              ev.target.disabled = true;
              try { await onSave(); dlg.close(); }
              catch (e) { if (!handleAuthError(e)) alertSlot.replaceChildren(errorBox(e.message)); }
              finally { ev.target.disabled = false; }
            },
          }, saveLabel))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    return dlg;
  }

  function editMember(m, reload) {
    const f = {
      name: el('input', { id: 'e-name', type: 'text', maxlength: 60, value: m.name }),
      position: el('input', { id: 'e-pos', type: 'text', maxlength: 60, value: m.position }),
      phone: el('input', { id: 'e-phone', type: 'tel', maxlength: 30, value: m.phone }),
      max_hours: el('input', { id: 'e-max', type: 'number', min: 1, max: 168, step: '0.5', value: m.max_hours ?? '' }),
    };
    const row = (label, input) => el('div', { class: 'field' }, el('label', { for: input.id }, label), input);
    dialog(`Editar a ${m.name}`, el('div', {}, row('Nombre', f.name), row('Puesto', f.position), row('Móvil', f.phone), row('Horas máx. por semana', f.max_hours)),
      async () => {
        await api('/api/members/' + m.id, { method: 'PATCH', body: Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value])) });
        toast('Guardado'); reload();
      });
  }

  const COLORS = ['#0f766e', '#c2410c', '#4338ca', '#be185d', '#a16207', '#0369a1', '#15803d', '#6d28d9'];
  function shiftForm(s, used = []) {
    const f = {
      name: el('input', { id: 's-name', type: 'text', maxlength: 40, value: s?.name || '', placeholder: 'Mañana, Tarde, Noche, Partido…' }),
      start_time: el('input', { id: 's-start', type: 'time', value: s?.start_time || '09:00' }),
      end_time: el('input', { id: 's-end', type: 'time', value: s?.end_time || '15:00' }),
      needed: el('input', { id: 's-needed', type: 'number', min: 1, max: 50, value: s?.needed ?? 1, inputmode: 'numeric' }),
    };
    const days = DAY_SHORT.map((d, i) => el('label', { class: 'day-pill' },
      el('input', { type: 'checkbox', value: i, checked: s ? s.days.includes(i) : i < 5 }), el('span', {}, d)));
    let color = s?.color || COLORS.find((c) => !used.includes(c)) || COLORS[0];
    const swatches = el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Color' }, COLORS.map((c) => el('button', {
      type: 'button', class: 'swatch', style: `background:${c}`, role: 'radio', 'aria-checked': String(c === color), 'aria-label': c,
      onclick: (ev) => { color = c; for (const b of swatches.children) b.setAttribute('aria-checked', String(b === ev.currentTarget)); },
    })));
    const row = (label, input, hint) => el('div', { class: 'field' }, el('label', { for: input.id }, label), input, hint ? el('div', { class: 'hint' }, hint) : null);
    const node = el('div', {},
      row('Nombre del turno', f.name),
      el('div', { class: 'grid-3' }, row('Empieza', f.start_time), row('Termina', f.end_time, 'Si acaba antes de empezar, termina al día siguiente.'), row('Personas', f.needed)),
      el('div', { class: 'field' }, el('label', {}, 'Días en que hay este turno'), el('div', { class: 'day-pills' }, days)),
      el('div', { class: 'field' }, el('label', {}, 'Color'), swatches));
    const value = () => ({
      name: f.name.value, start_time: f.start_time.value, end_time: f.end_time.value, needed: Number(f.needed.value),
      days: days.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => Number(i.value)), color,
    });
    return { node, value };
  }

  function shiftsCard(shifts, reload) {
    const items = shifts.map((s) => el('li', { class: 'shift-row', style: `--shift:${s.color}` },
      el('div', { style: 'flex:1;min-width:0' },
        el('b', {}, s.name), el('span', { class: 'muted' }, ` · ${timeRange(s)} · ${hoursText(s.hours)}`),
        el('div', { class: 'muted small' }, `${s.days.map((d) => DAY_SHORT[d]).join(', ')} · ${s.needed} persona${s.needed > 1 ? 's' : ''}`)),
      el('button', {
        type: 'button', class: 'btn-ghost btn-sm', onclick: () => {
          const fm = shiftForm(s);
          dialog(`Editar turno «${s.name}»`, fm.node, async () => { await api('/api/shifts/' + s.id, { method: 'PATCH', body: fm.value() }); toast('Turno guardado'); reload(); });
        },
      }, 'Editar'),
      el('button', {
        type: 'button', class: 'btn-ghost btn-sm danger', 'aria-label': `Eliminar turno ${s.name}`, onclick: async () => {
          if (!confirm(`¿Eliminar el turno «${s.name}»? Las semanas pasadas lo conservarán.`)) return;
          try { await api('/api/shifts/' + s.id, { method: 'DELETE' }); reload(); } catch (e) { fail(e); }
        },
      }, 'Eliminar')));

    return el('div', { class: 'card' },
      el('h2', {}, 'Turnos'),
      el('p', { class: 'muted small' }, 'Los horarios que se repiten cada semana. Tu equipo marcará en cuáles puede trabajar.'),
      shifts.length ? el('ul', { class: 'shift-list' }, items) : el('p', { class: 'empty' }, 'No hay turnos todavía.'),
      el('div', { style: 'margin-top:12px' }, el('button', {
        type: 'button', class: 'btn-secondary', onclick: () => {
          const fm = shiftForm(null, shifts.map((x) => x.color));
          dialog('Nuevo turno', fm.node, async () => { await api('/api/shifts', { method: 'POST', body: fm.value() }); toast('Turno creado'); reload(); }, 'Crear turno');
        },
      }, '＋ Nuevo turno')));
  }

  // =====================================================================
  // AUSENCIAS
  // =====================================================================
  async function renderAbsences(view) {
    view.replaceChildren(el('p', { class: 'muted' }, 'Cargando…'));
    let absences, members, swaps, recentSwaps;
    try { [{ absences }, { members }, { swaps, recent: recentSwaps }] = await Promise.all([api('/api/absences'), api('/api/members'), api('/api/swaps')]); }
    catch (e) { if (!handleAuthError(e)) view.replaceChildren(errorBox(e.message)); return; }
    const reload = async () => { await refreshMe(); renderAbsences(view); };
    const pending = absences.filter((a) => a.status === 'pendiente');
    const rest = absences.filter((a) => a.status !== 'pendiente');
    const STATUS = { pendiente: ['Pendiente', 'badge-warn'], aprobada: ['Aprobada', 'badge-ok'], rechazada: ['Rechazada', 'badge-danger'] };
    const setStatus = async (a, status) => {
      try { await api('/api/absences/' + a.id, { method: 'PATCH', body: { status } }); toast(status === 'aprobada' ? 'Aprobada' : 'Rechazada'); reload(); }
      catch (e) { fail(e); }
    };
    const item = (a) => el('li', {},
      el('div', { class: 'info' },
        el('div', {}, el('b', {}, a.name), ' ', el('span', { class: 'badge ' + STATUS[a.status][1] }, STATUS[a.status][0])),
        el('div', { class: 'small' }, 'No estará ' + rangeText(a.start_date, a.end_date)),
        a.reason ? el('div', { class: 'muted small' }, a.reason) : null,
        a.source === 'encargado' ? el('div', { class: 'muted small' }, 'Añadida por un encargado') : null),
      el('div', { class: 'row', style: 'gap:6px;justify-content:flex-end' },
        a.status === 'pendiente' ? el('button', { type: 'button', class: 'btn-sm btn-primary', onclick: () => setStatus(a, 'aprobada') }, 'Aprobar') : null,
        a.status === 'pendiente' ? el('button', { type: 'button', class: 'btn-sm btn-secondary', onclick: () => setStatus(a, 'rechazada') }, 'Rechazar') : null,
        a.status !== 'pendiente' ? el('button', {
          type: 'button', class: 'btn-ghost btn-sm danger', onclick: async () => {
            if (!confirm(`¿Eliminar la ausencia de ${a.name}?`)) return;
            try { await api('/api/absences/' + a.id, { method: 'DELETE' }); reload(); } catch (e) { fail(e); }
          },
        }, 'Eliminar') : null));

    // Añadir a mano (alguien avisa en persona o por teléfono)
    const active = members.filter((m) => m.active);
    const sel = el('select', { id: 'ab-m' }, el('option', { value: '' }, 'Elige…'), active.map((m) => el('option', { value: m.id }, m.name)));
    const fromIn = el('input', { type: 'date', id: 'ab-from' });
    const toIn = el('input', { type: 'date', id: 'ab-to' });
    const reasonIn = el('input', { type: 'text', id: 'ab-r', maxlength: 300, placeholder: 'Vacaciones, médico…', autocomplete: 'off' });
    fromIn.addEventListener('change', () => { toIn.min = fromIn.value; if (!toIn.value || toIn.value < fromIn.value) toIn.value = fromIn.value; });
    const alertSlot = el('div');
    const form = el('form', { novalidate: true, class: 'add-form' }, alertSlot,
      el('div', { class: 'field' }, el('label', { for: 'ab-m' }, 'Persona'), sel),
      el('div', { class: 'date-range' },
        el('div', { class: 'field' }, el('label', { for: 'ab-from' }, 'Desde'), fromIn),
        el('div', { class: 'field' }, el('label', { for: 'ab-to' }, 'Hasta (incluido)'), toIn)),
      el('div', { class: 'field' }, el('label', { for: 'ab-r' }, 'Motivo (opcional)'), reasonIn),
      el('button', { type: 'submit' }, 'Guardar como aprobada'));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      try {
        await api('/api/absences', { method: 'POST', body: { member_id: sel.value, start_date: fromIn.value, end_date: toIn.value, reason: reasonIn.value } });
        toast('Ausencia guardada'); reload();
      } catch (e) { if (!handleAuthError(e)) alertSlot.replaceChildren(errorBox(e.message)); }
    });

    // Cambios de turno entre compañeros
    const swapLine = (sw) => `${DAY_NAMES[(parseDate(sw.date).getDay() + 6) % 7]} ${shortDate(parseDate(sw.date))} · ${sw.shift_name} ${timeRange(sw)}`;
    const decideSwap = async (sw, status) => {
      try { await api('/api/swaps/' + sw.id, { method: 'PATCH', body: { status } }); toast(status === 'aprobada' ? 'Cambio aprobado: el cuadrante ya está actualizado' : 'Cambio rechazado'); reload(); }
      catch (e) { fail(e); }
    };
    const swapsPending = swaps.filter((s) => s.status === 'pendiente');
    const swapsOpen = swaps.filter((s) => s.status === 'abierta');
    const swapCard = el('div', { class: 'card' },
      el('h2', {}, `Cambios de turno por aprobar (${swapsPending.length})`),
      swapsPending.length ? el('ul', { class: 'absence-list' }, swapsPending.map((sw) => el('li', {},
        el('div', { class: 'info' },
          el('div', {}, el('b', {}, sw.from_name), ' cede su turno a ', el('b', {}, sw.to_name)),
          el('div', { class: 'small' }, swapLine(sw)),
          sw.note ? el('div', { class: 'muted small' }, sw.note) : null),
        el('div', { class: 'row', style: 'gap:6px;justify-content:flex-end' },
          el('button', { type: 'button', class: 'btn-sm btn-primary', onclick: () => decideSwap(sw, 'aprobada') }, 'Aprobar'),
          el('button', { type: 'button', class: 'btn-sm btn-secondary', onclick: () => decideSwap(sw, 'rechazada') }, 'Rechazar')))))
        : el('p', { class: 'empty', style: 'margin:0' }, 'Nadie ha pedido un cambio.'),
      swapsOpen.length ? el('details', { class: 'add-block' }, el('summary', {}, `Turnos ofrecidos que nadie ha cogido aún (${swapsOpen.length})`),
        el('ul', { class: 'absence-list' }, swapsOpen.map((sw) => el('li', {},
          el('div', { class: 'info' }, el('div', {}, el('b', {}, sw.from_name), ' ofrece su turno'), el('div', { class: 'small' }, swapLine(sw)),
            sw.note ? el('div', { class: 'muted small' }, sw.note) : null),
          el('button', { type: 'button', class: 'btn-ghost btn-sm danger', onclick: () => decideSwap(sw, 'rechazada') }, 'Retirar'))))) : null,
      recentSwaps.length ? el('details', { class: 'add-block' }, el('summary', {}, 'Decididos en las últimas dos semanas'),
        el('ul', { class: 'absence-list' }, recentSwaps.map((sw) => el('li', {},
          el('div', { class: 'info' }, el('div', {}, el('b', {}, sw.from_name), sw.to_name ? ` → ${sw.to_name} ` : ' ',
            el('span', { class: 'badge ' + (sw.status === 'aprobada' ? 'badge-ok' : 'badge-danger') }, sw.status === 'aprobada' ? 'Aprobado' : 'Rechazado')),
          el('div', { class: 'small' }, swapLine(sw))))))) : null);

    view.replaceChildren(
      swapCard,
      el('div', { class: 'card' },
        el('h2', {}, `Ausencias por revisar (${pending.length})`),
        pending.length ? el('ul', { class: 'absence-list' }, pending.map(item)) : el('p', { class: 'empty', style: 'margin:0' }, 'No hay solicitudes pendientes. 🎉')),
      el('div', { class: 'card' },
        el('h2', {}, 'Ausencias próximas y recientes'),
        rest.length ? el('ul', { class: 'absence-list' }, rest.map(item)) : el('p', { class: 'empty', style: 'margin:0' }, 'Nada por aquí.'),
        active.length ? el('details', { class: 'add-block' }, el('summary', {}, '＋ Añadir una ausencia'), form) : null));
  }

  // =====================================================================
  // FICHAJES (registro de jornada)
  // =====================================================================
  const hm = (isoStr) => { const d = new Date(isoStr); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const hrs = (ms) => hoursText(Math.round(ms / 36e3) / 100);
  const KIND_LABEL = { entrada: 'Entrada', pausa: 'Pausa', vuelta: 'Vuelta de pausa', salida: 'Salida' };

  async function renderClock(view) {
    if (!state.clockFrom) state.clockFrom = toISO(mondayOf(new Date()));
    const from = state.clockFrom, to = toISO(addDays(parseDate(from), 6));
    view.replaceChildren(el('p', { class: 'muted' }, 'Cargando fichajes…'));
    let data;
    try { data = await api(`/api/clock?desde=${from}&hasta=${to}`); }
    catch (e) { if (!handleAuthError(e)) view.replaceChildren(errorBox(e.message)); return; }
    const reload = () => renderClock(view);
    const move = (n) => { state.clockFrom = toISO(addDays(parseDate(from), 7 * n)); reload(); };
    const nav = el('div', { class: 'week-nav' },
      el('button', { type: 'button', class: 'btn-secondary', 'aria-label': 'Semana anterior', onclick: () => move(-1) }, '‹'),
      el('div', { class: 'title' }, weekLabel(from)),
      el('button', { type: 'button', class: 'btn-secondary', 'aria-label': 'Semana siguiente', onclick: () => move(1) }, '›'));

    // Ahora mismo
    const STATE = { trabajando: ['Trabajando', 'badge-ok'], en_pausa: ['En pausa', 'badge-warn'], fuera: ['Fuera', ''] };
    const active = data.members.filter((m) => m.active);
    const nowCard = el('div', { class: 'card' },
      el('h2', {}, 'Ahora mismo'),
      active.length ? el('ul', { class: 'plain-list' }, active.map((m) => {
        const st = data.now[m.id] || { state: 'fuera' };
        return el('li', { class: 'row' }, el('span', { style: 'flex:1;min-width:0' }, el('b', {}, m.name)),
          st.forgot ? el('span', { class: 'badge badge-danger' }, `No fichó la salida (${shortDate(new Date(st.since))})`)
            : el('span', { class: 'badge ' + STATE[st.state][1] }, STATE[st.state][0] + (st.state !== 'fuera' && st.since ? ` desde las ${hm(st.since)}` : '')));
      })) : el('p', { class: 'empty', style: 'margin:0' }, 'No hay personas en el equipo.'));

    // Resumen de la semana por persona
    const names = new Map(data.members.map((m) => [m.id, m.name]));
    const ids = [...new Set([...active.map((m) => m.id), ...data.sessions.map((s) => s.member_id)])];
    const running = (sess) => !sess.end && Date.now() - Date.parse(sess.start) < 16 * 3600e3; // jornada abierta hoy: aún en curso
    const rowsOf = (mid) => data.sessions.filter((s) => s.member_id === mid).sort((a, b) => a.start.localeCompare(b.start));
    const plannedOf = (mid) => Object.entries(data.planned).filter(([k]) => k.startsWith(mid + '|')).reduce((sum, [, h]) => sum + h, 0);
    const workedOf = (mid) => rowsOf(mid).reduce((sum, s) => sum + (s.worked_ms || 0), 0);
    const entriesOf = (mid) => data.entries.filter((e) => e.member_id === mid);
    const summary = el('div', { class: 'card' },
      el('h2', {}, 'Horas de la semana'),
      el('p', { class: 'muted small' }, 'Trabajado = de la entrada a la salida, sin pausas. Toca una persona para ver sus fichajes y corregirlos.'),
      ids.length ? el('div', { class: 'clock-people' }, ids.map((mid) => {
        const sessions = rowsOf(mid);
        const worked = workedOf(mid), planned = plannedOf(mid) * 3600e3;
        const issues = sessions.filter((s) => !s.end && !running(s)).length;
        const diff = worked - planned;
        return el('details', { class: 'clock-person' },
          el('summary', {},
            el('b', {}, names.get(mid) || '¿?'),
            el('span', { class: 'spacer' }),
            el('span', { class: 'small' }, `${hrs(worked)} de ${hrs(planned)}`),
            planned || worked ? el('span', { class: 'badge ' + (Math.abs(diff) < 15 * 60e3 ? 'badge-ok' : diff > 0 ? 'badge-warn' : 'badge-danger') }, (diff >= 0 ? '+' : '−') + hrs(Math.abs(diff))) : null,
            issues ? el('span', { class: 'badge badge-danger' }, `${issues} sin salida`) : null),
          sessions.length ? el('table', { class: 'list' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Día'), el('th', {}, 'Horario'), el('th', { class: 'num' }, 'Pausas'), el('th', { class: 'num' }, 'Trabajado'))),
            el('tbody', {}, sessions.map((s) => el('tr', {},
              el('td', {}, shortDate(parseDate(s.date)), s.corrected ? el('span', { class: 'muted small', title: 'Corregido por un encargado' }, ' ✎') : null),
              el('td', {}, `${hm(s.start)} – ${s.end ? hm(s.end) : '¿?'}`),
              el('td', { class: 'num' }, `${Math.round(s.pause_ms / 60000)} min`),
              el('td', { class: 'num' }, s.end ? hrs(s.worked_ms) : running(s) ? el('span', { class: 'badge badge-ok' }, 'En curso') : el('span', { class: 'badge badge-danger' }, 'Sin salida'))))))
            : el('p', { class: 'empty' }, 'Sin fichajes esta semana.'),
          entriesOf(mid).length ? el('details', { class: 'raw-entries' }, el('summary', { class: 'small' }, 'Ver todos los fichajes'),
            el('ul', { class: 'plain-list small' }, entriesOf(mid).map((e) => el('li', { class: 'row' + (e.voided_at ? ' voided' : '') },
              el('span', { style: 'flex:1;min-width:0' },
                `${shortDate(new Date(e.at))} ${hm(e.at)} · ${KIND_LABEL[e.kind]}`,
                e.source === 'encargado' ? el('span', { class: 'muted' }, ` · añadido por ${e.created_by}: ${e.reason}`) : null,
                e.voided_at ? el('span', { class: 'muted' }, ` · anulado por ${e.voided_by}: ${e.voided_reason}`) : null),
              !e.voided_at ? el('button', {
                type: 'button', class: 'btn-ghost btn-sm danger', onclick: async () => {
                  const reason = prompt('¿Por qué anulas este fichaje? (queda guardado en el registro)');
                  if (!reason || !reason.trim()) return;
                  try { await api('/api/clock/' + e.id, { method: 'PATCH', body: { void: true, reason } }); toast('Fichaje anulado'); reload(); } catch (err) { fail(err); }
                },
              }, 'Anular') : null)))) : null);
      })) : el('p', { class: 'empty', style: 'margin:0' }, 'Sin datos.'));

    // Corrección manual
    const sel = el('select', { id: 'ck-m' }, el('option', { value: '' }, 'Elige…'), active.map((m) => el('option', { value: m.id }, m.name)));
    const kind = el('select', { id: 'ck-k' }, Object.entries(KIND_LABEL).map(([k, l]) => el('option', { value: k }, l)));
    const now = new Date();
    const at = el('input', { type: 'datetime-local', id: 'ck-at', max: `${toISO(now)}T23:59`, value: `${toISO(now)}T${String(now.getHours()).padStart(2, '0')}:00` });
    const reason = el('input', { type: 'text', id: 'ck-r', maxlength: 200, placeholder: 'Ej.: olvidó fichar la salida', autocomplete: 'off' });
    const alertSlot = el('div');
    const form = el('form', { novalidate: true, class: 'add-form' }, alertSlot,
      el('div', { class: 'grid-2' },
        el('div', { class: 'field' }, el('label', { for: 'ck-m' }, 'Persona'), sel),
        el('div', { class: 'field' }, el('label', { for: 'ck-k' }, 'Tipo'), kind),
        el('div', { class: 'field' }, el('label', { for: 'ck-at' }, 'Fecha y hora'), at),
        el('div', { class: 'field' }, el('label', { for: 'ck-r' }, 'Motivo (obligatorio)'), reason)),
      el('button', { type: 'submit' }, 'Añadir fichaje'));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      try {
        await api('/api/clock', { method: 'POST', body: { member_id: sel.value, kind: kind.value, at: at.value, reason: reason.value } });
        toast('Fichaje añadido'); reload();
      } catch (e) { if (!handleAuthError(e)) alertSlot.replaceChildren(errorBox(e.message)); }
    });

    // Exportar para la gestoría
    const mStart = new Date(parseDate(from).getFullYear(), parseDate(from).getMonth(), 1);
    const mEnd = new Date(mStart.getFullYear(), mStart.getMonth() + 1, 0);
    const link = (a, b, tipo, label) => el('a', { class: 'btn btn-secondary btn-sm', href: `/api/clock/export?desde=${a}&hasta=${b}${tipo ? '&tipo=' + tipo : ''}`, download: '' }, label);
    const exportCard = el('div', { class: 'card' },
      el('h2', {}, 'Exportar para la gestoría'),
      el('p', { class: 'muted small' }, 'Archivo CSV que abre Excel. El resumen trae horas trabajadas frente a planificadas; el registro completo trae cada fichaje, quién lo hizo y las correcciones con su motivo.'),
      el('div', { class: 'row' },
        link(from, to, '', 'Resumen de esta semana'),
        link(toISO(mStart), toISO(mEnd), '', `Resumen de ${MONTHS_LONG[mStart.getMonth()]}`),
        link(toISO(mStart), toISO(mEnd), 'registro', `Registro completo de ${MONTHS_LONG[mStart.getMonth()]}`)));

    view.replaceChildren(nav, nowCard, summary,
      el('div', { class: 'card' }, el('h2', {}, 'Corregir un fichaje'),
        el('p', { class: 'muted small' }, 'Si alguien olvidó fichar, añádelo aquí. Las correcciones quedan marcadas con tu nombre y el motivo: nada se borra.'), form),
      exportCard);
  }

  // =====================================================================
  // AJUSTES
  // =====================================================================
  async function renderSettings(view) {
    view.replaceChildren(el('p', { class: 'muted' }, 'Cargando…'));
    let users;
    try { ({ users } = await api('/api/users')); }
    catch (e) { if (!handleAuthError(e)) view.replaceChildren(errorBox(e.message)); return; }
    const reload = () => renderSettings(view);
    view.replaceChildren(...[
      installCard('Instálala en la pantalla de inicio para abrirla como una app.'),
      state.isAdmin ? el('div', { class: 'card' },
        el('h2', {}, 'Administración'),
        el('p', { class: 'muted small' }, 'Tienes acceso de administrador a toda la app.'),
        el('a', { class: 'btn btn-secondary', href: '/admin' }, 'Abrir panel de administración')) : null,
      teamCard(), managersCard(users, reload), passwordCard(),
      el('div', { class: 'card' },
        el('h2', {}, 'Sesión'),
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'btn-secondary', onclick: logout }, 'Cerrar sesión'),
          el('a', { class: 'btn btn-ghost', href: '/privacidad', target: '_blank' }, 'Política de privacidad'),
          el('a', { class: 'btn btn-ghost', href: '/condiciones', target: '_blank' }, 'Condiciones'))),
      dangerCard(),
    ].filter(Boolean));
  }

  function formCard(title, fields, submitLabel, onSubmit, intro) {
    const alertSlot = el('div');
    const btn = el('button', { type: 'submit' }, submitLabel);
    const form = el('form', { class: 'card', novalidate: true },
      el('h2', {}, title), intro ? el('p', { class: 'muted small' }, intro) : null, alertSlot, ...fields, btn);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      alertSlot.replaceChildren();
      btn.disabled = true;
      try {
        const msg = await onSubmit(new FormData(form), form);
        if (msg) alertSlot.replaceChildren(okBox(msg));
      } catch (e) { if (!handleAuthError(e)) alertSlot.replaceChildren(errorBox(e.message)); }
      finally { btn.disabled = false; }
    });
    return form;
  }

  function teamCard() {
    const sel = el('select', { id: 't-dl', name: 'deadline_dow' }, DAY_NAMES.map((d, i) => el('option', { value: i, selected: i === state.team.deadline_dow }, d)));
    const clockBox = el('input', { type: 'checkbox', name: 'clock_enabled', checked: state.team.clock_enabled });
    return formCard('Tu equipo', [
      field('Nombre', { id: 't-name', name: 'name', type: 'text', maxlength: 80, value: state.team.name }),
      el('div', { class: 'field' }, el('label', { for: 't-dl' }, 'La disponibilidad se cierra el…'), sel,
        el('div', { class: 'hint' }, '…de la semana anterior, a las 23:59. Así tienes margen para preparar el cuadrante.')),
      el('label', { class: 'check' }, clockBox, el('span', {}, el('b', {}, 'Fichaje (registro de jornada)'),
        el('span', { class: 'muted small', style: 'display:block' }, 'Opcional. Actívalo solo si no fichas ya con otra herramienta (Holded, Factorial, tu gestoría…). Cada persona ficha entrada, pausas y salida desde su enlace.'))),
    ], 'Guardar', async (fd) => {
      const before = state.team.clock_enabled;
      const r = await api('/api/team', { method: 'PATCH', body: { name: fd.get('name'), deadline_dow: Number(fd.get('deadline_dow')), clock_enabled: clockBox.checked } });
      state.team = r.team;
      if (before !== r.team.clock_enabled) { renderApp(); toast(r.team.clock_enabled ? 'Fichaje activado' : 'Fichaje desactivado'); return null; }
      document.querySelector('.team-name').textContent = r.team.name;
      return 'Guardado.';
    });
  }

  function managersCard(users, reload) {
    const items = users.map((u) => {
      const isMe = u.id === state.me.id;
      const actions = el('div', { class: 'row', style: 'gap:6px;margin-top:8px' });
      if (!isMe && u.role !== 'owner') {
        actions.append(
          el('button', {
            type: 'button', class: 'btn-secondary btn-sm', onclick: async () => {
              try { await api('/api/users/' + u.id, { method: 'PATCH', body: { blocked: !u.blocked } }); reload(); } catch (e) { fail(e); }
            },
          }, u.blocked ? 'Desbloquear' : 'Bloquear'),
          el('button', {
            type: 'button', class: 'btn-secondary btn-sm', onclick: () => {
              const input = el('input', { type: 'password', id: 'rp', autocomplete: 'new-password', minlength: 8 });
              dialog(`Nueva contraseña para ${u.name}`, el('div', {},
                el('p', { class: 'muted small' }, 'Díselo en persona o por un canal privado.'),
                el('div', { class: 'field' }, el('label', { for: 'rp' }, 'Nueva contraseña (mín. 8)'), input)),
              async () => { await api('/api/users/' + u.id, { method: 'PATCH', body: { password: input.value } }); toast('Contraseña cambiada'); });
            },
          }, 'Nueva clave'),
          el('button', {
            type: 'button', class: 'btn-ghost btn-sm danger', onclick: async () => {
              if (!confirm(`¿Quitar el acceso de ${u.name}?`)) return;
              try { await api('/api/users/' + u.id, { method: 'DELETE' }); reload(); } catch (e) { fail(e); }
            },
          }, 'Eliminar'));
      } else {
        actions.append(el('span', { class: 'muted small' }, isMe ? 'Tu cuenta' : 'Propietario'));
      }
      return el('li', { class: 'user-row' },
        el('div', { class: 'row', style: 'gap:8px' },
          el('div', { style: 'flex:1;min-width:0' }, el('b', {}, u.name), u.role === 'owner' ? el('span', { class: 'badge', style: 'margin-left:6px' }, 'Propietario') : null,
            el('div', { class: 'muted small', style: 'overflow-wrap:anywhere' }, u.email)),
          u.blocked ? el('span', { class: 'badge badge-danger' }, 'Bloqueado') : null),
        actions);
    });
    const addForm = formCard('Añadir encargado', [
      field('Nombre', { id: 'nu-name', name: 'name', type: 'text', autocomplete: 'off' }),
      field('Correo electrónico', { id: 'nu-email', name: 'email', type: 'email', autocomplete: 'off' }),
      field('Contraseña inicial (mín. 8)', { id: 'nu-pass', name: 'password', type: 'password', autocomplete: 'new-password', minlength: 8 }),
    ], 'Añadir', async (fd, form) => {
      await api('/api/users', { method: 'POST', body: Object.fromEntries(fd) });
      form.reset();
      setTimeout(reload, 1200);
      return 'Encargado añadido. Ya puede entrar con su correo.';
    }, 'Otra persona que también organice los turnos (por ejemplo, el segundo responsable de la tienda).');
    addForm.classList.remove('card');
    return el('div', { class: 'card' },
      el('h2', {}, 'Encargados'),
      el('ul', { class: 'user-list' }, items),
      el('details', { class: 'add-block' }, el('summary', {}, '＋ Añadir encargado'), addForm));
  }

  function passwordCard() {
    if (!state.hasPassword) {
      // Cuenta creada con Google: puede añadir una contraseña para entrar también con su correo
      return formCard('Crear una contraseña', [
        field('Nueva contraseña (mín. 8)', { id: 'newp', name: 'password', type: 'password', autocomplete: 'new-password', minlength: 8 }),
      ], 'Crear contraseña', async (fd) => {
        await api('/api/me/password', { method: 'POST', body: Object.fromEntries(fd) });
        state.hasPassword = true;
        setTimeout(() => renderApp(), 1500);
        return 'Contraseña creada. Ya puedes entrar también con tu correo y contraseña.';
      }, 'Entras con Google. Si quieres, crea también una contraseña para entrar con tu correo.');
    }
    return formCard('Cambiar mi contraseña', [
      field('Contraseña actual', { id: 'cur', name: 'current', type: 'password', autocomplete: 'current-password' }),
      field('Nueva contraseña (mín. 8)', { id: 'newp', name: 'password', type: 'password', autocomplete: 'new-password', minlength: 8 }),
    ], 'Guardar contraseña', async (fd, form) => {
      await api('/api/me/password', { method: 'POST', body: Object.fromEntries(fd) });
      form.reset();
      return 'Contraseña actualizada. Se han cerrado tus otras sesiones.';
    }, state.googleLinked ? 'También puedes entrar con tu cuenta de Google.' : null);
  }

  function dangerCard() {
    const owner = state.me.role === 'owner';
    return el('div', { class: 'card danger-zone' },
      el('h2', {}, 'Eliminar mi cuenta'),
      el('p', { class: 'muted small' }, owner
        ? 'Eres el propietario: se borrará el equipo entero (personas, turnos, ausencias, fichajes y encargados). No se puede deshacer. La ley obliga a conservar el registro de jornada 4 años: descárgalo antes desde Fichajes.'
        : 'Se borrará tu acceso. Los datos del equipo se mantienen para el resto de encargados.'),
      el('button', {
        type: 'button', class: 'btn-danger', onclick: () => {
          // Sin contraseña (cuenta de Google): se confirma escribiendo ELIMINAR
          const input = state.hasPassword
            ? el('input', { type: 'password', id: 'del-p', autocomplete: 'current-password' })
            : el('input', { type: 'text', id: 'del-p', autocomplete: 'off', placeholder: 'ELIMINAR' });
          dialog(owner ? 'Eliminar el equipo y mi cuenta' : 'Eliminar mi cuenta', el('div', {},
            el('p', {}, owner ? `Se borrará «${state.team.name}» con todos sus datos.` : 'Perderás el acceso a este equipo.'),
            el('div', { class: 'field' }, el('label', { for: 'del-p' },
              state.hasPassword ? 'Escribe tu contraseña para confirmar' : 'Escribe ELIMINAR para confirmar'), input)),
          async () => {
            await api('/api/me', { method: 'DELETE', body: state.hasPassword ? { password: input.value } : { confirm: input.value } });
            try { localStorage.removeItem('turnea:tab'); } catch {}
            alert('Cuenta eliminada.');
            location.reload();
          }, 'Eliminar definitivamente');
        },
      }, owner ? 'Eliminar equipo y cuenta' : 'Eliminar mi cuenta'));
  }

  async function logout() {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    state.me = null;
    renderAuth('login');
  }

  start();
})();
