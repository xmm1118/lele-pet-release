/**
 * 记账解析回归（2026-12-06）：node ci/expense-test.mjs 跑。
 * 每条：句子 → 期望 kind（expense / todo / 其他），expense 再对金额和币种。
 */
import { parseRules } from '../src/assistant/parser';
import { maybeExpense } from '../src/assistant/life-parser';

type Want = { kind: string; amount?: number; currency?: string };
const CASES: [string, Want][] = [
  ['记账 午饭 35', { kind: 'expense', amount: 35 }],
  ['午饭35', { kind: 'expense', amount: 35 }],
  ['打车花了二十', { kind: 'expense', amount: 20 }],
  ['三十五块', { kind: 'expense', amount: 35 }],
  ['RM12', { kind: 'expense', amount: 12, currency: 'MYR' }],
  ['记账', { kind: 'expense', amount: 0 }],
  ['记一笔', { kind: 'expense', amount: 0 }],
  ['记个账', { kind: 'expense', amount: 0 }],
  ['花了钱', { kind: 'expense', amount: 0 }],
  ['买了3本书花了90', { kind: 'expense', amount: 90 }],
  ['买菜花了一百二', { kind: 'expense', amount: 120 }],
  ['奶茶一块五', { kind: 'expense', amount: 1.5 }],
  ['Grab 打车 RM 15.5', { kind: 'expense', amount: 15.5, currency: 'MYR' }],
  ['午饭12马币', { kind: 'expense', amount: 12, currency: 'MYR' }],
  ['午饭 12 令吉', { kind: 'expense', amount: 12, currency: 'MYR' }],
  ['买咖啡 $5', { kind: 'expense', amount: 5, currency: 'USD' }],
  ['订阅花了20美元', { kind: 'expense', amount: 20, currency: 'USD' }],
  ['房租2000', { kind: 'expense', amount: 2000 }],
  ['话费充了50', { kind: 'expense', amount: 50 }],
  ['在瑞幸买咖啡18', { kind: 'expense', amount: 18 }],
  ['用微信付了45.8 打印', { kind: 'expense', amount: 45.8 }],
  ['记下 午饭35', { kind: 'expense', amount: 35 }],
  ['房租交了3000', { kind: 'expense', amount: 3000 }],
  ['番茄5块', { kind: 'expense', amount: 5 }],
  ['¥20 早餐', { kind: 'expense', amount: 20 }],
  ['花了两千五买显示器', { kind: 'expense', amount: 2500 }],
  // 下面这些应该仍是待办 / 别的
  ['明天交报告', { kind: 'todo' }],
  ['买菜', { kind: 'todo' }],
  ['明天去买书', { kind: 'todo' }],
  ['明天下午3点交督导材料', { kind: 'todo' }],
  ['下周交学费5000', { kind: 'todo' }],
  ['花了两个小时写报告', { kind: 'todo' }],
  ['看书30分钟', { kind: 'todo' }],
  ['12月10号前交论文', { kind: 'todo' }],
  ['给学生发第3章作业', { kind: 'todo' }],
  ['打车去机场', { kind: 'todo' }],
  ['请客吃饭', { kind: 'todo' }],
  ['开会讨论预算', { kind: 'todo' }],
  ['作业交了', { kind: 'done' }],
  ['专注25分钟 写论文', { kind: 'pomo' }],
  ['灵感：花30块买个台灯放书桌', { kind: 'idea' }],
  ['喝了一杯咖啡', { kind: 'habit' }],
  ['跑步30分钟', { kind: 'habit' }],
  ['午饭吃了番茄炒蛋', { kind: 'meal' }],
];

const now = new Date('2026-12-06T22:00:00+08:00');
let fail = 0;
const rows: string[] = [];
for (const [text, want] of CASES) {
  const r = parseRules(text, { now, mode: 'office' }) as { kind: string; expense?: { amount: number; currency?: string; goods: string; category: string; note?: string } };
  let ok = r.kind === want.kind;
  if (ok && want.kind === 'expense') ok = r.expense!.amount === want.amount && (r.expense!.currency || '') === (want.currency || '');
  if (!ok) fail++;
  const got = r.kind === 'expense' ? `expense ${r.expense!.currency || '¥'}${r.expense!.amount} 「${r.expense!.goods}」${r.expense!.category}` : r.kind;
  rows.push(`${ok ? '✓' : '✗'} ${text.padEnd(18, '　')} → ${got}${!ok ? `   （期望 ${want.kind}${want.amount != null ? ' ' + want.amount : ''}）` : ''}`);
}
// 规则判成待办、但值得问大模型的
const ASK = ['今天打车好贵', '充电宝租金', '明天交报告', '明天下午3点交督导材料'];
for (const t of ASK) rows.push(`  maybeExpense(${t}) = ${maybeExpense(t)}`);
console.log(rows.join('\n'));
console.log(fail ? `\n${fail} 条不对` : `\n全部 ${CASES.length} 条通过`);
if (fail) process.exitCode = 1;
