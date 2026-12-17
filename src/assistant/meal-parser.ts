/**
 * 三餐配图 · 纯函数（不联网，可单测）：
 *  - 一句话是不是「记一餐」、是哪一餐（早餐 / 午餐 / 晚餐 / 零食）、吃了哪些菜；
 *  - 有照片 / 只有文字时用哪种图（实拍 / AI 配图 / 插画卡片）；
 *  - 生成菜图的提示词（中文菜名原样放进去）。
 */

export type MealType = '早餐' | '午餐' | '晚餐' | '零食';
export const MEAL_TYPES: MealType[] = ['早餐', '午餐', '晚餐', '零食'];

/** 图片来源标签（页面角标）：实拍 = 她自己的照片；AI 配图 = 自动生成；空 = 还没有图（显示插画卡片） */
export type MealImageSource = '实拍' | 'AI 配图' | '';

export const MEAL_EMOJI: Record<MealType, string> = { 早餐: '🌅', 午餐: '☀️', 晚餐: '🌙', 零食: '🍪' };

export interface DraftMeal {
  mealType: MealType;
  /** 菜名，按说的顺序；「番茄炒蛋和米饭」→ ['番茄炒蛋', '米饭'] */
  dishes: string[];
  /** 记录时间（毫秒） */
  at: number;
  /** 她的原话 */
  raw: string;
  /** 餐别是从字面推断（true）还是按钟点猜的（false） */
  typeFromWords: boolean;
}

/* ───────── 餐别 ───────── */

const TYPE_WORDS: Array<[MealType, RegExp]> = [
  ['零食', /(零食|下午茶|加餐|夜宵|宵夜|点心|甜点|甜品|奶茶)/],
  ['早餐', /(早餐|早饭|早点|早上|早晨|今早|清早|brunch)/i],
  ['午餐', /(午餐|午饭|中饭|中午|晌午)/],
  ['晚餐', /(晚餐|晚饭|晚上|今晚|傍晚)/],
];

/** 按钟点猜：5–10 点早餐，10–15 点午餐，15–17 点零食，17–22 点晚餐，其余（深夜）零食 */
export function mealTypeByHour(h: number): MealType {
  if (h >= 5 && h < 10) return '早餐';
  if (h >= 10 && h < 15) return '午餐';
  if (h >= 15 && h < 17) return '零食';
  if (h >= 17 && h < 22) return '晚餐';
  return '零食';
}

export function inferMealType(text: string, now: Date): { mealType: MealType; fromWords: boolean } {
  for (const [t, re] of TYPE_WORDS) if (re.test(text)) return { mealType: t, fromWords: true };
  return { mealType: mealTypeByHour(now.getHours()), fromWords: false };
}

/** 每餐的默认钟点（补记「早餐吃了…」时，记录时间放在那一餐的常见时刻） */
export const MEAL_DEFAULT_HOUR: Record<MealType, [number, number]> = { 早餐: [8, 0], 午餐: [12, 10], 晚餐: [18, 30], 零食: [15, 30] };

/** 记录时间：说了餐名、但现在已经过了那一餐的钟点（晚上补记早餐）→ 放到那一餐的常见时刻；否则就是现在 */
export function mealTime(mealType: MealType, fromWords: boolean, now: Date): number {
  if (!fromWords || mealTypeByHour(now.getHours()) === mealType) return now.getTime();
  const [h, m] = MEAL_DEFAULT_HOUR[mealType];
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d.getTime() < now.getTime() ? d.getTime() : now.getTime();
}

/* ───────── 是不是在「记一餐」 ───────── */

const MEAL_WORD = /(早餐|早饭|早点|午餐|午饭|中饭|晚餐|晚饭|夜宵|宵夜|零食|下午茶|加餐|三餐|brunch)/i;
const ATE = /(吃了|吃的|吃过|喝了|喝的|啃了|嗦了|干了一碗|来了一碗|来了一杯|点了)/;
/** 明显是安排 / 将来的事（「明天中午和王老师吃饭」→ 还是待办） */
const FUTURE = /(明天|后天|下周|下个?星期|周[一二三四五六日天]|提醒|记得|约了?|要去|准备|打算|计划|待会|一会儿|等下)/;

/**
 * 是不是「记一餐」的话。
 * - 「午饭吃了番茄炒蛋和米饭」「早餐：豆浆油条」「刚喝了一杯拿铁」「晚饭 牛肉面」→ 是
 * - 「明天中午和王老师吃饭」「提醒我晚上买菜」→ 不是（交给待办）
 */
export function isMealText(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 80) return false;
  if (FUTURE.test(t)) return false;
  if (/^#?(三餐|记一餐|记三餐|饮食)[:：\s]/.test(t)) return true;
  const hasWord = MEAL_WORD.test(t);
  const hasAte = ATE.test(t);
  if (hasWord && hasAte) return true;
  // 「早餐：豆浆油条」「午饭 牛肉面」「零食是一包薯片」
  if (new RegExp(`^(今天|今日|刚刚|刚才|我)?${MEAL_WORD.source}\\s*(是|吃|喝|[:：，,\\s])`, 'i').test(t)) return true;
  // 「刚喝了一杯拿铁」「中午吃了牛肉面」（没写餐名，但有「吃了 / 喝了」且后面有东西）
  if (hasAte && /(吃了|喝了|吃的|喝的)\s*\S{1,}/.test(t) && !/(药|亏|苦头|一惊)/.test(t)) return true;
  return false;
}

/* ───────── 菜名 ───────── */

const STRIP_HEAD = new RegExp(
  [
    '^#?(三餐|记一餐|记三餐|饮食)[:：\\s]*',
    `^${MEAL_WORD.source}`,
    '^(今天|今日|刚刚|刚才|刚|我|中午|早上|晚上|下午|傍晚|今早|今晚)+',
    '^(是|就是|吃的是|吃了|吃的|吃过|喝了|喝的|啃了|嗦了|点了|来了)',
  ].join('|'),
  'i',
);

export function extractDishes(text: string): string[] {
  let t = text.trim();
  for (let i = 0; i < 6; i++) {
    const before = t;
    t = t.replace(STRIP_HEAD, '').replace(/^[\s:：，,。、~～]+/, '').trim();
    if (t === before) break;
  }
  t = t.replace(/[。.!！~～]+$/, '').replace(/(了|啦|哦|呀|呢|哈|嘛|，挺好吃|好好吃|真好吃|很好吃|还不错)+$/, '').trim();
  const parts = t
    .split(/\s*(?:和|跟|还有|以及|外加|再加|配上|配|加上|[、，,;；+＋/&\n])\s*/)
    .map((s) => s.replace(/^(一些|一点|了|又)/, '').replace(/(了|啦)$/, '').trim())
    .filter((s) => s && s.length <= 20 && !/^(吃|喝|饭)$/.test(s));
  // 去重，保持顺序
  return parts.filter((s, i) => parts.indexOf(s) === i).slice(0, 8);
}

/** 规则版：是一餐就返回草稿，否则 null */
export function parseMealRules(text: string, now: Date): DraftMeal | null {
  if (!isMealText(text)) return null;
  const { mealType, fromWords } = inferMealType(text, now);
  const dishes = extractDishes(text);
  return { mealType, dishes, at: mealTime(mealType, fromWords, now), raw: text.trim(), typeFromWords: fromWords };
}

/** 一句话里说了好几顿（「午餐是土豆炒肉丁。早餐是四个小笼包」）→ 拆成几条；只有一顿就返回一条或空 */
const MEAL_NAME_G = /(早餐|早饭|早点|午餐|午饭|中饭|晚餐|晚饭|夜宵|宵夜|零食|下午茶|加餐)/g;
export function splitMeals(text: string, now: Date): DraftMeal[] {
  const t = text.trim();
  const idx: number[] = [];
  for (const m of t.matchAll(MEAL_NAME_G)) idx.push(m.index!);
  if (idx.length < 2) {
    const one = parseMealRules(t, now);
    return one ? [one] : [];
  }
  const segs: string[] = [];
  idx.forEach((s, i) => {
    // 从这个餐名往前带上同一小句里的「今天/我」等，切到下一个餐名前
    const prevEnd = i === 0 ? 0 : s;
    segs.push(t.slice(i === 0 ? 0 : prevEnd, idx[i + 1] ?? t.length).replace(/^[\s。；;，,]+|[\s。；;，,]+$/g, ''));
  });
  const out: DraftMeal[] = [];
  for (const seg of segs) {
    if (!seg) continue;
    const { mealType, fromWords } = inferMealType(seg, now);
    const dishes = extractDishes(seg);
    if (!dishes.length) continue;
    const same = out.find((d) => d.mealType === mealType);
    if (same) {
      same.dishes.push(...dishes.filter((x) => !same.dishes.includes(x)));
      same.raw += '；' + seg;
      continue;
    }
    out.push({ mealType, dishes, at: mealTime(mealType, fromWords, now), raw: seg, typeFromWords: fromWords });
  }
  return out;
}

/** 卡片 / 记录里显示的菜名 */
export function dishText(dishes: string[], fallback = ''): string {
  return dishes.length ? dishes.join('、') : fallback;
}

/* ───────── 用哪种图 ───────── */

export type MealImagePlan = 'photo' | 'generate' | 'placeholder';

/**
 * 决定一餐用什么图：
 *  - 她给了照片 → 永远用照片（不生成）；
 *  - 只有文字 + 「三餐配图」开着 + 图片生成已接入 + 有菜名 → 生成；
 *  - 其余 → 插画卡片（emoji + 菜名，不报错）。
 */
export function decideMealImage(o: { hasPhoto: boolean; autoGen: boolean; genReady: boolean; dishes: string[] }): MealImagePlan {
  if (o.hasPhoto) return 'photo';
  if (o.autoGen && o.genReady && o.dishes.length > 0) return 'generate';
  return 'placeholder';
}

/** 带图发来的话：图是不是她这一餐的照片（文字像在记一餐，或视觉模型 / 图片说明认出是食物） */
export function photoIsMeal(o: { text: string; visionSaysFood?: boolean }): boolean {
  if (o.visionSaysFood) return true;
  const t = o.text.trim();
  if (!t) return false;
  return isMealText(t) || /^(早餐|早饭|午餐|午饭|中饭|晚餐|晚饭|夜宵|宵夜|零食|下午茶|加餐)$/.test(t);
}

/* ───────── 提示词 ───────── */

export const MEAL_NEGATIVE_PROMPT = '文字, 水印, logo, 字母, 人, 手, 卡通, 插画, 模糊, 变形, 低质量, 过度饱和';

/** 菜图提示词：俯拍、家常碗盘、柔和日光、无文字无人；中文菜名原样放进去 */
export function mealImagePrompt(dishes: string[]): string {
  const d = dishes.length ? dishes.join('和') : '一份家常饭菜';
  return `一张自然的家常美食俯拍照片：${d}。盛在家常的碗或盘子里，放在木质餐桌上，柔和的自然日光，真实摄影质感，构图干净，画面中没有文字，没有人，没有手`;
}

/** 生成尺寸：1:1，约 768–1024 */
export const MEAL_IMAGE_SIZE = '1024x1024';

/** YYYY-MM-DD（本地时区） */
export function ymd(t: number | Date): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
