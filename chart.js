'use strict';
// ===== chart.js — 原生 Canvas 2D 图表，零外部依赖 =====

const CC = {
  bg:      '#FFFFFF',
  grid:    '#F0F2F8',
  text:    '#111827',
  dim:     '#9CA3AF',
  green:   '#059669',
  amber:   '#D97706',
  red:     '#DC2626',
  gray:    '#D1D5DB',
  MONO:    'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  PALETTE: ['#2563EB','#059669','#D97706','#9333EA','#DC2626',
            '#0891B2','#EA580C','#65A30D','#DB2777','#0284C7'],
};

// RIR 系数表（与 app.js 保持一致）
const CHART_RIR = { 0:1.00, 1:0.98, 2:0.95, 3:0.90, 4:0.75, 5:0.50 };

/* ---- 工具函数 ---- */

// 高 DPI 设置，返回逻辑像素尺寸
function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(rect.width, 10);
  const h = Math.max(rect.height, 10);
  canvas.width  = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return { ctx, w, h };
}

function fillBg(ctx, w, h) {
  ctx.fillStyle = CC.bg;
  ctx.fillRect(0, 0, w, h);
}

function drawEmpty(ctx, w, h, msg) {
  fillBg(ctx, w, h);
  ctx.fillStyle = CC.dim;
  ctx.font = `13px ${CC.MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(msg, w / 2, h / 2);
}

// 线性回归，返回 { slope, intercept }
function linReg(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (const [x, y] of pts) { sx += x; sy += y; sxy += x * y; sxx += x * x; }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

// 从 sets 数组计算最佳 e1RM（Epley + Brzycki 均值，仅 reps ≤ 12）
function bestE1RM(sets) {
  let best = 0;
  for (const s of sets) {
    if (!s || s.reps > 12 || s.reps < 1) continue;
    const epley   = s.weight * (1 + s.reps / 30);
    const brzycki = s.weight / (1.0278 - 0.0278 * s.reps);
    const e = (epley + brzycki) / 2;
    if (e > best) best = e;
  }
  return best > 0 ? best : null;
}

// 恢复归一化（与 app.js 公式 5 一致）
function recoveryNorm(sleep, nutrition, stress) {
  const raw = (sleep / 5) * (nutrition / 5) * Math.pow(stress / 5 + 0.2, -1);
  return Math.min(raw / 5, 1);
}

/* ---- 图 1：e1RM 趋势折线图 ---- */
function drawE1RM(canvas, sessions, exercises, monthStr) {
  if (!canvas) return;
  const { ctx, w, h } = setupCanvas(canvas);
  fillBg(ctx, w, h);

  const [yr, mo] = monthStr.split('-').map(Number);
  const startDate = new Date(yr, mo - 1, 1);
  const endDate   = new Date(yr, mo, 0);
  const days = endDate.getDate();

  // 收集每个动作在本月的 e1RM 数据
  const exMap = {}; // { exId: [{day, e1rm, name}] }
  for (const sess of sessions) {
    const d = new Date(sess.date);
    if (d < startDate || d > endDate) continue;
    const dayNum = Math.floor((d - startDate) / 86400000);
    for (const entry of (sess.entries || [])) {
      const ex = exercises.find(e => e.id === entry.exerciseId);
      if (!ex) continue;
      const e1rm = bestE1RM(entry.sets || []);
      if (!e1rm) continue;
      if (!exMap[ex.id]) exMap[ex.id] = { name: ex.name, pts: [] };
      exMap[ex.id].pts.push({ day: dayNum, e1rm });
    }
  }

  const exList = Object.values(exMap);
  if (exList.length === 0) { drawEmpty(ctx, w, h, '本月没有数据'); return; }

  const pad = { t: 16, r: 16, b: 36, l: 52 };
  const gx1 = pad.l, gx2 = w - pad.r;
  const gy1 = pad.t, gy2 = h - pad.b;
  const gw = gx2 - gx1, gh = gy2 - gy1;

  // Y 范围
  let minY = Infinity, maxY = -Infinity;
  for (const ex of exList) {
    for (const p of ex.pts) {
      if (p.e1rm < minY) minY = p.e1rm;
      if (p.e1rm > maxY) maxY = p.e1rm;
    }
  }
  const pad_y = (maxY - minY) * 0.12 || 5;
  minY -= pad_y; maxY += pad_y;

  const px = d => gx1 + (d / Math.max(days - 1, 1)) * gw;
  const py = v => gy2 - ((v - minY) / (maxY - minY || 1)) * gh;

  // 水平网格线
  ctx.strokeStyle = CC.grid; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = minY + (maxY - minY) * i / 4;
    const yp = py(v);
    ctx.beginPath(); ctx.moveTo(gx1, yp); ctx.lineTo(gx2, yp); ctx.stroke();
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), gx1 - 5, yp);
  }

  // X 轴（周标记）
  ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let d = 0; d < days; d += 7) {
    const xp = px(d);
    ctx.strokeStyle = CC.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xp, gy1); ctx.lineTo(xp, gy2); ctx.stroke();
    ctx.fillStyle = CC.dim;
    ctx.fillText(`${mo}/${d + 1}`, xp, gy2 + 5);
  }

  // Y 轴标签
  ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
  ctx.textAlign = 'right'; ctx.textBaseline = 'top';
  ctx.fillText('kg', gx1 - 4, gy1);

  // 绘制每个动作的线
  const usedNames = [];
  exList.forEach((ex, idx) => {
    const color = CC.PALETTE[idx % CC.PALETTE.length];
    const pts = ex.pts.sort((a, b) => a.day - b.day);

    // 主线
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(px(p.day), py(p.e1rm));
      else ctx.lineTo(px(p.day), py(p.e1rm));
    });
    ctx.stroke();

    // 数据点
    ctx.fillStyle = color;
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(px(p.day), py(p.e1rm), 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 最小二乘回归线 + 斜率标注
    if (pts.length >= 2) {
      const reg = linReg(pts.map(p => [p.day, p.e1rm]));
      if (reg) {
        const x1 = pts[0].day, x2 = pts[pts.length - 1].day;
        ctx.strokeStyle = color; ctx.lineWidth = 1;
        ctx.setLineDash([5, 3]); ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.moveTo(px(x1), py(reg.slope * x1 + reg.intercept));
        ctx.lineTo(px(x2), py(reg.slope * x2 + reg.intercept));
        ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = 1;

        const slopeWeek = reg.slope * 7;
        const sign = slopeWeek >= 0 ? '+' : '';
        usedNames.push({ color, label: `${ex.name}  ${sign}${slopeWeek.toFixed(1)}kg/周` });
      }
    }
  });

  // 图例（右上角）
  let lx = gx1 + 4, ly = gy1 + 4;
  for (const { color, label } of usedNames) {
    ctx.fillStyle = color; ctx.fillRect(lx, ly, 14, 2);
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 18, ly + 1);
    ly += 14;
    if (ly > gy2 - 10) break;
  }
}

/* ---- 图 2：周训练容量堆叠柱状图 ---- */
function drawVolume(canvas, sessions, exercises, monthStr) {
  if (!canvas) return;
  const { ctx, w, h } = setupCanvas(canvas);
  fillBg(ctx, w, h);

  const [yr, mo] = monthStr.split('-').map(Number);
  const startDate = new Date(yr, mo - 1, 1);
  const endDate   = new Date(yr, mo, 0);
  const days = endDate.getDate();

  // 按周分组，每周最多 7 天
  const weeks = [];
  for (let d = 0; d < days; d += 7) {
    weeks.push({ start: d, end: Math.min(d + 6, days - 1) });
  }

  // 获取所有肌群
  const muscles = [...new Set(exercises.map(e => e.muscle))];

  // 计算每周每肌群容量 Volume = Σ(W×R)
  const weekData = weeks.map((wk, wi) => {
    const ws = new Date(yr, mo - 1, wk.start + 1);
    const we = new Date(yr, mo - 1, wk.end + 1);
    const vols = {};
    muscles.forEach(mu => vols[mu] = 0);
    for (const sess of sessions) {
      const d = new Date(sess.date);
      if (d < ws || d > we) continue;
      for (const entry of (sess.entries || [])) {
        const ex = exercises.find(e => e.id === entry.exerciseId);
        if (!ex) continue;
        const vol = (entry.sets || []).reduce((s, set) => s + set.weight * set.reps, 0);
        vols[ex.muscle] = (vols[ex.muscle] || 0) + vol;
      }
    }
    return { label: `W${wi + 1}`, vols };
  });

  let maxVol = 0;
  for (const wd of weekData) {
    const tot = Object.values(wd.vols).reduce((a, b) => a + b, 0);
    if (tot > maxVol) maxVol = tot;
  }
  if (maxVol === 0) { drawEmpty(ctx, w, h, '本月没有数据'); return; }

  const pad = { t: 16, r: 16, b: 36, l: 52 };
  const gx1 = pad.l, gx2 = w - pad.r;
  const gy1 = pad.t, gy2 = h - pad.b;
  const gw = gx2 - gx1, gh = gy2 - gy1;

  const activeMuscles = muscles.filter(mu => weekData.some(wd => (wd.vols[mu] || 0) > 0));
  const barW = (gw / weeks.length) * 0.55;
  const barStep = gw / weeks.length;

  // Y 网格
  for (let i = 0; i <= 4; i++) {
    const v = maxVol * i / 4;
    const yp = gy2 - (v / maxVol) * gh;
    ctx.strokeStyle = CC.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(gx1, yp); ctx.lineTo(gx2, yp); ctx.stroke();
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText((v / 1000).toFixed(0) + 'k', gx1 - 5, yp);
  }

  // 堆叠柱
  weekData.forEach((wd, wi) => {
    const cx = gx1 + wi * barStep + barStep / 2;
    let yBot = gy2;
    activeMuscles.forEach((mu, mi) => {
      const vol = wd.vols[mu] || 0;
      if (vol === 0) return;
      const bh = (vol / maxVol) * gh;
      ctx.fillStyle = CC.PALETTE[mi % CC.PALETTE.length];
      ctx.fillRect(cx - barW / 2, yBot - bh, barW, bh);
      yBot -= bh;
    });
    ctx.fillStyle = CC.dim; ctx.font = `10px ${CC.MONO}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(wd.label, cx, gy2 + 5);
  });

  // 图例
  let lx = gx1;
  activeMuscles.forEach((mu, mi) => {
    if (lx + 50 > gx2) return;
    ctx.fillStyle = CC.PALETTE[mi % CC.PALETTE.length];
    ctx.fillRect(lx, gy2 + 24, 10, 8);
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(mu, lx + 13, gy2 + 28);
    lx += mu.length * 7 + 22;
  });
}

/* ---- 图 3：有效容量 EV 柱状图 ---- */
function drawEV(canvas, sessions, exercises, monthStr) {
  if (!canvas) return;
  const { ctx, w, h } = setupCanvas(canvas);
  fillBg(ctx, w, h);

  const [yr, mo] = monthStr.split('-').map(Number);
  const startDate = new Date(yr, mo - 1, 1);
  const endDate   = new Date(yr, mo, 0);
  const days = endDate.getDate();

  const muscles = [...new Set(exercises.map(e => e.muscle))];
  const weeks = [];
  for (let d = 0; d < days; d += 7) weeks.push({ start: d, end: Math.min(d + 6, days - 1) });

  // 每周每肌群有效组数 EV = Σ RIR_factor
  const weekData = weeks.map((wk, wi) => {
    const ws = new Date(yr, mo - 1, wk.start + 1);
    const we = new Date(yr, mo - 1, wk.end + 1);
    const evs = {};
    muscles.forEach(mu => evs[mu] = 0);
    for (const sess of sessions) {
      const d = new Date(sess.date);
      if (d < ws || d > we) continue;
      for (const entry of (sess.entries || [])) {
        const ex = exercises.find(e => e.id === entry.exerciseId);
        if (!ex) continue;
        const ev = (entry.sets || []).reduce((s, set) => s + (CHART_RIR[set.rir] || 0), 0);
        evs[ex.muscle] = (evs[ex.muscle] || 0) + ev;
      }
    }
    return { label: `W${wi + 1}`, evs };
  });

  let maxEV = 25;
  for (const wd of weekData) {
    for (const v of Object.values(wd.evs)) if (v > maxEV) maxEV = v + 2;
  }

  const pad = { t: 16, r: 16, b: 36, l: 44 };
  const gx1 = pad.l, gx2 = w - pad.r;
  const gy1 = pad.t, gy2 = h - pad.b;
  const gw = gx2 - gx1, gh = gy2 - gy1;

  const activeMuscles = muscles.filter(mu => weekData.some(wd => (wd.evs[mu] || 0) > 0));
  const groupW = gw / (weeks.length || 1);
  const barW = Math.min(groupW / (activeMuscles.length + 0.5), 18);

  // Y 网格
  const yStep = maxEV <= 25 ? 5 : 10;
  for (let v = 0; v <= maxEV; v += yStep) {
    const yp = gy2 - (v / maxEV) * gh;
    ctx.strokeStyle = CC.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(gx1, yp); ctx.lineTo(gx2, yp); ctx.stroke();
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toString(), gx1 - 4, yp);
  }

  // 参考线 10 和 20
  [[10, CC.amber, '下限'], [20, CC.red, '上限']].forEach(([ref, color, lab]) => {
    if (ref > maxEV) return;
    const yp = gy2 - (ref / maxEV) * gh;
    ctx.strokeStyle = color; ctx.setLineDash([6, 3]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(gx1, yp); ctx.lineTo(gx2, yp); ctx.stroke();
    ctx.setLineDash([]); ctx.lineWidth = 1;
    ctx.fillStyle = color; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${lab}${ref}`, gx2, yp - 1);
  });

  // 分组柱
  weekData.forEach((wd, wi) => {
    const groupX = gx1 + wi * groupW;
    activeMuscles.forEach((mu, mi) => {
      const ev = wd.evs[mu] || 0;
      if (ev === 0) return;
      const bh = (ev / maxEV) * gh;
      const bx = groupX + (mi + 0.3) * barW + barW * 0.1;
      // 超出区间的柱子变灰
      const color = ev < 10 ? CC.amber : ev > 20 ? CC.gray : CC.PALETTE[mi % CC.PALETTE.length];
      ctx.fillStyle = color;
      ctx.fillRect(bx, gy2 - bh, barW * 0.85, bh);
    });
    ctx.fillStyle = CC.dim; ctx.font = `10px ${CC.MONO}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(wd.label, groupX + groupW / 2, gy2 + 5);
  });

  // 图例
  let lx = gx1;
  activeMuscles.forEach((mu, mi) => {
    if (lx + 50 > gx2) return;
    ctx.fillStyle = CC.PALETTE[mi % CC.PALETTE.length];
    ctx.fillRect(lx, gy2 + 24, 10, 8);
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(mu, lx + 13, gy2 + 28);
    lx += mu.length * 7 + 22;
  });
}

/* ---- 图 4：疲劳 vs 恢复双线图 ---- */
function drawFatigue(canvas, sessions, exercises, monthStr) {
  if (!canvas) return;
  const { ctx, w, h } = setupCanvas(canvas);
  fillBg(ctx, w, h);

  const [yr, mo] = monthStr.split('-').map(Number);
  const startDate = new Date(yr, mo - 1, 1);
  const endDate   = new Date(yr, mo, 0);
  const days = endDate.getDate();

  const monthSess = sessions
    .filter(s => { const d = new Date(s.date); return d >= startDate && d <= endDate; })
    .sort((a, b) => a.date.localeCompare(b.date));

  if (monthSess.length === 0) { drawEmpty(ctx, w, h, '本月没有数据'); return; }

  const pad = { t: 16, r: 16, b: 36, l: 44 };
  const gx1 = pad.l, gx2 = w - pad.r;
  const gy1 = pad.t, gy2 = h - pad.b;
  const gw = gx2 - gx1, gh = gy2 - gy1;

  const px = d => gx1 + (d / Math.max(days - 1, 1)) * gw;
  const py = v => gy2 - Math.min(Math.max(v, 0), 1) * gh;

  // 计算每次训练的恢复/疲劳指数
  const pts = monthSess.map(sess => {
    const d = new Date(sess.date);
    const dayNum = Math.floor((d - startDate) / 86400000);
    const rec = sess.recovery || { sleep: 3, nutrition: 3, stress: 2 };
    const rec_n = recoveryNorm(rec.sleep, rec.nutrition, rec.stress);

    // 疲劳：过去 7 天总组数 / 20 × 强度
    const weekAgo = new Date(d); weekAgo.setDate(weekAgo.getDate() - 6);
    const weekSess = sessions.filter(s => { const sd = new Date(s.date); return sd >= weekAgo && sd <= d; });
    const weekSets = weekSess.reduce((sum, s) => sum + (s.entries || []).reduce((e, en) => e + (en.sets || []).length, 0), 0);

    // 本周平均强度：当前 session 各动作 W/e1RM 均值
    let intSum = 0, intCount = 0;
    for (const entry of (sess.entries || [])) {
      const e1rm = bestE1RM(entry.sets || []);
      if (!e1rm) continue;
      const wAvg = (entry.sets || []).reduce((s, set) => s + set.weight, 0) / (entry.sets.length || 1);
      intSum += wAvg / e1rm;
      intCount++;
    }
    const int_n = intCount > 0 ? Math.min(intSum / intCount, 1) : 0.5;

    const vol_n = Math.min(weekSets / 20, 1);
    const fat_n = Math.min(vol_n * int_n * 2, 1); // *2 使疲劳更可见

    return { dayNum, rec_n, fat_n };
  });

  // Y 网格
  for (let v = 0; v <= 1; v += 0.25) {
    const yp = py(v);
    ctx.strokeStyle = CC.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(gx1, yp); ctx.lineTo(gx2, yp); ctx.stroke();
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(2), gx1 - 4, yp);
  }

  // X 轴
  ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let d = 0; d < days; d += 7) {
    ctx.fillText(`${mo}/${d + 1}`, px(d), gy2 + 5);
  }

  // 高亮疲劳 > 恢复的区域
  for (const p of pts) {
    if (p.fat_n > p.rec_n) {
      ctx.fillStyle = 'rgba(220,38,38,0.06)';
      ctx.fillRect(px(p.dayNum) - 6, gy1, 12, gy2 - gy1);
    }
  }

  // 画恢复线（绿）
  const drawLine = (color, key) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(px(p.dayNum), py(p[key]));
      else ctx.lineTo(px(p.dayNum), py(p[key]));
    });
    ctx.stroke();
    ctx.fillStyle = color;
    for (const p of pts) {
      ctx.beginPath(); ctx.arc(px(p.dayNum), py(p[key]), 3, 0, Math.PI * 2); ctx.fill();
    }
  };

  drawLine(CC.green, 'rec_n');
  drawLine(CC.amber, 'fat_n');

  // 图例
  [[CC.green, '恢复'], [CC.amber, '疲劳']].forEach(([color, lab], i) => {
    const lx = gx1 + i * 60;
    ctx.fillStyle = color; ctx.fillRect(lx, gy2 + 24, 16, 2);
    ctx.fillStyle = CC.dim; ctx.font = `9px ${CC.MONO}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(lab, lx + 20, gy2 + 25);
  });
}

/* ---- 图 5：月度进步横向条形图 ---- */
function drawProgress(canvas, sessions, exercises, monthStr, containerEl) {
  // 先渲染文字总评到 container
  const [yr, mo] = monthStr.split('-').map(Number);
  const startDate = new Date(yr, mo - 1, 1);
  const endDate   = new Date(yr, mo, 0);

  const monthSess = sessions
    .filter(s => { const d = new Date(s.date); return d >= startDate && d <= endDate; })
    .sort((a, b) => a.date.localeCompare(b.date));

  // 计算月度进步：各动作 e1RM 月初 vs 月末均值
  const exProgress = [];
  for (const ex of exercises) {
    const exSess = monthSess.filter(s => (s.entries || []).some(e => e.exerciseId === ex.id));
    if (exSess.length < 2) continue;
    const half = Math.ceil(exSess.length / 2);
    const early = exSess.slice(0, half);
    const late  = exSess.slice(-half);

    const avgE1RM = (sArr) => {
      let sum = 0, cnt = 0;
      for (const s of sArr) {
        const ent = (s.entries || []).find(e => e.exerciseId === ex.id);
        if (!ent) continue;
        const e = bestE1RM(ent.sets || []);
        if (e) { sum += e; cnt++; }
      }
      return cnt > 0 ? sum / cnt : 0;
    };

    const earlyE1 = avgE1RM(early), lateE1 = avgE1RM(late);
    if (earlyE1 === 0) continue;
    const delta = (lateE1 - earlyE1) / earlyE1 * 100;
    exProgress.push({ name: ex.name, delta });
  }

  // Volume 变化（第1周 vs 第4周）
  const volOfWeek = (weekNum) => {
    const ws = new Date(yr, mo - 1, weekNum * 7 - 6);
    const we = new Date(yr, mo - 1, weekNum * 7);
    return sessions
      .filter(s => { const d = new Date(s.date); return d >= ws && d <= we; })
      .reduce((sum, s) => sum + (s.entries || []).reduce((es, e) =>
        es + (e.sets || []).reduce((ss, set) => ss + set.weight * set.reps, 0), 0), 0);
  };
  const vol1 = volOfWeek(1), vol4 = volOfWeek(4);
  const deltaVol = vol1 > 0 ? (vol4 - vol1) / vol1 * 100 : 0;

  // StateAvg 变化
  const stateAvg = (sArr) => {
    let sum = 0, cnt = 0;
    for (const s of sArr) {
      for (const e of (s.entries || [])) { sum += (e.stateScore || 0); cnt++; }
    }
    return cnt > 0 ? sum / cnt : 0;
  };
  const half = Math.ceil(monthSess.length / 2);
  const earlyState = stateAvg(monthSess.slice(0, half));
  const lateState  = stateAvg(monthSess.slice(-half));
  const deltaState = earlyState > 0 ? (lateState - earlyState) / earlyState * 100 : 0;

  // 所有动作 e1RM 变化均值
  const avgDeltaE1RM = exProgress.length > 0
    ? exProgress.reduce((s, e) => s + e.delta, 0) / exProgress.length : 0;

  // 公式 Progress = 0.5×Δe1RM% + 0.3×ΔVolume% + 0.2×ΔStateAvg%
  const progress = 0.5 * avgDeltaE1RM + 0.3 * deltaVol + 0.2 * deltaState;
  const verdict  = progress > 3 ? '进步' : progress < -3 ? '退步' : '维持';
  const cls      = progress > 3 ? 'positive' : progress < -3 ? 'negative' : 'neutral';

  if (containerEl) {
    let subtext = '';
    if (verdict === '退步') {
      const deps = [];
      if (deltaState < -5) deps.push('状态评分下滑');
      if (deltaVol < -10) deps.push('训练量下降');
      deps.push('检查作息与营养恢复');
      subtext = deps.join('，');
    } else if (verdict === '维持') {
      subtext = '保持当前节奏，关注薄弱动作';
    } else {
      subtext = '各项指标均有提升，继续保持';
    }
    containerEl.innerHTML = `
      <div class="progress-summary">
        <div>
          <div class="progress-index ${cls} num">${progress > 0 ? '+' : ''}${progress.toFixed(1)}%</div>
          <div class="progress-verdict">${verdict}</div>
          <div class="progress-sub">${subtext}</div>
        </div>
        <div style="font-family:var(--mono);font-size:12px;color:var(--text-dim);line-height:1.8">
          e1RM <span style="color:var(--text)">${avgDeltaE1RM > 0 ? '+' : ''}${avgDeltaE1RM.toFixed(1)}%</span><br>
          容量 <span style="color:var(--text)">${deltaVol > 0 ? '+' : ''}${deltaVol.toFixed(1)}%</span><br>
          状态 <span style="color:var(--text)">${deltaState > 0 ? '+' : ''}${deltaState.toFixed(1)}%</span>
        </div>
      </div>`;
  }

  // 条形图
  if (!canvas) return;
  const { ctx, w, h } = setupCanvas(canvas);
  fillBg(ctx, w, h);

  if (exProgress.length === 0) { drawEmpty(ctx, w, h, '数据不足（需至少 2 次训练）'); return; }

  exProgress.sort((a, b) => b.delta - a.delta);

  const pad = { t: 10, r: 56, b: 10, l: 88 };
  const gy1 = pad.t, gy2 = h - pad.b;
  const gx1 = pad.l, gx2 = w - pad.r;
  const gw = gx2 - gx1;
  const rowH = Math.min((gy2 - gy1) / exProgress.length, 28);
  const midX = gx1 + gw / 2;
  const maxAbs = Math.max(...exProgress.map(p => Math.abs(p.delta)), 3);

  ctx.strokeStyle = CC.grid; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(midX, gy1); ctx.lineTo(midX, gy2); ctx.stroke();

  exProgress.forEach((ep, i) => {
    const yc = gy1 + i * rowH + rowH / 2;
    const bh = rowH * 0.5;
    const bw = (Math.abs(ep.delta) / maxAbs) * (gw / 2);
    const color = ep.delta >= 0 ? CC.green : CC.red;
    ctx.fillStyle = color;
    if (ep.delta >= 0) ctx.fillRect(midX, yc - bh / 2, bw, bh);
    else               ctx.fillRect(midX - bw, yc - bh / 2, bw, bh);

    // 动作名
    ctx.fillStyle = CC.dim; ctx.font = `10px ${CC.MONO}`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(ep.name.slice(0, 6), gx1 - 5, yc);

    // 数值
    ctx.fillStyle = color; ctx.textAlign = 'left';
    const sign = ep.delta >= 0 ? '+' : '';
    if (ep.delta >= 0) ctx.fillText(`${sign}${ep.delta.toFixed(1)}%`, midX + bw + 3, yc);
    else { ctx.textAlign = 'right'; ctx.fillText(`${ep.delta.toFixed(1)}%`, midX - bw - 3, yc); }
  });
}

/* ---- 公开 API ---- */
window.GymCharts = { drawE1RM, drawVolume, drawEV, drawFatigue, drawProgress };
