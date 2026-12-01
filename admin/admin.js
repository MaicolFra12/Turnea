// Turnea — panel de administración global
// Solo lo recibe quien tiene su correo en ADMIN_EMAILS (el servidor responde 404 al resto).
// Muestra cuentas y recuentos; nunca cuadrantes, ausencias, fichajes ni datos de empleados.
(function () {
  const root = document.getElementById('root');
  const mount = (...nodes) => root.replaceChildren(...nodes);
  let myTeamId = null, myHasPassword = true;
  const errorBox = (msg) => el('div', { class: 'alert alert-error', role: 'alert' }, msg);

  // Fechas de SQLite ("2026-11-30 10:20:00", en UTC) a hora local
  const sqlDate = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
  const fmtDate = (s) => sqlDate(s).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtDateTime = (s) => sqlDate(s).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // Último acceso (fecha ISO): "hoy", "ayer", "hace 5 días", "hace 3 meses"
  const INACTIVE_DAYS = 30;
  const daysAgo = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  function agoText(iso) {
    if (!iso) return 'sin accesos registrados';
    const d = daysAgo(iso);
    if (d <= 0) return 'hoy';
    if (d === 1) return 'ayer';
    if (d < 60) return `hace ${d} días`;
    return `hace ${Math.floor(d / 30)} meses`;
  }
  // Sin accesos registrados (equipos de antes de este cambio, o que nunca entraron): cuenta desde el alta
  const isInactive = (t) => daysAgo(t.last_seen_at || sqlDate(t.created_at).toISOString()) >= INACTIVE_DAYS;
  const lastSeenTitle = (iso) => (iso ? new Date(iso).toLocaleString('es-ES') : undefined);

  function sessionLost(e) {
    if (e.status !== 404 && e.status !== 401) return false;
    mount(el('div', { class: 'center-screen' }, el('div', { class: 'wrap narrow card' },
      el('h2', {}, 'Sesión caducada'),
      el('p', { class: 'muted' }, 'Vuelve a iniciar sesión en la app y abre de nuevo el panel.'),
      el('a', { class: 'btn', href: '/' }, 'Ir a iniciar sesión'))));
    return true;
  }

  function dialog(title, body, onSave, saveLabel) {
    const alertSlot = el('div');
    const dlg = el('dialog', {},
      el('form', { method: 'dialog', novalidate: true },
        el('h2', {}, title), alertSlot, body,
        el('div', { class: 'row', style: 'margin-top:8px' }, el('span', { class: 'spacer' }),
          el('button', { type: 'button', class: 'btn-secondary', onclick: () => dlg.close() }, 'Cancelar'),
          el('button', {
            type: 'button', class: 'btn-danger', onclick: async (ev) => {
              ev.target.disabled = true;
              try { await onSave(); dlg.close(); }
              catch (e) { if (!sessionLost(e)) alertSlot.replaceChildren(errorBox(e.message)); }
              finally { ev.target.disabled = false; }
            },
          }, saveLabel))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  async function load() {
    let data;
    try { data = await api('/api/admin/overview'); }
    catch (e) {
      if (sessionLost(e)) return;
      mount(el('div', { class: 'wrap narrow' }, errorBox(e.message), el('button', { type: 'button', onclick: load }, 'Reintentar')));
      return;
    }
    render(data);
  }

  function render({ totals, teams, log, signup_open, my_team_id, my_has_password }) {
    myTeamId = my_team_id;
    myHasPassword = my_has_password !== false;
    const header = el('header', { class: 'topbar' }, el('div', { class: 'wrap' },
      el('div', { class: 'brand' }, el('img', { src: '/icons/icon-192.png', alt: '' }), el('span', {}, 'Turnea · Administración')),
      el('span', { class: 'spacer' }),
      el('a', { class: 'btn btn-secondary btn-sm', href: '/' }, 'Volver a la app')));

    const stat = (n, label) => el('div', {}, el('div', { style: 'font-size:1.6rem;font-weight:700' }, String(n)), el('div', { class: 'muted small' }, label));
    const summary = el('div', { class: 'card' },
      el('div', { class: 'grid-2', style: 'grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px' },
        stat(totals.teams, 'equipos'), stat(totals.active_last_7_days, 'activos (últimos 7 días)'),
        stat(totals.teams_last_30_days, 'equipos nuevos (30 días)'),
        stat(totals.managers, 'encargados'), stat(totals.members, 'empleados activos')),
      el('p', { class: 'muted small', style: 'margin:12px 0 0' },
        signup_open ? 'Registro de equipos nuevos: abierto.' : 'Registro de equipos nuevos: cerrado (SIGNUP_OPEN=0).'));

    const filter = el('input', { type: 'text', placeholder: 'Buscar por equipo o correo…', 'aria-label': 'Buscar equipo' });
    const order = el('select', { 'aria-label': 'Ordenar equipos' },
      el('option', { value: 'created' }, 'Alta más reciente'),
      el('option', { value: 'seen' }, 'Último acceso más reciente'),
      el('option', { value: 'inactive' }, `Sin entrar hace más tiempo`));
    const onlyInactive = el('input', { type: 'checkbox', id: 'only-inactive' });
    const list = el('div');
    const seenTime = (t) => (t.last_seen_at ? Date.parse(t.last_seen_at) : 0);
    const drawList = () => {
      const q = filter.value.trim().toLowerCase();
      const shown = teams
        .filter((t) => !q || t.name.toLowerCase().includes(q) || (t.owner_email || '').toLowerCase().includes(q))
        .filter((t) => !onlyInactive.checked || isInactive(t));
      if (order.value === 'seen') shown.sort((a, b) => seenTime(b) - seenTime(a));
      if (order.value === 'inactive') shown.sort((a, b) => seenTime(a) - seenTime(b));
      list.replaceChildren(...(shown.length ? shown.map(teamRow) : [el('p', { class: 'muted' }, 'No hay equipos que coincidan.')]));
    };
    filter.addEventListener('input', drawList);
    order.addEventListener('change', drawList);
    onlyInactive.addEventListener('change', drawList);
    drawList();
    const inactiveCount = teams.filter(isInactive).length;

    const logCard = el('div', { class: 'card' },
      el('h2', {}, 'Historial de administración'),
      log.length ? el('table', { class: 'list' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Cuándo'), el('th', {}, 'Quién'), el('th', {}, 'Qué'))),
        el('tbody', {}, log.map((l) => el('tr', {},
          el('td', { class: 'small' }, fmtDateTime(l.at)), el('td', { class: 'small' }, l.admin_email),
          el('td', { class: 'small' }, `${l.action}: ${l.detail}`)))))
        : el('p', { class: 'muted small' }, 'Aún no hay acciones registradas.'));

    mount(header, el('main', { class: 'wrap' },
      summary,
      el('div', { class: 'card' }, el('h2', {}, `Equipos (${teams.length})`),
        el('div', { class: 'grid-2' }, el('div', { class: 'field' }, filter), el('div', { class: 'field' }, order)),
        el('label', { class: 'check', for: 'only-inactive' }, onlyInactive,
          el('span', {}, `Solo los que llevan más de ${INACTIVE_DAYS} días sin entrar (${inactiveCount})`)),
        list),
      logCard));
  }

  function teamRow(t) {
    const usersSlot = el('div');
    let open = false;
    const toggle = el('button', { type: 'button', class: 'btn-secondary btn-sm', 'aria-expanded': 'false' }, 'Ver encargados');
    toggle.addEventListener('click', async () => {
      open = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Ocultar encargados' : 'Ver encargados';
      if (open) await drawUsers(t, usersSlot); else usersSlot.replaceChildren();
    });
    const del = t.id === myTeamId ? el('span', { class: 'muted small' }, 'Tu equipo')
      : el('button', { type: 'button', class: 'btn-ghost danger btn-sm', onclick: () => deleteTeam(t) }, 'Eliminar equipo');
    return el('div', { style: 'border-top:1px solid var(--border);padding:12px 0' },
      el('div', { class: 'row' },
        el('strong', {}, t.name), el('span', { class: 'muted small' }, `#${t.id}`),
        t.clock_enabled ? el('span', { class: 'badge' }, 'Fichaje') : null,
        t.blocked_managers ? el('span', { class: 'badge badge-danger' }, `${t.blocked_managers} bloqueado${t.blocked_managers > 1 ? 's' : ''}`) : null,
        isInactive(t) ? el('span', { class: 'badge badge-warn' }, `Inactivo +${INACTIVE_DAYS} días`) : null),
      el('div', { class: 'muted small', style: 'margin:4px 0 8px' },
        `${t.owner_name || '—'} · ${t.owner_email || 'sin propietario'} · ${t.managers} encargado${t.managers === 1 ? '' : 's'} · `
        + `${t.members} empleado${t.members === 1 ? '' : 's'} · alta ${fmtDate(t.created_at)} · `,
        el('span', { title: lastSeenTitle(t.last_seen_at) }, `último acceso: ${agoText(t.last_seen_at)}`)),
      el('div', { class: 'row' }, toggle, el('span', { class: 'spacer' }), del),
      usersSlot);
  }

  async function drawUsers(t, slot) {
    slot.replaceChildren(el('p', { class: 'muted small' }, 'Cargando…'));
    let users;
    try { ({ users } = await api(`/api/admin/teams/${t.id}/users`)); }
    catch (e) { if (!sessionLost(e)) slot.replaceChildren(errorBox(e.message)); return; }
    slot.replaceChildren(el('table', { class: 'list', style: 'margin-top:8px' },
      el('tbody', {}, users.map((u) => el('tr', {},
        el('td', {}, el('div', {}, u.name, ' ', u.role === 'owner' ? el('span', { class: 'badge' }, 'Propietario') : null,
          u.is_admin ? el('span', { class: 'badge badge-ok' }, 'Admin') : null,
          u.blocked ? el('span', { class: 'badge badge-danger' }, 'Bloqueado') : null),
        el('div', { class: 'muted small' }, u.email),
        el('div', { class: 'muted small', title: lastSeenTitle(u.last_seen_at) }, `Último acceso: ${agoText(u.last_seen_at)}`)),
        el('td', { class: 'num' }, u.is_admin ? null : el('button', {
          type: 'button', class: u.blocked ? 'btn-secondary btn-sm' : 'btn-danger btn-sm',
          onclick: async (ev) => {
            if (!u.blocked && !confirm(`¿Bloquear a ${u.email}? Se cerrarán sus sesiones y no podrá entrar.`)) return;
            ev.target.disabled = true;
            try {
              await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { blocked: !u.blocked } });
              toast(u.blocked ? 'Desbloqueado' : 'Bloqueado');
              load();
            } catch (e) { ev.target.disabled = false; if (!sessionLost(e)) toast(e.message); }
          },
        }, u.blocked ? 'Desbloquear' : 'Bloquear')))))));
  }

  function deleteTeam(t) {
    const nameInput = el('input', { type: 'text', id: 'del-name', autocomplete: 'off' });
    // Si tu cuenta se creó con Google y no tiene contraseña, se confirma escribiendo ELIMINAR
    const passInput = myHasPassword
      ? el('input', { type: 'password', id: 'del-pass', autocomplete: 'current-password' })
      : el('input', { type: 'text', id: 'del-pass', autocomplete: 'off', placeholder: 'ELIMINAR' });
    dialog(`Eliminar «${t.name}»`, el('div', {},
      el('p', {}, `Se borrará el equipo con todos sus datos: ${t.managers} encargado(s), ${t.members} empleado(s), turnos, ausencias y fichajes. No se puede deshacer.`),
      el('p', { class: 'muted small' }, 'Si el equipo usa el fichaje, la ley obliga a conservar el registro de jornada 4 años: asegúrate de que lo han descargado.'),
      el('div', { class: 'field' }, el('label', { for: 'del-name' }, 'Escribe el nombre del equipo para confirmar'), nameInput),
      el('div', { class: 'field' }, el('label', { for: 'del-pass' }, myHasPassword ? 'Tu contraseña' : 'Escribe ELIMINAR'), passInput)),
    async () => {
      if (nameInput.value.trim() !== t.name) throw new Error('El nombre del equipo no coincide');
      await api(`/api/admin/teams/${t.id}`, { method: 'DELETE', body: myHasPassword ? { password: passInput.value } : { confirm: passInput.value } });
      toast('Equipo eliminado');
      load();
    }, 'Eliminar definitivamente');
  }

  load();
})();
