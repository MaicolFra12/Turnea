// Turnea — servidor sin dependencias (Node.js 22.13+)
// Varios equipos (tiendas, hospitales, empresas…) en la misma instalación.
// Cada equipo tiene sus encargados (con cuenta) y sus empleados (con enlace personal, sin contraseña).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3200; // 3000 y 3001 los usa la app de la iglesia
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
// Dirección pública de la app (p. ej. https://app.turnea.es). Se usa para los enlaces de calendario.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
// Pon TRUST_PROXY=1 solo si la app va detrás de un proxy propio (Caddy, Nginx, Railway…)
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
// Permite desactivar el registro público de equipos (p. ej. mientras está en pruebas)
const SIGNUP_OPEN = process.env.SIGNUP_OPEN !== '0';
// Administradores globales de la app (correos separados por comas). Solo se puede cambiar desde el servidor.
// Su cuenta es una cuenta normal de encargado; si su correo está en esta lista, además ve el panel /admin.
const ADMIN_EMAILS = new Set((process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
const ADMIN_DIR = path.join(__dirname, 'admin'); // fuera de /public: solo se sirve a administradores
// Iniciar sesión con Google (opcional). Sin estas dos variables, el botón no aparece.
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_ENABLED = !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);
// Direcciones de Google (se pueden cambiar solo para las pruebas automáticas)
const GOOGLE_AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const NO_PASSWORD = '!'; // cuentas creadas con Google: no tienen contraseña hasta que la creen
const SESSION_DAYS = 30;
const COOKIE = 'turnea_sid'; // nombre propio: en localhost las cookies se comparten entre puertos
const WEEKS_AHEAD = 4; // semanas futuras que ve el empleado

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'turnea.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    deadline_dow INTEGER NOT NULL DEFAULT 4, -- día de la semana ANTERIOR en que se cierra la disponibilidad (0 = lunes … 6 = domingo), a las 23:59
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'manager', -- owner | manager
    blocked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    position TEXT NOT NULL DEFAULT '',
    max_hours REAL,
    token TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    needed INTEGER NOT NULL DEFAULT 1,
    days TEXT NOT NULL DEFAULT '0,1,2,3,4,5',
    color TEXT NOT NULL DEFAULT '#0f766e',
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS weeks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    open INTEGER NOT NULL DEFAULT 1,
    published_at TEXT,
    UNIQUE (team_id, start_date)
  );
  CREATE TABLE IF NOT EXISTS availability (
    week_id INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    slots TEXT NOT NULL DEFAULT '{}', -- {"0":[idTurno,…], …} día → turnos que puede hacer
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (week_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS assignments (
    week_id INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
    day INTEGER NOT NULL,
    shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    PRIMARY KEY (week_id, day, shift_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS day_notes (
    week_id INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
    day INTEGER NOT NULL,
    note TEXT NOT NULL,
    PRIMARY KEY (week_id, day)
  );
  CREATE TABLE IF NOT EXISTS absences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada
    source TEXT NOT NULL DEFAULT 'empleado',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    decided_at TEXT
  );
  CREATE INDEX IF NOT EXISTS users_team ON users (team_id);
  CREATE INDEX IF NOT EXISTS members_team ON members (team_id);
  CREATE INDEX IF NOT EXISTS shifts_team ON shifts (team_id);
  CREATE INDEX IF NOT EXISTS absences_team_end ON absences (team_id, end_date);
  -- Registro de jornada (fichajes). Nunca se borra: las correcciones se anotan y se anulan con motivo.
  CREATE TABLE IF NOT EXISTS time_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                      -- entrada | pausa | vuelta | salida
    at TEXT NOT NULL,                        -- momento del fichaje (ISO, UTC)
    source TEXT NOT NULL DEFAULT 'empleado', -- empleado | encargado
    reason TEXT NOT NULL DEFAULT '',         -- motivo (obligatorio si lo añade un encargado)
    created_by TEXT NOT NULL DEFAULT '',     -- quién lo registró (nombre del encargado o "empleado")
    created_at TEXT NOT NULL,
    voided_at TEXT,
    voided_by TEXT,
    voided_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS time_member_at ON time_entries (member_id, at);
  CREATE INDEX IF NOT EXISTS time_team_at ON time_entries (team_id, at);
  -- Cesión / cambio de turnos entre compañeros
  CREATE TABLE IF NOT EXISTS swaps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    week_id INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
    day INTEGER NOT NULL,
    shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    from_member INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    to_member INTEGER REFERENCES members(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'abierta', -- abierta | pendiente | aprobada | rechazada | cancelada
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE INDEX IF NOT EXISTS swaps_team ON swaps (team_id, status);
  -- Cambios hechos en semanas ya publicadas (para avisar a cada persona)
  CREATE TABLE IF NOT EXISTS changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    action TEXT NOT NULL, -- añadido | quitado
    at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS changes_member ON changes (member_id, at);
`);
// Columnas añadidas después de la primera versión
// Fichaje opcional: apagado de serie
try { db.exec('ALTER TABLE teams ADD COLUMN clock_enabled INTEGER NOT NULL DEFAULT 0'); } catch { /* ya existe */ }
// Último uso de la app por cada encargado (fecha ISO). Lo ve el administrador para detectar equipos abandonados.
try { db.exec('ALTER TABLE users ADD COLUMN last_seen_at TEXT'); } catch { /* ya existe */ }
// Identificador de la cuenta de Google vinculada (si la hay)
try { db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT'); } catch { /* ya existe */ }
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users (google_sub) WHERE google_sub IS NOT NULL');
// Historial de lo que hacen los administradores globales (no se borra al borrar un equipo)
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_email TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// ---------- utilidades ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = (bytes = 18) => crypto.randomBytes(bytes).toString('base64url');

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
// Hash de relleno: el login tarda lo mismo exista o no el correo
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
function verifyPassword(password, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const isEmail = (s) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200;
const cleanText = (s, max) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const cleanMultiline = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 200;
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const isColor = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
const toId = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Identificador no válido'); return n; };
const isDay = (d) => Number.isInteger(d) && d >= 0 && d <= 6;

function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function isMonday(s) {
  if (!isValidDate(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1;
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

// Fechas en hora local del servidor (variable TZ)
function localISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseLocal(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
function addDaysLocal(d, n) { const r = new Date(d.getFullYear(), d.getMonth(), d.getDate()); r.setDate(r.getDate() + n); return r; }
const mondayOfLocal = (d) => addDaysLocal(d, -((d.getDay() + 6) % 7));
const addDaysISO = (iso, n) => localISO(addDaysLocal(parseLocal(iso), n));

const minutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
// Duración en horas; si termina antes de empezar, cruza la medianoche
const shiftHours = (s) => { const a = minutes(s.start_time), b = minutes(s.end_time); return ((b > a ? b - a : b + 1440 - a) / 60); };

// ---------- plazo de disponibilidad ----------
// La disponibilidad de una semana se puede enviar hasta el día "deadline_dow" de la semana ANTERIOR a las 23:59.
function weekWindow(team, startISO, week, now = new Date()) {
  const deadlineDay = addDaysLocal(parseLocal(startISO), -7 + team.deadline_dow);
  const closesAt = addDaysLocal(deadlineDay, 1); // medianoche siguiente
  const published = !!(week && week.published_at);
  const manualOpen = week ? !!week.open : true;
  const beforeDeadline = now < closesAt;
  return {
    deadline: localISO(deadlineDay),
    before_deadline: beforeDeadline,
    accepting: manualOpen && beforeDeadline && !published,
  };
}

// ---------- HTTP ----------
function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    if (!type.startsWith('application/json')) return reject(new HttpError(415, 'Se esperaba JSON'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 64 * 1024) { reject(new HttpError(413, 'Petición demasiado grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new HttpError(400, 'JSON no válido')); }
    });
    req.on('error', reject);
  });
}
async function readObject(req) {
  const b = await readJson(req);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Petición no válida');
  return b;
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {} }
  }
  return out;
}
const isSecure = (req) => !!req.socket.encrypted || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
const sessionCookie = (req, token, maxAge) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`;

// Limitador sencillo en memoria
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { count: 1, reset: now + windowMs }); return; }
  if (++b.count > max) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
}, 10 * 60 * 1000).unref();

function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) {
    const parts = String(req.headers['x-forwarded-for']).split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.socket.remoteAddress || '';
}

// ---------- sesión de encargados ----------
const SEEN_EVERY_MS = 10 * 60 * 1000; // se apunta como mucho cada 10 minutos, no en cada petición
const markSeen = (userId) => db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), userId);
function currentUser(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.role, u.team_id, u.blocked, u.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now());
  if (!row || row.blocked) return null;
  if (!row.last_seen_at || Date.now() - Date.parse(row.last_seen_at) > SEEN_EVERY_MS) markSeen(row.id);
  return { id: row.id, email: row.email, name: row.name, role: row.role, team_id: row.team_id };
}
function requireUser(req) {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, 'Debes iniciar sesión');
  return u;
}
// Administrador global: para cualquier otra persona, sus rutas responden 404, como si no existieran.
const isAdmin = (u) => !!u && ADMIN_EMAILS.has(String(u.email).toLowerCase());
function requireAdmin(req) {
  const u = currentUser(req);
  if (!isAdmin(u)) throw new HttpError(404, 'Ruta no encontrada');
  return u;
}
const adminLog = (admin, action, detail) =>
  db.prepare('INSERT INTO admin_log (admin_email, action, detail) VALUES (?, ?, ?)').run(admin.email, action, detail);
// Añade una cookie sin borrar las que ya se van a enviar en la misma respuesta
function addCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(prev ? [].concat(prev) : []), cookie]);
}
function createSession(req, res, userId) {
  const token = newToken(32);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(sha256(token), userId, Date.now() + SESSION_DAYS * 864e5);
  markSeen(userId);
  addCookie(res, sessionCookie(req, token, SESSION_DAYS * 86400));
}
const hasPassword = (userId) => String(db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId)?.password_hash).startsWith('scrypt$');
// Confirma una acción delicada: con la contraseña o, si la cuenta no tiene (creada con Google), escribiendo ELIMINAR
function confirmIdentity(userId, body) {
  if (!hasPassword(userId)) {
    if (String(body.confirm || '').trim().toUpperCase() !== 'ELIMINAR') throw new HttpError(400, 'Escribe ELIMINAR para confirmar');
    return;
  }
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId);
  if (typeof body.password !== 'string' || !verifyPassword(body.password, row.password_hash)) {
    throw new HttpError(400, 'La contraseña no es correcta');
  }
}

const getTeam = (id) => { const t = db.prepare('SELECT id, name, deadline_dow, clock_enabled, created_at FROM teams WHERE id = ?').get(id); if (t) t.clock_enabled = !!t.clock_enabled; return t; };
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, blocked: !!u.blocked, created_at: u.created_at, last_seen_at: u.last_seen_at || null });
const activeManagers = (teamId) => db.prepare('SELECT COUNT(*) AS n FROM users WHERE team_id = ? AND blocked = 0').get(teamId).n;

// Todo lo de un equipo se busca siempre filtrando por team_id: un equipo nunca ve datos de otro.
function teamMember(teamId, id) {
  const m = db.prepare('SELECT * FROM members WHERE id = ? AND team_id = ?').get(id, teamId);
  if (!m) throw new HttpError(404, 'Empleado no encontrado');
  return m;
}
function teamShift(teamId, id) {
  const s = db.prepare('SELECT * FROM shifts WHERE id = ? AND team_id = ?').get(id, teamId);
  if (!s) throw new HttpError(404, 'Turno no encontrado');
  return s;
}
function getWeek(teamId, startISO) {
  return db.prepare('SELECT * FROM weeks WHERE team_id = ? AND start_date = ?').get(teamId, startISO) || null;
}
function ensureWeek(teamId, startISO) {
  if (!isMonday(startISO)) throw new HttpError(400, 'La semana debe empezar en lunes');
  db.prepare('INSERT OR IGNORE INTO weeks (team_id, start_date) VALUES (?, ?)').run(teamId, startISO);
  return getWeek(teamId, startISO);
}

const shiftOut = (s) => ({
  id: s.id, name: s.name, start_time: s.start_time, end_time: s.end_time, needed: s.needed,
  days: s.days.split(',').filter(Boolean).map(Number), color: s.color, sort: s.sort, active: !!s.active, hours: shiftHours(s),
});
const memberOut = (m) => ({
  id: m.id, name: m.name, phone: m.phone, position: m.position, max_hours: m.max_hours, token: m.token, active: !!m.active,
});
const teamShifts = (teamId, includeInactive = false) =>
  db.prepare(`SELECT * FROM shifts WHERE team_id = ? ${includeInactive ? '' : 'AND active = 1'} ORDER BY sort, start_time, id`).all(teamId);

function parseSlots(raw, validShiftIds) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const day = Number(k);
    if (!isDay(day) || !Array.isArray(v)) continue;
    const ids = [...new Set(v.map(Number).filter((id) => validShiftIds.has(id)))].sort((a, b) => a - b);
    if (ids.length) out[day] = ids;
  }
  return out;
}

function weekDetail(team, startISO) {
  const week = getWeek(team.id, startISO);
  const win = weekWindow(team, startISO, week);
  const endISO = addDaysISO(startISO, 6);
  const absences = db.prepare(`
    SELECT a.id, a.member_id, m.name, a.start_date, a.end_date, a.reason, a.status FROM absences a JOIN members m ON m.id = a.member_id
    WHERE a.team_id = ? AND a.status != 'rechazada' AND a.start_date <= ? AND a.end_date >= ? ORDER BY a.start_date, a.id`)
    .all(team.id, endISO, startISO);
  const base = {
    start_date: startISO, id: week ? week.id : null, open: week ? !!week.open : true,
    published_at: week ? week.published_at : null, ...win, absences,
  };
  if (!week) return { ...base, availability: [], assignments: [], notes: {}, changes: [] };
  const availability = db.prepare(`
    SELECT a.member_id, a.slots, a.notes, a.updated_at FROM availability a JOIN members m ON m.id = a.member_id
    WHERE a.week_id = ? ORDER BY m.name COLLATE NOCASE`).all(week.id)
    .map((a) => ({ ...a, slots: JSON.parse(a.slots) }));
  const assignments = db.prepare('SELECT day, shift_id, member_id FROM assignments WHERE week_id = ?').all(week.id);
  const notes = {};
  for (const n of db.prepare('SELECT day, note FROM day_notes WHERE week_id = ?').all(week.id)) notes[n.day] = n.note;
  // Cambios hechos después de publicar (para avisar a cada persona)
  const changes = week.published_at ? db.prepare(`
    SELECT c.member_id, c.date, c.action, c.at, s.name AS shift_name, s.start_time, s.end_time FROM changes c JOIN shifts s ON s.id = c.shift_id
    WHERE c.team_id = ? AND c.date >= ? AND c.date <= ? AND c.at >= ? ORDER BY c.at`).all(team.id, startISO, endISO, week.published_at) : [];
  return { ...base, availability, assignments, notes, changes };
}

function logChange(teamId, memberId, dateISO, shiftId, action) {
  db.prepare('INSERT INTO changes (team_id, member_id, date, shift_id, action, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(teamId, memberId, dateISO, shiftId, action, new Date().toISOString());
}

// ---------- fichajes ----------
const CLOCK_KINDS = ['entrada', 'pausa', 'vuelta', 'salida'];
const FORGOT_MS = 16 * 3600e3; // una jornada abierta más de 16 h se considera un olvido
// Estado actual de una persona a partir de su último fichaje válido
function clockState(memberId, now = Date.now()) {
  const last = db.prepare('SELECT kind, at FROM time_entries WHERE member_id = ? AND voided_at IS NULL ORDER BY at DESC, id DESC LIMIT 1').get(memberId);
  if (!last || last.kind === 'salida') return { state: 'fuera', forgot: false, since: last?.at || null };
  const forgot = now - Date.parse(last.at) > FORGOT_MS;
  if (forgot) return { state: 'fuera', forgot: true, since: last.at };
  return { state: last.kind === 'pausa' ? 'en_pausa' : 'trabajando', forgot: false, since: last.at };
}
const ALLOWED_NEXT = { fuera: ['entrada'], trabajando: ['pausa', 'salida'], en_pausa: ['vuelta', 'salida'] };

// Convierte los fichajes (de una persona, ordenados) en jornadas: entrada → salida, restando pausas
function sessionsOf(entries) {
  const out = [];
  let cur = null, pauseAt = null;
  const close = (endAt) => {
    if (pauseAt) { cur.pause_ms += Date.parse(endAt || pauseAt) - Date.parse(pauseAt); pauseAt = null; }
    cur.end = endAt;
    cur.worked_ms = endAt ? Math.max(0, Date.parse(endAt) - Date.parse(cur.start) - cur.pause_ms) : null;
    out.push(cur); cur = null;
  };
  for (const e of entries) {
    if (e.kind === 'entrada') {
      if (cur) close(null); // entrada sin salida anterior: jornada incompleta
      cur = { start: e.at, end: null, pause_ms: 0, worked_ms: null, corrected: e.source === 'encargado', entry_ids: [e.id] };
    } else if (!cur) continue;
    else {
      cur.entry_ids.push(e.id);
      if (e.source === 'encargado') cur.corrected = true;
      if (e.kind === 'pausa' && !pauseAt) pauseAt = e.at;
      else if (e.kind === 'vuelta' && pauseAt) { cur.pause_ms += Date.parse(e.at) - Date.parse(pauseAt); pauseAt = null; }
      else if (e.kind === 'salida') close(e.at);
    }
  }
  if (cur) { cur.open = true; out.push(cur); }
  return out;
}

// Horas planificadas por persona y día (de las asignaciones)
function plannedHours(teamId, fromISO, toISO) {
  const rows = db.prepare(`
    SELECT a.member_id, w.start_date, a.day, s.start_time, s.end_time FROM assignments a
    JOIN weeks w ON w.id = a.week_id JOIN shifts s ON s.id = a.shift_id
    WHERE w.team_id = ? AND w.start_date >= ? AND w.start_date <= ?`).all(teamId, addDaysISO(fromISO, -6), toISO);
  const map = new Map();
  for (const r of rows) {
    const date = addDaysISO(r.start_date, r.day);
    if (date < fromISO || date > toISO) continue;
    const k = r.member_id + '|' + date;
    map.set(k, (map.get(k) || 0) + shiftHours(r));
  }
  return map;
}

// Resumen por persona y día en un rango de fechas locales [from, to]
function clockSummary(teamId, fromISO, toISO, memberId = null) {
  const fromAt = parseLocal(fromISO).toISOString();
  const toAt = addDaysLocal(parseLocal(toISO), 1).toISOString();
  const entries = db.prepare(`
    SELECT id, member_id, kind, at, source, reason, created_by, voided_at, voided_by, voided_reason FROM time_entries
    WHERE team_id = ? AND at >= ? AND at < ? ${memberId ? 'AND member_id = ?' : ''} ORDER BY member_id, at, id`)
    .all(...[teamId, fromAt, toAt, ...(memberId ? [memberId] : [])]);
  const byMember = new Map();
  for (const e of entries) { if (!byMember.has(e.member_id)) byMember.set(e.member_id, []); byMember.get(e.member_id).push(e); }
  const planned = plannedHours(teamId, fromISO, toISO);
  const days = [];
  for (const [mid, list] of byMember) {
    for (const s of sessionsOf(list.filter((e) => !e.voided_at))) {
      days.push({ member_id: mid, date: localISO(new Date(s.start)), ...s });
    }
  }
  return { entries, sessions: days, planned: Object.fromEntries(planned) };
}

const hhmm = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const hoursFmt = (ms) => (ms / 3600e3).toFixed(2).replace('.', ',');
const csvCell = (v) => { const s = String(v ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n'; // BOM + ; para Excel en español

// ---------- cambios de turno ----------
function dateToWeekDay(dateISO) {
  const d = parseLocal(dateISO);
  return { start: localISO(mondayOfLocal(d)), day: (d.getDay() + 6) % 7 };
}
function swapOut(s) {
  return {
    id: s.id, date: addDaysISO(s.start_date, s.day), shift_id: s.shift_id, shift_name: s.shift_name, start_time: s.start_time, end_time: s.end_time,
    color: s.color, from_member: s.from_member, from_name: s.from_name, to_member: s.to_member, to_name: s.to_name || null,
    status: s.status, note: s.note, created_at: s.created_at, decided_at: s.decided_at,
  };
}
const SWAP_SELECT = `
  SELECT sw.*, w.start_date, s.name AS shift_name, s.start_time, s.end_time, s.color, mf.name AS from_name, mt.name AS to_name
  FROM swaps sw JOIN weeks w ON w.id = sw.week_id JOIN shifts s ON s.id = sw.shift_id
  JOIN members mf ON mf.id = sw.from_member LEFT JOIN members mt ON mt.id = sw.to_member`;

// ---------- rutas ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

route('GET', '/api/config', () => ({ signup_open: SIGNUP_OPEN, google: GOOGLE_ENABLED }));

// Alta de un equipo nuevo con su primer encargado (propietario)
route('POST', '/api/signup', async (req, res) => {
  if (!SIGNUP_OPEN) throw new HttpError(403, 'El registro de equipos nuevos está cerrado');
  rateLimit('signup:' + clientIp(req), 5, 60 * 60 * 1000);
  const body = await readObject(req);
  const teamName = cleanText(body.team_name, 80);
  const name = cleanText(body.name, 80);
  const email = cleanText(body.email, 200).toLowerCase();
  if (!teamName) throw new HttpError(400, 'Escribe el nombre de tu negocio o equipo');
  if (!name) throw new HttpError(400, 'Escribe tu nombre');
  if (!isEmail(email)) throw new HttpError(400, 'Correo no válido');
  if (!validPassword(body.password)) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  if (body.accept !== true) throw new HttpError(400, 'Debes aceptar la política de privacidad');
  const userId = createTeamWithOwner(teamName, name, email, hashPassword(body.password), null);
  createSession(req, res, userId);
  return { ok: true };
});

// Crea un equipo con su propietario. Devuelve el id del usuario.
function createTeamWithOwner(teamName, name, email, passwordHash, googleSub) {
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Ya existe una cuenta con ese correo');
  db.exec('BEGIN');
  try {
    const teamId = Number(db.prepare('INSERT INTO teams (name, clock_enabled) VALUES (?, 0)').run(teamName).lastInsertRowid);
    const userId = Number(db.prepare("INSERT INTO users (team_id, email, name, password_hash, role, google_sub) VALUES (?, ?, ?, ?, 'owner', ?)")
      .run(teamId, email, name, passwordHash, googleSub).lastInsertRowid);
    // Turnos de ejemplo para empezar (se pueden cambiar o borrar)
    const ins = db.prepare('INSERT INTO shifts (team_id, name, start_time, end_time, needed, days, color, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    ins.run(teamId, 'Mañana', '09:00', '15:00', 2, '0,1,2,3,4,5', '#0f766e', 1);
    ins.run(teamId, 'Tarde', '15:00', '21:00', 2, '0,1,2,3,4,5', '#c2410c', 2);
    db.exec('COMMIT');
    return userId;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---------- iniciar sesión con Google (OAuth 2.0 con PKCE) ----------
const GOOGLE_COOKIE = 'turnea_g';      // une el viaje a Google con este navegador
const GOOGLE_SIGNUP_COOKIE = 'turnea_gs'; // registro a medias: falta el nombre del equipo
const googleLogins = new Map();  // state -> { verifier, nonce, redirectUri, exp }
const googleSignups = new Map(); // token -> { sub, email, name, exp }
const shortCookie = (req, name, value, maxAge) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`;
setInterval(() => {
  const now = Date.now();
  for (const m of [googleLogins, googleSignups]) for (const [k, v] of m) if (v.exp < now) m.delete(k);
}, 10 * 60 * 1000).unref();

function googleRedirectUri(req) {
  const base = PUBLIC_URL || `${isSecure(req) ? 'https' : 'http'}://${req.headers.host}`;
  return base + '/api/auth/google/callback';
}
const redirectTo = (location) => ({ __redirect: location });
const googleFail = (msg) => redirectTo('/?google_error=' + encodeURIComponent(msg));

route('GET', '/api/auth/google/start', (req, res) => {
  if (!GOOGLE_ENABLED) throw new HttpError(404, 'Ruta no encontrada');
  rateLimit('gstart:' + clientIp(req), 30, 15 * 60 * 1000);
  const state = newToken(24), verifier = newToken(48), nonce = newToken(18);
  const redirectUri = googleRedirectUri(req);
  googleLogins.set(state, { verifier, nonce, redirectUri, exp: Date.now() + 10 * 60 * 1000 });
  addCookie(res, shortCookie(req, GOOGLE_COOKIE, state, 600));
  const q = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', prompt: 'select_account',
  });
  return redirectTo(`${GOOGLE_AUTH_URL}?${q}`);
});

route('GET', '/api/auth/google/callback', async (req, res) => {
  if (!GOOGLE_ENABLED) throw new HttpError(404, 'Ruta no encontrada');
  rateLimit('gcb:' + clientIp(req), 30, 15 * 60 * 1000);
  const url = new URL(req.url, 'http://x');
  const state = url.searchParams.get('state') || '';
  const pending = googleLogins.get(state);
  googleLogins.delete(state); // un solo uso
  addCookie(res, shortCookie(req, GOOGLE_COOKIE, '', 0));
  if (url.searchParams.get('error')) return redirectTo('/'); // la persona canceló en Google
  if (!pending || pending.exp < Date.now() || parseCookies(req)[GOOGLE_COOKIE] !== state) {
    return googleFail('El inicio de sesión con Google ha caducado. Inténtalo de nuevo.');
  }
  // Canjear el código por los datos de la cuenta, directamente con Google (servidor a servidor)
  let claims;
  try {
    const r = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: url.searchParams.get('code') || '', client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: pending.redirectUri, grant_type: 'authorization_code', code_verifier: pending.verifier,
      }),
    });
    const tokens = await r.json();
    if (!r.ok || typeof tokens.id_token !== 'string') throw new Error('token');
    // El id_token llega de Google por HTTPS a cambio de nuestro secreto: basta con comprobar su contenido
    claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1] || '', 'base64url').toString('utf8'));
  } catch {
    return googleFail('No se pudo conectar con Google. Inténtalo de nuevo.');
  }
  const validIssuer = ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss);
  if (!validIssuer || claims.aud !== GOOGLE_CLIENT_ID || !(claims.exp * 1000 > Date.now()) || claims.nonce !== pending.nonce
    || typeof claims.sub !== 'string' || !claims.sub) {
    return googleFail('No se pudo verificar tu cuenta de Google.');
  }
  const email = cleanText(claims.email, 200).toLowerCase();
  if (claims.email_verified !== true || !isEmail(email)) return googleFail('Tu cuenta de Google no tiene un correo verificado.');

  let user = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(claims.sub)
    || db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (user) {
    if (user.google_sub && user.google_sub !== claims.sub) return googleFail('Esta cuenta está vinculada a otra cuenta de Google.');
    if (user.blocked) return googleFail('Esta cuenta está bloqueada.');
    if (!user.google_sub) db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(claims.sub, user.id); // vincular
    createSession(req, res, user.id);
    return redirectTo('/');
  }
  // Cuenta nueva: falta el nombre del negocio y aceptar la privacidad
  if (!SIGNUP_OPEN) return googleFail('No hay ninguna cuenta con ese correo y el registro de equipos nuevos está cerrado.');
  const token = newToken(24);
  googleSignups.set(token, { sub: claims.sub, email, name: cleanText(claims.name, 80), exp: Date.now() + 15 * 60 * 1000 });
  addCookie(res, shortCookie(req, GOOGLE_SIGNUP_COOKIE, token, 900));
  return redirectTo('/?google_signup=1');
});

function googleSignupPending(req) {
  const token = parseCookies(req)[GOOGLE_SIGNUP_COOKIE];
  const p = token && googleSignups.get(token);
  if (!p || p.exp < Date.now()) throw new HttpError(404, 'El registro con Google ha caducado. Vuelve a empezar.');
  return { token, ...p };
}
route('GET', '/api/auth/google/pending', (req) => {
  const p = googleSignupPending(req);
  return { email: p.email, name: p.name };
});
route('POST', '/api/auth/google/signup', async (req, res) => {
  if (!SIGNUP_OPEN) throw new HttpError(403, 'El registro de equipos nuevos está cerrado');
  const p = googleSignupPending(req);
  const body = await readObject(req);
  const teamName = cleanText(body.team_name, 80);
  const name = cleanText(body.name, 80) || p.name;
  if (!teamName) throw new HttpError(400, 'Escribe el nombre de tu negocio o equipo');
  if (!name) throw new HttpError(400, 'Escribe tu nombre');
  if (body.accept !== true) throw new HttpError(400, 'Debes aceptar la política de privacidad');
  if (db.prepare('SELECT 1 FROM users WHERE google_sub = ?').get(p.sub)) throw new HttpError(409, 'Ya existe una cuenta con esa cuenta de Google');
  const userId = createTeamWithOwner(teamName, name, p.email, NO_PASSWORD, p.sub);
  googleSignups.delete(p.token);
  addCookie(res, shortCookie(req, GOOGLE_SIGNUP_COOKIE, '', 0));
  createSession(req, res, userId);
  return { ok: true };
});

route('POST', '/api/login', async (req, res) => {
  rateLimit('login:' + clientIp(req), 10, 15 * 60 * 1000);
  const body = await readObject(req);
  const email = cleanText(body.email, 200).toLowerCase();
  rateLimit('login-email:' + email, 20, 60 * 60 * 1000);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const password = typeof body.password === 'string' ? body.password : '';
  const valid = verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !valid || user.blocked) throw new HttpError(401, 'Correo o contraseña incorrectos');
  createSession(req, res, user.id);
  return { ok: true };
});

route('POST', '/api/logout', (req, res) => {
  const token = parseCookies(req)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  return { ok: true };
});

route('GET', '/api/me', (req) => {
  const me = requireUser(req);
  const pending = db.prepare("SELECT COUNT(*) AS n FROM absences WHERE team_id = ? AND status = 'pendiente' AND end_date >= ?")
    .get(me.team_id, localISO(new Date())).n;
  const swaps = db.prepare("SELECT COUNT(*) AS n FROM swaps WHERE team_id = ? AND status = 'pendiente'").get(me.team_id).n;
  return { user: me, team: getTeam(me.team_id), pending_absences: pending, pending_swaps: swaps, public_url: PUBLIC_URL || null, is_admin: isAdmin(me),
    has_password: hasPassword(me.id), google_linked: !!db.prepare('SELECT google_sub FROM users WHERE id = ?').get(me.id).google_sub };
});

route('POST', '/api/me/password', async (req) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(me.id);
  // Las cuentas creadas con Google no tienen contraseña actual: pueden crear una directamente
  if (hasPassword(me.id) && (typeof body.current !== 'string' || !verifyPassword(body.current, row.password_hash))) {
    throw new HttpError(400, 'La contraseña actual no es correcta');
  }
  if (!validPassword(body.password)) throw new HttpError(400, 'La nueva contraseña debe tener al menos 8 caracteres');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(body.password), me.id);
  const token = parseCookies(req)[COOKIE];
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(me.id, sha256(token));
  return { ok: true };
});

// Eliminar mi cuenta. Si soy el propietario, se borra el equipo entero con todos sus datos.
// (Las tiendas de apps exigen que se pueda borrar la cuenta desde la propia app.)
route('DELETE', '/api/me', async (req, res) => {
  const me = requireUser(req);
  const body = await readObject(req);
  confirmIdentity(me.id, body);
  if (me.role === 'owner') db.prepare('DELETE FROM teams WHERE id = ?').run(me.team_id);
  else db.prepare('DELETE FROM users WHERE id = ?').run(me.id);
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  return { ok: true, team_deleted: me.role === 'owner' };
});

// Ajustes del equipo
route('PATCH', '/api/team', async (req) => {
  const me = requireUser(req);
  const body = await readObject(req);
  if (body.name !== undefined) {
    const name = cleanText(body.name, 80);
    if (!name) throw new HttpError(400, 'Escribe el nombre del equipo');
    db.prepare('UPDATE teams SET name = ? WHERE id = ?').run(name, me.team_id);
  }
  if (typeof body.clock_enabled === 'boolean') db.prepare('UPDATE teams SET clock_enabled = ? WHERE id = ?').run(body.clock_enabled ? 1 : 0, me.team_id);
  if (body.deadline_dow !== undefined) {
    const d = Number(body.deadline_dow);
    if (!isDay(d)) throw new HttpError(400, 'Día no válido');
    db.prepare('UPDATE teams SET deadline_dow = ? WHERE id = ?').run(d, me.team_id);
  }
  return { ok: true, team: getTeam(me.team_id) };
});

// Encargados del equipo
route('GET', '/api/users', (req) => {
  const me = requireUser(req);
  return { users: db.prepare('SELECT * FROM users WHERE team_id = ? ORDER BY created_at, id').all(me.team_id).map(publicUser) };
});

route('POST', '/api/users', async (req) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const email = cleanText(body.email, 200).toLowerCase();
  const name = cleanText(body.name, 80);
  if (!name) throw new HttpError(400, 'Escribe el nombre');
  if (!isEmail(email)) throw new HttpError(400, 'Correo no válido');
  if (!validPassword(body.password)) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Ya existe una cuenta con ese correo');
  db.prepare('INSERT INTO users (team_id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(me.team_id, email, name, hashPassword(body.password));
  return { ok: true };
});

function teamUser(me, id) {
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND team_id = ?').get(id, me.team_id);
  if (!user) throw new HttpError(404, 'Encargado no encontrado');
  return user;
}

route('PATCH', '/api/users/:id', async (req, _res, p) => {
  const me = requireUser(req);
  const id = toId(p.id);
  const user = teamUser(me, id);
  const body = await readObject(req);
  if (typeof body.blocked === 'boolean') {
    if (id === me.id) throw new HttpError(400, 'No puedes bloquearte a ti mismo');
    if (user.role === 'owner') throw new HttpError(400, 'No se puede bloquear al propietario del equipo');
    db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(body.blocked ? 1 : 0, id);
    if (body.blocked) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  if (body.password !== undefined) {
    if (user.role === 'owner' && id !== me.id) throw new HttpError(400, 'Solo el propietario puede cambiar su contraseña');
    if (!validPassword(body.password)) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(body.password), id);
    if (id !== me.id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  return { ok: true };
});

route('DELETE', '/api/users/:id', (req, _res, p) => {
  const me = requireUser(req);
  const id = toId(p.id);
  if (id === me.id) throw new HttpError(400, 'Para borrar tu cuenta usa «Eliminar mi cuenta»');
  const user = teamUser(me, id);
  if (user.role === 'owner') throw new HttpError(400, 'No se puede eliminar al propietario del equipo');
  if (!user.blocked && activeManagers(me.team_id) <= 1) throw new HttpError(400, 'Debe quedar al menos un encargado activo');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return { ok: true };
});

// ---------- administración global ----------
// Solo datos de cuentas y recuentos: el administrador NO ve cuadrantes, ausencias, fichajes ni datos de empleados.
route('GET', '/api/admin/overview', (req) => {
  const admin = requireAdmin(req);
  const teams = db.prepare(`
    SELECT t.id, t.name, t.created_at, t.clock_enabled,
      (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id) AS managers,
      (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id AND u.blocked = 1) AS blocked_managers,
      (SELECT COUNT(*) FROM members m WHERE m.team_id = t.id AND m.active = 1) AS members,
      (SELECT u.email FROM users u WHERE u.team_id = t.id AND u.role = 'owner' LIMIT 1) AS owner_email,
      (SELECT u.name FROM users u WHERE u.team_id = t.id AND u.role = 'owner' LIMIT 1) AS owner_name,
      (SELECT MAX(u.last_seen_at) FROM users u WHERE u.team_id = t.id) AS last_seen_at
    FROM teams t ORDER BY t.created_at DESC, t.id DESC`).all()
    .map((t) => ({ ...t, clock_enabled: !!t.clock_enabled }));
  const totals = {
    teams: teams.length,
    managers: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
    members: db.prepare('SELECT COUNT(*) AS n FROM members WHERE active = 1').get().n,
    teams_last_30_days: db.prepare("SELECT COUNT(*) AS n FROM teams WHERE created_at >= datetime('now', '-30 days')").get().n,
    active_last_7_days: db.prepare('SELECT COUNT(DISTINCT team_id) AS n FROM users WHERE last_seen_at >= ?')
      .get(new Date(Date.now() - 7 * 864e5).toISOString()).n,
  };
  const log = db.prepare('SELECT admin_email, action, detail, at FROM admin_log ORDER BY id DESC LIMIT 50').all();
  return { totals, teams, log, signup_open: SIGNUP_OPEN, my_team_id: admin.team_id, my_has_password: hasPassword(admin.id) };
});

route('GET', '/api/admin/teams/:id/users', (req, _res, p) => {
  requireAdmin(req);
  const id = toId(p.id);
  if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(id)) throw new HttpError(404, 'Equipo no encontrado');
  return { users: db.prepare('SELECT * FROM users WHERE team_id = ? ORDER BY created_at, id').all(id).map((u) => ({ ...publicUser(u), is_admin: isAdmin(u) })) };
});

route('PATCH', '/api/admin/users/:id', async (req, _res, p) => {
  const admin = requireAdmin(req);
  const id = toId(p.id);
  const user = db.prepare('SELECT u.*, t.name AS team_name FROM users u JOIN teams t ON t.id = u.team_id WHERE u.id = ?').get(id);
  if (!user) throw new HttpError(404, 'Usuario no encontrado');
  const body = await readObject(req);
  if (typeof body.blocked !== 'boolean') throw new HttpError(400, 'Petición no válida');
  if (isAdmin(user)) throw new HttpError(400, 'No se puede bloquear a un administrador');
  db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(body.blocked ? 1 : 0, id);
  if (body.blocked) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  adminLog(admin, body.blocked ? 'bloquear' : 'desbloquear', `${user.email} (equipo «${user.team_name}», #${user.team_id})`);
  return { ok: true };
});

// Borrar un equipo entero: pide la contraseña del administrador
route('DELETE', '/api/admin/teams/:id', async (req, _res, p) => {
  const admin = requireAdmin(req);
  rateLimit('admin-del:' + admin.id, 10, 15 * 60 * 1000);
  const id = toId(p.id);
  const body = await readObject(req);
  confirmIdentity(admin.id, body);
  const team = db.prepare('SELECT id, name FROM teams WHERE id = ?').get(id);
  if (!team) throw new HttpError(404, 'Equipo no encontrado');
  if (team.id === admin.team_id) throw new HttpError(400, 'Es tu propio equipo: bórralo desde Ajustes → Eliminar mi cuenta');
  const owner = db.prepare("SELECT email FROM users WHERE team_id = ? AND role = 'owner'").get(id);
  db.prepare('DELETE FROM teams WHERE id = ?').run(id);
  adminLog(admin, 'eliminar equipo', `«${team.name}» (#${team.id}${owner ? ', propietario ' + owner.email : ''})`);
  return { ok: true };
});

// Empleados
function readMember(body) {
  const name = cleanText(body.name, 60);
  if (!name) throw new HttpError(400, 'Escribe el nombre');
  const phone = cleanText(body.phone, 30).replace(/[^\d+]/g, '');
  const position = cleanText(body.position, 60);
  let max = body.max_hours;
  if (max === '' || max === null || max === undefined) max = null;
  else {
    max = Number(max);
    if (!Number.isFinite(max) || max <= 0 || max > 168) throw new HttpError(400, 'Las horas máximas deben estar entre 1 y 168');
  }
  return { name, phone, position, max_hours: max };
}

route('GET', '/api/members', (req) => {
  const me = requireUser(req);
  return { members: db.prepare('SELECT * FROM members WHERE team_id = ? ORDER BY active DESC, name COLLATE NOCASE').all(me.team_id).map(memberOut) };
});

route('POST', '/api/members', async (req) => {
  const me = requireUser(req);
  const m = readMember(await readObject(req));
  const count = db.prepare('SELECT COUNT(*) AS n FROM members WHERE team_id = ?').get(me.team_id).n;
  if (count >= 500) throw new HttpError(400, 'Has llegado al máximo de empleados');
  const r = db.prepare('INSERT INTO members (team_id, name, phone, position, max_hours, token) VALUES (?, ?, ?, ?, ?, ?)')
    .run(me.team_id, m.name, m.phone, m.position, m.max_hours, newToken());
  return { ok: true, member: memberOut(teamMember(me.team_id, Number(r.lastInsertRowid))) };
});

route('PATCH', '/api/members/:id', async (req, _res, p) => {
  const me = requireUser(req);
  const cur = teamMember(me.team_id, toId(p.id));
  const body = await readObject(req);
  if (body.name !== undefined) {
    const m = readMember({ ...memberOut(cur), ...body });
    db.prepare('UPDATE members SET name = ?, phone = ?, position = ?, max_hours = ? WHERE id = ?').run(m.name, m.phone, m.position, m.max_hours, cur.id);
  }
  if (typeof body.active === 'boolean') db.prepare('UPDATE members SET active = ? WHERE id = ?').run(body.active ? 1 : 0, cur.id);
  if (body.new_link === true) db.prepare('UPDATE members SET token = ? WHERE id = ?').run(newToken(), cur.id);
  return { ok: true, member: memberOut(teamMember(me.team_id, cur.id)) };
});

route('DELETE', '/api/members/:id', (req, _res, p) => {
  const me = requireUser(req);
  const m = teamMember(me.team_id, toId(p.id));
  db.prepare('DELETE FROM members WHERE id = ?').run(m.id);
  return { ok: true };
});

// Turnos (plantillas: Mañana 9–15, Tarde 15–21…)
function readShift(body) {
  const name = cleanText(body.name, 40);
  if (!name) throw new HttpError(400, 'Escribe el nombre del turno');
  if (!isTime(body.start_time) || !isTime(body.end_time)) throw new HttpError(400, 'Indica la hora de inicio y de fin (HH:MM)');
  if (body.start_time === body.end_time) throw new HttpError(400, 'La hora de inicio y de fin no pueden ser iguales');
  const needed = Number(body.needed);
  if (!Number.isInteger(needed) || needed < 1 || needed > 50) throw new HttpError(400, 'Las personas necesarias deben estar entre 1 y 50');
  const days = Array.isArray(body.days) ? [...new Set(body.days.map(Number).filter(isDay))].sort() : [];
  if (!days.length) throw new HttpError(400, 'Elige al menos un día para este turno');
  const color = isColor(body.color) ? body.color : '#0f766e';
  return { name, start_time: body.start_time, end_time: body.end_time, needed, days: days.join(','), color };
}

route('GET', '/api/shifts', (req) => {
  const me = requireUser(req);
  return { shifts: teamShifts(me.team_id).map(shiftOut) };
});

route('POST', '/api/shifts', async (req) => {
  const me = requireUser(req);
  const s = readShift(await readObject(req));
  if (teamShifts(me.team_id).length >= 20) throw new HttpError(400, 'Puedes tener como máximo 20 turnos');
  const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM shifts WHERE team_id = ?').get(me.team_id).n;
  db.prepare('INSERT INTO shifts (team_id, name, start_time, end_time, needed, days, color, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(me.team_id, s.name, s.start_time, s.end_time, s.needed, s.days, s.color, sort);
  return { ok: true };
});

route('PATCH', '/api/shifts/:id', async (req, _res, p) => {
  const me = requireUser(req);
  const cur = teamShift(me.team_id, toId(p.id));
  const s = readShift({ ...shiftOut(cur), ...(await readObject(req)) });
  db.prepare('UPDATE shifts SET name = ?, start_time = ?, end_time = ?, needed = ?, days = ?, color = ? WHERE id = ?')
    .run(s.name, s.start_time, s.end_time, s.needed, s.days, s.color, cur.id);
  return { ok: true };
});

// Si el turno ya se usó en alguna semana, se archiva (para no borrar el historial); si no, se borra.
route('DELETE', '/api/shifts/:id', (req, _res, p) => {
  const me = requireUser(req);
  const s = teamShift(me.team_id, toId(p.id));
  const used = db.prepare('SELECT 1 FROM assignments WHERE shift_id = ? LIMIT 1').get(s.id);
  if (used) db.prepare('UPDATE shifts SET active = 0 WHERE id = ?').run(s.id);
  else db.prepare('DELETE FROM shifts WHERE id = ?').run(s.id);
  return { ok: true, archived: !!used };
});

// Semanas
function weekParam(p) {
  if (!isMonday(p.start)) throw new HttpError(400, 'La semana debe empezar en lunes');
  return p.start;
}

route('GET', '/api/weeks/:start', (req, _res, p) => {
  const me = requireUser(req);
  const start = weekParam(p);
  const team = getTeam(me.team_id);
  const detail = weekDetail(team, start);
  // Turnos y empleados: los activos + los archivados que aparezcan en esta semana
  const usedShifts = new Set(detail.assignments.map((a) => a.shift_id));
  const usedMembers = new Set([...detail.assignments.map((a) => a.member_id), ...detail.availability.map((a) => a.member_id)]);
  const shifts = teamShifts(me.team_id, true).filter((s) => s.active || usedShifts.has(s.id)).map(shiftOut);
  const members = db.prepare('SELECT * FROM members WHERE team_id = ? ORDER BY name COLLATE NOCASE').all(me.team_id)
    .filter((m) => m.active || usedMembers.has(m.id)).map(memberOut);
  return { week: detail, shifts, members, team };
});

route('PATCH', '/api/weeks/:start', async (req, _res, p) => {
  const me = requireUser(req);
  const week = ensureWeek(me.team_id, weekParam(p));
  const body = await readObject(req);
  if (typeof body.open === 'boolean') db.prepare('UPDATE weeks SET open = ? WHERE id = ?').run(body.open ? 1 : 0, week.id);
  if (typeof body.published === 'boolean') {
    db.prepare('UPDATE weeks SET published_at = ? WHERE id = ?').run(body.published ? new Date().toISOString() : null, week.id);
  }
  return { ok: true };
});

route('PUT', '/api/weeks/:start/assign', async (req, _res, p) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const day = Number(body.day);
  if (!isDay(day)) throw new HttpError(400, 'Día no válido');
  const shift = teamShift(me.team_id, toId(body.shift_id));
  const member = teamMember(me.team_id, toId(body.member_id));
  const week = ensureWeek(me.team_id, weekParam(p));
  let r;
  if (body.assigned) {
    r = db.prepare('INSERT OR IGNORE INTO assignments (week_id, day, shift_id, member_id) VALUES (?, ?, ?, ?)').run(week.id, day, shift.id, member.id);
  } else {
    r = db.prepare('DELETE FROM assignments WHERE week_id = ? AND day = ? AND shift_id = ? AND member_id = ?').run(week.id, day, shift.id, member.id);
  }
  // Si la semana ya está publicada, se anota el cambio para avisar a esa persona
  if (r.changes && week.published_at) logChange(me.team_id, member.id, addDaysISO(week.start_date, day), shift.id, body.assigned ? 'añadido' : 'quitado');
  return { ok: true };
});

route('PUT', '/api/weeks/:start/notes/:day', async (req, _res, p) => {
  const me = requireUser(req);
  const day = Number(p.day);
  if (!isDay(day)) throw new HttpError(400, 'Día no válido');
  const week = ensureWeek(me.team_id, weekParam(p));
  const note = cleanText((await readObject(req)).note, 80);
  if (note) db.prepare('INSERT INTO day_notes (week_id, day, note) VALUES (?, ?, ?) ON CONFLICT (week_id, day) DO UPDATE SET note = excluded.note').run(week.id, day, note);
  else db.prepare('DELETE FROM day_notes WHERE week_id = ? AND day = ?').run(week.id, day);
  return { ok: true, note };
});

// Copia las asignaciones de la semana anterior (sustituye las de esta semana).
// Se salta a quien tenga una ausencia aprobada ese día y los turnos/empleados desactivados.
route('POST', '/api/weeks/:start/copy-previous', (req, _res, p) => {
  const me = requireUser(req);
  const start = weekParam(p);
  const prev = getWeek(me.team_id, addDaysISO(start, -7));
  if (!prev) throw new HttpError(404, 'La semana anterior no tiene nada que copiar');
  const rows = db.prepare(`
    SELECT a.day, a.shift_id, a.member_id FROM assignments a
    JOIN shifts s ON s.id = a.shift_id AND s.active = 1
    JOIN members m ON m.id = a.member_id AND m.active = 1
    WHERE a.week_id = ?`).all(prev.id);
  if (!rows.length) throw new HttpError(404, 'La semana anterior no tiene nada que copiar');
  const week = ensureWeek(me.team_id, start);
  const absent = db.prepare("SELECT 1 FROM absences WHERE member_id = ? AND status = 'aprobada' AND start_date <= ? AND end_date >= ? LIMIT 1");
  let copied = 0, skipped = 0;
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM assignments WHERE week_id = ?').run(week.id);
    const ins = db.prepare('INSERT OR IGNORE INTO assignments (week_id, day, shift_id, member_id) VALUES (?, ?, ?, ?)');
    for (const r of rows) {
      const date = addDaysISO(start, r.day);
      if (absent.get(r.member_id, date, date)) { skipped++; continue; }
      ins.run(week.id, r.day, r.shift_id, r.member_id); copied++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { ok: true, copied, skipped };
});

route('DELETE', '/api/weeks/:start/availability/:member', (req, _res, p) => {
  const me = requireUser(req);
  const week = getWeek(me.team_id, weekParam(p));
  if (week) db.prepare('DELETE FROM availability WHERE week_id = ? AND member_id = ?').run(week.id, toId(p.member));
  return { ok: true };
});

// Ausencias / vacaciones
function readAbsenceDates(body, { future }) {
  const start = String(body.start_date || '');
  const end = String(body.end_date || '');
  if (!isValidDate(start) || !isValidDate(end)) throw new HttpError(400, 'Indica las fechas de inicio y fin');
  if (end < start) throw new HttpError(400, 'La fecha de fin no puede ser anterior a la de inicio');
  if (daysBetween(start, end) > 366) throw new HttpError(400, 'La ausencia no puede durar más de un año');
  const today = localISO(new Date());
  if (future && end < today) throw new HttpError(400, 'Esas fechas ya han pasado');
  if (daysBetween(today, start) > 730) throw new HttpError(400, 'La fecha de inicio está demasiado lejos');
  return { start, end, reason: cleanText(body.reason, 300) };
}

route('GET', '/api/absences', (req) => {
  const me = requireUser(req);
  const since = localISO(addDaysLocal(new Date(), -30));
  return {
    absences: db.prepare(`
      SELECT a.id, a.member_id, m.name, a.start_date, a.end_date, a.reason, a.status, a.source, a.created_at, a.decided_at
      FROM absences a JOIN members m ON m.id = a.member_id
      WHERE a.team_id = ? AND a.end_date >= ?
      ORDER BY CASE a.status WHEN 'pendiente' THEN 0 ELSE 1 END, a.start_date, a.id`).all(me.team_id, since),
  };
});

route('POST', '/api/absences', async (req) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const member = teamMember(me.team_id, toId(body.member_id));
  const a = readAbsenceDates(body, { future: false });
  db.prepare("INSERT INTO absences (team_id, member_id, start_date, end_date, reason, status, source, decided_at) VALUES (?, ?, ?, ?, ?, 'aprobada', 'encargado', datetime('now'))")
    .run(me.team_id, member.id, a.start, a.end, a.reason);
  return { ok: true };
});

route('PATCH', '/api/absences/:id', async (req, _res, p) => {
  const me = requireUser(req);
  const body = await readObject(req);
  if (!['aprobada', 'rechazada', 'pendiente'].includes(body.status)) throw new HttpError(400, 'Estado no válido');
  const r = db.prepare("UPDATE absences SET status = ?, decided_at = datetime('now') WHERE id = ? AND team_id = ?").run(body.status, toId(p.id), me.team_id);
  if (!r.changes) throw new HttpError(404, 'Ausencia no encontrada');
  return { ok: true };
});

route('DELETE', '/api/absences/:id', (req, _res, p) => {
  const me = requireUser(req);
  db.prepare('DELETE FROM absences WHERE id = ? AND team_id = ?').run(toId(p.id), me.team_id);
  return { ok: true };
});

// ---------- fichajes (encargado) ----------
function rangeParams(req) {
  const { searchParams } = new URL(req.url, 'http://x');
  const thisMonday = localISO(mondayOfLocal(new Date()));
  const from = isValidDate(searchParams.get('desde')) ? searchParams.get('desde') : thisMonday;
  const to = isValidDate(searchParams.get('hasta')) ? searchParams.get('hasta') : addDaysISO(from, 6);
  if (to < from) throw new HttpError(400, 'La fecha final no puede ser anterior a la inicial');
  if (daysBetween(from, to) > 92) throw new HttpError(400, 'Elige como máximo tres meses');
  return { from, to, tipo: searchParams.get('tipo') || '' };
}

route('GET', '/api/clock', (req) => {
  const me = requireUser(req);
  const { from, to } = rangeParams(req);
  const sum = clockSummary(me.team_id, from, to);
  const members = db.prepare('SELECT id, name, active FROM members WHERE team_id = ? ORDER BY name COLLATE NOCASE').all(me.team_id);
  const now = {};
  for (const m of members.filter((x) => x.active)) now[m.id] = clockState(m.id);
  return { from, to, ...sum, members, now };
});

// Corrección del encargado: añade un fichaje con motivo (queda marcado como corregido)
route('POST', '/api/clock', async (req) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const member = teamMember(me.team_id, toId(body.member_id));
  if (!CLOCK_KINDS.includes(body.kind)) throw new HttpError(400, 'Tipo de fichaje no válido');
  const at = typeof body.at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.at) ? new Date(body.at) : null; // hora local del servidor
  if (!at || Number.isNaN(at.getTime())) throw new HttpError(400, 'Indica la fecha y la hora');
  if (at.getTime() > Date.now() + 60e3) throw new HttpError(400, 'No se pueden registrar fichajes en el futuro');
  const reason = cleanText(body.reason, 200);
  if (!reason) throw new HttpError(400, 'Indica el motivo de la corrección');
  db.prepare("INSERT INTO time_entries (team_id, member_id, kind, at, source, reason, created_by, created_at) VALUES (?, ?, ?, ?, 'encargado', ?, ?, ?)")
    .run(me.team_id, member.id, body.kind, at.toISOString(), reason, me.name, new Date().toISOString());
  return { ok: true };
});

// Anular un fichaje (no se borra: queda en el registro con quién, cuándo y por qué)
route('PATCH', '/api/clock/:id', async (req, _res, p) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const reason = cleanText(body.reason, 200);
  if (body.void !== true) throw new HttpError(400, 'Petición no válida');
  if (!reason) throw new HttpError(400, 'Indica el motivo');
  const r = db.prepare('UPDATE time_entries SET voided_at = ?, voided_by = ?, voided_reason = ? WHERE id = ? AND team_id = ? AND voided_at IS NULL')
    .run(new Date().toISOString(), me.name, reason, toId(p.id), me.team_id);
  if (!r.changes) throw new HttpError(404, 'Fichaje no encontrado o ya anulado');
  return { ok: true };
});

// Exportación para la gestoría (CSV que abre Excel). tipo=registro → todos los fichajes, incluidos los anulados
route('GET', '/api/clock/export', (req) => {
  const me = requireUser(req);
  const { from, to, tipo } = rangeParams(req);
  const team = getTeam(me.team_id);
  const names = new Map(db.prepare('SELECT id, name FROM members WHERE team_id = ?').all(me.team_id).map((m) => [m.id, m.name]));
  const sum = clockSummary(me.team_id, from, to);
  let rows;
  if (tipo === 'registro') {
    const KIND = { entrada: 'Entrada', pausa: 'Inicio de pausa', vuelta: 'Fin de pausa', salida: 'Salida' };
    rows = [['Persona', 'Fecha', 'Hora', 'Tipo', 'Origen', 'Registrado por', 'Motivo', 'Anulado', 'Anulado por', 'Motivo de anulación']];
    for (const e of sum.entries) {
      rows.push([names.get(e.member_id), localISO(new Date(e.at)), hhmm(e.at), KIND[e.kind], e.source === 'encargado' ? 'Corrección' : 'Empleado',
        e.created_by || 'Empleado', e.reason, e.voided_at ? `${localISO(new Date(e.voided_at))} ${hhmm(e.voided_at)}` : '', e.voided_by || '', e.voided_reason || '']);
    }
  } else {
    rows = [['Persona', 'Fecha', 'Entrada', 'Salida', 'Pausas (min)', 'Horas trabajadas', 'Horas planificadas', 'Diferencia', 'Incidencias']];
    const seen = new Set();
    const sorted = [...sum.sessions].sort((a, b) => (names.get(a.member_id) || '').localeCompare(names.get(b.member_id) || '') || a.start.localeCompare(b.start));
    for (const s of sorted) {
      const key = s.member_id + '|' + s.date;
      const plan = seen.has(key) ? 0 : (sum.planned[key] || 0); // lo planificado se cuenta una vez por día
      seen.add(key);
      const worked = s.worked_ms ?? 0;
      const inProgress = !s.end && Date.now() - Date.parse(s.start) < FORGOT_MS;
      const notes = [s.end ? '' : inProgress ? 'En curso' : 'Sin salida', s.corrected ? 'Corregido por encargado' : ''].filter(Boolean).join(', ');
      rows.push([names.get(s.member_id), s.date, hhmm(s.start), s.end ? hhmm(s.end) : '', Math.round(s.pause_ms / 60000),
        s.end ? hoursFmt(worked) : '', hoursFmt(plan * 3600e3), s.end ? hoursFmt(worked - plan * 3600e3) : '', notes]);
    }
    // Días planificados en los que no hubo fichaje
    for (const [key, h] of Object.entries(sum.planned)) {
      if (seen.has(key)) continue;
      const [mid, date] = key.split('|');
      if (date > localISO(new Date())) continue;
      rows.push([names.get(Number(mid)), date, '', '', '', '0,00', hoursFmt(h * 3600e3), hoursFmt(-h * 3600e3), 'Sin fichaje']);
    }
  }
  const slug = team.name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'equipo';
  return {
    __raw: true, body: csv(rows),
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="fichajes-${tipo === 'registro' ? 'registro' : 'resumen'}-${slug}-${from}-a-${to}.csv"` },
  };
});

// ---------- cambios de turno (encargado) ----------
route('GET', '/api/swaps', (req) => {
  const me = requireUser(req);
  const today = localISO(new Date());
  const list = db.prepare(`${SWAP_SELECT} WHERE sw.team_id = ? AND sw.status IN ('abierta','pendiente') ORDER BY w.start_date, sw.day`).all(me.team_id)
    .map(swapOut).filter((s) => s.date >= today);
  const recent = db.prepare(`${SWAP_SELECT} WHERE sw.team_id = ? AND sw.status IN ('aprobada','rechazada') AND sw.decided_at >= ? ORDER BY sw.decided_at DESC LIMIT 20`)
    .all(me.team_id, new Date(Date.now() - 14 * 864e5).toISOString()).map(swapOut);
  return { swaps: list, recent };
});

route('PATCH', '/api/swaps/:id', async (req, _res, p) => {
  const me = requireUser(req);
  const body = await readObject(req);
  const sw = db.prepare(`${SWAP_SELECT} WHERE sw.id = ? AND sw.team_id = ?`).get(toId(p.id), me.team_id);
  if (!sw) throw new HttpError(404, 'Solicitud no encontrada');
  if (body.status === 'rechazada') {
    if (!['abierta', 'pendiente'].includes(sw.status)) throw new HttpError(400, 'Esta solicitud ya está cerrada');
    db.prepare("UPDATE swaps SET status = 'rechazada', decided_at = ? WHERE id = ?").run(new Date().toISOString(), sw.id);
    return { ok: true };
  }
  if (body.status !== 'aprobada') throw new HttpError(400, 'Estado no válido');
  if (sw.status !== 'pendiente') throw new HttpError(400, 'Solo se pueden aprobar los cambios que alguien ha aceptado');
  const date = addDaysISO(sw.start_date, sw.day);
  db.exec('BEGIN');
  try {
    const del = db.prepare('DELETE FROM assignments WHERE week_id = ? AND day = ? AND shift_id = ? AND member_id = ?').run(sw.week_id, sw.day, sw.shift_id, sw.from_member);
    if (!del.changes) throw new HttpError(409, `${sw.from_name} ya no tiene asignado ese turno`);
    db.prepare('INSERT OR IGNORE INTO assignments (week_id, day, shift_id, member_id) VALUES (?, ?, ?, ?)').run(sw.week_id, sw.day, sw.shift_id, sw.to_member);
    db.prepare("UPDATE swaps SET status = 'aprobada', decided_at = ? WHERE id = ?").run(new Date().toISOString(), sw.id);
    // Cualquier otra oferta abierta del mismo turno queda sin efecto
    db.prepare("UPDATE swaps SET status = 'cancelada', decided_at = ? WHERE id != ? AND week_id = ? AND day = ? AND shift_id = ? AND from_member = ? AND status IN ('abierta','pendiente')")
      .run(new Date().toISOString(), sw.id, sw.week_id, sw.day, sw.shift_id, sw.from_member);
    logChange(me.team_id, sw.from_member, date, sw.shift_id, 'quitado');
    logChange(me.team_id, sw.to_member, date, sw.shift_id, 'añadido');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { ok: true };
});

// ---------- empleados (enlace personal, sin contraseña) ----------
function memberByToken(token) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 64) throw new HttpError(404, 'Este enlace no existe');
  const m = db.prepare('SELECT * FROM members WHERE token = ?').get(token);
  if (!m || !m.active) throw new HttpError(404, 'Este enlace no existe o ya no está activo. Pide uno nuevo a tu encargado.');
  return m;
}

// Turnos publicados de un empleado (con sus compañeros) para un rango de semanas
function publishedSchedule(member, fromISO, toISO) {
  const rows = db.prepare(`
    SELECT w.start_date, a.day, s.id AS shift_id, s.name AS shift_name, s.start_time, s.end_time, s.color, w.id AS week_id
    FROM assignments a JOIN weeks w ON w.id = a.week_id JOIN shifts s ON s.id = a.shift_id
    WHERE a.member_id = ? AND w.team_id = ? AND w.published_at IS NOT NULL AND w.start_date >= ? AND w.start_date <= ?
    ORDER BY w.start_date, a.day, s.start_time`).all(member.id, member.team_id, fromISO, toISO);
  const mates = db.prepare(`
    SELECT m.name FROM assignments a JOIN members m ON m.id = a.member_id
    WHERE a.week_id = ? AND a.day = ? AND a.shift_id = ? AND a.member_id != ? ORDER BY m.name COLLATE NOCASE`);
  const note = db.prepare('SELECT note FROM day_notes WHERE week_id = ? AND day = ?');
  return rows.map((r) => ({
    date: addDaysISO(r.start_date, r.day), shift_id: r.shift_id, shift_name: r.shift_name, start_time: r.start_time, end_time: r.end_time, color: r.color,
    coworkers: mates.all(r.week_id, r.day, r.shift_id, member.id).map((x) => x.name),
    note: note.get(r.week_id, r.day)?.note || '',
  }));
}

route('GET', '/api/e/:token', (_req, _res, p) => {
  const member = memberByToken(p.token);
  const team = getTeam(member.team_id);
  const shifts = teamShifts(team.id).map(shiftOut);
  const thisMonday = localISO(mondayOfLocal(new Date()));
  const weeks = [];
  for (let i = 0; i <= WEEKS_AHEAD; i++) {
    const start = addDaysISO(thisMonday, 7 * i);
    const week = getWeek(team.id, start);
    const mine = week ? db.prepare('SELECT slots, notes, updated_at FROM availability WHERE week_id = ? AND member_id = ?').get(week.id, member.id) : null;
    const notes = {};
    if (week) for (const n of db.prepare('SELECT day, note FROM day_notes WHERE week_id = ?').all(week.id)) notes[n.day] = n.note;
    weeks.push({
      start_date: start, published: !!(week && week.published_at), ...weekWindow(team, start, week),
      my_availability: mine ? { slots: JSON.parse(mine.slots), notes: mine.notes, updated_at: mine.updated_at } : null,
      notes,
    });
  }
  const today = localISO(new Date());
  const schedule = publishedSchedule(member, thisMonday, addDaysISO(thisMonday, 7 * WEEKS_AHEAD))
    .filter((s) => s.date >= today);
  const absences = db.prepare('SELECT id, start_date, end_date, reason, status FROM absences WHERE member_id = ? AND end_date >= ? ORDER BY start_date')
    .all(member.id, localISO(addDaysLocal(new Date(), -30)));
  // Cuadrante completo del equipo (solo semanas publicadas, de hoy en adelante)
  const teamRows = db.prepare(`
    SELECT w.start_date, a.day, s.id AS shift_id, s.name AS shift_name, s.start_time, s.end_time, s.color, s.sort, m.name
    FROM assignments a JOIN weeks w ON w.id = a.week_id JOIN shifts s ON s.id = a.shift_id JOIN members m ON m.id = a.member_id
    WHERE w.team_id = ? AND w.published_at IS NOT NULL AND w.start_date >= ? AND w.start_date <= ?
    ORDER BY w.start_date, a.day, s.sort, s.start_time, m.name COLLATE NOCASE`).all(team.id, thisMonday, addDaysISO(thisMonday, 7 * WEEKS_AHEAD));
  const teamMap = new Map();
  for (const r of teamRows) {
    const date = addDaysISO(r.start_date, r.day);
    if (date < today) continue;
    const k = date + '|' + r.shift_id;
    if (!teamMap.has(k)) teamMap.set(k, { date, shift_id: r.shift_id, shift_name: r.shift_name, start_time: r.start_time, end_time: r.end_time, color: r.color, names: [] });
    teamMap.get(k).names.push(r.name);
  }
  // Cambios de turno: los míos y los que otros ofrecen y yo podría coger
  const swapRows = db.prepare(`${SWAP_SELECT} WHERE sw.team_id = ? AND sw.status IN ('abierta','pendiente')`).all(team.id).map(swapOut).filter((s) => s.date >= today);
  const mineIn = new Set(schedule.map((s) => s.date + '|' + s.shift_id));
  const swaps = {
    mine: swapRows.filter((s) => s.from_member === member.id).map(({ from_member, to_member, ...x }) => x),
    taken: swapRows.filter((s) => s.to_member === member.id).map(({ from_member, to_member, ...x }) => x),
    open: swapRows.filter((s) => s.status === 'abierta' && s.from_member !== member.id && !mineIn.has(s.date + '|' + s.shift_id))
      .map(({ from_member, to_member, ...x }) => x),
  };
  // Cambios en mi horario después de publicar (últimos 14 días, de hoy en adelante)
  const changes = db.prepare(`
    SELECT c.date, c.action, c.at, s.name AS shift_name, s.start_time, s.end_time FROM changes c JOIN shifts s ON s.id = c.shift_id
    WHERE c.member_id = ? AND c.date >= ? AND c.at >= ? ORDER BY c.at DESC LIMIT 30`).all(member.id, today, new Date(Date.now() - 14 * 864e5).toISOString());
  // Fichaje
  let clock = { enabled: team.clock_enabled };
  if (team.clock_enabled) {
    const st = clockState(member.id);
    const weekSum = clockSummary(team.id, thisMonday, addDaysISO(thisMonday, 6), member.id);
    const todayEntries = weekSum.entries.filter((e) => !e.voided_at && localISO(new Date(e.at)) === today).map((e) => ({ kind: e.kind, at: e.at, source: e.source }));
    const workedMs = weekSum.sessions.reduce((sum, s) => sum + (s.worked_ms ?? (s.open ? Math.max(0, Date.now() - Date.parse(s.start) - s.pause_ms) : 0)), 0);
    clock = { enabled: true, ...st, next: ALLOWED_NEXT[st.state], today: todayEntries, week_hours: Math.round(workedMs / 36e3) / 100 };
  }
  return {
    team: { name: team.name }, member: { name: member.name, position: member.position },
    shifts, weeks, schedule, absences, team_schedule: [...teamMap.values()], swaps, changes, clock, public_url: PUBLIC_URL || null,
  };
});

// Fichar (la hora la pone el servidor, no el móvil)
route('POST', '/api/e/:token/clock', async (req, _res, p) => {
  rateLimit('emp:' + clientIp(req), 120, 60 * 60 * 1000);
  const member = memberByToken(p.token);
  const team = getTeam(member.team_id);
  if (!team.clock_enabled) throw new HttpError(403, 'El fichaje no está activado en tu equipo');
  const { kind } = await readObject(req);
  if (!CLOCK_KINDS.includes(kind)) throw new HttpError(400, 'Tipo de fichaje no válido');
  const st = clockState(member.id);
  if (!ALLOWED_NEXT[st.state].includes(kind)) {
    const msg = { fuera: 'Primero tienes que fichar la entrada', trabajando: 'Ya has fichado la entrada', en_pausa: 'Estás en pausa: ficha la vuelta o la salida' };
    throw new HttpError(409, msg[st.state]);
  }
  const now = new Date().toISOString();
  db.prepare("INSERT INTO time_entries (team_id, member_id, kind, at, source, created_by, created_at) VALUES (?, ?, ?, ?, 'empleado', 'Empleado', ?)")
    .run(team.id, member.id, kind, now, now);
  return { ok: true, at: now };
});

// Ofrecer un turno propio (publicado y futuro) para que lo coja un compañero
route('POST', '/api/e/:token/swaps', async (req, _res, p) => {
  rateLimit('emp:' + clientIp(req), 120, 60 * 60 * 1000);
  const member = memberByToken(p.token);
  const body = await readObject(req);
  if (!isValidDate(body.date)) throw new HttpError(400, 'Fecha no válida');
  if (body.date < localISO(new Date())) throw new HttpError(400, 'Ese turno ya pasó');
  const shift = teamShift(member.team_id, toId(body.shift_id));
  const { start, day } = dateToWeekDay(body.date);
  const week = getWeek(member.team_id, start);
  if (!week || !week.published_at) throw new HttpError(400, 'Esa semana aún no está publicada');
  if (!db.prepare('SELECT 1 FROM assignments WHERE week_id = ? AND day = ? AND shift_id = ? AND member_id = ?').get(week.id, day, shift.id, member.id)) {
    throw new HttpError(400, 'Ese turno no es tuyo');
  }
  if (db.prepare("SELECT 1 FROM swaps WHERE week_id = ? AND day = ? AND shift_id = ? AND from_member = ? AND status IN ('abierta','pendiente')").get(week.id, day, shift.id, member.id)) {
    throw new HttpError(409, 'Ya has ofrecido este turno');
  }
  db.prepare('INSERT INTO swaps (team_id, week_id, day, shift_id, from_member, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(member.team_id, week.id, day, shift.id, member.id, cleanText(body.note, 200), new Date().toISOString());
  return { ok: true };
});

// Coger un turno que ofrece un compañero (queda pendiente de que lo apruebe el encargado)
route('POST', '/api/e/:token/swaps/:id/take', (req, _res, p) => {
  rateLimit('emp:' + clientIp(req), 120, 60 * 60 * 1000);
  const member = memberByToken(p.token);
  const sw = db.prepare(`${SWAP_SELECT} WHERE sw.id = ? AND sw.team_id = ?`).get(toId(p.id), member.team_id);
  if (!sw || sw.status !== 'abierta') throw new HttpError(409, 'Este turno ya no está disponible');
  if (sw.from_member === member.id) throw new HttpError(400, 'No puedes coger tu propio turno');
  if (addDaysISO(sw.start_date, sw.day) < localISO(new Date())) throw new HttpError(400, 'Ese turno ya pasó');
  if (db.prepare('SELECT 1 FROM assignments WHERE week_id = ? AND day = ? AND shift_id = ? AND member_id = ?').get(sw.week_id, sw.day, sw.shift_id, member.id)) {
    throw new HttpError(400, 'Ya tienes ese turno');
  }
  const r = db.prepare("UPDATE swaps SET status = 'pendiente', to_member = ? WHERE id = ? AND status = 'abierta'").run(member.id, sw.id);
  if (!r.changes) throw new HttpError(409, 'Alguien lo ha cogido antes que tú');
  return { ok: true };
});

// Retirar mi oferta (o dejar de cogerla, si aún no la ha aprobado el encargado)
route('DELETE', '/api/e/:token/swaps/:id', (_req, _res, p) => {
  const member = memberByToken(p.token);
  const sw = db.prepare('SELECT * FROM swaps WHERE id = ? AND team_id = ?').get(toId(p.id), member.team_id);
  if (!sw || !['abierta', 'pendiente'].includes(sw.status)) throw new HttpError(404, 'Solicitud no encontrada');
  if (sw.from_member === member.id) {
    db.prepare("UPDATE swaps SET status = 'cancelada', decided_at = ? WHERE id = ?").run(new Date().toISOString(), sw.id);
  } else if (sw.to_member === member.id && sw.status === 'pendiente') {
    db.prepare("UPDATE swaps SET status = 'abierta', to_member = NULL WHERE id = ?").run(sw.id);
  } else throw new HttpError(403, 'No puedes cambiar esta solicitud');
  return { ok: true };
});

route('PUT', '/api/e/:token/availability/:start', async (req, _res, p) => {
  rateLimit('emp:' + clientIp(req), 120, 60 * 60 * 1000);
  const member = memberByToken(p.token);
  const start = weekParam(p);
  const team = getTeam(member.team_id);
  const thisMonday = localISO(mondayOfLocal(new Date()));
  if (start < thisMonday || daysBetween(thisMonday, start) > 7 * WEEKS_AHEAD) throw new HttpError(400, 'Esa semana no está disponible');
  const existing = getWeek(team.id, start);
  const win = weekWindow(team, start, existing);
  if (!win.accepting) throw new HttpError(403, 'Ya no se puede enviar disponibilidad para esa semana. Habla con tu encargado.');
  const body = await readObject(req);
  const valid = new Set(teamShifts(team.id).map((s) => s.id));
  const slots = parseSlots(body.slots, valid);
  const notes = cleanMultiline(body.notes, 500);
  const week = existing || ensureWeek(team.id, start);
  db.prepare(`INSERT INTO availability (week_id, member_id, slots, notes, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT (week_id, member_id) DO UPDATE SET slots = excluded.slots, notes = excluded.notes, updated_at = excluded.updated_at`)
    .run(week.id, member.id, JSON.stringify(slots), notes);
  return { ok: true };
});

route('POST', '/api/e/:token/absences', async (req, _res, p) => {
  rateLimit('emp:' + clientIp(req), 120, 60 * 60 * 1000);
  const member = memberByToken(p.token);
  const a = readAbsenceDates(await readObject(req), { future: true });
  const pending = db.prepare("SELECT COUNT(*) AS n FROM absences WHERE member_id = ? AND status = 'pendiente'").get(member.id).n;
  if (pending >= 20) throw new HttpError(400, 'Tienes demasiadas solicitudes pendientes');
  db.prepare('INSERT INTO absences (team_id, member_id, start_date, end_date, reason) VALUES (?, ?, ?, ?, ?)')
    .run(member.team_id, member.id, a.start, a.end, a.reason);
  return { ok: true };
});

route('DELETE', '/api/e/:token/absences/:id', (_req, _res, p) => {
  const member = memberByToken(p.token);
  const r = db.prepare("DELETE FROM absences WHERE id = ? AND member_id = ? AND status = 'pendiente'").run(toId(p.id), member.id);
  if (!r.changes) throw new HttpError(400, 'Solo puedes retirar solicitudes que aún estén pendientes');
  return { ok: true };
});

// Calendario .ics: el empleado se suscribe desde Google Calendar / Apple Calendario / Outlook
function icsEscape(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsCalendar(member, team) {
  const thisMonday = localISO(mondayOfLocal(new Date()));
  const items = publishedSchedule(member, addDaysISO(thisMonday, -56), addDaysISO(thisMonday, 7 * WEEKS_AHEAD));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const dt = (iso, t) => iso.replace(/-/g, '') + 'T' + t.replace(':', '') + '00';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Turnea//Turnos//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape('Turnos · ' + team.name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  for (const s of items) {
    const endDate = minutes(s.end_time) > minutes(s.start_time) ? s.date : addDaysISO(s.date, 1);
    const desc = [s.coworkers.length ? 'Con: ' + s.coworkers.join(', ') : '', s.note].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:${sha256(member.id + '|' + s.date + '|' + s.shift_name + '|' + s.start_time).slice(0, 32)}@turnea`,
      `DTSTAMP:${stamp}`, `DTSTART:${dt(s.date, s.start_time)}`, `DTEND:${dt(endDate, s.end_time)}`,
      `SUMMARY:${icsEscape('Turno ' + s.shift_name + ' · ' + team.name)}`, desc ? `DESCRIPTION:${icsEscape(desc)}` : null, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.filter(Boolean).join('\r\n') + '\r\n';
}

// ---------- archivos estáticos ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
// Panel de administración: para quien no es administrador, no existe (404)
const ADMIN_FILES = { '/admin': 'index.html', '/admin/': 'index.html', '/admin/admin.js': 'admin.js' };
function serveAdmin(req, res, pathname) {
  const name = ADMIN_FILES[pathname];
  if (!name || !isAdmin(currentUser(req))) return send(res, 404, 'No encontrado');
  fs.readFile(path.join(ADMIN_DIR, name), (err, data) => {
    if (err) return send(res, 404, 'No encontrado');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(name)], 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

function serveStatic(req, res, pathname) {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return serveAdmin(req, res, pathname);
  let file = pathname;
  if (file === '/') file = '/index.html';
  else if (file === '/privacidad' || file === '/privacidad/') file = '/privacidad.html';
  else if (file === '/condiciones' || file === '/condiciones/') file = '/condiciones.html';
  else if (/^\/e(\/[\w-]+)?\/?$/.test(file)) file = '/e.html';
  const full = path.normalize(path.join(PUBLIC_DIR, file));
  if (!full.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Prohibido');
  fs.readFile(full, (err, data) => {
    if (err) return send(res, 404, 'No encontrado');
    const ext = path.extname(full);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.png' ? 'public, max-age=86400' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

// Las peticiones que cambian datos deben venir de la propia web (protección CSRF)
function isCrossSite(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  const hostname = (h) => { try { return new URL('http://' + h).hostname.toLowerCase(); } catch { return null; } };
  let originHost;
  try { originHost = new URL(origin).hostname.toLowerCase(); } catch { return true; }
  const allowed = [req.headers.host, TRUST_PROXY ? req.headers['x-forwarded-host'] : null].filter(Boolean).map(hostname);
  return !allowed.includes(originHost);
}

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:",
  "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'self'",
  "frame-ancestors 'none'", "object-src 'none'",
].join('; ');

async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer'); // los enlaces de empleado no se filtran a otras webs
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (isSecure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  let pathname;
  try { ({ pathname } = new URL(req.url, 'http://x')); } catch { return send(res, 400, 'Petición no válida'); }

  // Calendario del empleado (.ics)
  const ics = pathname.match(/^\/e\/([\w-]+)\/turnos\.ics$/);
  if (ics && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      rateLimit('ics:' + clientIp(req), 240, 60 * 60 * 1000);
      const member = memberByToken(ics[1]);
      return send(res, 200, icsCalendar(member, getTeam(member.team_id)), {
        'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="turnos.ics"',
      });
    } catch (err) {
      return send(res, err.status || 500, err.status ? err.message : 'Error interno del servidor');
    }
  }

  if (pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method) && isCrossSite(req)) {
    return send(res, 403, { error: 'Petición no permitida' });
  }
  if (!pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido');
    return serveStatic(req, res, pathname);
  }
  try {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const result = await r.handler(req, res, params);
      if (result && result.__raw) return send(res, 200, result.body, result.headers);
      if (result && result.__redirect) { res.writeHead(302, { Location: result.__redirect, 'Cache-Control': 'no-store' }); return res.end(); }
      return send(res, 200, result);
    }
    throw new HttpError(404, 'Ruta no encontrada');
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    if (err instanceof URIError) return send(res, 400, { error: 'Petición no válida' });
    console.error(err);
    return send(res, 500, { error: 'Error interno del servidor' });
  }
}

if (require.main === module) {
  http.createServer(handler).listen(PORT, HOST, () =>
    console.log(`Turnea en http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
}
module.exports = { handler, weekWindow, shiftHours };
