/**
 * 聊天意图识别回归（2026-12-09）：node ci/intent-test.mjs 跑。
 * 起因：「待办：测试3D打印账号和实验步骤说明」被「步」认成运动步数打卡。
 * 每条：句子 → 期望 kind；habit 再对单位/数量，todo 再对标题。
 */
import { parseRules, todoHead } from '../src/assistant/parser';
import { stepCount } from '../src/assistant/life-parser';

type Want = { kind: string; unit?: string; amount?: number; title?: string; due?: boolean };
const CASES: [string, Want][] = [
  // 明写前缀 → 一律待办（优先于打卡、记账、完成）
  ['待办：测试3D打印账号和实验步骤说明', { kind: 'todo', title: '测试3D打印账号和实验步骤说明' }],
  ['待办:测试3D打印账号和实验步骤说明', { kind: 'todo', title: '测试3D打印账号和实验步骤说明' }],
  ['待办 跑步30分钟', { kind: 'todo', title: '跑步' }], // 30 分钟进预估时长
  ['todo: 买咖啡 18', { kind: 'todo' }],
  ['TODO 喝水', { kind: 'todo' }],
  ['提醒我买咖啡18块', { kind: 'todo' }],
  ['提醒我明天下午3点走8000步', { kind: 'todo' }],
  ['要做：作业交了', { kind: 'todo' }],
  ['待办：打卡读书', { kind: 'todo' }],
  ['待办：午饭35', { kind: 'todo' }],
  ['待办：记一下实验步骤', { kind: 'todo' }],
  ['帮我加个待办：整理3D打印机说明', { kind: 'todo' }],
  // 没前缀也不该是运动：步骤 / 一步 / 下一步 / 进步 / 打印 / 跑流程 / 跑通
  ['测试3D打印账号和实验步骤说明', { kind: 'todo' }],
  ['写实验步骤', { kind: 'todo' }],
  ['把操作步骤整理好发群里', { kind: 'todo' }],
  ['想想下一步怎么做', { kind: 'todo' }],
  ['先做第一步', { kind: 'todo' }],
  ['改第3步的说明', { kind: 'todo' }],
  ['写学生进步了多少的总结', { kind: 'todo' }],
  ['分3步走完成报告', { kind: 'todo' }],
  ['打印实验报告', { kind: 'todo' }],
  ['3D打印模型', { kind: 'todo' }],
  ['跑一下流程', { kind: 'todo' }],
  ['把部署脚本跑通了再说', { kind: 'todo' }],
  ['跑一下测试用例', { kind: 'todo' }],
  ['跑步机坏了报修', { kind: 'todo' }],
  ['健身房会员到期了要续费', { kind: 'todo', title: '健身房会员到期了要续费' }],
  // 截止词只在挨着日期时吃掉（2026-12-15：「到期」被当日期吞了）
  ['护照到期要换', { kind: 'todo', title: '护照到期要换' }],
  ['会员卡截止了要续', { kind: 'todo', title: '会员卡截止了要续' }],
  ['明天到期 交水电费', { kind: 'todo', title: '交水电费', due: true }],
  ['周五截止 交督导材料', { kind: 'todo', title: '交督导材料', due: true }],
  ['截止：周五交论文', { kind: 'todo', title: '交论文', due: true }],
  ['交报告 ddl 周五', { kind: 'todo', title: '交报告', due: true }],
  ['运动会报名表周五前交', { kind: 'todo' }],
  ['准备运动会的方案2小时', { kind: 'todo' }],
  // 真的在运动 → 打卡
  ['走了8000步', { kind: 'habit', unit: '步', amount: 8000 }],
  ['今天走了一万步', { kind: 'habit', unit: '步', amount: 10000 }],
  ['八千步', { kind: 'habit', unit: '步', amount: 8000 }],
  ['步数12000', { kind: 'habit', unit: '步', amount: 12000 }],
  ['今天步数一万二', { kind: 'habit', unit: '步', amount: 12000 }],
  ['散步6000步', { kind: 'habit', unit: '步', amount: 6000 }],
  ['跑步30分钟', { kind: 'habit', unit: '分钟', amount: 30 }],
  ['今天跑了5公里', { kind: 'habit', unit: '公里', amount: 5 }],
  ['健身一小时', { kind: 'habit', unit: '分钟', amount: 60 }],
  ['在健身房健身1小时', { kind: 'habit', unit: '分钟', amount: 60 }],
  ['跑步了', { kind: 'habit', unit: '次', amount: 1 }],
  ['游泳回来了', { kind: 'habit' }],
  ['运动打卡', { kind: 'habit' }],
  ['跳绳20分钟', { kind: 'habit', unit: '分钟', amount: 20 }],
  // 其他照旧
  ['午饭35', { kind: 'expense' }],
  ['喝了一杯咖啡', { kind: 'habit', unit: 'ml' }],
  ['打卡 读书', { kind: 'habit' }],
  ['作业交了', { kind: 'done' }],
  ['明天交报告', { kind: 'todo' }],
  ['今天要做什么', { kind: 'query' }],
  ['专注25分钟 写论文', { kind: 'pomo' }],
];

const now = new Date('2026-12-09T23:00:00+08:00');
let fail = 0;
const rows: string[] = [];
for (const [text, want] of CASES) {
  const r = parseRules(text, { now, mode: 'office' }) as { kind: string; habit?: { unit: string; amount: number; name: string }; todo?: { title: string; due: number | null } };
  let ok = r.kind === want.kind;
  if (ok && want.unit) ok = r.habit!.unit === want.unit;
  if (ok && want.amount != null) ok = r.habit!.amount === want.amount;
  if (ok && want.title) ok = r.todo!.title === want.title;
  if (ok && want.due) ok = !!r.todo!.due;
  if (!ok) fail++;
  const got = r.kind === 'habit' ? `habit ${r.habit!.name} ${r.habit!.amount}${r.habit!.unit}` : r.kind === 'todo' ? `todo「${r.todo!.title}」` : r.kind;
  rows.push(`${ok ? '✓' : '✗'} ${text.padEnd(20, '　')} → ${got}${ok ? '' : `   （期望 ${JSON.stringify(want)}）`}`);
}
// todoHead：问句不算前缀
const HEAD: [string, boolean][] = [['待办：xx', true], ['todo xx', true], ['提醒我xx', true], ['要做什么', false], ['待办有哪些', false], ['待办', false], ['todolist', false]];
for (const [t, w] of HEAD) { const ok = !!todoHead(t) === w; if (!ok) fail++; rows.push(`${ok ? '✓' : '✗'} todoHead(${t}) = ${!!todoHead(t)}`); }
const STEPS: [string, number | null][] = [['实验步骤', null], ['下一步', null], ['一步一步来', null], ['第3步', null], ['走了50步', 50], ['3000步', 3000], ['两万步', 20000], ['5k步', 5000], ['八千五百步', 8500], ['一万二步', 12000]];
for (const [t, w] of STEPS) { const g = stepCount(t); const ok = g === w; if (!ok) fail++; rows.push(`${ok ? '✓' : '✗'} stepCount(${t}) = ${g}`); }
console.log(rows.join('\n'));
const total = CASES.length + HEAD.length + STEPS.length;
console.log(fail ? `\n${fail} 条不对` : `\n全部 ${total} 条通过`);
if (fail) process.exitCode = 1;
