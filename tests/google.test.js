// Pruebas de «Iniciar sesión con Google» con un Google falso local. Uso: npm test
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 4300 + Math.floor(Math.random() * 90);
const GPORT = PORT + 100;
const B = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'turnea-google-test-'));
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
let srv, fakeGoogle;

// ---- Google falso: canjea códigos por id_token, comprobando secreto y PKCE ----
const codes = new Map(); // code -> { claims, challenge }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
before(async () => {
  fakeGoogle = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const f = new URLSearchParams(body);
      const entry = codes.get(f.get('code'));
      const verifierOk = entry && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === entry.challenge;
      if (!entry || !verifierOk || f.get('client_secret') !== 'secreto' || f.get('client_id') !== CLIENT_ID
        || f.get('redirect_uri') !== `${B}/api/auth/google/callback`) {
        res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"error":"invalid_grant"}');
      }
      codes.delete(f.get('code'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(entry.claims)}.firma` }));
    });
  }).listen(GPORT, '127.0.0.1');
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR,
      GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'secreto',
      GOOGLE_AUTH_URL: `http://127.0.0.1:${GPORT}/auth`, GOOGLE_TOKEN_URL: `http://127.0.0.1:${GPORT}/token`,
    }, stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(B + '/api/config'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('El servidor no arrancó');
});
after(() => { srv.kill(); fakeGoogle.close(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

// Navegador de prueba con todas sus cookies
function browser() {
  const jar = new Map();
  const call = async (method, url, body) => {
    const res = await fetch(B + url, {
      method, redirect: 'manual',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v);
    }
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, location: res.headers.get('location') };
  };
  // Hace todo el viaje a Google como esa cuenta y devuelve a dónde nos manda la app al volver
  call.googleLogin = async (claims, tweak = {}) => {
    const start = await call('GET', '/api/auth/google/start');
    assert.equal(start.status, 302);
    const q = new URL(start.location).searchParams;
    assert.equal(q.get('client_id'), CLIENT_ID);
    assert.equal(q.get('code_challenge_method'), 'S256');
    const code = crypto.randomUUID();
    codes.set(code, {
      challenge: q.get('code_challenge'),
      claims: { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600,
        nonce: q.get('nonce'), email_verified: true, ...claims },
    });
    const state = tweak.state ?? q.get('state');
    return (await call('GET', `/api/auth/google/callback?code=${code}&state=${state}`)).location;
  };
  return call;
}
const errorOf = (location) => new URL(location, B).searchParams.get('google_error');

test('el botón de Google se anuncia en la configuración', async () => {
  assert.equal((await browser()('GET', '/api/config')).data.google, true);
});

test('cuenta nueva con Google: pide el negocio y crea el equipo sin contraseña', async () => {
  const g = browser();
  assert.equal(await g.googleLogin({ sub: 'g-111', email: 'Nueva@Gmail.com', name: 'Nuria' }), '/?google_signup=1');
  assert.equal((await g('GET', '/api/me')).status, 401, 'aún no ha entrado');
  assert.deepEqual((await g('GET', '/api/auth/google/pending')).data, { email: 'nueva@gmail.com', name: 'Nuria' });
  assert.equal((await g('POST', '/api/auth/google/signup', { team_name: 'Bar Nuria', name: 'Nuria' })).status, 400, 'sin aceptar privacidad');
  assert.equal((await g('POST', '/api/auth/google/signup', { team_name: 'Bar Nuria', name: 'Nuria', accept: true })).status, 200);
  const me = (await g('GET', '/api/me')).data;
  assert.equal(me.team.name, 'Bar Nuria');
  assert.equal(me.user.role, 'owner');
  assert.equal(me.has_password, false);
  assert.equal(me.google_linked, true);
  assert.equal((await g('GET', '/api/auth/google/pending')).status, 404, 'el registro pendiente se gasta');
  // Más tarde vuelve a entrar con Google: directo a la app
  assert.equal(await browser().googleLogin({ sub: 'g-111', email: 'nueva@gmail.com' }), '/');
  // Con contraseña no puede entrar (no tiene)
  assert.equal((await browser()('POST', '/api/login', { email: 'nueva@gmail.com', password: '!' })).status, 401);
});

test('sin contraseña: puede crear una y borrar la cuenta escribiendo ELIMINAR', async () => {
  const g = browser();
  await g.googleLogin({ sub: 'g-111', email: 'nueva@gmail.com' });
  assert.equal((await g('DELETE', '/api/me', { confirm: 'no' })).status, 400);
  assert.equal((await g('POST', '/api/me/password', { password: 'nueva-clave' })).status, 200, 'crea contraseña sin la actual');
  assert.equal((await g('GET', '/api/me')).data.has_password, true);
  assert.equal((await browser()('POST', '/api/login', { email: 'nueva@gmail.com', password: 'nueva-clave' })).status, 200);
  assert.equal((await g('POST', '/api/me/password', { password: 'otra-clave' })).status, 400, 'ahora ya pide la actual');

  const h = browser();
  await h.googleLogin({ sub: 'g-222', email: 'borrar@gmail.com' });
  assert.equal((await h('POST', '/api/auth/google/signup', { team_name: 'Temporal', name: 'Berta', accept: true })).status, 200);
  assert.equal((await h('DELETE', '/api/me', { confirm: 'eliminar' })).status, 200);
  assert.equal((await h('GET', '/api/me')).status, 401);
});

test('una cuenta con contraseña se vincula al entrar con Google del mismo correo', async () => {
  const p = browser();
  await p('POST', '/api/signup', { team_name: 'Tienda Pablo', name: 'Pablo', email: 'pablo@gmail.com', password: '12345678', accept: true });
  const g = browser();
  assert.equal(await g.googleLogin({ sub: 'g-333', email: 'pablo@gmail.com' }), '/');
  const me = (await g('GET', '/api/me')).data;
  assert.equal(me.team.name, 'Tienda Pablo');
  assert.equal(me.has_password, true, 'conserva su contraseña');
  assert.equal(me.google_linked, true);
  // Otra cuenta de Google con el mismo correo no puede quedarse la cuenta
  assert.match(errorOf(await browser().googleLogin({ sub: 'g-999', email: 'pablo@gmail.com' })), /vinculada a otra/);
});

test('se rechaza lo que no viene limpio de Google', async () => {
  const g = browser();
  assert.match(errorOf(await g.googleLogin({ sub: 'g-4', email: 'x@gmail.com' }, { state: 'falso' })), /caducado/);
  assert.match(errorOf(await g.googleLogin({ sub: 'g-4', email: 'x@gmail.com', email_verified: false })), /verificado/);
  assert.match(errorOf(await g.googleLogin({ sub: 'g-4', email: 'x@gmail.com', aud: 'otra-app' })), /verificar/);
  assert.match(errorOf(await g.googleLogin({ sub: 'g-4', email: 'x@gmail.com', nonce: 'otro' })), /verificar/);
  assert.match(errorOf(await g.googleLogin({ sub: 'g-4', email: 'x@gmail.com', iss: 'https://malo.com' })), /verificar/);
  // Sin la cookie del navegador que empezó el viaje no vale (otra persona no puede colarte su login)
  const a = browser(), b = browser();
  const start = await a('GET', '/api/auth/google/start');
  const q = new URL(start.location).searchParams;
  const code = crypto.randomUUID();
  codes.set(code, { challenge: q.get('code_challenge'), claims: { iss: 'https://accounts.google.com', aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 600, nonce: q.get('nonce'), email_verified: true, sub: 'g-5', email: 'y@gmail.com' } });
  assert.match(errorOf((await b('GET', `/api/auth/google/callback?code=${code}&state=${q.get('state')}`)).location), /caducado/);
  // Cancelar en Google vuelve sin más
  assert.equal((await g('GET', '/api/auth/google/callback?error=access_denied&state=x')).location, '/');
});
