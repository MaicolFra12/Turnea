// Pruebas del panel de administración global. Uso: npm test
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 4100 + Math.floor(Math.random() * 90);
const B = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'turnea-admin-test-'));
let srv;

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(B + url, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
}

before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, ADMIN_EMAILS: ' Jefe@T.es , otro@t.es' }, stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('El servidor no arrancó');
});
after(() => { srv.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const admin = client(), ana = client(), anon = client();
let teamA;

test('preparar: equipo del admin y equipo de un cliente', async () => {
  assert.equal((await admin('POST', '/api/signup', { team_name: 'Admin', name: 'Jefe', email: 'jefe@t.es', password: 'clave-admin', accept: true })).status, 200);
  assert.equal((await ana('POST', '/api/signup', { team_name: 'Tienda A', name: 'Ana', email: 'ana@t.es', password: '12345678', accept: true })).status, 200);
  await ana('POST', '/api/users', { name: 'Pepe', email: 'pepe@t.es', password: '12345678' });
  await ana('POST', '/api/members', { name: 'Luis' });
  assert.equal((await admin('GET', '/api/me')).data.is_admin, true);
  assert.equal((await ana('GET', '/api/me')).data.is_admin, false);
});

test('quien no es admin no ve el panel: todo responde 404', async () => {
  for (const c of [ana, anon]) {
    assert.equal((await c('GET', '/api/admin/overview')).status, 404);
    assert.equal((await c('GET', '/admin')).status, 404);
    assert.equal((await c('GET', '/admin/admin.js')).status, 404);
    assert.equal((await c('GET', '/api/admin/teams/1/users')).status, 404);
    assert.equal((await c('PATCH', '/api/admin/users/1', { blocked: true })).status, 404);
    assert.equal((await c('DELETE', '/api/admin/teams/1', { password: 'x' })).status, 404);
  }
  assert.equal((await anon('GET', '/admin.html')).status, 404);
});

test('el admin ve los equipos y recuentos, sin datos de empleados', async () => {
  assert.equal((await admin('GET', '/admin')).status, 200);
  assert.equal((await admin('GET', '/admin/admin.js')).status, 200);
  const r = await admin('GET', '/api/admin/overview');
  assert.equal(r.status, 200);
  assert.equal(r.data.totals.teams, 2);
  assert.equal(r.data.totals.members, 1);
  teamA = r.data.teams.find((t) => t.name === 'Tienda A');
  assert.equal(teamA.owner_email, 'ana@t.es');
  assert.equal(teamA.managers, 2);
  assert.equal(teamA.members, 1);
  assert.ok(!JSON.stringify(r.data).includes('Luis'), 'no expone nombres de empleados');
  const users = (await admin('GET', `/api/admin/teams/${teamA.id}/users`)).data.users;
  assert.deepEqual(users.map((u) => u.email), ['ana@t.es', 'pepe@t.es']);
  assert.ok(users.every((u) => !('password_hash' in u)));
  assert.ok(Date.now() - Date.parse(teamA.last_seen_at) < 60e3, 'último acceso del equipo apuntado');
  assert.equal(r.data.totals.active_last_7_days, 2);
  assert.ok(users[0].last_seen_at, 'Ana ha entrado');
  assert.equal(users[1].last_seen_at, null, 'Pepe nunca ha iniciado sesión');
});

test('el admin bloquea y desbloquea a un encargado (también al propietario)', async () => {
  const users = (await admin('GET', `/api/admin/teams/${teamA.id}/users`)).data.users;
  const anaId = users.find((u) => u.email === 'ana@t.es').id;
  assert.equal((await admin('PATCH', `/api/admin/users/${anaId}`, { blocked: true })).status, 200);
  assert.equal((await ana('GET', '/api/me')).status, 401, 'su sesión se cierra');
  assert.equal((await client()('POST', '/api/login', { email: 'ana@t.es', password: '12345678' })).status, 401);
  assert.equal((await admin('PATCH', `/api/admin/users/${anaId}`, { blocked: false })).status, 200);
  assert.equal((await ana('POST', '/api/login', { email: 'ana@t.es', password: '12345678' })).status, 200);
  const me = (await admin('GET', '/api/me')).data.user;
  assert.equal((await admin('PATCH', `/api/admin/users/${me.id}`, { blocked: true })).status, 400, 'no se bloquea a un admin');
});

test('borrar un equipo pide la contraseña y queda en el historial', async () => {
  assert.equal((await admin('DELETE', `/api/admin/teams/${teamA.id}`, { password: 'mala-clave' })).status, 400);
  const own = (await admin('GET', '/api/me')).data.team.id;
  assert.equal((await admin('DELETE', `/api/admin/teams/${own}`, { password: 'clave-admin' })).status, 400, 'su propio equipo no');
  assert.equal((await admin('DELETE', `/api/admin/teams/${teamA.id}`, { password: 'clave-admin' })).status, 200);
  assert.equal((await ana('GET', '/api/me')).status, 401);
  const r = (await admin('GET', '/api/admin/overview')).data;
  assert.equal(r.totals.teams, 1);
  assert.deepEqual(r.log.map((l) => l.action), ['eliminar equipo', 'desbloquear', 'bloquear']);
  assert.ok(r.log.every((l) => l.admin_email === 'jefe@t.es'));
});
