/**
 * 聊天模式回归（2026-12-15）：node ci/chatq-test.mjs 跑。
 * 话题按时段挑、不重复、同组只出一个、每题 3 个选项；频率区间；什么时候不弹；模板回复和心情映射。
 */
import { blockReason, flavor, moodOf, nextDelay, pickQuestions, templateReply, TOPICS, type GateCtx, type PickCtx } from '../src/chatq/topics';

let fail = 0;
let n = 0;
const check = (name: string, ok: boolean, got?: unknown) => { n++; if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  得到 ${JSON.stringify(got)}`}`); };
const seeded = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m);
const base = (h: number, extra: Partial<PickCtx> = {}): PickCtx => ({ now: at(h), charId: 'lele', off: [], recent: [], todos: [{ id: 't1', title: '改工程制图作业' }, { id: 't2', title: '写基金本子' }], ...extra });

// 1) 每题正好 3 个选项、1–3 道、同组（吃）只一个，跑 300 次不同种子和钟点
let bad = '';
for (let s = 1; s <= 300 && !bad; s++) {
  const h = 8 + (s % 15);
  const qs = pickQuestions({ ...base(h), rnd: seeded(s) });
  if (qs.length < 1 || qs.length > 3) bad = `题数 ${qs.length} @${h}`;
  if (qs.some((q) => q.opts.length !== 3)) bad = `选项不是 3 个 @${h}`;
  if (new Set(qs.map((q) => q.topic)).size !== qs.length) bad = `同一话题重复 @${h}`;
  if (qs.filter((q) => ['lunch', 'ate', 'dinner'].includes(q.topic)).length > 1) bad = `吃饭话题出了两个 @${h}`;
}
check('300 次：1–3 道、每题 3 选项、不重复、吃饭类只一个', !bad, bad);

// 2) 时段：早上 9 点不问晚饭/睡觉；傍晚 17:30 不问「今天最想做的一件」；晚饭只在 16:30–19
const topicsAt = (h: number, m = 0) => { const s = new Set<string>(); for (let k = 1; k < 200; k++) pickQuestions({ ...base(h), now: at(h, m), rnd: seeded(k) }).forEach((q) => s.add(q.topic)); return s; };
const t9 = topicsAt(9);
check('9 点不问晚饭、几点睡、小确幸', !t9.has('dinner') && !t9.has('sleep') && !t9.has('joy'), [...t9]);
check('9 点会问今天最想做的一件', t9.has('one'), [...t9]);
const t1730 = topicsAt(17, 30);
check('17:30 会问晚饭、不问最想做的一件', t1730.has('dinner') && !t1730.has('one'), [...t1730]);
const t2130 = topicsAt(21, 30);
check('21:30 会问几点睡，不问喝水和晚饭', t2130.has('sleep') && !t2130.has('water') && !t2130.has('dinner'), [...t2130]);

// 3) 不重复：刚问过心情（1 小时前）就不再出心情；关掉的话题不出
const recent = [{ id: 'mood', at: at(15).getTime() - 3600_000 }];
const tr = new Set<string>(); for (let k = 1; k < 200; k++) pickQuestions({ ...base(15), recent, off: ['chat'], rnd: seeded(k) }).forEach((q) => tr.add(q.topic));
check('1 小时前问过心情 → 不再问心情', !tr.has('mood'), [...tr]);
check('关掉「角色闲聊」→ 不出闲聊', !tr.has('chat'), [...tr]);
const allOff = pickQuestions({ ...base(15), off: TOPICS.map((t) => t.id) });
check('全关了 → 一道都没有', allOff.length === 0, allOff);

// 4) 今天最想做的一件：选项先用她的待办，带 todoIds
const one = pickQuestions({ ...base(9), off: TOPICS.filter((t) => t.id !== 'one').map((t) => t.id) })[0];
check('最想做的一件：前两项是待办、第三项补默认', one?.opts[0] === '改工程制图作业' && one?.opts[1] === '写基金本子' && one?.todoIds?.[0] === 't1' && one?.todoIds?.[2] === null, one);

// 5) 角色闲聊：真理医生/白厄有自己的题，猫有喵
const chatOf = (charId: string) => pickQuestions({ ...base(15), charId, off: TOPICS.filter((t) => t.id !== 'chat').map((t) => t.id), rnd: seeded(7) })[0]?.q || '';
check('真理医生的闲聊是他的台词风格', /学到|理性|睡眠/.test(chatOf('ratio')), chatOf('ratio'));
check('猫的闲聊带喵', /喵/.test(chatOf('bcat')), chatOf('bcat'));

// 6) 频率区间
const d = (f: 'low' | 'mid' | 'high' | undefined, r: number) => nextDelay(f, () => r) / 60_000;
check('中（默认）45–90 分钟', d(undefined, 0) === 45 && d('mid', 0.999) <= 90 && d('mid', 0.999) > 89, [d(undefined, 0), d('mid', 0.999)]);
check('少 90–150、多 25–45', d('low', 0) === 90 && Math.round(d('low', 1)) === 150 && d('high', 0) === 25 && d('high', 1) === 45);

// 7) 什么时候不弹
const g = (x: Partial<GateCtx>): string => blockReason({ on: true, now: at(15).getTime(), hour: 15, pomoPhase: 'idle', flowRunning: false, fullscreen: false, idleSec: 0, ...x });
check('平时可以弹', g({}) === '', g({}));
check('番茄专注中不弹', g({ pomoPhase: 'focus' }) !== '');
check('番茄休息中也不弹', g({ pomoPhase: 'break' }) !== '');
check('全屏不弹', g({ fullscreen: true }) !== '');
check('勿扰到 16 点 → 不弹', g({ snooze: at(16).getTime() }) !== '');
check('5 分钟前刚聊过 → 不弹', g({ chatAt: at(15).getTime() - 5 * 60_000 }) !== '');
check('20 分钟前聊过 → 可以弹', g({ chatAt: at(15).getTime() - 20 * 60_000 }) === '');
check('离开电脑 10 分钟 → 不弹', g({ idleSec: 600 }) !== '');
check('早上 7 点、晚上 23:30 不弹', g({ hour: 7 }) !== '' && g({ hour: 23.5 }) !== '');
check('关掉 → 不弹', g({ on: false }) !== '');

// 8) 回复模板与心情映射
const mq = { topic: 'mood', q: '现在心情怎么样？', opts: ['挺好的 🙂', '一般般 😐', '有点烦 😣'], intent: 'mood' as const };
check('有点烦 → 安慰', /抱抱|辛苦/.test(templateReply({ q: mq, picked: ['有点烦 😣'], free: '' }, 'lele', () => 0)));
check('心情映射：有点烦 = 2 烦躁', JSON.stringify(moodOf({ q: mq, picked: ['有点烦 😣'], free: '' })) === JSON.stringify({ level: 2, feels: ['烦躁'], note: '' }));
check('没回答 → 不回、不记心情', templateReply({ q: mq, picked: [], free: '' }, 'lele') === '' && moodOf({ q: mq, picked: [], free: '' }) === null);
const dq = { topic: 'dinner', q: '晚饭吃什么？', opts: ['自己做', '点外卖', '食堂/外面吃'], intent: 'meal' as const };
check('晚饭随便 → 帮她挑一个', /吧！$/.test(templateReply({ q: { ...dq, opts: ['米饭套餐', '面/粉', '随便，你帮我挑'] }, picked: ['随便，你帮我挑'], free: '' }, 'lele', () => 0)));
check('猫的回复带喵', /喵～$/.test(flavor('好呀', 'bcat')));
check('真理医生回复不带～', !/～/.test(flavor('好呀～', 'ratio')));

console.log(fail ? `\n聊天模式 ${fail}/${n} 条不对` : `\n聊天模式 全部 ${n} 条通过`);
if (fail) process.exitCode = 1;
