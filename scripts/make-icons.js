// Genera los iconos PNG de Turnea (sin dependencias). Uso: node scripts/make-icons.js
// Dibujo: fondo verde azulado con un calendario blanco; algunas casillas marcadas en naranja (turnos).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// Con supermuestreo 4x4 para que los bordes salgan suaves
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const p = pixel(x + (sx + 0.5) / S, y + (sy + 0.5) / S, size);
        r += p[0] * p[3]; g += p[1] * p[3]; b += p[2] * p[3]; a += p[3];
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? Math.round(r / a) : 0; raw[o + 1] = a ? Math.round(g / a) : 0; raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round(a / (S * S));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const inRound = (u, v, x0, y0, x1, y1, r) => {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r), cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
};
const TEAL_A = [15, 118, 110], TEAL_B = [17, 94, 89], WHITE = [255, 255, 255], ORANGE = [249, 115, 22], LIGHT = [204, 238, 233];
// Casillas marcadas (fila, columna) en una cuadrícula 3x3
const MARKED = new Set(['0,0', '1,1', '1,2', '2,0']);

function pixel(x, y, s, { rounded }) {
  const u = x / s, v = y / s;
  if (rounded && !inRound(u, v, 0, 0, 1, 1, 0.22)) return [0, 0, 0, 0];
  const t = (u + v) / 2;
  const bg = TEAL_A.map((c, i) => Math.round(c + (TEAL_B[i] - c) * t));
  // Calendario dentro de la zona segura (60 % central)
  const x0 = 0.24, x1 = 0.76, y0 = 0.27, y1 = 0.77;
  // Anillas
  for (const ax of [0.36, 0.64]) if (inRound(u, v, ax - 0.025, 0.22, ax + 0.025, 0.32, 0.025)) return [...WHITE, 255];
  if (!inRound(u, v, x0, y0, x1, y1, 0.06)) return [...bg, 255];
  // Franja superior
  if (v < y0 + 0.1) return [...ORANGE, 255];
  // Cuadrícula 3x3
  const gx0 = x0 + 0.05, gx1 = x1 - 0.05, gy0 = y0 + 0.15, gy1 = y1 - 0.05, gap = 0.025;
  const cw = (gx1 - gx0 - gap * 2) / 3, ch = (gy1 - gy0 - gap * 2) / 3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const cx0 = gx0 + c * (cw + gap), cy0 = gy0 + r * (ch + gap);
    if (inRound(u, v, cx0, cy0, cx0 + cw, cy0 + ch, 0.018)) return [...(MARKED.has(`${r},${c}`) ? TEAL_A : LIGHT), 255];
  }
  return [...WHITE, 255];
}

const out = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, (x, y, s) => pixel(x, y, s, { rounded: true })));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, (x, y, s) => pixel(x, y, s, { rounded: true })));
fs.writeFileSync(path.join(out, 'maskable-512.png'), png(512, (x, y, s) => pixel(x, y, s, { rounded: false })));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), png(180, (x, y, s) => pixel(x, y, s, { rounded: false })));
// Icono grande para las tiendas (App Store pide 1024x1024 sin transparencia)
fs.writeFileSync(path.join(out, 'store-1024.png'), png(1024, (x, y, s) => pixel(x, y, s, { rounded: false })));
console.log('Iconos generados en', out);
