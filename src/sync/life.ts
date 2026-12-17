/**
 * 记账 / 喝水 / 运动打卡写进她的飞书「个人成长仪表盘」（和工作台同一套表、同一套规则）。
 * 习惯打卡：一天一个习惯一行；累计型（喝水 ml、运动分钟）在同一行往上加，子项明细记种类；达到配置表的目标值就勾「是否完成」。
 */
import { getStore, mutate, nowMs } from '../store';
import { api, feishuReady, tableId, uploadMedia } from './feishu';
import { fitFields } from './fitFields';
import { GIFT } from '../personal';
const LOCAL_MSG = GIFT ? '记好了（存在这台电脑上）' : '先记在本机（飞书还没连好）';
import { CURRENCY_CN, type DraftExpense, type DraftHabit } from '../assistant/life-parser';

/** 表号在 设置→数据同步 里（settings.feishu.expenseTableId 等），空了会按表名自动找 */
const need = async (k: 'expenseTableId' | 'habitTableId' | 'habitCfgTableId', name: string) => {
  const id = await tableId(k);
  if (!id) throw new Error(`飞书里没找到「${name}」表，去 设置→数据同步 填它的表号`);
  return id;
};

export interface HabitCfg { name: string; mode: string; target: number; unit: string; cat: string; period: string }
let cfgCache: { at: number; list: HabitCfg[] } | null = null;
const text = (v: unknown): string => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? (x as { text?: string }).text ?? '' : String(x))).join('') : v == null ? '' : String(v));
const num = (v: unknown): number => Number(text(v)) || 0;
const cfg = () => getStore().settings.feishu;
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** 她在工作台配置过的习惯（启用的），10 分钟缓存 */
export async function habitConfigs(): Promise<HabitCfg[]> {
  if (cfgCache && Date.now() - cfgCache.at < 600000) return cfgCache.list;
  if (!feishuReady()) return cfgCache?.list || [];
  try {
    const d = await api(cfg(), 'POST', `/tables/${await need('habitCfgTableId', '习惯配置表')}/records/search?page_size=200`, {});
    const list: HabitCfg[] = (d.items || [])
      .map((it: { fields: Record<string, unknown> }) => it.fields)
      .filter((f: Record<string, unknown>) => f['是否启用'] !== false)
      .map((f: Record<string, unknown>) => ({ name: text(f['习惯名称']), mode: text(f['打卡模式']) || 'simple', target: num(f['目标值']), unit: text(f['单位']), cat: text(f['分类']) || '健康', period: text(f['周期类型']) || 'daily' }))
      .filter((c: HabitCfg) => c.name);
    cfgCache = { at: Date.now(), list };
    return list;
  } catch { return cfgCache?.list || []; }
}

/** 表的列名，10 分钟缓存；读不到给空数组（fitFields 就原样写） */
const colCache = new Map<string, { at: number; names: string[] }>();
async function columns(tbl: string): Promise<string[]> {
  const c = colCache.get(tbl);
  if (c && Date.now() - c.at < 600000) return c.names;
  try {
    const names: string[] = [];
    let pt = '';
    for (let i = 0; i < 5; i++) {
      const d = await api(cfg(), 'GET', `/tables/${tbl}/fields?page_size=100${pt ? `&page_token=${pt}` : ''}`);
      names.push(...(d.items || []).map((x: { field_name: string }) => x.field_name));
      if (!d.has_more || !d.page_token) break;
      pt = d.page_token;
    }
    colCache.set(tbl, { at: Date.now(), names });
    return names;
  } catch { return c?.names || []; }
}

/** photo = 小票/付款截图：传成附件写进「照片」列（表里没有这列就不写） */
export async function saveExpense(e: DraftExpense, photo?: Blob): Promise<string> {
  await mutate((d) => {
    const x = d as unknown as { expenses?: (DraftExpense & { id: string })[] };
    (x.expenses ||= []).push({ ...e, id: `ex_${nowMs()}` });
    if (x.expenses.length > 500) x.expenses.splice(0, x.expenses.length - 500);
  });
  if (!feishuReady()) return LOCAL_MSG;
  const tbl = await need('expenseTableId', '消费记录');
  let pic: { file_token: string }[] | undefined;
  // 外币：表里有「币种」列就写进去，没有只写在备注（金额是原币，不换算）
  const foreign = e.currency && e.currency !== 'CNY' ? e.currency : '';
  // 先取表里真有的列，缺的列跳过或并进备注，不让整条失败（2026-12-15 source 列不存在 → 1254045）
  const fieldNames = await columns(tbl);
  const curCol = foreign ? fieldNames.find((f) => /^(币种|货币|币别)$/.test(f)) : undefined;
  if (photo) {
    try {
      if (fieldNames.includes('照片')) {
        const { shrinkImage, dataUrlToBlob } = await import('../meals');
        const blob = dataUrlToBlob(await shrinkImage(photo, 1600, 0.85));
        pic = [{ file_token: await uploadMedia(cfg(), cfg().appToken, blob, `bill-${new Date(e.date).toISOString().slice(0, 10)}-${nowMs()}.webp`) }];
      }
    } catch { /* 照片传不上不影响记账 */ }
  }
  const fit = fitFields({
    日期: e.date, 金额: e.amount, 商品: e.goods, 商家: e.merchant, 分类: e.category === '其他' ? undefined : e.category, 支付方式: e.pay, 备注: [`原话：${e.raw}`, foreign ? `币种：${CURRENCY_CN[foreign] || foreign}（金额 ${e.amount} 是原币，未换算成人民币）` : ''].filter(Boolean).join('；'), source: 'human:lele',
    ...(pic ? { 照片: pic } : {}),
    ...(curCol ? { [curCol]: CURRENCY_CN[foreign] || foreign } : {}),
    // 「来源」是单选（支付宝/微信/现金/银行卡），付款方式正好是其中一个就顺手填上
    ...(fieldNames.includes('来源') && /^(支付宝|微信|现金|银行卡)$/.test(e.pay || '') ? { 来源: e.pay } : {}),
  }, fieldNames);
  try {
    await api(cfg(), 'POST', `/tables/${tbl}/records`, { fields: fit.fields });
  } catch (err) {
    // 列表读到的是旧缓存、她刚删了列：重读一次列再写；还不行就照常报错
    if (!/1254045/.test(String(err))) throw err;
    colCache.delete(tbl);
    await api(cfg(), 'POST', `/tables/${tbl}/records`, { fields: fitFields(fit.fields, await columns(tbl)).fields });
  }
  return pic ? '已写进飞书「消费记录」，小票照片也存上了' : '已写进飞书「消费记录」';
}

/** 打卡：找今天这一行，累计型往上加，没有就新建 */
export async function saveHabit(h: DraftHabit): Promise<{ msg: string; total: number; target: number; done: boolean }> {
  const list = await habitConfigs();
  // 名字对不上她的配置时，按种类 / 大类去找（跑步→有氧、健身→力量…）
  const group = /跑|有氧|游泳|骑行|跳绳|快走|球|徒步|爬山/.test(h.sub) ? '有氧' : /健身|力量|撸铁/.test(h.sub) ? '力量' : /散步|走路|步/.test(h.sub) ? '散步' : '';
  const c = list.find((x) => x.name === h.name) || (h.sub ? list.find((x) => x.name.includes(h.sub) || (group && x.name.includes(group))) : undefined) || list.find((x) => x.name.includes(h.name) || h.name.includes(x.name));
  if (c) h.name = c.name;
  const mode = c?.mode || (h.unit === '次' ? 'simple' : 'cumulative');
  const target = c?.target || (h.name === '喝水' ? 2000 : 0);
  const unit = c?.unit || h.unit;
  const day = dayStart(h.date);
  await mutate((d) => {
    const x = d as unknown as { habitLogs?: (DraftHabit & { id: string })[] };
    (x.habitLogs ||= []).push({ ...h, id: `hb_${nowMs()}` });
    if (x.habitLogs.length > 800) x.habitLogs.splice(0, x.habitLogs.length - 800);
  });
  const localTotal = ((getStore() as unknown as { habitLogs?: DraftHabit[] }).habitLogs || []).filter((x) => x.name === h.name && dayStart(x.date) === day).reduce((a, x) => a + x.amount, 0);
  if (!feishuReady()) return { msg: LOCAL_MSG, total: localTotal, target, done: !!target && localTotal >= target };
  const HABIT_TABLE = await need('habitTableId', '习惯打卡');
  const found = await api(cfg(), 'POST', `/tables/${HABIT_TABLE}/records/search?page_size=20`, {
    filter: { conjunction: 'and', conditions: [{ field_name: '习惯名称', operator: 'is', value: [h.name] }, { field_name: '日期', operator: 'is', value: ['ExactDate', String(day)] }] },
  }).catch(() => ({ items: [] }));
  const row = (found.items || [])[0] as { record_id: string; fields: Record<string, unknown> } | undefined;
  const prevVal = row ? num(row.fields['累计值']) || num(row.fields['完成次数']) : 0;
  const prevCnt = row ? num(row.fields['完成次数']) : 0;
  let sub: Record<string, number> = {};
  try { sub = row ? JSON.parse(text(row.fields['子项明细']) || '{}') : {}; } catch { sub = {}; }
  if (h.sub) sub[h.sub] = (sub[h.sub] || 0) + h.amount;
  const cumulative = mode === 'cumulative';
  const value = cumulative ? prevVal + h.amount : mode === 'frequency' ? prevCnt + 1 : 1;
  const count = cumulative ? value : mode === 'frequency' ? prevCnt + 1 : 1;
  const done = target ? value >= target : true;
  const fields: Record<string, unknown> = {
    日期: day, 习惯名称: h.name, 习惯类型: c?.cat || '健康', 是否完成: done, 完成次数: count, 打卡模式: mode, 累计值: value, source: 'human:lele',
    ...(unit ? { 单位: unit } : {}),
    ...(Object.keys(sub).length ? { 子项明细: JSON.stringify(sub) } : {}),
    ...(h.note ? { 备注: [text(row?.fields['备注']), h.note].filter(Boolean).join('；') } : {}),
  };
  const fit = fitFields(fields, await columns(HABIT_TABLE)).fields;
  if (row) await api(cfg(), 'PUT', `/tables/${HABIT_TABLE}/records/${row.record_id}`, { fields: fit });
  else await api(cfg(), 'POST', `/tables/${HABIT_TABLE}/records`, { fields: fit });
  return { msg: '已写进飞书「习惯打卡」', total: value, target, done };
}
