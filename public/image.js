// Genera la imagen del cuadrante semanal (PNG) con Canvas
// data = { team, week, shifts, members, assigned: ['día|turno|persona', …] }
function scheduleRows(data) {
  const { week, shifts, members } = data;
  const set = new Set(data.assigned);
  const rows = [];
  for (let d = 0; d < 7; d++) {
    const lines = [];
    for (const s of shifts) {
      const names = members.filter((m) => set.has(`${d}|${s.id}|${m.id}`)).map((m) => m.name);
      const runs = s.active && s.days.includes(d);
      if (names.length || runs) lines.push({ shift: s, names });
    }
    rows.push({ day: d, date: dayDate(week.start_date, d), note: week.notes[d] || '', lines });
  }
  return rows;
}

function renderScheduleImage(data) {
  const W = 1080, PAD = 48, HEAD_H = 210, LINE_H = 50, FOOT_H = 70;
  const rows = scheduleRows(data);
  const rowH = (r) => Math.max(116, 40 + Math.max(1, r.lines.length) * LINE_H + (r.note ? 34 : 0));
  const H = HEAD_H + rows.reduce((s, r) => s + rowH(r) + 14, 0) + FOOT_H;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const font = (w, s) => `${w} ${s}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

  ctx.fillStyle = '#f4f6f5';
  ctx.fillRect(0, 0, W, H);
  const grad = ctx.createLinearGradient(0, 0, W, HEAD_H);
  grad.addColorStop(0, '#0f766e'); grad.addColorStop(1, '#115e59');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, HEAD_H - 30);

  ctx.fillStyle = '#99f6e4';
  ctx.font = font(700, 26);
  ctx.fillText(fit(ctx, data.team.name.toUpperCase(), W - PAD * 2), PAD, 66);
  ctx.fillStyle = '#ffffff';
  ctx.font = font(800, 52);
  ctx.fillText('Cuadrante semanal', PAD, 126);
  ctx.font = font(500, 28);
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  ctx.fillText(weekLabel(data.week.start_date), PAD, 166);

  const cardX = PAD - 16, cardW = W - cardX * 2;
  let y = HEAD_H - 6;
  for (const r of rows) {
    const h = rowH(r);
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, cardX, y, cardW, h, 20);
    ctx.fill();

    // Bloque del día
    ctx.fillStyle = '#e6f4f1';
    roundRect(ctx, cardX + 14, y + 14, 190, h - 28, 14);
    ctx.fill();
    ctx.fillStyle = '#0f766e';
    ctx.font = font(700, 28);
    ctx.fillText(DAY_NAMES[r.day], cardX + 32, y + 54);
    ctx.fillStyle = '#4b5b57';
    ctx.font = font(500, 22);
    ctx.fillText(shortDate(r.date), cardX + 32, y + 84);

    const textX = cardX + 228;
    const maxW = cardW - 228 - 24;
    let ly = y + 50;
    if (r.note) {
      ctx.fillStyle = '#b45309';
      ctx.font = font(700, 22);
      ctx.fillText(fit(ctx, '★ ' + r.note, maxW), textX, y + 40);
      ly += 30;
    }
    if (!r.lines.length) {
      ctx.fillStyle = '#9aa5a2';
      ctx.font = font(500, 28);
      ctx.fillText('Libre / cerrado', textX, ly + 6);
    }
    for (const ln of r.lines) {
      // Etiqueta del turno con su color
      ctx.font = font(700, 20);
      const label = `${ln.shift.name} ${ln.shift.start_time}–${ln.shift.end_time}`;
      const pillW = Math.min(ctx.measureText(label).width + 24, 300);
      ctx.fillStyle = ln.shift.color;
      roundRect(ctx, textX, ly - 26, pillW, 36, 18);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fit(ctx, label, pillW - 24), textX + 12, ly - 2);
      // Nombres
      const nx = textX + pillW + 14;
      if (ln.names.length) {
        ctx.fillStyle = '#0b1f1c';
        let size = 28;
        ctx.font = font(700, size);
        const text = ln.names.join(' · ');
        while (ctx.measureText(text).width > maxW - pillW - 14 && size > 18) { size -= 2; ctx.font = font(700, size); }
        ctx.fillText(fit(ctx, text, maxW - pillW - 14), nx, ly);
      } else {
        ctx.fillStyle = '#c2410c';
        ctx.font = font(600, 24);
        ctx.fillText('Sin cubrir', nx, ly);
      }
      ly += LINE_H;
    }
    y += h + 14;
  }

  ctx.fillStyle = '#7b8885';
  ctx.font = font(500, 22);
  ctx.fillText('Hecho con Turnea', PAD, H - 30);
  return canvas;
}

// Recorta con "…" si no cabe
function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function scheduleText(data) {
  const lines = [`📅 *Cuadrante de ${data.team.name}*`, `Semana ${weekRangeText(data.week.start_date)}`];
  for (const r of scheduleRows(data)) {
    lines.push('', `*${DAY_NAMES[r.day]} ${shortDate(r.date)}*${r.note ? ` — ${r.note}` : ''}`);
    if (!r.lines.length) lines.push('Libre / cerrado');
    for (const ln of r.lines) lines.push(`• ${ln.shift.name} (${timeRange(ln.shift)}): ${ln.names.length ? joinNames(ln.names) : 'sin cubrir'}`);
  }
  return lines.join('\n');
}
