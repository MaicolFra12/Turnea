// Copia de seguridad de la base de datos (se puede ejecutar con la app en marcha).
// Uso:  node scripts/copia-seguridad.js        (o: npm run copia)
//
// - Hace una copia coherente con "VACUUM INTO" (no copia el archivo a medias).
// - Comprueba que la copia está sana antes de darla por buena.
// - Guarda las copias en BACKUP_DIR (por defecto ~/Copias-turnea) y conserva las KEEP más recientes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(os.homedir(), 'Copias-turnea');
const KEEP = Number(process.env.KEEP) || 30;

const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
const log = (msg) => console.log(`[${now.toISOString()}] ${msg}`);

function main() {
  const source = path.join(DATA_DIR, 'turnea.db');
  if (!fs.existsSync(source)) throw new Error(`No existe la base de datos: ${source}`);

  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(BACKUP_DIR, 0o700); // solo tu usuario puede leer las copias

  const target = path.join(BACKUP_DIR, `turnea-${stamp}.db`);
  const tmp = target + '.tmp';
  fs.rmSync(tmp, { force: true });

  // 1) Copia coherente
  const db = new DatabaseSync(source);
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    db.prepare('VACUUM INTO ?').run(tmp);
  } finally {
    db.close();
  }

  // 2) Comprobación de la copia
  const check = new DatabaseSync(tmp, { readOnly: true });
  let summary;
  try {
    const ok = check.prepare('PRAGMA integrity_check').get();
    if (Object.values(ok)[0] !== 'ok') throw new Error('La copia no pasó la comprobación de integridad');
    const count = (t) => check.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    summary = `${count('teams')} equipos, ${count('users')} encargados, ${count('members')} personas, ${count('weeks')} semanas`;
  } finally {
    check.close();
  }
  fs.renameSync(tmp, target);
  fs.chmodSync(target, 0o600);
  log(`Copia OK → ${target} (${summary})`);

  // 3) Conservar solo las KEEP más recientes
  const copies = fs.readdirSync(BACKUP_DIR).filter((f) => /^turnea-.*\.db$/.test(f)).sort();
  for (const old of copies.slice(0, Math.max(0, copies.length - KEEP))) {
    fs.rmSync(path.join(BACKUP_DIR, old));
    log(`Borrada copia antigua: ${old}`);
  }
}

try {
  main();
} catch (err) {
  log(`ERROR en la copia de seguridad: ${err.message}`);
  process.exitCode = 1;
}
