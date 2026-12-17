/**
 * 2026-12-15 三个功能的纯函数回归：node ci/misc-test.mjs 跑。
 * ① 状态机四数值（src/vitals/model.ts）② 打开软件就开工（src/appwatch/model.ts）③ 派活没点名时自动选目标（src/agent.ts autoPick）
 */
import { applyEvent, decay, DEFAULT_VCFG, freshState, idleBias, level, nagKey, vcfgOf, type VCfg } from '../src/vitals/model';
import { awCfgOf, freshAw, matchApp, step, PRESET_APPS, type AwCfg } from '../src/appwatch/model';
import { autoPick, taskCat } from '../src/agentPick';
import type { AgentHist } from '../src/agent';

let fail = 0;
let n = 0;
const check = (name: string, ok: boolean, got?: unknown) => { n++; if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  得到 ${JSON.stringify(got)}`}`); };
const H = 3_600_000;
const T0 = new Date(2026, 11, 15, 9).getTime();

// ── ① 四数值 ──
const on: VCfg = { ...DEFAULT_VCFG, on: true };
check('默认总开关关', vcfgOf(undefined).on === false && vcfgOf({}).hunger === true);
{
  const s = freshState(T0);
  const off = decay(s, T0 + 5 * H, DEFAULT_VCFG, { away: false, focus: false });
  check('关着时不掉', off.hunger === 80 && off.mood === 80 && off.energy === 80);
  const a = decay(s, T0 + 2 * H, on, { away: false, focus: false });
  check('干活 2 小时：饱腹 -12 心情 -8 精力 -10 好感不变', a.hunger === 68 && a.mood === 72 && a.energy === 70 && a.favor === 50, a);
  const f = decay(s, T0 + H, on, { away: false, focus: true });
  check('番茄专注时精力掉得快（-8/h）', f.energy === 72, f.energy);
  const r = decay({ ...s, energy: 20 }, T0 + 2 * H, on, { away: true, focus: false });
  check('离开电脑精力回升', r.energy === 44 && r.hunger === 74, r);
  const big = decay(s, T0 + 48 * H, on, { away: false, focus: false });
  check('最多按 12 小时算（关机一夜不饿到 0）', big.hunger === 8 && big.at === T0 + 48 * H, big.hunger);
  const only = decay(s, T0 + 2 * H, { ...on, hunger: false }, { away: false, focus: false });
  check('单独关掉的数值冻住', only.hunger === 80 && only.mood === 72);
}
{
  let s = freshState(T0);
  s = { ...s, hunger: 10, mood: 20 };
  const m = applyEvent(s, 'meal', on, T0);
  check('记一餐 饱腹+35', m.hunger === 45 && m.mood === 25 && m.xp === 3, m);
  const p1 = applyEvent(s, 'pet', on, T0);
  const p2 = applyEvent(p1, 'pet', on, T0 + 30_000);
  const p3 = applyEvent(p2, 'pet', on, T0 + 3 * 60_000);
  check('摸摸 2 分钟内只算一次', p1.mood === 24 && p2.mood === 24 && p3.mood === 28, [p1.mood, p2.mood, p3.mood]);
  const pom = applyEvent({ ...s, energy: 50 }, 'pomo', on, T0);
  check('完成番茄：心情+6 好感+3 精力-6', pom.mood === 26 && pom.favor === 53 && pom.energy === 44);
  check('上限 100', applyEvent({ ...s, hunger: 90 }, 'meal', on, T0).hunger === 100);
  check('关着时事件不改值', applyEvent(s, 'meal', DEFAULT_VCFG, T0).hunger === 10);
  check('等级：0→Lv1，20→Lv2，60→Lv3', level(0).lv === 1 && level(20).lv === 2 && level(59).lv === 2 && level(60).lv === 3 && level(65).cur === 5);
  check('冒泡挑最低的', nagKey(s, on, T0) === 'hunger');
  check('45 分钟内不重复提醒', nagKey({ ...s, warned: { hunger: T0 - 10 * 60_000 } }, on, T0) === 'mood');
  check('提醒开关关掉不冒泡', nagKey(s, { ...on, nag: false }, T0) === null);
  check('回到 35 以上清掉提醒记录', !('hunger' in applyEvent({ ...s, warned: { hunger: T0 } }, 'meal', on, T0).warned));
  const b0 = idleBias(s, DEFAULT_VCFG);
  check('关着 = 原来的动作权重', b0.sleepyMul === 1 && b0.w.wave === 3 && b0.w.stretch === 1);
  const tired = idleBias({ ...freshState(T0), energy: 10 }, on);
  check('精力低更快犯困、多伸懒腰', tired.sleepyMul > 2 && tired.w.stretch === 3);
  check('心情低不挥手', idleBias({ ...freshState(T0), mood: 10 }, on).w.wave === 0);
  check('心情好感都高多挥手', idleBias({ ...freshState(T0), mood: 90, favor: 80 }, on).w.wave === 7);
  check('「影响待机动作」关掉 = 原样', idleBias({ ...freshState(T0), energy: 10 }, { ...on, idle: false }).sleepyMul === 1);
}

// ── ② 打开软件就开工 ──
{
  const c: AwCfg = { ...awCfgOf({}), on: true };
  check('预置有 Photoshop/CSP/SAI/Krita/Blender/AutoCAD/Revit/SketchUp，没有 Procreate', ['Photoshop', 'Clip Studio Paint', 'SAI', 'Krita', 'Blender', 'AutoCAD', 'Revit', 'SketchUp'].every((x) => PRESET_APPS.some((a) => a.name === x)) && !PRESET_APPS.some((a) => /procreate/i.test(a.name)));
  check('默认关、2 分钟', awCfgOf(undefined).on === false && awCfgOf(undefined).min === 2);
  check('进程名不分大小写、.exe 可省', matchApp('photoshop.EXE', c.apps)?.id === 'ps' && matchApp('sai2.exe', c.apps)?.id === 'sai' && matchApp('chrome.exe', c.apps) === null);
  check('没勾的不算', matchApp('Rhino.exe', c.apps) === null);
  let s = freshAw();
  const feed = (proc: string, t: number, idle = 0, busy = false) => { const r = step(s, { t, proc, idle, pomoBusy: busy }, c); s = r.s; return r.act; };
  let fired = 0; let firstAt = 0;
  for (let t = 0; t <= 150_000; t += 5000) { const a = feed('Photoshop.exe', T0 + t); if (a?.type === 'fire') { fired++; firstAt = firstAt || t; } }
  check('连续用满 2 分钟触发一次', fired === 1 && firstAt === 120_000, { fired, firstAt });
  // 切走 10 秒再回来：不算离开、不重复触发
  feed('chrome.exe', T0 + 155_000); feed('chrome.exe', T0 + 160_000);
  const back = feed('Photoshop.exe', T0 + 165_000);
  check('切走 20 秒内回来不算离开、不再问', back === null && s.fired);
  // 真离开 → leave
  let leave: unknown = null;
  for (let t = 170_000; t <= 200_000; t += 5000) { const a = feed('chrome.exe', T0 + t); if (a?.type === 'leave') leave = leave || a; }
  check('离开 20 秒以上报离开', !!leave && (leave as { app: string }).app === 'ps', leave);
  // 换个时间重新开 Blender，中途离开电脑 → 不计
  s = freshAw();
  let f2 = 0;
  for (let t = 0; t <= 150_000; t += 5000) { const a = feed('blender.exe', T0 + t, t > 30_000 ? 200 : 0); if (a?.type === 'fire') f2++; }
  check('离开电脑（3 分钟没动）不算在用', f2 === 0);
  s = freshAw();
  let f3 = 0;
  for (let t = 0; t <= 150_000; t += 5000) { const a = feed('acad.exe', T0 + t, 0, true); if (a?.type === 'fire') f3++; }
  check('番茄进行中不问', f3 === 0);
  s = freshAw(); s.quietUntil = { revit: T0 + 10 * 60_000 };
  let f4 = 0;
  for (let t = 0; t <= 150_000; t += 5000) { const a = feed('Revit.exe', T0 + t); if (a?.type === 'fire') f4++; }
  check('「这次不用」后安静期内不问', f4 === 0);
  const offR = step(freshAw(), { t: T0, proc: 'Photoshop.exe', idle: 0, pomoBusy: false }, { ...c, on: false });
  check('总开关关：什么都不做', offR.act === null && offR.s.cur === '');
  const kept = awCfgOf({ apps: [{ id: 'x', name: 'X', match: 'x.exe', on: true, react: 'pomo' }], removed: ['ps'] });
  check('自己加的保留、删掉的预置不补回来、新预置补上', kept.apps[0].id === 'x' && !kept.apps.some((a) => a.id === 'ps') && kept.apps.some((a) => a.id === 'krita'));
}

// ── ③ 派活自动选目标 ──
{
  const T = [
    { id: 'trae', kind: 'trae-gui' as const, name: 'TRAE 宝', cwd: '', calib: { fx: 0.5, fy: 0.9 } },
    { id: 'claude', kind: 'claude-cli' as const, name: 'Claude Code', cwd: 'D:\\p', calib: null },
    { id: 'codex', kind: 'codex-cli' as const, name: 'Codex', cwd: '', calib: null },
    { id: 'workbuddy', kind: 'workbuddy-cli' as const, name: 'WorkBuddy', cwd: 'D:\\docs', calib: null },
    { id: 'dsh', kind: 'dsh-cli' as const, name: 'DeepSeek Harness', cwd: '', calib: null },
  ];
  check('分类：代码', taskCat('修一下登录 bug，顺便 git 提交') === 'code' && taskCat('把番茄钟页面的按钮改圆一点') === 'code');
  check('分类：文档', taskCat('把这几篇论文整理成综述大纲') === 'doc' && taskCat('写一份期末课程总结报告') === 'doc');
  check('分类：一般', taskCat('帮我想三个班会主题') === 'other');
  const a1 = autoPick('修一下登录 bug', T);
  check('写代码 → Claude Code（文件夹设好了的优先）', a1?.id === 'claude' && /写代码/.test(a1.reason) && /文件夹已设好/.test(a1.reason), a1);
  const a2 = autoPick('修一下登录 bug', T, [{ id: 'codex', at: T0, cat: 'code' }], {}, 'codex');
  check('都没设文件夹时按上次用的', autoPick('改仓库里的脚本', T.map((t) => ({ ...t, cwd: '' })), [{ id: 'codex', at: T0, cat: 'code' }])?.id === 'codex' && a2?.id === 'claude', a2);
  const a3 = autoPick('把这几篇论文整理成综述大纲', T);
  check('长文档/资料 → WorkBuddy', a3?.id === 'workbuddy' && /长文档/.test(a3.reason), a3);
  const hist: AgentHist[] = [1, 2, 3, 4].map((i) => ({ id: 'trae', at: T0 + i, cat: 'code' }));
  const a4 = autoPick('写个番茄钟页面', T, hist);
  check('同类活常派 TRAE 宝 → 按习惯选 TRAE 宝', a4?.id === 'trae' && /最近 4 次/.test(a4.reason), a4);
  const a5 = autoPick('帮我想三个班会主题', T, [{ id: 'trae', at: T0, cat: 'other' }, { id: 'trae', at: T0 + 1, cat: 'doc' }, { id: 'claude', at: T0 + 2, cat: 'code' }]);
  check('一般的活 → 用得最多的', a5?.id === 'trae' && /用得最多/.test(a5.reason), a5);
  const a6 = autoPick('帮我想三个班会主题', T);
  check('没有记录 → TRAE 宝兜底', a6?.id === 'trae', a6);
  check('一键改：给出别的目标、不含自己', !!a1 && a1.alts.length === 4 && !a1.alts.includes('claude'));
  const a7 = autoPick('修 bug', T.filter((t) => t.kind !== 'claude-cli' && t.kind !== 'codex-cli'));
  check('没有代码类目标时不崩、照样选一个', !!a7?.id, a7);
  check('没设文件夹的提示 ⚠', /⚠/.test(autoPick('改代码', [T[2]])!.reason));
}

console.log(`\n${n - fail}/${n} 通过`);
if (fail) process.exit(1);
