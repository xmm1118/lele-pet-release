/**
 * 记账写飞书前裁列回归（2026-12-15）：node ci/expense-test.mjs 一起跑。
 * 起因：「70 人民币 娱乐 银行卡 hark充值 浦发」保存报 1254045 FieldNameNotFound——代码写了「source」列，她的「消费记录」表没有。
 * COLS = 2026-12-15 只读取到的「消费记录」tbl5MSKIFwDjh3TW 真实列名（没往表里写任何数据）。
 */
import { fitFields } from '../src/sync/fitFields';

const COLS = ['日期', '金额', '商品', '商家', '分类', '二级分类', '支付方式', '账户类型', '来源', '必要性', '是否计划内', '备注', '订阅类型', '预存金额', '会员到期日', '关联订阅', '照片', 'OCR原始文本', '是否可报销', '同行人', '关联项目P编号', '订阅总次数', '剩余次数', '剩余余额', '会员价', '原始分类'];
// 和 src/sync/life.ts saveExpense 拼出来的一样
const row = { 日期: 1797300000000, 金额: 70, 商品: 'hark充值 浦发', 商家: '', 分类: '娱乐', 支付方式: '银行卡', 备注: '原话：70 娱乐 银行卡 hark充值 浦发', source: 'human:lele', 来源: '银行卡' };
let fail = 0;
const check = (name: string, ok: boolean, got?: unknown) => { if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  得到 ${JSON.stringify(got)}`}`); };

const a = fitFields(row, COLS);
check('source 不写（表里没这列）', !('source' in a.fields), a.fields);
check('dropped 只有 source', a.dropped.join() === 'source', a.dropped);
check('商家空不写', !('商家' in a.fields), a.fields);
check('写的列全在表里', Object.keys(a.fields).every((k) => COLS.includes(k)), Object.keys(a.fields));
check('金额/分类/支付方式/来源都在', a.fields['金额'] === 70 && a.fields['分类'] === '娱乐' && a.fields['支付方式'] === '银行卡' && a.fields['来源'] === '银行卡', a.fields);
check('source 不进备注', a.fields['备注'] === row.备注, a.fields['备注']);

const b = fitFields({ ...row, 币种: '马币' }, COLS);
check('缺的文字列并进备注', String(b.fields['备注']).endsWith('币种：马币') && !('币种' in b.fields), b.fields['备注']);
const c = fitFields({ ...row, 币种: '马币' }, ['日期', '金额']);
check('备注列也没有就丢掉', Object.keys(c.fields).join() === '日期,金额', c.fields);
const d = fitFields(row, []);
check('没读到列名就原样写（交给飞书判断）', 'source' in d.fields && d.dropped.length === 0, d);

console.log(fail ? `\n裁列 ${fail} 条不对` : '\n裁列 9 条通过');
if (fail) process.exitCode = 1;
