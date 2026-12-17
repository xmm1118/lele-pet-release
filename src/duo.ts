/**
 * 角色之间的互动表（她 2026-12-02：两个角色要能互动）。
 * 引擎在 src/buddy.ts；这里只放「谁和谁、做什么、说什么」，以后加组合只改这张表。
 *
 * 互动种类（缺的动作都用已有正面图的行 + CSS 位移做，不生图）：
 * - greet     面对面打招呼：先朝对方转一下（走路行），再挥手（wave 行），两边轮流冒一句
 * - sit       一起坐下 / 犯困靠在一起（等待行 + 往对方那边歪）
 * - chase     追逐跑：一只走开，另一只跟上去
 * - startle   被拎起来扔到另一只旁边：对方吓一跳（jump 行 + 抖一下）
 * - nod       互相点头
 * - rub       互相蹭蹭（靠过去贴着左右蹭）
 * - tailchase 追尾巴（原地转圈）
 * - orbit     a 绕着 b 转圈（小青绕着乐乐）
 * - fetch     a 跑得太远时，b 用能力把 a 拎回身边（无限的金属能力拎回小黑）
 * - highfive  击掌：靠过去，一起蹦一下、身子往对方那边碰
 * - side      并肩站：靠过去肩并肩，往对方那边微微歪
 * - heel      a 跟在 b 脚边（蜜果羹跟着万敌）
 * - leap      奔向师父：a 从远处跑向 b → 跳进 b 怀里（b 张手接住）→ 爬到 b 头顶趴着 → b 走动时 a 顶在头上跟着走 → 20–40 秒后跳下来
 *             （小黑×无限，她 2026-12-16 定；把 a 拖到 b 附近松手必定触发，平时偶尔）。图和落点在 LEAP_ART，动作在 src/buddy.ts perform 'leap'
 * 多只一起的（GROUP_RULES）：ring 围着领头的转、lineup 排成一排、merge 三只合体
 */
import { CHIMERAS as CHIMERA_DEFS } from './chimera';

export type DuoKind = 'greet' | 'sit' | 'chase' | 'startle' | 'nod' | 'rub' | 'tailchase' | 'orbit' | 'fetch' | 'highfive' | 'side' | 'heel' | 'leap' | 'ring' | 'lineup' | 'merge';

/** 台词：[a 说的, b 说的]；空字符串 = 那只不说话 */
export type DuoLine = [string, string];

export interface DuoRule {
  /** a 一方的角色 id（顺序有意义：orbit/fetch 里 a 是被挪动的那只） */
  a: string[];
  /** b 一方的角色 id */
  b: string[];
  kind: DuoKind;
  lines: DuoLine[];
  /** 只对 fetch：两只隔多远（屏幕逻辑像素）才触发 */
  far?: number;
  /** 抽中的权重，默认 2（通用动作是 1–2） */
  weight?: number;
  note?: string;
}

/** 猫（四脚、会蹭会追尾巴）：蓝莓、桃桃、咪酱、咪酱·真猫、桃桃·真猫、糯米团、蜜果羹，以及小黑 */
export const CATS = ['rcat', 'bcat', 'mcat', 'mjr', 'bcr', 'nmt', 'mgg', 'xh'];

/** 表里出现、但角色还没做进 chars.ts 的名字（只用来说台词） */
export const EXTRA_NAMES: Record<string, string> = { xh: '小黑', wx: '无限', phn: '白厄' }; // xh、phn 已在 chars.ts 注册，这里只是兜底

/**
 * 只有一张图的小伙伴（她 2026-12-02：三只比格奇美拉）。名字、图、台词都来自 src/chimera.ts（public/chars/chimera/<id>.webp），
 * 四脚、只会「嗷呜」。有 sheet（帧动画，2026-12-16）就按帧画（src/views/clone.ts 的 chim），没有就单图 + CSS 走/跳/晃；
 * 图都加载不出来时画一个 color 的圆当占位。
 */
export interface MiniBuddy { id: string; name: string; sub: string; url: string; sheet?: string; calm?: boolean; color: string; height: number; say: string[] }
const MINI_COLOR: Record<string, string> = { byeye: '#f3efe2', bynight: '#3b3550', byfire: '#e8b84a' };
export const MINI_BUDDIES: MiniBuddy[] = CHIMERA_DEFS.map((c) => ({
  id: c.id, name: c.name, sub: `奇美拉 · ${c.of}原型`, url: c.url, sheet: c.sheet, calm: c.calm, color: MINI_COLOR[c.id] || '#9a8fd0', height: 96, say: c.say,
}));
export const miniOf = (id: string) => MINI_BUDDIES.find((m) => m.id === id);
export const CHIMERAS = MINI_BUDDIES.map((m) => m.id);
/** 小伙伴只会说这些 */
export const MINI_LINES = ['嗷呜', '嗷呜～', '嗷呜！', '嗷呜嗷呜'];

/** 「叫个伙伴来」里一键叫一队 */
export const BUDDY_GROUPS: Array<{ name: string; ids: string[] }> = [
  { name: '白厄 · 万敌 · 蜜果羹', ids: ['phn', 'mydei', 'mgg'] },
  { name: '比格三兄弟', ids: ['byeye', 'bynight', 'byfire'] },
];

export const DUO_RULES: DuoRule[] = [
  {
    a: ['xh'], b: ['wx'], kind: 'fetch', far: 700, weight: 3,
    note: '小黑乱跑太远时，无限用金属能力把它拎回身边（无限 wx 还没做，先预留）',
    lines: [['师父——！', '小黑，别乱跑。'], ['哇啊啊放我下来！', '回来。'], ['我就走了一小会儿嘛…', '跟紧。']],
  },
  {
    a: ['xh'], b: ['wx'], kind: 'leap', weight: 3,
    note: '奔向师父（她 2026-12-16 确认）：小黑跑过去跳进无限怀里，再爬到头顶趴着',
    // 三句按顺序说：[小黑冲过去, 无限接住, 小黑趴到头顶]（不随机挑）
    lines: [['师父——！', '……又长胖了。']],
  },
  {
    a: ['xh'], b: ['wx'], kind: 'greet', weight: 2,
    lines: [['师父！', '嗯。'], ['师父，我饿了…', '一会儿带你去吃。']],
  },
  {
    a: ['snake'], b: ['lele', 'lelepx'], kind: 'orbit', weight: 3,
    note: '小青绕着乐乐转',
    lines: [['嘶嘶～转圈圈！', '小青慢点，头晕啦～'], ['乐乐乐乐～', '好啦好啦，陪你玩'], ['嘶～', '今天也很精神嘛']],
  },
  {
    a: ['snake'], b: ['lele', 'lelepx'], kind: 'greet', weight: 1,
    lines: [['嘶嘶～乐乐！', '小青，过来～']],
  },
  {
    a: ['dh'], b: ['mydei', 'ratio'], kind: 'nod', weight: 3,
    note: '丹恒和万敌/真理医生互相点头',
    lines: [['……', '嗯。'], ['幸会。', '幸会。']],
  },
  {
    a: ['dh'], b: ['ratio'], kind: 'greet', weight: 1,
    lines: [['真理医生。', '丹恒，最近读了什么书？']],
  },
  {
    a: ['dh'], b: ['mydei'], kind: 'greet', weight: 1,
    lines: [['万敌。', '丹恒。']],
  },
  {
    a: CATS, b: CATS, kind: 'rub', weight: 3,
    note: '猫和猫互相蹭蹭',
    lines: [['蹭蹭～', '呼噜呼噜…'], ['喵？', '喵～'], ['', '呼噜～']],
  },
  {
    a: CATS, b: CATS, kind: 'tailchase', weight: 2,
    note: '猫和猫追尾巴',
    lines: [['尾巴！我的尾巴！', '抓到你了～'], ['喵喵喵！', '喵！']],
  },
  {
    a: ['phn'], b: ['mydei'], kind: 'highfive', weight: 3,
    note: '白厄和万敌击掌',
    lines: [['这次我可不会输！', '又来比试？'], ['击个掌！', '哼，来。'], ['走，再去跑一圈！', '奉陪。']],
  },
  {
    a: ['phn'], b: ['mydei'], kind: 'side', weight: 2,
    note: '白厄和万敌肩并肩',
    lines: [['有你在，挺安心的。', '……少废话。'], ['看，今天的天很好。', '嗯。']],
  },
  {
    a: ['phn'], b: ['mydei'], kind: 'greet', weight: 1,
    lines: [['万敌！', '又来比试？']],
  },
  {
    a: ['mgg'], b: ['mydei'], kind: 'heel', weight: 4,
    note: '蜜果羹跟在万敌脚边',
    lines: [['（蹭到脚边）', '……乖。'], ['咪～', '跟紧了。']],
  },
  {
    a: CHIMERAS, b: ['phn'], kind: 'orbit', weight: 2,
    note: '奇美拉绕着白厄转（三只一起转在 GROUP_RULES 的 ring）',
    lines: [['嗷呜～', '哈哈，别转啦～']],
  },
  {
    a: ['lele'], b: ['lelepx'], kind: 'greet', weight: 2,
    lines: [['你是……像素版的我？', '像素版也是乐乐！']],
  },
];

/**
 * 「奔向师父」(leap) 用到的图和落点。以后小黑重画、别的组合想用 leap，只改这里。
 * 坐标都是「占格子的比例」（格子 = 正面图一格 192×208，0–1）。
 */
export interface LeapCatcher {
  /** 张手接住 / 抱着 的 1×n 横条（public/chars/ 下，每格 192×208，和正面图同比例、脚底对齐） */
  art: string;
  n: number;
  /** 张手等着、接住那一下、抱着（来回换）分别用第几格 */
  ready: number;
  catchCol: number;
  hold: number[];
  /** 怀里放猫的地方：猫脚底中心落在这里 */
  chest: [number, number];
  /** 头顶（猫趴的地方）：猫脚底中心落在这里 */
  head: [number, number];
  /** 爬上去时经过的肩膀（x 是靠外那边肩膀离中线多远） */
  shoulder: [number, number];
}
export interface LeapJumper {
  /** 猫在格子里看得见的宽度占比（量过：小黑 129/192） */
  visW: number;
  /** 抱在怀里时猫看得见的宽度 = 接的人格子宽 × 这个 */
  armsW: number;
  /** 起跳/空中/落地用正面图第几行第几格（朝右；往左跳整只镜像） */
  jump: Array<[number, number]>;
  /** 在怀里（星星眼招手） */
  arms: Array<[number, number]>;
  /** 到头顶先坐起来说话，再趴下 */
  perchSit: [number, number];
  perchLie: Array<[number, number]>;
}
/** 以后重画：换 art 文件/格号即可，buddy.ts 不用动 */
export const LEAP_ART: { catcher: Record<string, LeapCatcher>; jumper: Record<string, LeapJumper> } = {
  catcher: {
    // public/chars/wx_catch.webp：0 张手等 / 1 接住往后仰 / 2 抱着 / 3 抱着低头叹气（2026-12-16 生图，怀里那块挖空，小黑窗口叠上去）
    wx: { art: 'wx_catch.webp', n: 4, ready: 0, catchCol: 1, hold: [2, 3], chest: [0.52, 0.7], head: [0.5, 0.2], shoulder: [0.3, 0.42] },
  },
  jumper: {
    // 先用现有小黑猫形正面图（xh_sheet.webp）；她说以后重画，重画后改这里的格号
    xh: { visW: 0.67, armsW: 0.2, jump: [[4, 1], [4, 2], [4, 3], [4, 4], [4, 5]], arms: [[3, 2], [3, 3], [3, 4], [3, 5]], perchSit: [0, 0], perchLie: [[6, 4], [6, 5]] },
  },
};
/** 小黑被拖到无限多近松手算「附近」（屏幕逻辑像素，量身体中心） */
export const LEAP_DROP_PX = 420;
/** 头顶趴多久（毫秒） */
export const LEAP_HOLD_MS: [number, number] = [20000, 40000];
/** 第三句：趴到头顶后 a 说 */
export const LEAP_PERCH_LINE: Record<string, string> = { xh: '这里视野最好' };

/** 好几只一起的互动：lead = 领头的（可以没有），members = 跟着做的，need = 这几个角色要全在 */
export interface GroupRule {
  kind: 'ring' | 'lineup' | 'merge';
  lead?: string[];
  members: string[];
  /** 至少几只 members */
  min: number;
  need?: string[];
  /** 合体后放大的那只 */
  big?: string;
  /** 领头的说的话 */
  leadLines?: string[];
  weight?: number;
  note?: string;
}
export const GROUP_RULES: GroupRule[] = [
  { kind: 'merge', members: CHIMERAS, min: 3, need: CHIMERAS, big: 'byeye', weight: 3, note: '比格椰夜燚三只凑齐：合体成一只放大的比格椰 2 秒再散开' },
  { kind: 'ring', lead: ['phn'], members: CHIMERAS, min: 2, leadLines: ['哈哈，你们别转啦～', '好啦好啦，都在呢。'], weight: 2, note: '奇美拉围着白厄转' },
  { kind: 'lineup', lead: ['phn'], members: CHIMERAS, min: 2, leadLines: ['比格小队，集合！', '排好队～'], weight: 2, note: '奇美拉在白厄旁边排成一排' },
  { kind: 'lineup', members: CHIMERAS, min: 2, weight: 1, note: '没有白厄时自己排一排' },
];

/** 没有专门台词时用的通用台词 */
export const GENERIC_LINES: Record<'greet' | 'sit' | 'chase' | 'startle', DuoLine[]> = {
  greet: [
    ['你好呀～', '嗨，你也在这儿！'],
    ['今天也辛苦啦', '一起摸会儿鱼？'],
    ['哟！', '哟～'],
    ['好久不见！', '才没多久嘛～'],
  ],
  sit: [
    ['有点困了…', '靠一下吧'],
    ['歇会儿～', '嗯，歇会儿'],
    ['呼…', 'zzz…'],
  ],
  chase: [
    ['来追我呀～', '别跑！'],
    ['抓不到我～', '站住！'],
  ],
  startle: [
    ['', '吓我一跳！'],
    ['', '哇！从天而降？'],
    ['', '你怎么飞过来了！'],
  ],
};

/** 通用动作的权重（每对都能抽到） */
export const GENERIC_WEIGHT: Partial<Record<DuoKind, number>> = { greet: 2, sit: 1, chase: 1 };

/** 两只离多近算「靠近」（屏幕逻辑像素，量身体中心） */
export const NEAR_PX = 250;

/** 某两只角色能触发的专门互动；返回时 swap=true 表示 x 是表里的 b */
export function rulesFor(x: string, y: string): Array<{ rule: DuoRule; swap: boolean }> {
  const out: Array<{ rule: DuoRule; swap: boolean }> = [];
  for (const rule of DUO_RULES) {
    if (rule.a.includes(x) && rule.b.includes(y)) out.push({ rule, swap: false });
    else if (rule.a.includes(y) && rule.b.includes(x)) out.push({ rule, swap: true });
  }
  return out;
}

/** 某种互动在这两只之间说什么：先找组合台词，没有就用通用的 */
export function linesFor(kind: DuoKind, a: string, b: string): DuoLine {
  const pool: DuoLine[] = [];
  for (const { rule, swap } of rulesFor(a, b)) {
    if (rule.kind !== kind) continue;
    for (const l of rule.lines) pool.push(swap ? [l[1], l[0]] : l);
  }
  const g = (GENERIC_LINES as Record<string, DuoLine[]>)[kind];
  const list = pool.length ? pool : g || [['', '']];
  return list[Math.floor(Math.random() * list.length)];
}
