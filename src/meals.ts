/**
 * 三餐记录（和工作台生活台的三餐页同一套规则）：
 *  - 有她的照片就用照片（角标「实拍」）；只有文字时用硅基流动 Kolors 免费生成一张菜图（角标「AI 配图」）；
 *  - 生成失败或没填 Key → 插画卡（emoji + 菜名），不报错；
 *  - 生成的图片链接约 1 小时失效，拿到马上下载，压成约 512px 的 webp 存在本机；
 *  - 不用 gpt-image-2。
 * Key 用「设置 → 语音和生图」里硅基流动那一把（和语音识别同一个）。
 */
import { aiCfg, failText, hfetch } from './ai';
import { MEAL_IMAGE_SIZE, MEAL_NEGATIVE_PROMPT, mealImagePrompt, ymd, type DraftMeal, type MealType } from './assistant/meal-parser';
import { getStore, mutate, type MealItem } from './store';

export const KOLORS = 'Kwai-Kolors/Kolors';
const SF_BASE = 'https://api.siliconflow.cn/v1';

/** 硅基流动的 Key：优先用语音识别那一栏（她填的就是硅基流动） */
function sfKey(): string {
  const a = aiCfg();
  if (a.asr.key && /siliconflow/.test(a.asr.baseUrl)) return a.asr.key;
  if (a.image.key && /siliconflow/.test(a.image.baseUrl)) return a.image.key;
  return a.asr.key || '';
}

export function mealGenReady() {
  return !!sfKey();
}

/** 图片 → 压成长边 max 的 webp dataURL */
export async function shrinkImage(src: Blob, max = 512, q = 0.82): Promise<string> {
  const url = URL.createObjectURL(src);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('图片打不开'));
      i.src = url;
    });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/webp', q);
    return out.startsWith('data:image/webp') ? out : c.toDataURL('image/jpeg', q);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function dataUrlToBlob(u: string): Blob {
  const [head, b64] = u.split(',');
  const type = /data:([^;]+)/.exec(head)?.[1] || 'image/webp';
  const bin = atob(b64);
  const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type });
}

/** 菜名 → 菜图（webp dataURL）。失败抛错，调用方显示插画卡 */
export async function genMealImage(dishes: string[]): Promise<string> {
  const key = sfKey();
  if (!key) throw new Error('没填硅基流动的 Key');
  const r = await hfetch(`${SF_BASE}/images/generations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: KOLORS, prompt: mealImagePrompt(dishes), negative_prompt: MEAL_NEGATIVE_PROMPT, image_size: MEAL_IMAGE_SIZE, batch_size: 1 }),
    timeoutMs: 60000,
  });
  if (!r.ok) throw new Error(await failText(r));
  const j = (await r.json()) as { images?: Array<{ url?: string }>; data?: Array<{ url?: string }> };
  const url = j.images?.[0]?.url || j.data?.[0]?.url;
  if (!url) throw new Error('接口没返回图片');
  // 链接一小时左右就失效：马上下载、压缩、存本机
  const img = await hfetch(url, { timeoutMs: 30000 });
  if (!img.ok) throw new Error(`下载菜图失败 ${img.status}`);
  return shrinkImage(await img.blob(), 512);
}

const newId = () => `meal_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 存一餐：photo = 她的照片（已压好的 dataURL）。返回新记录 id；没照片时再异步配图 */
export async function saveMeal(d: DraftMeal, photo?: string): Promise<string> {
  const id = newId();
  const item: MealItem = {
    id,
    date: ymd(d.at),
    at: d.at,
    mealType: d.mealType,
    dishes: d.dishes,
    raw: d.raw,
    source: photo ? '实拍' : '',
    img: photo,
    feishuDirty: true,
    createdAt: Date.now(),
  };
  await mutate((x) => {
    x.meals.unshift(item);
    pruneImages(x.meals);
  });
  return id;
}

/** 只有文字的那一餐：配一张 AI 菜图；失败就留插画卡。返回结果说明 */
export async function fillMealImage(id: string): Promise<'ok' | 'nokey' | 'fail'> {
  const m = getStore().meals.find((x) => x.id === id);
  if (!m || m.source === '实拍') return 'ok';
  if (!mealGenReady()) return 'nokey';
  try {
    const img = await genMealImage(m.dishes);
    await patchMeal(id, { img, source: 'AI 配图' });
    return 'ok';
  } catch {
    return 'fail';
  }
}

export async function patchMeal(id: string, p: Partial<MealItem>) {
  await mutate((x) => {
    const m = x.meals.find((y) => y.id === id);
    if (!m) return;
    Object.assign(m, p, { feishuDirty: true });
    if (p.at) m.date = ymd(p.at);
    // 换成了实拍照片：再放一次画廊
    if (p.source === '实拍') m.albumSynced = false;
  });
}

export async function deleteMeal(id: string) {
  await mutate((x) => {
    const m = x.meals.find((y) => y.id === id);
    if (!m) return;
    if (m.feishuId) {
      m.deleted = true;
      m.img = undefined;
    } else x.meals = x.meals.filter((y) => y.id !== id);
  });
}

/** 本机只留最近 60 天的图片（文字记录全留），免得数据文件越来越大 */
function pruneImages(list: MealItem[]) {
  const cut = Date.now() - 60 * 86400000;
  for (const m of list) if (m.at < cut && m.img && m.feishuId) delete m.img;
}

export function mealsOn(date: string): MealItem[] {
  return getStore()
    .meals.filter((m) => !m.deleted && m.date === date)
    .sort((a, b) => a.at - b.at);
}

export const MEAL_ORDER: MealType[] = ['早餐', '午餐', '晚餐', '零食'];
