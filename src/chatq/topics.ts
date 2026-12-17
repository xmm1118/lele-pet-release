/**
 * 聊天模式（2026-12-15）的话题池和规则——纯函数，不碰 store / 窗口，tests/chatq.test.ts 直接测。
 * 桌宠不定时弹一张小问题卡（样式照 Claude Code 的 ask_user_question）：一次 1–3 道题，每题 3 个选项（有的可多选）+「自己说」，可跳过。
 * 话题按时段挑（早上问今天最想做的一件、傍晚问晚饭吃什么…），最近问过的不再问。
 */

export type Intent = 'mood' | 'water' | 'todo' | 'meal' | 'rest' | '';

export interface Question {
  /** 话题 id（同一话题的几种问法共用） */
  topic: string;
  q: string;
  /** 正好 3 个 */
  opts: string[];
  multi?: boolean;
  /** 回答要不要接到现有识别（记心情 / 喝水打卡 / 待办 / 记一餐），都要她点一下才写 */
  intent?: Intent;
  /** 「今天最想做的一件」：选项是她现有的待办时记下 id，回答后可以直接陪她专注 */
  todoIds?: (string | null)[];
}

export interface Answer { q: Question; picked: string[]; free: string }

export interface PickCtx {
  now: Date;
  /** 当前角色 id（角色台词风格的闲聊用） */
  charId: string;
  /** 她关掉的话题 */
  off: string[];
  /** 最近问过的话题和时间 */
  recent: { id: string; at: number }[];
  /** 没完成的待办（最多取前几条做「最想做的一件」的选项） */
  todos: { id: string; title: string }[];
  rnd?: () => number;
}

interface Topic {
  id: string;
  label: string;
  /** 话题组：同一组一张卡里只出一个（午饭/晚饭/吃了吗都是「吃」） */
  group?: string;
  /** 这个钟点能不能问（小时，可带小数） */
  when: (h: number) => boolean;
  /** 同一话题隔多少小时才再问 */
  gapH: number;
  make: (c: PickCtx, rnd: () => number) => Omit<Question, 'topic'>;
  weight?: number;
}

const any = <T,>(a: T[], rnd: () => number) => a[Math.floor(rnd() * a.length) % a.length];

/** 角色台词风格的闲聊（她喜欢的星铁角色各有一套，其他角色用通用的） */
const CHAR_CHAT: Record<string, Omit<Question, 'topic'>[]> = {
  phn: [
    { q: '如果今天能放下一切去冒险，你想去哪？', opts: ['海边看日落', '山顶看星星', '哪也不去，窝着'], multi: false },
    { q: '今天有没有想对谁说声「谢谢」？', opts: ['有，同事/学生', '有，家里人', '想谢谢自己'], multi: true },
  ],
  mydei: [
    { q: '今天的战场在哪里？', opts: ['课堂', '电脑前写东西', '开会'], multi: true },
    { q: '吃饱了才有力气战斗。你今天吃好了吗？', opts: ['吃得很好', '凑合', '还没顾上'] },
  ],
  dh: [
    { q: '最近在读什么？', opts: ['专业书/论文', '小说', '没顾上读'] },
    { q: '要不要安静地待一会儿？', opts: ['好', '不用，继续忙', '放点音乐'] },
  ],
  ratio: [
    { q: '今天学到了什么新东西？', opts: ['学到了', '没顾上', '正在学'] },
    { q: '睡眠是理性的基础。昨晚睡够了吗？', opts: ['睡够了', '差一点', '熬夜了'] },
  ],
  cat: [
    { q: '喵～要不要摸摸我？', opts: ['摸摸！', '等会儿', '给你小鱼干'] },
    { q: '窗外天气怎么样喵？', opts: ['晴天', '阴天/下雨', '没看'] },
  ],
  snake: [
    { q: '嘶～今天想听我讲个冷笑话吗？', opts: ['想听', '下次吧', '你先讲个暖的'] },
  ],
  _: [
    { q: '周末想做点什么？', opts: ['看番追剧', '出门走走', '睡个大觉'], multi: true },
    { q: '现在想听点什么？', opts: ['轻音乐', '流行歌', '安静就好'] },
    { q: '最近有什么期待的事吗？', opts: ['假期', '好吃的', '新游戏/新番'], multi: true },
  ],
};
const CAT_IDS = new Set(['bcat', 'bcr', 'mcat', 'mjr', 'rcat', 'xh']);
const chatSet = (charId: string) => CHAR_CHAT[charId] || (CAT_IDS.has(charId) ? CHAR_CHAT.cat : CHAR_CHAT._);

export const TOPICS: Topic[] = [
  {
    id: 'mood', label: '心情', when: (h) => h >= 9 && h < 22.5, gapH: 4, weight: 3,
    make: (_c, r) => ({ ...any([{ q: '现在心情怎么样？' }, { q: '今天过得怎么样？' }, { q: '此刻的心情是？' }], r), opts: ['挺好的 🙂', '一般般 😐', '有点烦 😣'], intent: 'mood' }),
  },
  {
    id: 'water', label: '喝水', when: (h) => h >= 9 && h < 21, gapH: 2.5, weight: 2,
    make: (_c, r) => ({ q: any(['今天喝水了吗？', '上次喝水是什么时候？', '杯子里还有水吗？'], r), opts: ['刚喝过', '还没，这就去', '喝了奶茶/咖啡'], intent: 'water' }),
  },
  {
    id: 'lunch', label: '午饭吃什么', group: 'eat', when: (h) => h >= 10.5 && h < 12.5, gapH: 20,
    make: () => ({ q: '午饭想吃什么？', opts: ['米饭套餐', '面/粉', '随便，你帮我挑'], intent: 'meal' }),
  },
  {
    id: 'ate', label: '吃饭了吗', group: 'eat', when: (h) => (h >= 12.5 && h < 14.5) || (h >= 18.5 && h < 20.5), gapH: 5,
    make: (c) => ({ q: c.now.getHours() < 16 ? '午饭吃了吗？吃的什么？' : '晚饭吃了吗？吃的什么？', opts: ['吃过了', '还没', '不太想吃'], intent: 'meal' }),
  },
  {
    id: 'dinner', label: '晚饭吃什么', group: 'eat', when: (h) => h >= 16.5 && h < 19, gapH: 20, weight: 2,
    make: (_c, r) => any([
      { q: '晚饭吃什么？', opts: ['自己做', '点外卖', '食堂/外面吃'], intent: 'meal' as Intent },
      { q: '晚饭想吃点什么口味？', opts: ['清淡点', '来点辣的', '甜的'], multi: true, intent: 'meal' as Intent },
    ], r),
  },
  {
    id: 'one', label: '今天最想做的一件', when: (h) => (h >= 8 && h < 11) || (h >= 13.5 && h < 16), gapH: 4, weight: 2,
    make: (c) => {
      const t = c.todos.slice(0, 3);
      const fill = ['写点东西', '备课/改作业', '整理一下桌面'];
      const opts = [...t.map((x) => x.title), ...fill].slice(0, 3);
      return { q: c.now.getHours() < 12 ? '今天最想做成的一件事是？' : '下午最想搞定哪件事？', opts, intent: 'todo', todoIds: opts.map((_, i) => t[i]?.id ?? null) };
    },
  },
  {
    id: 'rest', label: '累不累 / 休息', when: (h) => h >= 10 && h < 23, gapH: 3, weight: 2,
    make: (_c, r) => any([
      { q: '累不累？要不要歇会儿？', opts: ['还行，继续', '有点累，歇 5 分钟', '站起来走走'], intent: 'rest' as Intent },
      { q: '坐了挺久了，伸个懒腰？', opts: ['伸了！', '等这段忙完', '我在站着'], intent: 'rest' as Intent },
    ], r),
  },
  {
    id: 'joy', label: '小确幸', when: (h) => h >= 14 && h < 22.5, gapH: 20,
    make: () => ({ q: '今天有什么小确幸吗？', opts: ['吃到好吃的', '天气不错', '事情挺顺'], multi: true, intent: 'mood' }),
  },
  {
    id: 'sleep', label: '几点睡', when: (h) => h >= 21 && h < 23, gapH: 20,
    make: () => ({ q: '今晚打算几点睡？', opts: ['11 点前', '12 点左右', '还早呢'] }),
  },
  {
    id: 'chat', label: '角色闲聊', when: (h) => h >= 9 && h < 23, gapH: 3, weight: 2,
    make: (c, r) => any(chatSet(c.charId), r),
  },
];

export const TOPIC_LABELS: [string, string][] = TOPICS.map((t) => [t.id, t.label]);

/** 几点到几点不问（早上 8 点前、晚上 23 点后） */
export const quietHour = (h: number) => h < 8 || h >= 23;

/** 1–3 道题：一道 50%，两道 35%，三道 15%；话题按时段、没关、没在 gapH 内问过；同组只出一个 */
export function pickQuestions(c: PickCtx): Question[] {
  const rnd = c.rnd || Math.random;
  const h = c.now.getHours() + c.now.getMinutes() / 60;
  const t = c.now.getTime();
  const lastAt = (id: string) => Math.max(0, ...c.recent.filter((x) => x.id === id).map((x) => x.at));
  let pool = TOPICS.filter((x) => !c.off.includes(x.id) && x.when(h) && t - lastAt(x.id) >= x.gapH * 3600_000);
  const r0 = rnd();
  const n = Math.min(pool.length, r0 < 0.5 ? 1 : r0 < 0.85 ? 2 : 3);
  const out: Question[] = [];
  const groups = new Set<string>();
  while (out.length < n && pool.length) {
    const total = pool.reduce((a, x) => a + (x.weight || 1), 0);
    let k = rnd() * total;
    let i = 0;
    for (; i < pool.length - 1; i++) { k -= pool[i].weight || 1; if (k < 0) break; }
    const tp = pool[i];
    pool = pool.filter((x) => x !== tp && !(tp.group && x.group === tp.group));
    if (tp.group) { if (groups.has(tp.group)) continue; groups.add(tp.group); }
    out.push({ topic: tp.id, ...tp.make(c, rnd) });
  }
  return out;
}

export type Freq = 'low' | 'mid' | 'high';
/** 下次问的间隔（毫秒）：少 90–150 分、中 45–90 分（默认）、多 25–45 分 */
export function nextDelay(freq: Freq | undefined, rnd = Math.random): number {
  const [a, b] = freq === 'low' ? [90, 150] : freq === 'high' ? [25, 45] : [45, 90];
  return Math.round((a + rnd() * (b - a)) * 60_000);
}

export interface GateCtx {
  on: boolean;
  now: number;
  hour: number;
  snooze?: number;
  pomoPhase: string;
  flowRunning: boolean;
  fullscreen: boolean;
  /** 她最近一次在对话窗/输入框说话 */
  chatAt?: number;
  /** 键鼠闲了多少秒（离开电脑就别问） */
  idleSec: number;
}

/** 为什么现在不能弹（空串 = 可以）。桌宠窗口自己的忙（菜单、拖动、别的卡片）另外判断 */
export function blockReason(g: GateCtx): string {
  if (!g.on) return '关了';
  if (g.snooze && g.now < g.snooze) return '勿扰中';
  if (quietHour(g.hour)) return '太早或太晚';
  if (g.pomoPhase !== 'idle') return '番茄钟进行中';
  if (g.flowRunning) return '在跑流程';
  if (g.fullscreen) return '全屏中';
  if (g.chatAt && g.now - g.chatAt < 10 * 60_000) return '刚聊过';
  if (g.idleSec > 300) return '离开电脑';
  return '';
}

/* ───────── 回答 → 角色回一句（没大模型时用模板） ───────── */

const has = (a: Answer, re: RegExp) => a.picked.some((p) => re.test(p)) || re.test(a.free);
const said = (a: Answer) => [...a.picked, a.free].filter(Boolean).join('、');

export function templateReply(a: Answer, charId: string, rnd = Math.random): string {
  const t = a.q.topic;
  let s = '';
  if (!a.picked.length && !a.free) return '';
  if (t === 'mood') s = has(a, /烦|累|难过|丧|不好|一般/) ? any(['抱抱，烦的事先放一放，我陪着你', '辛苦啦，要不要喝口水、深呼吸一下？'], rnd) : any(['那太好啦，保持住！', '听到你心情不错，我也开心～'], rnd);
  else if (t === 'water') s = has(a, /还没|这就去/) ? '快去倒一杯，我等你回来～' : has(a, /奶茶|咖啡/) ? '奶茶咖啡不太算哦，再补一杯白水吧' : '真乖，继续保持！';
  else if (t === 'lunch' || t === 'dinner') s = has(a, /随便|帮我挑/) ? `那就${any(['番茄炒蛋盖饭', '一碗热汤面', '麻辣烫', '黄焖鸡'], rnd)}吧！` : `${said(a)}，听起来不错，记得好好吃饭～`;
  else if (t === 'ate') s = has(a, /还没|不太想/) ? '再忙也要吃点东西呀，哪怕先垫一垫' : '吃饱了才有力气，真棒～';
  else if (t === 'one') s = `好，就先做「${a.free || a.picked[0]}」，一件一件来`;
  else if (t === 'rest') s = has(a, /累|歇|走走/) ? '去吧去吧，休息好了再回来，我帮你看着' : has(a, /等/) ? '好，忙完这段记得起来动一动' : '真棒，继续加油！';
  else if (t === 'joy') s = `${said(a)}～记下这份小确幸，今天也不赖嘛`;
  else if (t === 'sleep') s = has(a, /还早/) ? '别熬太晚哦，明天还要元气满满' : '好，到点我提醒你收工～';
  else s = any(['原来如此～', '嘿嘿，我记住啦', '和你聊天真开心'], rnd);
  return flavor(s, charId);
}

/** 角色口癖：只在句尾加一点点，不改意思 */
export function flavor(s: string, charId: string): string {
  if (charId === 'ratio') return `${s.replace(/～/g, '。')}（理性的建议。）`;
  if (charId === 'mydei') return s.replace(/～/g, '。');
  if (charId === 'dh') return s.replace(/～/g, '。').replace(/！/g, '。');
  if (charId === 'phn') return `${s}，我一直都在！`.replace(/[～。！，]+，我/, '，我');
  if (CAT_IDS.has(charId)) return `${s.replace(/[～。！]?$/, '')}喵～`;
  return s;
}

/** 写进聊天记录的一行「我」的回答 */
export const answerLine = (a: Answer) => `${a.q.q} → ${said(a) || '（跳过）'}`;

/** 心情题的回答 → 情绪日记的等级和情绪词（她点「记进心情日记」才写） */
export function moodOf(a: Answer): { level: number; feels: string[]; note: string } | null {
  if (a.q.intent !== 'mood' || (!a.picked.length && !a.free)) return null;
  if (a.q.topic === 'joy') return { level: 4, feels: ['开心'], note: `小确幸：${said(a)}` };
  const p = a.picked[0] || '';
  const level = /挺好/.test(p) ? 4 : /一般/.test(p) ? 3 : /烦/.test(p) ? 2 : 3;
  const feels = /挺好/.test(p) ? ['开心'] : /一般/.test(p) ? ['平静'] : /烦/.test(p) ? ['烦躁'] : [];
  return { level, feels, note: a.free };
}

/** 指定话题直接出题（不看时段和最近问过；自检 / 预览用） */
export function makeTopic(id: string, c: PickCtx): Question | null {
  const t = TOPICS.find((x) => x.id === id);
  return t ? { topic: t.id, ...t.make(c, c.rnd || Math.random) } : null;
}
