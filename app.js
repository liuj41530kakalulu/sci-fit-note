'use strict';
// ===== app.js — 循证健身训练笔记，纯前端，零外部依赖 =====

/* ==================== 常量 ==================== */
const STORAGE_KEY = 'gym_log_v1';

// 公式 5.1：RIR 系数表，禁止插值以外的改动
const RIR_FACTORS = { 0: 1.00, 1: 0.98, 2: 0.95, 3: 0.90, 4: 0.75, 5: 0.50 };

const STATE_COLORS = ['#8B2020','#D94F4F','#E09930','#CDB030','#3DB968','#00D46A'];

const EQUIP_STEP = { barbell: 2.5, dumbbell: 2.0, machine: 5.0 };

// 肌群层级树：limb → group → sub-muscles（null 表示无细分）
const MUSCLE_TREE = {
  upper: {
    胸:   ['上胸', '中下胸'],
    背:   ['中上背', '背阔'],
    肩:   ['前束', '中束', '后束'],
    手臂: ['二头', '三头'],
    腹肌: null,
  },
  lower: {
    臀:   null,
    股四: null,
    股二: null,
  },
};

// 返回肌群所属的 { limb, group }，找不到返回 null
function getMuscleParent(muscle) {
  for (const [limb, groups] of Object.entries(MUSCLE_TREE)) {
    for (const [group, subs] of Object.entries(groups)) {
      if (!subs) { if (group === muscle) return { limb, group }; continue; }
      if (group === muscle || subs.includes(muscle)) return { limb, group };
    }
  }
  return null;
}

// 15 个预置动作（附录 B 决策：limb 决定加重幅度，equip 决定取整步长）
const DEFAULT_EXERCISES = [
  { id:'ex_bench',   name:'杠铃卧推',      muscle:'中下胸', limb:'upper', equip:'barbell',  targetReps:[8,12]  },
  { id:'ex_dfly',    name:'哑铃飞鸟',      muscle:'中下胸', limb:'upper', equip:'dumbbell', targetReps:[12,15] },
  { id:'ex_incl',    name:'上斜杠铃卧推',  muscle:'上胸',   limb:'upper', equip:'barbell',  targetReps:[8,12]  },
  { id:'ex_pullup',  name:'引体向上',      muscle:'背阔',   limb:'upper', equip:'barbell',  targetReps:[6,12]  },
  { id:'ex_row',     name:'杠铃划船',      muscle:'中上背', limb:'upper', equip:'barbell',  targetReps:[8,12]  },
  { id:'ex_lat',     name:'绳索下拉',      muscle:'背阔',   limb:'upper', equip:'machine',  targetReps:[10,15] },
  { id:'ex_squat',   name:'杠铃深蹲',      muscle:'股四',   limb:'lower', equip:'barbell',  targetReps:[6,12]  },
  { id:'ex_legp',    name:'腿举',          muscle:'股四',   limb:'lower', equip:'machine',  targetReps:[10,15] },
  { id:'ex_legc',    name:'腿弯举',        muscle:'股二',   limb:'lower', equip:'machine',  targetReps:[10,15] },
  { id:'ex_ohp',     name:'杠铃推举',      muscle:'前束',   limb:'upper', equip:'barbell',  targetReps:[8,12]  },
  { id:'ex_dlat',    name:'哑铃侧平举',    muscle:'中束',   limb:'upper', equip:'dumbbell', targetReps:[12,15] },
  { id:'ex_curl',    name:'杠铃弯举',      muscle:'二头',   limb:'upper', equip:'barbell',  targetReps:[8,12]  },
  { id:'ex_tri',     name:'绳索下压',      muscle:'三头',   limb:'upper', equip:'machine',  targetReps:[10,15] },
  { id:'ex_dl',      name:'硬拉',          muscle:'中上背', limb:'lower', equip:'barbell',  targetReps:[5,8]   },
  { id:'ex_bss',     name:'保加利亚分腿蹲',muscle:'股四',   limb:'lower', equip:'dumbbell', targetReps:[8,12]  },
];

/* ==================== 全局状态 ==================== */
let DB = null; // 从 localStorage 加载的数据

let ui = {
  tab: 'record',
  month: new Date().toISOString().slice(0, 7), // "YYYY-MM"
  session: null,          // 进行中的训练（临时，未保存）
  sessionSaved: false,    // 是否已保存（用于显示反馈）
  observers: [],          // ResizeObserver 列表
};

/* ==================== 数据层 ==================== */

function getDefaultData() {
  return {
    version: 1,
    settings: {
      cycle: { type: '3on1off', startDate: todayStr() },
      plateStep: { barbell: 2.5, dumbbell: 2.0, machine: 5.0 },
      unit: 'kg',
      userGoal: null,          // 'bulk' | 'strength' | 'cut'
      planDuration: 12,        // 周
      trainingSplit: [],       // ['胸/三头','背/二头','肩','腿','休息']
      planStartDate: null,     // ISO 日期字符串
      onboardingDone: false,
    },
    exercises: JSON.parse(JSON.stringify(DEFAULT_EXERCISES)),
    sessions: [],
  };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultData();
    const d = JSON.parse(raw);
    if (!d.sessions) d.sessions = [];
    if (!d.exercises) d.exercises = JSON.parse(JSON.stringify(DEFAULT_EXERCISES));
    // 兼容旧数据：补齐新字段
    if (!d.settings.trainingSplit) d.settings.trainingSplit = [];
    if (d.settings.onboardingDone === undefined) d.settings.onboardingDone = false;
    if (!d.settings.userGoal) d.settings.userGoal = null;
    return d;
  } catch {
    return getDefaultData();
  }
}

function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(DB));
}

function exportData() {
  const json = JSON.stringify(DB, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `gym_log_${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const d = JSON.parse(e.target.result);
      if (!d.sessions || !d.exercises) { alert('文件格式不正确'); return; }
      DB = d;
      saveData();
      renderAll();
      alert('导入成功');
    } catch { alert('JSON 解析失败'); }
  };
  reader.readAsText(file);
}

/* ==================== 工具函数 ==================== */

function todayStr() { return new Date().toISOString().slice(0, 10); }

function genId(prefix) { return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`; }

function getExercise(id) { return DB.exercises.find(e => e.id === id); }

function getStep(equip) { return (DB.settings.plateStep || EQUIP_STEP)[equip] || 2.5; }

function stateColor(s) { return STATE_COLORS[Math.max(0, Math.min(5, Math.round(s)))] || STATE_COLORS[3]; }

// 格式化 sets 摘要，如 "80×10  79×9  78×8"
function formatSets(sets) {
  return (sets || []).map(s => `${s.weight}×${s.reps} R${s.rir}`).join('  ');
}

/* ==================== 计算引擎 ==================== */

// 公式 E：动作质量（stateScore 0–5 归一化）
function calcE(stateScore) { return stateScore / 5; }

// 公式 2：机械张力（单组）
function calcT(weight, rom, E) { return weight * rom * E; }

// 公式 2：动作级机械张力 T_ex = Σ sets (W_i × ROM × E)
function calcTex(sets, rom, E) {
  return (sets || []).reduce((s, set) => s + set.weight * rom * E, 0);
}

// 公式 3：有效训练量 EV = Σ RIR_factor
function calcEV(sets) {
  return (sets || []).reduce((s, set) => s + (RIR_FACTORS[set.rir] ?? 0.95), 0);
}

// 公式 4：训练刺激 Stimulus = Σ (W × R × RIR_factor)
function calcStimulus(sets) {
  return (sets || []).reduce((s, set) => s + set.weight * set.reps * (RIR_FACTORS[set.rir] ?? 0.95), 0);
}

// 公式 5：恢复模型，归一化到 0–1
// Recovery = (sleep/5) × (nutrition/5) × (stress/5 + 0.2)^(-1)
// 归一化：Recovery_n = min(Recovery / 5, 1)
// +0.2 避免 stress=0 时除零（附录 B 工程决策 2）
function calcRecoveryNorm(sleep, nutrition, stress) {
  const raw = (sleep / 5) * (nutrition / 5) * Math.pow(stress / 5 + 0.2, -1);
  return Math.min(raw / 5, 1);
}

// 公式 10+11：e1RM（Epley 与 Brzycki 均值，仅 R ≤ 12）
function calcE1RM(weight, reps) {
  if (reps > 12 || reps < 1) return null;
  const epley   = weight * (1 + reps / 30);
  const brzycki = weight / (1.0278 - 0.0278 * reps);
  return (epley + brzycki) / 2;
}

// 取动作所有有效组的最大 e1RM
function calcBestE1RM(sets) {
  let best = 0;
  for (const s of (sets || [])) {
    const e = calcE1RM(s.weight, s.reps);
    if (e && e > best) best = e;
  }
  return best > 0 ? best : null;
}

// 公式 6：疲劳模型（归一化，附录 B 工程决策 3）
// Volume_n = 本周总组数 / 20
// Intensity_n = 本周平均 (W / e1RM)
// Frequency_n = 本周该肌群训练次数 / 4
// Fatigue_n = min(Volume_n × Intensity_n × Frequency_n, 1)
// 注：乘积过小，加权放大使其与 Recovery_n 量纲可比
function calcFatigueNorm(weekSessions, muscle, allExercises) {
  // 本周该肌群所有组
  let totalSets = 0, intSum = 0, intCount = 0, freqDays = new Set();
  for (const sess of weekSessions) {
    let hasMuscleSess = false;
    for (const entry of (sess.entries || [])) {
      const ex = allExercises.find(e => e.id === entry.exerciseId);
      if (!ex || ex.muscle !== muscle) continue;
      totalSets += (entry.sets || []).length;
      hasMuscleSess = true;
      const e1rm = calcBestE1RM(entry.sets || []);
      if (e1rm) {
        const wAvg = (entry.sets || []).reduce((s, set) => s + set.weight, 0) / (entry.sets.length || 1);
        intSum += wAvg / e1rm; intCount++;
      }
    }
    if (hasMuscleSess) freqDays.add(sess.date);
  }
  const vol_n  = Math.min(totalSets / 20, 1);
  const int_n  = intCount > 0 ? Math.min(intSum / intCount, 1) : 0.5;
  const freq_n = Math.min(freqDays.size / 4, 1);
  return Math.min(vol_n * int_n * freq_n * 8, 1); // ×8 使量纲与 Recovery_n 可比
}

// 公式 18：肥大指数（仅用于动作内纵向比较）
function calcHypertrophyIndex(Tex, EV, Recovery_n, timeDays) {
  return Tex * EV * Recovery_n * timeDays;
}

/* ==================== 加重建议引擎 ==================== */

// 找到某动作最近 N 次有记录的 session 中的 entry
function getLastEntries(exerciseId, count) {
  const result = [];
  const sorted = [...DB.sessions].sort((a, b) => b.date.localeCompare(a.date));
  for (const sess of sorted) {
    const entry = (sess.entries || []).find(e => e.exerciseId === exerciseId);
    if (entry) {
      result.push({ session: sess, entry });
      if (result.length >= count) break;
    }
  }
  return result; // 最新在前
}

// 公式 13 + 流程 6.1：判定加重/维持/减重
// goal: 'bulk'（增肌，默认）| 'cut'（减脂，加重幅度更保守）
// 返回 { action: 'increase'|'maintain'|'decrease', weight, percent, reason, tag }
function getSuggestion(exercise, deloadActive, goal) {
  const lastTwo = getLastEntries(exercise.id, 2);
  if (lastTwo.length === 0) return null;

  const { entry: last }  = lastTwo[0];
  const lastSets = last.sets || [];
  if (lastSets.length === 0) return null;

  const R_top   = Math.max(...lastSets.map(s => s.reps));
  const RIR_min = Math.min(...lastSets.map(s => s.rir));
  const [Rmin, Rmax] = exercise.targetReps;
  const state   = last.stateScore;
  const W_last  = lastSets[lastSets.length - 1].weight;
  const step    = getStep(exercise.equip);

  // 公式 16：减重条件（连续 2 次 R_top < Rmin 或 state ≤ 2）
  if (lastTwo.length >= 2) {
    const { entry: prev } = lastTwo[1];
    const prevSets = prev.sets || [];
    const prevR_top = prevSets.length > 0 ? Math.max(...prevSets.map(s => s.reps)) : Rmin + 1;
    if ((R_top < Rmin && prevR_top < Rmin) || state <= 2) {
      let W_next = roundToStep(W_last * 0.95, step);
      if (W_next >= W_last) W_next = W_last - step;
      const pct = ((W_next - W_last) / W_last * 100).toFixed(1);
      return { action:'decrease', weight:W_next, percent:pct,
        reason:`${R_top < Rmin ? `连续 2 次次数 ${R_top} < ${Rmin}` : `状态评分 ${state} ≤ 2`}，建议适当减重`, tag:'减重' };
    }
  } else if (state <= 2) {
    let W_next = roundToStep(W_last * 0.95, step);
    if (W_next >= W_last) W_next = W_last - step;
    const pct = ((W_next - W_last) / W_last * 100).toFixed(1);
    return { action:'decrease', weight:W_next, percent:pct,
      reason:`状态评分 ${state} ≤ 2，建议减重`, tag:'减重' };
  }

  // Deload 优先级：若疲劳超过阈值，加重建议降级为维持
  if (deloadActive) {
    return { action:'maintain', weight:W_last, percent:'0.0',
      reason:'Deload 期间：疲劳指数偏高，建议保持当前重量', tag:'保持' };
  }

  // 公式 13：加重条件 R_top ≥ Rmax AND RIR_min ≤ 2 AND state ≥ 3
  if (R_top >= Rmax && RIR_min <= 2 && state >= 3) {
    // 减脂目标加重更保守，增肌目标按原系数
    let fMin, fMax;
    if (goal === 'cut') {
      [fMin, fMax] = exercise.limb === 'upper' ? [1.01, 1.02] : [1.02, 1.04];
    } else if (goal === 'strength') {
      [fMin, fMax] = exercise.limb === 'upper' ? [1.025, 1.05] : [1.05, 1.09];
    } else { // bulk
      [fMin, fMax] = exercise.limb === 'upper' ? [1.02, 1.05] : [1.05, 1.10];
    }
    const factor = fMin + (fMax - fMin) * (state - 3) / 2;
    let W_next = roundToStep(W_last * factor, step);
    if (W_next <= W_last) W_next = W_last + step;
    const pct = ((W_next - W_last) / W_last * 100).toFixed(1);
    return { action:'increase', weight:W_next, percent:`+${pct}`,
      reason:`达标次数 ${R_top} ≥ ${Rmax}，最低 RIR ${RIR_min} ≤ 2，状态 ${state}/5`, tag:'加重' };
  }

  // 其余情况：维持，冲次数
  return { action:'maintain', weight:W_last, percent:'0.0',
    reason:`最高次数 ${R_top}，目标 ${Rmax}；最低 RIR ${RIR_min}。保持重量，冲次数`, tag:'保持' };
}

// 四舍五入到最近刻度
function roundToStep(value, step) {
  return Math.round(value / step) * step;
}

// 公式 17：Deload 检测
// 当本周（最近 7 天）Fatigue_n > 0.70 阈值时触发
function checkDeload() {
  const today = new Date();
  const weekAgo = new Date(today); weekAgo.setDate(weekAgo.getDate() - 6);
  const weekSess = DB.sessions.filter(s => {
    const d = new Date(s.date); return d >= weekAgo && d <= today;
  });
  if (weekSess.length === 0) return null;

  // 取所有肌群的最大疲劳值
  const muscles = [...new Set(DB.exercises.map(e => e.muscle))];
  let maxFat = 0;
  for (const mu of muscles) {
    const f = calcFatigueNorm(weekSess, mu, DB.exercises);
    if (f > maxFat) maxFat = f;
  }

  const threshold = 0.70;
  if (maxFat > threshold) {
    return { fatigue: maxFat, recovery: threshold };
  }
  return null;
}

// 公式 7：周容量检查（返回 'ok'|'low'|'high'）
function weeklyVolumeStatus(muscle) {
  const today = new Date();
  const weekAgo = new Date(today); weekAgo.setDate(weekAgo.getDate() - 6);
  const weekSess = DB.sessions.filter(s => new Date(s.date) >= weekAgo);
  let totalSets = 0;
  for (const sess of weekSess) {
    for (const entry of (sess.entries || [])) {
      const ex = getExercise(entry.exerciseId);
      if (ex && ex.muscle === muscle) totalSets += (entry.sets || []).length;
    }
  }
  if (totalSets < 10) return 'low';
  if (totalSets > 20) return 'high';
  return 'ok';
}

/* ==================== 循环周期 ==================== */

function getCycleInfo(dateStr) {
  const { type, startDate, trainDays: ctd, restDays: crd } = DB.settings.cycle;
  let trainDays, restDays;
  if (type === '3on1off') { trainDays = 3; restDays = 1; }
  else if (type === '4on1off') { trainDays = 4; restDays = 1; }
  else if (type === '5on2off') { trainDays = 5; restDays = 2; }
  else { trainDays = ctd || 3; restDays = crd || 1; }

  const start   = new Date(startDate);
  const current = new Date(dateStr);
  const diff    = Math.floor((current - start) / 86400000);
  const cycleLen = trainDays + restDays;
  const pos = ((diff % cycleLen) + cycleLen) % cycleLen;
  const isTraining = pos < trainDays;
  const dayLabel   = isTraining ? `第 ${pos + 1} 练习日` : `休息日`;
  return { isTraining, dayLabel, trainDays, restDays, cycleLen };
}

/* ==================== Tab 切换 ==================== */

function switchTab(tab) {
  ui.tab = tab;
  document.querySelectorAll('.tab').forEach(el => {
    el.classList.toggle('active', el.id === `tab-${tab}`);
    el.classList.toggle('hidden', el.id !== `tab-${tab}`);
  });
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  render();
}

/* ==================== 主渲染入口 ==================== */

function renderAll() {
  renderDeloadBanner();
  render();
}

function render() {
  if (ui.tab === 'record')   renderRecord();
  if (ui.tab === 'suggest')  renderSuggest();
  if (ui.tab === 'analysis') renderAnalysis();
}

function renderDeloadBanner() {
  const banner = document.getElementById('deload-banner');
  const dl = checkDeload();
  if (dl) {
    banner.classList.remove('hidden');
    banner.textContent = `本周疲劳指数 ${dl.fatigue.toFixed(2)} 超过阈值，建议减载：训练量降至 50%，强度保持`;
  } else {
    banner.classList.add('hidden');
  }
}

/* ==================== 今日训练焦点 ==================== */

function getTodaySplitInfo() {
  const split = DB.settings.trainingSplit;
  if (!split || split.length === 0) return null;
  const start = new Date(DB.settings.planStartDate || DB.settings.cycle.startDate);
  const today = new Date(todayStr());
  const diff  = Math.floor((today - start) / 86400000);
  const idx   = ((diff % split.length) + split.length) % split.length;
  return { focus: split[idx], dayNum: idx + 1, total: split.length };
}

function renderTodayFocus() {
  const wrap = document.getElementById('today-focus-wrap');
  if (!wrap) return;
  const info = getTodaySplitInfo();
  if (!info) {
    wrap.innerHTML = DB.settings.onboardingDone ? '' :
      `<div class="today-setup-prompt">
        <span>还未设置训练计划</span>
        <button class="secondary-btn today-setup-btn" id="btn-setup-plan">立即设置 →</button>
      </div>`;
    return;
  }
  const isRest = /休息/u.test(info.focus);
  const goalText = { bulk:'增肌', strength:'增力', cut:'减脂' };
  const goalCls  = { bulk:'goal-bulk', strength:'goal-strength', cut:'goal-cut' };
  const g = DB.settings.userGoal;
  const goalBadge = g ? `<span class="goal-tag ${goalCls[g]||'goal-bulk'}">${goalText[g]||''}</span>` : '';
  wrap.innerHTML = `<div class="today-focus-banner${isRest ? ' rest' : ''}">
    <span class="today-focus-label">${isRest ? '今日休息' : '今日训练'}</span>
    <span class="today-focus-name">${info.focus}</span>
    <span class="today-focus-day">循环第 ${info.dayNum}/${info.total} 天</span>
    ${goalBadge}
    <button class="today-edit-btn" id="btn-edit-plan">修改计划</button>
  </div>`;
}

/* ==================== 记录 Tab ==================== */

// 只刷新进行中的训练区域，不碰历史列表
function renderActiveSessionOnly() {
  const wrap = document.getElementById('active-sess-wrap');
  if (!wrap) return;
  wrap.innerHTML = ui.session ? renderActiveSession() : '';
}

// 只刷新历史记录列表，不碰进行中的训练
function renderHistoryOnly() {
  const hist = document.getElementById('sess-history');
  if (!hist) return;
  const sorted = [...DB.sessions].sort((a, b) => b.date.localeCompare(a.date));
  if (sorted.length === 0 && !ui.session) {
    hist.innerHTML = `<div class="empty-state">还没有记录。先添加一个动作，做完第一组再回来。</div>`;
  } else {
    hist.innerHTML = sorted.map(renderSessionCard).join('');
  }
}

// 全量刷新（仅用于保存/取消等需要同时更新两者的场景）
function renderRecord() {
  renderTodayFocus();
  renderActiveSessionOnly();
  renderHistoryOnly();
}

function renderActiveSession() {
  const sess = ui.session;
  const info = getCycleInfo(sess.date);
  const goal = sess.goal || 'bulk';

  let html = `<div class="active-session-wrap fade-in">
    <div class="active-session-head">
      <label for="sess-date">日期</label>
      <input type="date" id="sess-date" value="${sess.date}" aria-label="训练日期">
      <span class="cycle-info">${info.dayLabel}</span>
    </div>
    <div class="goal-row">
      <span class="goal-label">本次目标</span>
      <button class="goal-btn${goal === 'bulk'     ? ' active' : ''}" data-goal="bulk">增肌</button>
      <button class="goal-btn${goal === 'strength' ? ' active' : ''}" data-goal="strength">增力</button>
      <button class="goal-btn${goal === 'cut'      ? ' active' : ''}" data-goal="cut">减脂</button>
    </div>`;

  // 动作条目
  html += (sess.entries || []).map((entry, idx) => renderEntryCard(entry, idx)).join('');

  html += `<div class="add-exercise-wrap">
      <button class="add-set-btn" id="btn-add-ex">+ 添加动作</button>
    </div>
    <div class="session-actions">
      <button class="primary-btn" id="btn-save-session">保存训练</button>
      <button class="secondary-btn" id="btn-cancel-session">取消</button>
    </div>
  </div>`;

  return html;
}

function renderScoreField(label, id, value, min, max, group) {
  const btns = Array.from({ length: max - min + 1 }, (_, i) => {
    const v = i + min;
    return `<button class="score-btn${v === value ? ' active' : ''}"
              data-group="${group}" data-field="${id}" data-val="${v}"
              aria-label="${label} ${v}">${v}</button>`;
  }).join('');
  return `<div class="recovery-field"><label>${label}</label><div class="score-btns">${btns}</div></div>`;
}

function renderEntryCard(entry, idx) {
  const ex = getExercise(entry.exerciseId);
  if (!ex) return '';
  const stColor = stateColor(entry.stateScore);
  const romOptions = [0.7, 0.8, 0.9, 1.0];

  let html = `<div class="entry-card" data-entry-idx="${idx}">
    <div class="entry-state-bar" style="background:${stColor}"></div>
    <div class="entry-main">
      <div class="entry-head">
        <span class="entry-ex-name">${ex.name}</span>
        <span class="entry-ex-info">${ex.muscle} · ${ex.limb === 'upper' ? '上肢' : '下肢'} · 目标 ${ex.targetReps[0]}–${ex.targetReps[1]} 次</span>
        ${renderVolumeWarn(ex.muscle)}
      </div>
      <div class="entry-controls">
        <div class="state-row">
          <label>状态</label>
          ${[0,1,2,3,4,5].map(v => `<button class="state-score-btn s${v}${entry.stateScore === v ? ' active' : ''}"
            data-entry-idx="${idx}" data-state="${v}" aria-label="状态评分 ${v}">${v}</button>`).join('')}
        </div>
        <div class="rom-row">
          <label>幅度</label>
          ${romOptions.map(r => `<button class="rom-btn${entry.romFactor === r ? ' active' : ''}"
            data-entry-idx="${idx}" data-rom="${r}">${r}</button>`).join('')}
        </div>
      </div>
      <div class="sets-table" id="sets-${idx}">
        ${(entry.sets || []).map((s, si) => renderSetRow(s, si, idx)).join('')}
      </div>
      <button class="add-set-btn" data-add-set="${idx}">+ 加一组</button>
      ${ui.sessionSaved ? renderEntryFeedback(entry, ex) : ''}
    </div>
    <button class="entry-remove-btn" data-remove-entry="${idx}" aria-label="移除动作">×</button>
  </div>`;
  return html;
}

function renderSetRow(set, si, entryIdx) {
  return `<div class="set-row" data-set-row="${si}">
    <span class="set-num">${si + 1}</span>
    <div class="set-input-group">
      <label for="w-${entryIdx}-${si}">kg</label>
      <input type="number" class="set-input" id="w-${entryIdx}-${si}"
        data-entry="${entryIdx}" data-set="${si}" data-field="weight"
        value="${set.weight}" min="0" step="0.5" aria-label="重量">
      <span style="color:var(--text-dim);font-size:12px">×</span>
      <label for="r-${entryIdx}-${si}">次</label>
      <input type="number" class="set-input" id="r-${entryIdx}-${si}"
        data-entry="${entryIdx}" data-set="${si}" data-field="reps"
        value="${set.reps}" min="1" max="50" aria-label="次数">
      <span style="color:var(--text-dim);font-size:12px;margin-left:4px">RIR</span>
      <div class="rir-btns">
        ${[0,1,2,3,4,5].map(r => `<button class="rir-btn${set.rir === r ? ' active' : ''}"
          data-entry="${entryIdx}" data-set="${si}" data-rir="${r}"
          aria-label="RIR ${r}">${r}</button>`).join('')}
      </div>
    </div>
    <button class="del-set-btn" data-del-set="${si}" data-del-entry="${entryIdx}"
      aria-label="删除第 ${si+1} 组">×</button>
  </div>`;
}

function renderVolumeWarn(muscle) {
  const status = weeklyVolumeStatus(muscle);
  if (status === 'low')  return `<span class="volume-warn warn-low">容量不足</span>`;
  if (status === 'high') return `<span class="volume-warn warn-high">超出收益区间</span>`;
  return '';
}

// 判断当前次数是否符合目标区间
function getGoalRMHint(goal, sets) {
  if (!sets || sets.length === 0) return null;
  const g = goal || DB.settings.userGoal || 'bulk';
  const ranges = {
    bulk:     { min: 6,  max: 12, label: '增肌 6–12次' },
    strength: { min: 1,  max: 5,  label: '增力 1–5次' },
    cut:      { min: 12, max: 20, label: '减脂 12–20次' },
  };
  const range = ranges[g] || ranges.bulk;
  const avgReps = sets.reduce((s, set) => s + set.reps, 0) / sets.length;
  if (avgReps < range.min - 0.5) {
    return { ok: false, msg: `平均 ${avgReps.toFixed(0)} 次/组，低于${range.label}，建议减轻重量` };
  }
  if (avgReps > range.max + 0.5) {
    return { ok: false, msg: `平均 ${avgReps.toFixed(0)} 次/组，高于${range.label}，建议适当加重` };
  }
  return { ok: true, msg: `次数符合${range.label}目标 ✓` };
}

function renderEntryFeedback(entry, ex) {
  const sets = entry.sets || [];
  if (sets.length === 0) return '';
  const E  = calcE(entry.stateScore);
  const Tex = calcTex(sets, entry.romFactor, E);
  const EV  = calcEV(sets);
  const Stim = calcStimulus(sets);

  const goal = ui.session?.goal || DB.settings.userGoal || 'bulk';
  const dl = checkDeload();
  const sugg = getSuggestion(ex, !!dl, goal);
  const rmHint = getGoalRMHint(goal, sets);

  let suggHtml = '';
  if (sugg) {
    const cls = sugg.action === 'increase' ? 'suggest-increase' :
                sugg.action === 'decrease' ? 'suggest-decrease' : 'suggest-maintain';
    const arrow = sugg.action === 'increase' ? '↑' : sugg.action === 'decrease' ? '↓' : '→';
    suggHtml = `<div class="feedback-suggest">
      <span class="suggest-arrow ${cls}">${arrow}</span>
      <span class="suggest-weight ${cls} num"> 下次建议 ${sugg.weight}kg（${sugg.percent}%）</span>
      <div class="feedback-reason">${sugg.reason}</div>
    </div>`;
  }

  const rmHtml = rmHint ? `<div class="rm-hint ${rmHint.ok ? 'rm-hint-ok' : 'rm-hint-warn'}">${rmHint.msg}</div>` : '';

  return `<div class="entry-feedback">
    <div class="feedback-metrics num">
      T ${Tex.toFixed(0)} · EV ${EV.toFixed(2)} · Stim ${Stim.toFixed(0)}
    </div>
    ${rmHtml}
    ${suggHtml}
  </div>`;
}

function renderSessionCard(sess) {
  // 有氧训练卡片
  if (sess.type === 'cardio') {
    return `<div class="session-card" data-sess-id="${sess.id}">
      <div class="session-card-header" data-toggle-sess="${sess.id}" tabindex="0" role="button"
          aria-expanded="false" style="border-left: 4px solid var(--blue)">
        <span class="session-date num">${sess.date}</span>
        <span class="session-cycle-badge" style="background:var(--blue-bg);color:var(--blue-text)">有氧</span>
        <span class="session-summary cardio-badge">${sess.duration}min · ${sess.calories}kcal</span>
      </div>
      <div class="session-body" id="body-${sess.id}">
        <div class="cardio-summary-row">
          <div class="stat-card"><div class="stat-label">时长</div><div class="stat-value num">${sess.duration}<span class="stat-unit"> 分钟</span></div></div>
          <div class="stat-card"><div class="stat-label">消耗</div><div class="stat-value num">${sess.calories}<span class="stat-unit"> kcal</span></div></div>
        </div>
        <div style="margin-top:8px;display:flex;gap:8px">
          <button class="danger-btn" data-del-sess="${sess.id}">删除此次有氧</button>
        </div>
      </div>
    </div>`;
  }

  // 力量训练卡片
  const entryCount = (sess.entries || []).length;
  const exNames = (sess.entries || []).map(e => {
    const ex = getExercise(e.exerciseId); return ex ? ex.name : '';
  }).filter(Boolean).join('、');
  const info = getCycleInfo(sess.date);
  const minState = (sess.entries || []).reduce((m, e) => Math.min(m, e.stateScore ?? 3), 5);
  const goal = sess.goal || 'bulk';
  const goalText = { bulk:'增肌', strength:'增力', cut:'减脂' };
  const goalCls  = { bulk:'goal-bulk', strength:'goal-strength', cut:'goal-cut' };
  const goalHtml = `<span class="goal-tag ${goalCls[goal]||'goal-bulk'}">${goalText[goal]||'增肌'}</span>`;

  return `<div class="session-card" data-sess-id="${sess.id}">
    <div class="session-card-header" data-toggle-sess="${sess.id}" tabindex="0" role="button"
        aria-expanded="false" style="border-left: 4px solid ${stateColor(minState)}">
      <span class="session-date num">${sess.date}</span>
      <span class="session-cycle-badge">${info.dayLabel}</span>
      ${goalHtml}
      <span class="session-summary">${entryCount} 个动作 · ${exNames.slice(0, 30)}${exNames.length > 30 ? '…' : ''}</span>
    </div>
    <div class="session-body" id="body-${sess.id}">
      ${(sess.entries || []).map(e => renderEntryRow(e)).join('')}
      <div style="margin-top:8px;display:flex;gap:8px">
        <button class="danger-btn" data-del-sess="${sess.id}">删除此次训练</button>
      </div>
    </div>
  </div>`;
}

function renderEntryRow(entry) {
  const ex = getExercise(entry.exerciseId);
  if (!ex) return '';
  const sets = entry.sets || [];
  const E  = calcE(entry.stateScore);
  const Tex = calcTex(sets, entry.romFactor, E);
  const EV  = calcEV(sets);
  const Stim = calcStimulus(sets);
  const HI  = calcHypertrophyIndex(Tex, EV, 0.5, 1);

  return `<div class="ex-row">
    <div class="ex-state-bar" style="background:${stateColor(entry.stateScore)}"></div>
    <div>
      <div class="ex-name">${ex.name}</div>
      <div class="ex-muscle">${ex.muscle}</div>
    </div>
    <div class="sets-inline">${formatSets(sets)}</div>
    <div class="ex-metrics num">
      T ${Tex.toFixed(0)}<br>EV ${EV.toFixed(2)}<br>HI ${HI.toFixed(0)}
    </div>
  </div>`;
}

/* ==================== 记录 Tab 事件（一次性初始化，不重复绑定） ==================== */

function setupRecordEvents() {
  const tab = document.getElementById('tab-record');

  // 工具栏按钮：静态元素，直接绑定一次
  document.getElementById('btn-new-session').addEventListener('click', startNewSession);
  document.getElementById('btn-exercises').addEventListener('click', openExerciseLibrary);
  document.getElementById('btn-cardio').addEventListener('click', startCardioSession);

  // 今日焦点区域：按钮由 renderTodayFocus 动态插入，需用委托
  document.getElementById('today-focus-wrap')?.addEventListener('click', e => {
    if (e.target.id === 'btn-setup-plan' || e.target.id === 'btn-edit-plan') showOnboarding();
  });

  // 点击事件委托：绑定在静态父元素 tab 上，一次性，不随渲染重建
  tab.addEventListener('click', e => {
    const t = e.target;

    // 进行中训练的操作按钮
    if (t.id === 'btn-save-session')   { saveSession(); return; }
    if (t.id === 'btn-cancel-session') { cancelSession(); return; }
    if (t.id === 'btn-add-ex')         { openExercisePicker(); return; }

    // 目标切换（减脂/增肌）
    if (t.dataset.goal !== undefined && ui.session) {
      ui.session.goal = t.dataset.goal;
      tab.querySelectorAll('.goal-btn')
         .forEach(b => b.classList.toggle('active', b.dataset.goal === t.dataset.goal));
      return;
    }

    // 状态评分
    if (t.dataset.state !== undefined && t.dataset.entryIdx !== undefined) {
      const idx = parseInt(t.dataset.entryIdx), val = parseInt(t.dataset.state);
      if (!ui.session?.entries[idx]) return;
      ui.session.entries[idx].stateScore = val;
      tab.querySelectorAll(`.state-score-btn[data-entry-idx="${idx}"]`)
         .forEach(b => b.classList.toggle('active', parseInt(b.dataset.state) === val));
      const bar = tab.querySelector(`.entry-card[data-entry-idx="${idx}"] .entry-state-bar`);
      if (bar) bar.style.background = stateColor(val);
      return;
    }

    // ROM 系数
    if (t.dataset.rom !== undefined && t.dataset.entryIdx !== undefined) {
      const idx = parseInt(t.dataset.entryIdx), val = parseFloat(t.dataset.rom);
      if (!ui.session?.entries[idx]) return;
      ui.session.entries[idx].romFactor = val;
      tab.querySelectorAll(`.rom-btn[data-entry-idx="${idx}"]`)
         .forEach(b => b.classList.toggle('active', parseFloat(b.dataset.rom) === val));
      return;
    }

    // RIR 选择
    if (t.dataset.rir !== undefined && t.dataset.entry !== undefined && t.dataset.set !== undefined) {
      const ei = parseInt(t.dataset.entry), si = parseInt(t.dataset.set), rir = parseInt(t.dataset.rir);
      if (!ui.session?.entries[ei]?.sets[si]) return;
      ui.session.entries[ei].sets[si].rir = rir;
      tab.querySelectorAll(`.rir-btn[data-entry="${ei}"][data-set="${si}"]`)
         .forEach(b => b.classList.toggle('active', parseInt(b.dataset.rir) === rir));
      return;
    }

    // 加一组
    if (t.dataset.addSet !== undefined) { addSet(parseInt(t.dataset.addSet)); return; }

    // 删除组
    if (t.dataset.delSet !== undefined && t.dataset.delEntry !== undefined) {
      const ei = parseInt(t.dataset.delEntry), si = parseInt(t.dataset.delSet);
      if (!ui.session?.entries[ei]) return;
      ui.session.entries[ei].sets.splice(si, 1);
      const setsEl = document.getElementById(`sets-${ei}`);
      if (setsEl) setsEl.innerHTML = ui.session.entries[ei].sets.map((s, i) => renderSetRow(s, i, ei)).join('');
      return;
    }

    // 移除动作（只重渲染 active-sess-wrap，不动历史列表）
    if (t.dataset.removeEntry !== undefined) {
      const idx = parseInt(t.dataset.removeEntry);
      ui.session.entries.splice(idx, 1);
      renderActiveSessionOnly();
      return;
    }

    // 展开/折叠历史记录
    if (t.dataset.toggleSess) {
      const body = document.getElementById(`body-${t.dataset.toggleSess}`);
      if (body) {
        const open = body.classList.toggle('open');
        t.setAttribute('aria-expanded', String(open));
      }
      return;
    }

    // 删除历史记录（只刷新历史列表）
    if (t.dataset.delSess) {
      if (confirm('删除此次训练记录？')) {
        DB.sessions = DB.sessions.filter(s => s.id !== t.dataset.delSess);
        saveData();
        renderHistoryOnly();
      }
    }
  });

  // 输入变化委托（重量/次数/日期）
  tab.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'sess-date' && ui.session) {
      ui.session.date = t.value;
      const badge = tab.querySelector('.cycle-info');
      if (badge) badge.textContent = getCycleInfo(t.value).dayLabel;
      return;
    }
    if (t.classList.contains('set-input') && ui.session) {
      const ei = parseInt(t.dataset.entry), si = parseInt(t.dataset.set), f = t.dataset.field;
      if (!isNaN(ei) && !isNaN(si) && f && ui.session.entries[ei]?.sets[si]) {
        ui.session.entries[ei].sets[si][f] = parseFloat(t.value) || 0;
      }
    }
  });
}

function cancelSession() {
  if (confirm('取消此次训练？数据不会保存')) {
    ui.session = null;
    ui.sessionSaved = false;
    renderActiveSessionOnly();
    renderHistoryOnly();
  }
}

function startNewSession() {
  if (ui.session && !confirm('丢弃当前未保存的训练？')) return;
  ui.session = {
    id: genId('s'),
    date: todayStr(),
    cycleDay: 0,
    goal: DB.settings.userGoal || 'bulk',
    entries: [],
  };
  ui.sessionSaved = false;
  renderActiveSessionOnly(); // 只刷新训练区域，不动历史列表
}

function addSet(entryIdx) {
  if (!ui.session || !ui.session.entries[entryIdx]) return;
  const entry = ui.session.entries[entryIdx];
  const sets  = entry.sets;
  let newSet;
  if (sets.length > 0) {
    // 智能预填：继承上一组重量和次数
    const last = sets[sets.length - 1];
    newSet = { weight: last.weight, reps: last.reps, rir: 2 };
  } else {
    // 第一组：取该动作上一次训练末组重量
    const lastEntries = getLastEntries(entry.exerciseId, 1);
    if (lastEntries.length > 0) {
      const lastSets = lastEntries[0].entry.sets || [];
      if (lastSets.length > 0) {
        const last = lastSets[lastSets.length - 1];
        newSet = { weight: last.weight, reps: last.reps, rir: 2 };
      }
    }
    if (!newSet) newSet = { weight: 40, reps: 10, rir: 2 };
  }
  entry.sets.push(newSet);

  // 局部更新：只刷新该 sets 容器，不重渲整个 Tab
  const setsEl = document.querySelector(`#sets-${entryIdx}`);
  if (setsEl) {
    setsEl.innerHTML = entry.sets.map((s, i) => renderSetRow(s, i, entryIdx)).join('');
    // 输入变化由 setupRecordEvents 的委托统一处理，无需再次绑定
  }
}

function saveSession() {
  if (!ui.session) return;
  // 从 DOM 同步最新输入值
  syncInputsFromDOM();

  if ((ui.session.entries || []).length === 0) {
    alert('至少添加一个动作'); return;
  }
  for (const entry of ui.session.entries) {
    if ((entry.sets || []).length === 0) {
      const ex = getExercise(entry.exerciseId);
      alert(`${ex ? ex.name : '某动作'} 没有任何组次数据`); return;
    }
  }

  // 计算 cycleDay
  const info = getCycleInfo(ui.session.date);
  ui.session.cycleDay = info.dayLabel;

  // 检查是否已有同日记录
  const existing = DB.sessions.find(s => s.date === ui.session.date);
  if (existing) {
    if (!confirm(`${ui.session.date} 已有训练记录，覆盖？`)) return;
    DB.sessions = DB.sessions.filter(s => s.date !== ui.session.date);
  }

  DB.sessions.push(JSON.parse(JSON.stringify(ui.session)));
  saveData();
  ui.sessionSaved = true;
  renderDeloadBanner();
  renderActiveSessionOnly(); // 刷新显示反馈
  renderHistoryOnly();       // 更新历史列表
}

// 从 DOM 同步 number input 的最新值到 ui.session
function syncInputsFromDOM() {
  if (!ui.session) return;
  document.querySelectorAll('.set-input').forEach(inp => {
    const ei = parseInt(inp.dataset.entry);
    const si = parseInt(inp.dataset.set);
    const f  = inp.dataset.field;
    if (isNaN(ei) || isNaN(si) || !f) return;
    if (!ui.session.entries[ei] || !ui.session.entries[ei].sets[si]) return;
    ui.session.entries[ei].sets[si][f] = parseFloat(inp.value) || 0;
  });
}

/* ==================== 动作库弹窗 ==================== */

function openExerciseLibrary() {
  openModal('动作库', renderExLibHTML(), bindExLibEvents);
}

function renderExLibHTML() {
  const rows = DB.exercises.map(ex => `
    <div class="ex-lib-item" data-ex-id="${ex.id}">
      <span class="ex-lib-name">${ex.name}</span>
      <span class="ex-lib-meta">${ex.muscle}</span>
      <span class="ex-lib-equip">${ex.limb === 'upper' ? '上肢' : '下肢'}</span>
      <div class="ex-lib-actions">
        <button class="icon-btn" data-edit-ex="${ex.id}">编辑</button>
        <button class="danger-btn" data-del-ex="${ex.id}">删除</button>
      </div>
    </div>`).join('');
  return `<div id="ex-list">${rows}</div>
    <div style="margin-top:14px">
      <button class="primary-btn" id="btn-add-ex-lib">+ 新增动作</button>
    </div>
    <div id="ex-form-wrap"></div>`;
}

// 就地刷新动作库列表，不关闭弹窗
function refreshExLibList() {
  const listEl = document.getElementById('ex-list');
  if (!listEl) return;
  listEl.innerHTML = DB.exercises.map(ex => `
    <div class="ex-lib-item" data-ex-id="${ex.id}">
      <span class="ex-lib-name">${ex.name}</span>
      <span class="ex-lib-meta">${ex.muscle}</span>
      <span class="ex-lib-equip">${ex.limb === 'upper' ? '上肢' : '下肢'}</span>
      <div class="ex-lib-actions">
        <button class="icon-btn" data-edit-ex="${ex.id}">编辑</button>
        <button class="danger-btn" data-del-ex="${ex.id}">删除</button>
      </div>
    </div>`).join('');
}

function bindExLibEvents() {
  const mc = document.getElementById('modal-content');
  mc.querySelector('#btn-add-ex-lib')?.addEventListener('click', () => showExForm(null));
  mc.addEventListener('click', e => {
    if (e.target.dataset.editEx) { showExForm(e.target.dataset.editEx); return; }
    if (e.target.dataset.delEx) {
      const id = e.target.dataset.delEx;
      if (confirm('删除此动作？相关训练记录不受影响')) {
        DB.exercises = DB.exercises.filter(ex => ex.id !== id);
        saveData();
        refreshExLibList();                          // 就地刷新，不重开弹窗
        const fw = document.getElementById('ex-form-wrap');
        if (fw) fw.innerHTML = '';
      }
    }
  });
}

function showExForm(exId) {
  const ex = exId ? getExercise(exId) : null;
  const formWrap = document.getElementById('ex-form-wrap');
  if (!formWrap) return;

  // 从现有动作反查层级
  const parent    = ex ? getMuscleParent(ex.muscle) : null;
  const initLimb  = parent ? parent.limb  : 'upper';
  const initGroup = parent ? parent.group : Object.keys(MUSCLE_TREE.upper)[0];
  const initMuscle = ex ? ex.muscle : '';

  const buildGroupOpts = (limb, selGroup) => Object.keys(MUSCLE_TREE[limb] || {})
    .map(g => `<option value="${g}"${g === selGroup ? ' selected' : ''}>${g}</option>`).join('');

  const buildMuscleOpts = (limb, group, selMuscle) => {
    const subs = MUSCLE_TREE[limb]?.[group];
    if (!subs) return { html: `<option value="${group}">${group}</option>`, disabled: true };
    return {
      html: subs.map(s => `<option value="${s}"${s === selMuscle ? ' selected' : ''}>${s}</option>`).join(''),
      disabled: false,
    };
  };

  const initMu = buildMuscleOpts(initLimb, initGroup, initMuscle);

  formWrap.innerHTML = `
    <hr style="margin:14px 0;border-color:var(--border)">
    <h4 style="margin-bottom:12px;font-size:14px">${ex ? '编辑' : '新增'}动作</h4>
    <div class="form-field"><label>动作名称</label>
      <input type="text" id="ef-name" value="${ex ? ex.name : ''}" placeholder="如：杠铃卧推" maxlength="20"></div>
    <div class="form-row-3">
      <div class="form-field"><label>上/下肢</label>
        <select id="ef-limb">
          <option value="upper"${initLimb === 'upper' ? ' selected' : ''}>上肢</option>
          <option value="lower"${initLimb === 'lower' ? ' selected' : ''}>下肢</option>
        </select></div>
      <div class="form-field"><label>肌群</label>
        <select id="ef-group">${buildGroupOpts(initLimb, initGroup)}</select></div>
      <div class="form-field"><label>部位</label>
        <select id="ef-muscle-sel" ${initMu.disabled ? 'disabled' : ''}>${initMu.html}</select></div>
    </div>
    <div class="form-row">
      <div class="form-field"><label>器械类型</label>
        <select id="ef-equip">
          <option value="barbell"${ex && ex.equip === 'barbell' ? ' selected' : ''}>杠铃 (±2.5kg)</option>
          <option value="dumbbell"${ex && ex.equip === 'dumbbell' ? ' selected' : ''}>哑铃 (±2.0kg)</option>
          <option value="machine"${ex && ex.equip === 'machine' ? ' selected' : ''}>器械 (±5.0kg)</option>
        </select></div>
      <div class="form-field"><label>目标次数区间</label>
        <div style="display:flex;gap:6px;align-items:center">
          <input type="number" id="ef-rmin" value="${ex ? ex.targetReps[0] : 8}" min="1" max="50" style="width:60px;padding:8px;background:var(--bg3);border:1px solid var(--border);color:var(--text);border-radius:var(--radius)">
          <span style="color:var(--text-dim)">–</span>
          <input type="number" id="ef-rmax" value="${ex ? ex.targetReps[1] : 12}" min="1" max="50" style="width:60px;padding:8px;background:var(--bg3);border:1px solid var(--border);color:var(--text);border-radius:var(--radius)">
        </div></div>
    </div>
    <div class="form-actions">
      <button class="secondary-btn" id="btn-ex-cancel">取消</button>
      <button class="primary-btn" id="btn-ex-save">保存</button>
    </div>`;

  const limbSel   = document.getElementById('ef-limb');
  const groupSel  = document.getElementById('ef-group');
  const muscleSel = document.getElementById('ef-muscle-sel');

  function updateGroupOpts() {
    const limb = limbSel.value;
    groupSel.innerHTML = buildGroupOpts(limb, '');
    updateMuscleOpts();
  }
  function updateMuscleOpts() {
    const { html, disabled } = buildMuscleOpts(limbSel.value, groupSel.value, '');
    muscleSel.innerHTML = html;
    muscleSel.disabled  = disabled;
  }

  limbSel.addEventListener('change',  updateGroupOpts);
  groupSel.addEventListener('change', updateMuscleOpts);

  formWrap.querySelector('#btn-ex-cancel')?.addEventListener('click', () => { formWrap.innerHTML = ''; });
  formWrap.querySelector('#btn-ex-save')?.addEventListener('click',  () => saveExForm(exId));
}

function saveExForm(exId) {
  const name   = document.getElementById('ef-name')?.value.trim();
  const limb   = document.getElementById('ef-limb')?.value;
  const muscle = document.getElementById('ef-muscle-sel')?.value;
  const equip  = document.getElementById('ef-equip')?.value;
  const rmin   = parseInt(document.getElementById('ef-rmin')?.value) || 8;
  const rmax   = parseInt(document.getElementById('ef-rmax')?.value) || 12;

  if (!name || !muscle) { alert('名称和部位必填'); return; }

  if (exId) {
    const ex = getExercise(exId);
    if (ex) { ex.name = name; ex.muscle = muscle; ex.limb = limb; ex.equip = equip; ex.targetReps = [rmin, rmax]; }
  } else {
    DB.exercises.push({ id: genId('ex'), name, muscle, limb, equip, targetReps: [rmin, rmax] });
  }
  saveData();
  refreshExLibList();                             // 就地刷新，不重开弹窗
  const fw = document.getElementById('ex-form-wrap');
  if (fw) fw.innerHTML = '';
}

/* ==================== 有氧记录 ==================== */

function startCardioSession() {
  const content = `
    <div class="form-field"><label>时长（分钟）</label>
      <input type="number" id="cardio-duration" value="30" min="1" max="300"></div>
    <div class="form-field"><label>估计消耗（千卡）</label>
      <input type="number" id="cardio-calories" value="200" min="0" max="3000"></div>
    <div class="form-field"><label>日期</label>
      <input type="date" id="cardio-date" value="${todayStr()}"></div>
    <div class="form-actions">
      <button class="secondary-btn" id="btn-cardio-cancel">取消</button>
      <button class="primary-btn" id="btn-cardio-save">保存有氧</button>
    </div>`;
  openModal('记录有氧', content, () => {
    document.getElementById('btn-cardio-cancel')?.addEventListener('click', closeModal);
    document.getElementById('btn-cardio-save')?.addEventListener('click', saveCardioSession);
  });
}

function saveCardioSession() {
  const duration = parseInt(document.getElementById('cardio-duration')?.value) || 0;
  const calories = parseInt(document.getElementById('cardio-calories')?.value) || 0;
  const date     = document.getElementById('cardio-date')?.value || todayStr();

  if (duration <= 0) { alert('请输入训练时长'); return; }

  const existing = DB.sessions.find(s => s.date === date && s.type === 'cardio');
  if (existing && !confirm(`${date} 已有有氧记录，覆盖？`)) return;
  if (existing) DB.sessions = DB.sessions.filter(s => !(s.date === date && s.type === 'cardio'));

  DB.sessions.push({ id: genId('cardio'), type: 'cardio', date, duration, calories, entries: [] });
  saveData();
  closeModal();
  renderHistoryOnly();
}

/* ==================== 动作选择器 ==================== */

function openExercisePicker() {
  const content = `<div id="ex-pick-list">
    ${DB.exercises.map(ex => `
      <div class="ex-pick-item" data-pick-ex="${ex.id}" tabindex="0" role="button">
        <span class="ex-pick-name">${ex.name}</span>
        <span class="ex-pick-muscle">${ex.muscle}</span>
        <span class="ex-pick-limb">${ex.limb === 'upper' ? '上肢' : '下肢'}</span>
      </div>`).join('')}
  </div>`;
  openModal('选择动作', content, () => {
    document.getElementById('modal-content').addEventListener('click', e => {
      const row = e.target.closest('[data-pick-ex]');
      if (row) {
        addExerciseToSession(row.dataset.pickEx);
        closeModal();
      }
    });
  });
}

function addExerciseToSession(exId) {
  if (!ui.session) return;
  if (ui.session.entries.some(e => e.exerciseId === exId)) {
    alert('该动作已在本次训练中'); return;
  }
  const entry = { exerciseId: exId, stateScore: 3, romFactor: 1.0, sets: [], note: '' };
  ui.session.entries.push(entry);
  const idx = ui.session.entries.length - 1;

  // 局部插入：把新动作卡片插到"添加动作"按钮之前，不重建整个 Tab
  const addWrap = document.querySelector('.add-exercise-wrap');
  if (addWrap) {
    const div = document.createElement('div');
    div.innerHTML = renderEntryCard(entry, idx);
    addWrap.parentNode.insertBefore(div.firstElementChild, addWrap);
  } else {
    // 回退：active-sess-wrap 不存在时全量刷新
    renderActiveSessionOnly();
  }
}

/* ==================== 建议 Tab ==================== */

function renderSuggest() {
  const tab = document.getElementById('tab-suggest');
  const dl  = checkDeload();

  let html = `<div class="suggest-header">基于最近训练数据，逐动作给出下次建议重量。理由来自确定性公式，不是黑箱。</div>`;

  // 找到有历史记录的动作
  const exWithData = DB.exercises.filter(ex => getLastEntries(ex.id, 1).length > 0);

  if (exWithData.length === 0) {
    html += `<div class="empty-state">还没有训练记录。完成第一次训练后再来查看建议。</div>`;
  } else {
    html += exWithData.map(ex => renderSuggestCard(ex, dl)).join('');
  }

  tab.innerHTML = html;
}

function renderSuggestCard(ex, dl) {
  const lastTwo = getLastEntries(ex.id, 1);
  if (lastTwo.length === 0) return '';
  const { entry: last, session: lastSess } = lastTwo[0];
  const sets = last.sets || [];
  const goal = lastSess.goal || 'bulk';
  const sugg = getSuggestion(ex, !!dl, goal);
  if (!sugg) return '';

  const stColor = stateColor(last.stateScore);
  const setsStr = sets.map(s => `${s.weight}×${s.reps} R${s.rir}`).join('  ');
  const tagCls  = sugg.action === 'increase' ? 'tag-increase' : sugg.action === 'decrease' ? 'tag-decrease' : 'tag-maintain';
  const clsWeight = sugg.action === 'increase' ? 'increase' : sugg.action === 'decrease' ? 'decrease' : 'maintain';
  const arrow = sugg.action === 'increase' ? '↑' : sugg.action === 'decrease' ? '↓' : '→';
  const goalTextMap = { bulk:'增肌', strength:'增力', cut:'减脂' };
  const goalClsMap  = { bulk:'goal-bulk', strength:'goal-strength', cut:'goal-cut' };
  const goalHtml = `<span class="goal-tag ${goalClsMap[goal]||'goal-bulk'}">${goalTextMap[goal]||'增肌'}</span>`;

  return `<div class="suggest-card">
    <div class="suggest-state-bar" style="background:${stColor}"></div>
    <div class="suggest-body">
      <div class="suggest-ex-name">${ex.name}
        <span class="suggest-tag ${tagCls}">${sugg.tag}</span>
        ${goalHtml}
      </div>
      <div class="suggest-ex-meta">${ex.muscle} · 目标 ${ex.targetReps[0]}–${ex.targetReps[1]} 次 · 上次 ${lastSess.date}</div>
      <div class="suggest-last-session num">${setsStr}</div>
      <div class="suggest-result">
        <span class="suggest-arrow">${arrow}</span>
        <span class="suggest-weight ${clsWeight} num">${sugg.weight}kg</span>
        <span class="suggest-pct num">（${sugg.percent}%）</span>
        <div class="suggest-reason">${sugg.reason}</div>
      </div>
    </div>
  </div>`;
}

/* ==================== 分析 Tab ==================== */

function renderAnalysis() {
  const tab = document.getElementById('tab-analysis');
  const [yr, mo] = ui.month.split('-').map(Number);
  const monthLabel = `${yr} 年 ${mo} 月`;

  // 月度统计卡片
  const monthSess = DB.sessions.filter(s => s.date.startsWith(ui.month));
  const totalSets = monthSess.reduce((n, s) =>
    n + (s.entries || []).reduce((e, en) => e + (en.sets || []).length, 0), 0);
  const compliance = calcCompliance();

  tab.innerHTML = `
    <div class="month-nav">
      <button id="btn-prev-month" aria-label="上月">◀</button>
      <span id="month-label">${monthLabel}</span>
      <button id="btn-next-month" aria-label="下月">▶</button>
    </div>
    <div class="stats-row">
      <div class="stat-card"><div class="stat-label">训练次数</div><div class="stat-value num">${monthSess.length}<span class="stat-unit"> 次</span></div></div>
      <div class="stat-card"><div class="stat-label">总组数</div><div class="stat-value num">${totalSets}<span class="stat-unit"> 组</span></div></div>
      <div class="stat-card"><div class="stat-label">依从率</div><div class="stat-value num">${compliance.toFixed(0)}<span class="stat-unit">%</span></div></div>
    </div>

    <div class="chart-card">
      <div class="chart-title">e1RM 趋势</div>
      <div class="chart-canvas-wrap"><canvas id="chart-e1rm" class="tall"></canvas></div>
    </div>
    <div class="chart-card">
      <div class="chart-title">周训练容量（Volume = Σ W×R）</div>
      <div class="chart-canvas-wrap"><canvas id="chart-vol"></canvas></div>
    </div>
    <div class="chart-card">
      <div class="chart-title">有效容量 EV（有效组数，参考区间 10–20）</div>
      <div class="chart-canvas-wrap"><canvas id="chart-ev"></canvas></div>
    </div>
    <div class="chart-card">
      <div class="chart-title">疲劳 vs 恢复</div>
      <div class="chart-canvas-wrap"><canvas id="chart-fatigue"></canvas></div>
    </div>
    <div class="chart-card">
      <div class="chart-title">月度进步总评</div>
      <div id="progress-summary-wrap"></div>
      <div class="chart-canvas-wrap"><canvas id="chart-progress"></canvas></div>
    </div>`;

  tab.querySelector('#btn-prev-month').addEventListener('click', () => {
    const [y, m] = ui.month.split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    ui.month = d.toISOString().slice(0, 7);
    renderAnalysis();
  });
  tab.querySelector('#btn-next-month').addEventListener('click', () => {
    const [y, m] = ui.month.split('-').map(Number);
    const d = new Date(y, m, 1);
    ui.month = d.toISOString().slice(0, 7);
    renderAnalysis();
  });

  // 延迟绘制图表（确保 canvas 已渲染）
  requestAnimationFrame(() => drawCharts());
}

function drawCharts() {
  const { drawE1RM, drawVolume, drawEV, drawFatigue, drawProgress } = window.GymCharts;
  const s = DB.sessions, e = DB.exercises, m = ui.month;

  drawE1RM(document.getElementById('chart-e1rm'), s, e, m);
  drawVolume(document.getElementById('chart-vol'), s, e, m);
  drawEV(document.getElementById('chart-ev'), s, e, m);
  drawFatigue(document.getElementById('chart-fatigue'), s, e, m);
  drawProgress(document.getElementById('chart-progress'), s, e, m,
    document.getElementById('progress-summary-wrap'));

  // ResizeObserver：窗口变化时重绘
  ui.observers.forEach(ob => ob.disconnect());
  ui.observers = [];
  ['chart-e1rm','chart-vol','chart-ev','chart-fatigue','chart-progress'].forEach((id, i) => {
    const canvas = document.getElementById(id);
    if (!canvas) return;
    const obs = new ResizeObserver(() => {
      [drawE1RM, drawVolume, drawEV, drawFatigue, drawProgress][i](
        canvas, s, e, m,
        i === 4 ? document.getElementById('progress-summary-wrap') : undefined
      );
    });
    obs.observe(canvas.parentElement);
    ui.observers.push(obs);
  });
}

// 计算依从率
function calcCompliance() {
  const [yr, mo] = ui.month.split('-').map(Number);
  const startDate = new Date(yr, mo - 1, 1);
  const endDate   = new Date(yr, mo, 0);
  const today     = new Date();
  const effectiveEnd = endDate < today ? endDate : today;

  let trainDays = 0, recordedDays = 0;
  const d = new Date(startDate);
  while (d <= effectiveEnd) {
    const info = getCycleInfo(d.toISOString().slice(0, 10));
    if (info.isTraining) {
      trainDays++;
      const ds = d.toISOString().slice(0, 10);
      if (DB.sessions.some(s => s.date === ds)) recordedDays++;
    }
    d.setDate(d.getDate() + 1);
  }
  return trainDays > 0 ? recordedDays / trainDays * 100 : 0;
}

/* ==================== 设置弹窗 ==================== */

function openSettings() {
  const s = DB.settings;
  const content = `
    <div class="form-field"><label>训练周期模式</label>
      <select id="set-cycle-type">
        <option value="3on1off"${s.cycle.type === '3on1off' ? ' selected' : ''}>练3休1</option>
        <option value="4on1off"${s.cycle.type === '4on1off' ? ' selected' : ''}>练4休1</option>
        <option value="5on2off"${s.cycle.type === '5on2off' ? ' selected' : ''}>练5休2</option>
        <option value="custom"${s.cycle.type === 'custom' ? ' selected' : ''}>自定义</option>
      </select></div>
    <div class="form-field"><label>周期开始日期</label>
      <input type="date" id="set-start-date" value="${s.cycle.startDate}"></div>
    <div class="form-row">
      <div class="form-field"><label>杠铃最小片 (kg)</label>
        <input type="number" id="set-step-bar" value="${s.plateStep.barbell}" step="0.5" min="0.5"></div>
      <div class="form-field"><label>哑铃最小片 (kg)</label>
        <input type="number" id="set-step-dumb" value="${s.plateStep.dumbbell}" step="0.5" min="0.5"></div>
      <div class="form-field"><label>器械最小格 (kg)</label>
        <input type="number" id="set-step-mach" value="${s.plateStep.machine}" step="1" min="1"></div>
    </div>
    <div class="form-actions">
      <button class="secondary-btn" id="btn-set-cancel">取消</button>
      <button class="primary-btn" id="btn-set-save">保存设置</button>
    </div>`;
  openModal('设置', content, () => {
    document.getElementById('btn-set-cancel')?.addEventListener('click', closeModal);
    document.getElementById('btn-set-save')?.addEventListener('click', () => {
      DB.settings.cycle.type      = document.getElementById('set-cycle-type').value;
      DB.settings.cycle.startDate = document.getElementById('set-start-date').value;
      DB.settings.plateStep.barbell  = parseFloat(document.getElementById('set-step-bar').value) || 2.5;
      DB.settings.plateStep.dumbbell = parseFloat(document.getElementById('set-step-dumb').value) || 2.0;
      DB.settings.plateStep.machine  = parseFloat(document.getElementById('set-step-mach').value) || 5.0;
      saveData();
      closeModal();
    });
  });
}

/* ==================== 弹窗系统 ==================== */

function openModal(title, content, bindFn) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-content').innerHTML = content;
  document.getElementById('modal').classList.remove('hidden');
  if (bindFn) bindFn();
}

function closeModal() {
  document.getElementById('modal').classList.add('hidden');
  document.getElementById('modal-content').innerHTML = '';
}

/* ==================== 全局事件 ==================== */

function setupGlobalEvents() {
  // Tab 切换（桌面侧边栏 + 移动端底部）
  document.querySelectorAll('.nav-btn[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // 导出
  document.getElementById('btn-export')?.addEventListener('click', exportData);

  // 导入
  document.getElementById('file-import')?.addEventListener('change', e => {
    if (e.target.files[0]) importData(e.target.files[0]);
    e.target.value = '';
  });

  // 设置
  document.getElementById('btn-settings')?.addEventListener('click', openSettings);

  // 关闭弹窗
  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('modal')?.addEventListener('click', e => {
    if (e.target === document.getElementById('modal')) closeModal();
  });

  // 键盘 Escape 关闭弹窗
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
  });
}

/* ==================== 引导向导 ==================== */

function showOnboarding() {
  const config = {
    goal:     DB.settings.userGoal     || null,
    duration: DB.settings.planDuration || 12,
    split:    DB.settings.trainingSplit?.length
                ? [...DB.settings.trainingSplit]
                : ['胸/三头', '背/二头', '肩', '腿', '休息'],
  };
  showOnboardStep1(config);
}

function showOnboardStep1(config) {
  const goalDefs = [
    { key:'bulk',     icon:'💪', name:'增肌', sub:'6–12 次/组，打造肌肉体积' },
    { key:'strength', icon:'🏋️', name:'增力', sub:'1–5 次/组，提升最大力量' },
    { key:'cut',      icon:'🔥', name:'减脂', sub:'12–20 次/组，配合热量赤字' },
  ];
  const content = `
    <div class="onboard-desc">回答几个问题，让系统帮你更精准地追踪训练。</div>
    <div class="onboard-goal-grid">
      ${goalDefs.map(d => `
        <button class="onboard-goal-btn${config.goal === d.key ? ' selected' : ''}" data-goal="${d.key}">
          <div class="ob-icon">${d.icon}</div>
          <div class="ob-name">${d.name}</div>
          <div class="ob-sub">${d.sub}</div>
        </button>`).join('')}
    </div>
    <div class="form-field" style="margin-top:20px">
      <label>计划持续时间</label>
      <div style="display:flex;align-items:center;gap:8px">
        <input type="number" id="ob-duration" value="${config.duration}" min="4" max="52" step="1"
               style="width:80px;padding:9px 12px;background:var(--bg);border:1.5px solid var(--border);color:var(--text);border-radius:var(--radius);font-size:16px;font-weight:700">
        <span style="color:var(--text-dim);font-size:14px">周</span>
      </div>
    </div>
    <div class="form-actions">
      <button class="secondary-btn" id="ob-skip">跳过</button>
      <button class="primary-btn" id="ob-next-1"${config.goal ? '' : ' disabled'}>下一步 →</button>
    </div>`;

  openModal('第 1 步 / 2：确定目标', content, () => {
    const mc = document.getElementById('modal-content');
    const nextBtn = mc.querySelector('#ob-next-1');
    mc.querySelectorAll('.onboard-goal-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        config.goal = btn.dataset.goal;
        mc.querySelectorAll('.onboard-goal-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        nextBtn.disabled = false;
      });
    });
    mc.querySelector('#ob-skip')?.addEventListener('click', () => {
      DB.settings.onboardingDone = true;
      saveData();
      closeModal();
      renderAll();
    });
    nextBtn.addEventListener('click', () => {
      config.duration = parseInt(mc.querySelector('#ob-duration').value) || 12;
      showOnboardStep2(config);
    });
  });
}

function showOnboardStep2(config) {
  const PRESETS = ['胸/三头', '背/二头', '肩', '腿/股四', '全身', '手臂', '休息'];

  function buildRows() {
    return config.split.map((day, i) => `
      <div class="split-day-row">
        <span class="split-day-num">第 ${i + 1} 天</span>
        <input type="text" class="split-day-input" data-idx="${i}" value="${day}"
               placeholder="如：胸/三头 或 休息">
        <button class="split-remove-btn" data-remove="${i}" aria-label="删除">×</button>
      </div>`).join('');
  }

  const content = `
    <div class="onboard-desc">按训练循环顺序填写，系统每天自动推算今天练哪个部位。</div>
    <div class="preset-chips">
      ${PRESETS.map(p => `<button class="preset-chip" data-preset="${p}">${p}</button>`).join('')}
    </div>
    <div id="split-list" style="margin-top:12px">${buildRows()}</div>
    <button class="secondary-btn add-day-btn" id="ob-add-day" style="width:100%;margin-top:8px">＋ 添加一天</button>
    <div class="form-actions" style="margin-top:16px">
      <button class="secondary-btn" id="ob-back">← 上一步</button>
      <button class="primary-btn" id="ob-finish">完成设置 ✓</button>
    </div>`;

  openModal('第 2 步 / 2：训练安排', content, () => {
    const mc = document.getElementById('modal-content');

    function syncInputs() {
      mc.querySelectorAll('.split-day-input').forEach(inp => {
        config.split[parseInt(inp.dataset.idx)] = inp.value;
      });
    }
    function refresh() {
      const listEl = mc.querySelector('#split-list');
      if (listEl) listEl.innerHTML = buildRows();
    }

    mc.addEventListener('click', e => {
      if (e.target.id === 'ob-back')  { syncInputs(); showOnboardStep1(config); return; }
      if (e.target.id === 'ob-add-day') {
        syncInputs(); config.split.push(''); refresh();
        const ins = mc.querySelectorAll('.split-day-input');
        if (ins.length) ins[ins.length - 1].focus();
        return;
      }
      if (e.target.dataset.remove !== undefined) {
        syncInputs();
        config.split.splice(parseInt(e.target.dataset.remove), 1);
        refresh(); return;
      }
      if (e.target.dataset.preset) {
        const focused = [...mc.querySelectorAll('.split-day-input')]
          .find(inp => inp === document.activeElement);
        if (focused) {
          focused.value = e.target.dataset.preset;
          config.split[parseInt(focused.dataset.idx)] = e.target.dataset.preset;
        } else {
          syncInputs(); config.split.push(e.target.dataset.preset); refresh();
        }
        return;
      }
      if (e.target.id === 'ob-finish') {
        syncInputs();
        const clean = config.split.map(s => s.trim()).filter(Boolean);
        if (clean.length === 0) { alert('请至少添加一个训练日'); return; }
        DB.settings.userGoal      = config.goal;
        DB.settings.planDuration  = config.duration;
        DB.settings.trainingSplit = clean;
        DB.settings.planStartDate = DB.settings.planStartDate || todayStr();
        DB.settings.onboardingDone = true;
        saveData();
        closeModal();
        renderAll();
      }
    });
  });
}

/* ==================== 初始化 ==================== */

function init() {
  DB = loadData();
  setupGlobalEvents();
  setupRecordEvents(); // 记录 Tab 事件委托，只绑定一次
  if (!DB.settings.onboardingDone) {
    showOnboarding();
    renderAll(); // 先渲染背景内容
  } else {
    renderAll();
  }
}

document.addEventListener('DOMContentLoaded', init);
