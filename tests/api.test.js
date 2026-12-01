// Pruebas de la API. Uso: npm test
// Arranca el servidor en un puerto libre con una base de datos temporal.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3900 + Math.floor(Math.random() * 90);
const B = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'turnea-test-'));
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
const mondayPlus = (weeks) => {
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * weeks);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR }, stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('El servidor no arrancó');
});
after(() => { srv.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const a = client(), b = client();
let member, shiftId;

test('alta de dos equipos', async () => {
  assert.equal((await a('POST', '/api/signup', { team_name: 'Tienda A', name: 'Ana', email: 'ana@t.es', password: '12345678', accept: true })).status, 200);
  assert.equal((await b('POST', '/api/signup', { team_name: 'Hospital B', name: 'Bea', email: 'bea@t.es', password: '12345678', accept: true })).status, 200);
  assert.equal((await a('POST', '/api/signup', { team_name: 'X', name: 'X', email: 'ana@t.es', password: '12345678', accept: true })).status, 409);
  assert.equal((await client()('POST', '/api/signup', { team_name: 'X', name: 'X', email: 'x@t.es', password: '12345678' })).status, 400, 'sin aceptar privacidad');
});

test('un equipo no puede tocar los datos de otro', async () => {
  member = (await a('POST', '/api/members', { name: 'Luis' })).data.member;
  shiftId = (await a('GET', '/api/shifts')).data.shifts[0].id;
  assert.equal((await b('PATCH', `/api/members/${member.id}`, { active: false })).status, 404);
  assert.equal((await b('DELETE', `/api/members/${member.id}`)).status, 404);
  assert.equal((await b('PUT', `/api/weeks/${mondayPlus(2)}/assign`, { day: 0, shift_id: shiftId, member_id: member.id, assigned: true })).status, 404);
  assert.equal((await b('GET', '/api/members')).data.members.length, 0);
});

test('el empleado envía disponibilidad y solo ve turnos publicados', async () => {
  const e = client();
  const week = mondayPlus(2);
  assert.equal((await e('PUT', `/api/e/${member.token}/availability/${week}`, { slots: { 0: [shiftId] } })).status, 200);
  await a('PUT', `/api/weeks/${week}/assign`, { day: 0, shift_id: shiftId, member_id: member.id, assigned: true });
  assert.equal((await e('GET', `/api/e/${member.token}`)).data.schedule.length, 0, 'borrador: no lo ve');
  await a('PATCH', `/api/weeks/${week}`, { published: true });
  assert.equal((await e('GET', `/api/e/${member.token}`)).data.schedule.length, 1, 'publicada: sí lo ve');
  assert.equal((await e('PUT', `/api/e/${member.token}/availability/${week}`, { slots: {} })).status, 403, 'publicada: ya no se cambia');
  const ics = await e('GET', `/e/${member.token}/turnos.ics`);
  assert.match(ics.data, /BEGIN:VEVENT/);
});

test('plazo vencido: no se acepta disponibilidad de la semana actual', async () => {
  const r = await client()('PUT', `/api/e/${member.token}/availability/${mondayPlus(0)}`, { slots: {} });
  assert.equal(r.status, 403);
});

test('ausencias: el empleado pide y el encargado aprueba', async () => {
  const e = client();
  const d = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
  assert.equal((await e('POST', `/api/e/${member.token}/absences`, { start_date: d, end_date: d, reason: 'Médico' })).status, 200);
  const list = (await a('GET', '/api/absences')).data.absences;
  assert.equal(list[0].status, 'pendiente');
  assert.equal((await b('PATCH', `/api/absences/${list[0].id}`, { status: 'aprobada' })).status, 404, 'otro equipo no puede');
  assert.equal((await a('PATCH', `/api/absences/${list[0].id}`, { status: 'aprobada' })).status, 200);
});

test('enlace nuevo invalida el anterior', async () => {
  const old = member.token;
  const fresh = (await a('PATCH', `/api/members/${member.id}`, { new_link: true })).data.member.token;
  assert.notEqual(fresh, old);
  assert.equal((await client()('GET', `/api/e/${old}`)).status, 404);
  member.token = fresh;
});

test('el propietario borra el equipo y todo desaparece', async () => {
  assert.equal((await a('DELETE', '/api/me', { password: 'mal' })).status, 400);
  assert.equal((await a('DELETE', '/api/me', { password: '12345678' })).status, 200);
  assert.equal((await client()('GET', `/api/e/${member.token}`)).status, 404);
  assert.equal((await client()('POST', '/api/login', { email: 'ana@t.es', password: '12345678' })).status, 401);
  assert.equal((await b('GET', '/api/me')).status, 200, 'el otro equipo sigue intacto');
});
