/**
 * 小乐自己看图 / 读文字估一估（2026-12-06，照手机 67c300e/864e09e LeleSnap.kt）：
 *  - 三餐：餐别、食物、份量、估算热量、营养备注 → 三餐表（工作台 Base）。
 *  - 小票 / 付款截图：金额、商家、商品、分类、支付方式 → 消费记录，照片放进「照片」附件。
 * 用「设置 → 语音和生图」里硅基流动那把 Key（视觉 Qwen2.5-VL，文字走 rhythm/llm.ts）。估不出来就返回 null，草稿让她自己填。
 */
import { aiCfg, hfetch } from './ai';
import { IS_TAURI } from './platform';
import { askText, jsonOf } from './rhythm/llm';
import { CURRENCY_CN, EXPENSE_CATS } from './assistant/life-parser';

const VISION = ['Qwen/Qwen2.5-VL-72B-Instruct', 'Qwen/Qwen2.5-VL-32B-Instruct'];
type Mock = (prompt: string, img?: string) => string | Promise<string>;
const mock = (): Mock | undefined => (!IS_TAURI ? (globalThis as unknown as { __snapMock?: Mock }).__snapMock : undefined);

async function vision(prompt: string, img: string): Promise<string> {
  const mk = mock();
  if (mk) return mk(prompt, img);
  const a = aiCfg().asr;
  if (!a.key) return '';
  for (const model of VISION) {
    try {
      const r = await hfetch(`${a.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${a.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, temperature: 0.2, max_tokens: 400, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: img } }, { type: 'text', text: prompt }] }] }),
        timeoutMs: 60000,
      });
      if (!r.ok) continue;
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      const t = j.choices?.[0]?.message?.content || '';
      if (t) return t;
    } catch { /* 换下一个 */ }
  }
  return '';
}
const ask = async (prompt: string, img?: string) => (img ? vision(prompt, img) : (mock()?.(prompt) ?? askText('你是记录助手，只输出 JSON。', prompt, 400)));
export const snapReady = () => !!aiCfg().asr.key || !!mock();

const s = (o: Record<string, unknown>, k: string) => String(o[k] ?? '').trim();
const n = (o: Record<string, unknown>, k: string) => { const v = o[k]; const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(x) ? x : 0; };

export interface MealGuess { mealType: string; food: string; portion: string; kcal: number; nutri: string }
/** text = 她说的（可空），img = 实拍照片 dataURL（可空） */
export async function guessMeal(text: string, img: string | undefined, byClock: string): Promise<MealGuess | null> {
  const p = `你是营养记录助手。${img ? '看图认出这顿吃了什么。' : ''}${text ? `她说：${text}。` : ''}现在是 ${byClock} 时段。只回一个 JSON：{"餐别":"早餐/午餐/晚餐/零食 之一","食物":"逗号分隔的菜名","份量":"如 一碗、100g","估算热量":整数千卡,"营养备注":"一句话，蛋白质/蔬菜/油糖情况"}`;
  const o = jsonOf<Record<string, unknown>>(await ask(p, img).catch(() => ''), '{');
  if (!o) return null;
  return { mealType: s(o, '餐别'), food: s(o, '食物'), portion: s(o, '份量'), kcal: Math.round(n(o, '估算热量')), nutri: s(o, '营养备注') };
}

export interface BillGuess { amount: number; merchant: string; goods: string; category: string; pay: string; note: string }
export async function guessBill(text: string, img: string | undefined): Promise<BillGuess | null> {
  const p = `你是记账助手。${img ? '读这张小票或付款截图。' : ''}${text ? `她说：${text}。` : ''}只回一个 JSON：{"金额":数字,"商家":"","商品":"买了什么","分类":"${EXPENSE_CATS.join('/')} 之一","支付方式":"如 微信/支付宝/银行卡","备注":""}`;
  const o = jsonOf<Record<string, unknown>>(await ask(p, img).catch(() => ''), '{');
  if (!o) return null;
  const cat = s(o, '分类');
  return { amount: n(o, '金额'), merchant: s(o, '商家'), goods: s(o, '商品'), category: EXPENSE_CATS.includes(cat) ? cat : '其他', pay: s(o, '支付方式'), note: s(o, '备注') };
}

/**
 * 聊天里规则判不了的句子（像在说钱但没认出来）：问一下文字大模型这是不是一笔已经花出去的账（2026-12-06）。
 * 不是 / 没 Key / 超时 → null，照旧记待办。
 */
export interface BillJudge extends BillGuess { currency: string }
export async function judgeBill(text: string): Promise<BillJudge | null> {
  const p = `你是记账助手。她在待办/记账助手里说：「${text}」。判断这句是不是在记一笔已经花出去（或刚付掉）的钱；还没发生的、要去做的事算待办，不是账。不是账就只回 {"记账":false}。是账就回一个 JSON：{"记账":true,"金额":数字(没说就0),"币种":"CNY/MYR/USD/SGD/HKD/PHP/EUR/JPY 之一，没说就 CNY","商家":"","商品":"买了什么","分类":"${EXPENSE_CATS.join('/')} 之一","支付方式":""}`;
  const o = jsonOf<Record<string, unknown>>(await ask(p).catch(() => ''), '{');
  if (!o || !(o['记账'] === true || o['记账'] === 'true')) return null;
  const cat = s(o, '分类');
  const cur = s(o, '币种').toUpperCase();
  return { amount: n(o, '金额'), merchant: s(o, '商家'), goods: s(o, '商品'), category: EXPENSE_CATS.includes(cat) ? cat : '其他', pay: s(o, '支付方式'), note: '', currency: cur in CURRENCY_CN ? cur : 'CNY' };
}
