// Pruebas de fichaje, cambios de turno, avisos de cambios y cuadrante del equipo. Uso: npm test
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 4100 + Math.floor(Math.random() * 90);
const B = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'turnea-test2-'));
let srv;
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(B + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
}
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nextMonday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7); return iso(d); };

before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('El servidor no arrancó');
});
after(() => { srv.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const boss = client(), other = client();
let ana, luis, shift;

test('preparar dos equipos', async () => {
  await boss('POST', '/api/signup', { team_name: 'Tienda', name: 'Jefa', email: 'jefa@t.es', password: '12345678', accept: true });
  await other('POST', '/api/signup', { team_name: 'Otra', name: 'Otro', email: 'otro@t.es', password: '12345678', accept: true });
  ana = (await boss('POST', '/api/members', { name: 'Ana' })).data.member;
  luis = (await boss('POST', '/api/members', { name: 'Luis' })).data.member;
  shift = (await boss('GET', '/api/shifts')).data.shifts[0];
  assert.equal((await boss('GET', '/api/me')).data.team.clock_enabled, false, 'apagado de serie');
  await boss('PATCH', '/api/team', { clock_enabled: true });
});

test('fichaje: orden correcto y hora del servidor', async () => {
  const e = client();
  assert.equal((await e('POST', `/api/e/${ana.token}/clock`, { kind: 'salida' })).status, 409, 'no se puede salir sin entrar');
  assert.equal((await e('POST', `/api/e/${ana.token}/clock`, { kind: 'entrada' })).status, 200);
  assert.equal((await e('POST', `/api/e/${ana.token}/clock`, { kind: 'entrada' })).status, 409, 'no se entra dos veces');
  for (const k of ['pausa', 'vuelta', 'salida']) assert.equal((await e('POST', `/api/e/${ana.token}/clock`, { kind: k })).status, 200, k);
  const me = (await e('GET', `/api/e/${ana.token}`)).data.clock;
  assert.equal(me.state, 'fuera');
  assert.equal(me.today.length, 4);
});

test('fichaje: corrección con motivo, anulación y exportación', async () => {
  assert.equal((await boss('POST', '/api/clock', { member_id: luis.id, kind: 'entrada', at: '2026-01-05T09:00' })).status, 400, 'motivo obligatorio');
  assert.equal((await boss('POST', '/api/clock', { member_id: luis.id, kind: 'entrada', at: '2099-01-01T09:00', reason: 'x' })).status, 400, 'no al futuro');
  const today = iso(new Date());
  const week = (await boss('GET', `/api/clock?desde=${today}&hasta=${today}`)).data;
  assert.ok(week.entries.length >= 4);
  const id = week.entries[0].id;
  assert.equal((await other('PATCH', `/api/clock/${id}`, { void: true, reason: 'x' })).status, 404, 'otro equipo no puede');
  assert.equal((await boss('PATCH', `/api/clock/${id}`, { void: true, reason: 'Error al fichar' })).status, 200);
  const reg = await boss('GET', `/api/clock/export?desde=${today}&hasta=${today}&tipo=registro`);
  assert.match(reg.headers.get('content-type'), /text\/csv/);
  assert.match(reg.data, /Error al fichar/, 'la anulación queda en el registro');
  assert.match(reg.data, /Jefa/);
  const res = await boss('GET', `/api/clock/export?desde=${today}&hasta=${today}`);
  assert.match(res.data, /Horas trabajadas/);
  assert.equal((await other('GET', `/api/clock/export?desde=${today}&hasta=${today}&tipo=registro`)).data.includes('Ana'), false, 'aislado');
});

test('cambio de turno: ofrecer, coger, aprobar', async () => {
  const week = nextMonday();
  await boss('PUT', `/api/weeks/${week}/assign`, { day: 0, shift_id: shift.id, member_id: ana.id, assigned: true });
  const ea = client(), el = client();
  const date = week;
  assert.equal((await ea('POST', `/api/e/${ana.token}/swaps`, { date, shift_id: shift.id })).status, 400, 'semana sin publicar');
  await boss('PATCH', `/api/weeks/${week}`, { published: true });
  assert.equal((await el('POST', `/api/e/${luis.token}/swaps`, { date, shift_id: shift.id })).status, 400, 'no es suyo');
  assert.equal((await ea('POST', `/api/e/${ana.token}/swaps`, { date, shift_id: shift.id, note: 'Tengo médico' })).status, 200);
  const open = (await el('GET', `/api/e/${luis.token}`)).data.swaps.open;
  assert.equal(open.length, 1);
  assert.equal((await el('POST', `/api/e/${luis.token}/swaps/${open[0].id}/take`)).status, 200);
  assert.equal((await boss('GET', '/api/me')).data.pending_swaps, 1);
  assert.equal((await other('PATCH', `/api/swaps/${open[0].id}`, { status: 'aprobada' })).status, 404, 'otro equipo no puede');
  assert.equal((await boss('PATCH', `/api/swaps/${open[0].id}`, { status: 'aprobada' })).status, 200);
  const wk = (await boss('GET', `/api/weeks/${week}`)).data.week;
  assert.deepEqual(wk.assignments.map((a) => a.member_id), [luis.id], 'el turno pasó a Luis');
  assert.equal(wk.changes.length, 2, 'cambios registrados para avisar');
  const luisView = (await el('GET', `/api/e/${luis.token}`)).data;
  assert.equal(luisView.schedule.length, 1);
  assert.equal(luisView.changes[0].action, 'añadido');
  assert.equal(luisView.team_schedule[0].names[0], 'Luis', 'cuadrante del equipo');
  assert.equal((await ea('GET', `/api/e/${ana.token}`)).data.changes[0].action, 'quitado');
});

test('desactivar el fichaje', async () => {
  await boss('PATCH', '/api/team', { clock_enabled: false });
  assert.equal((await client()('POST', `/api/e/${ana.token}/clock`, { kind: 'entrada' })).status, 403);
  assert.equal((await client()('GET', `/api/e/${ana.token}`)).data.clock.enabled, false);
});
