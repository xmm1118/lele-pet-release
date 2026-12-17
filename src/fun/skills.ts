/**
 * 各角色专属「本领」（她 2026-12-12 定，替代只给小黑的「飞一会儿」；设计见 work/notes/char-skills-1212.md）。
 * 道具、特效全部代码画（SVG/CSS），角色身体用自己图里现有的行（跳 4、沮丧 5、想事情 8）。
 * 小黑 xh 的翅膀 / 唱歌 / 钻洞不在这里，原样留在 acts.ts + index.ts。
 */
import { wingSvg } from './wings';

export type SkillPos = 'back' | 'feet' | 'head' | 'around' | 'tub' | 'above' | 'none';

export interface SkillDef {
  label: string;
  /** fly = 跟着鼠标飞；chase = 猫追小红点（四脚，不离地）；spear = 万敌扑过去掷矛 */
  kind: 'fly' | 'chase' | 'spear';
  pos: SkillPos;
  /** 道具 SVG（贴在 #pet 上） */
  prop?: () => string;
  /** 道具额外的 class（发光、扑腾快等） */
  propCls?: string;
  /** 一路掉的小粒子（火星 / 水花 / 云絮 / 泡泡 / 像素火焰） */
  trail?: { cls: string; color: string; every: number };
  /** 飞的速度系数（漂浮类慢一些） */
  speed?: number;
  /** 最高只能离地多少（逻辑像素）：蜜果羹的小翅膀飞不高 */
  ceil?: number;
  /** 每秒自己掉下来的概率（小翅膀很容易掉） */
  dropP?: number;
  /** 时长（毫秒） */
  ms: [number, number];
  /** 被点一下：碎片 / 溅水 / 泡泡破 / 立刻站起 */
  hit: 'shatter' | 'splash' | 'pop' | 'stand';
  /** 碎片颜色 */
  color: string;
  /** 时间到：soft = 缓缓落地，fall = 道具没了直接掉 */
  end: 'soft' | 'fall';
  /** 掉的时候转圈（竹蜻蜓没电） */
  spinFall?: boolean;
  /** 起飞时身体放哪一行（ms 时长）；不填 = 跳一下 */
  bodyRow?: number;
  say: { start: string[]; end: string[]; hit: string[]; hurt: string[] };
  /** 落地后：GAME OVER / 合书骂一句 */
  after?: 'gameover' | 'ratio';
}

const svg = (vb: string, body: string) => `<svg viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">${body}</svg>`;

const twoWings = (c: string) => wingSvg(c, 'l') + wingSvg(c, 'r');

const STREAM = () => svg('0 0 120 30', `<defs><linearGradient id="skw" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#bff3ff"/><stop offset="1" stop-color="#2f8fd0"/></linearGradient></defs>
<path d="M2 18 Q 15 6 30 16 T 60 15 T 90 15 T 118 14 L 118 26 Q 60 32 2 26 Z" fill="url(#skw)" opacity=".9"/>
<path d="M8 17 Q 20 10 32 17 M48 16 Q 60 9 72 16 M86 15 Q 98 9 110 15" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" opacity=".9"/>`);

const CLOUD = () => svg('0 0 120 40', `<path d="M14 30 Q 2 30 6 21 Q 8 13 20 15 Q 24 4 40 8 Q 50 0 62 8 Q 76 2 84 12 Q 100 8 104 20 Q 118 20 114 30 Q 112 36 100 35 L 22 36 Q 12 36 14 30 Z" fill="#fbfdff" stroke="#bcd3e6" stroke-width="2"/>
<path d="M26 26 Q 40 22 52 27 M66 25 Q 80 21 94 26" stroke="#d6e6f2" stroke-width="2.4" fill="none" stroke-linecap="round"/>`);

const PROP = () => svg('0 0 100 30', `<g class="sk-spin"><ellipse cx="50" cy="8" rx="46" ry="5" fill="#7cc46a" stroke="#3f7f35" stroke-width="1.5"/><ellipse cx="50" cy="8" rx="16" ry="3" fill="#a8e08f"/></g>
<rect x="47" y="8" width="6" height="14" rx="2" fill="#4f8f3a"/><path d="M36 22 Q 50 18 64 22 L 62 28 Q 50 25 38 28 Z" fill="#5a9a4e" stroke="#2f5f28" stroke-width="1.2"/>`);

const ROCKET = () => svg('0 0 60 70', `<g shape-rendering="crispEdges">
<rect x="8" y="10" width="14" height="40" fill="#d9dce4"/><rect x="38" y="10" width="14" height="40" fill="#d9dce4"/>
<rect x="8" y="10" width="14" height="6" fill="#e24b4b"/><rect x="38" y="10" width="14" height="6" fill="#e24b4b"/>
<rect x="12" y="22" width="6" height="6" fill="#4b8fe2"/><rect x="42" y="22" width="6" height="6" fill="#4b8fe2"/>
<rect x="20" y="18" width="20" height="24" fill="#8a8f9c"/><rect x="10" y="50" width="10" height="4" fill="#555"/><rect x="40" y="50" width="10" height="4" fill="#555"/>
<g class="sk-flame"><rect x="10" y="54" width="10" height="6" fill="#ffd23f"/><rect x="12" y="60" width="6" height="6" fill="#ff7a1f"/><rect x="40" y="54" width="10" height="6" fill="#ffd23f"/><rect x="42" y="60" width="6" height="6" fill="#ff7a1f"/></g></g>`);

const BUBBLE = () => svg('0 0 100 100', `<defs><radialGradient id="skb" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".55" stop-color="#cfe9ff" stop-opacity=".12"/><stop offset=".85" stop-color="#d9b8ff" stop-opacity=".25"/><stop offset="1" stop-color="#9fe3ff" stop-opacity=".55"/></radialGradient></defs>
<ellipse cx="50" cy="50" rx="48" ry="48" fill="url(#skb)" stroke="#bfe4ff" stroke-width="1.6"/><ellipse cx="32" cy="24" rx="12" ry="6" fill="#fff" opacity=".75" transform="rotate(-30 32 24)"/>`);

const MOCHI = () => svg('0 0 100 110', `<defs><radialGradient id="skm" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fff8e6"/><stop offset=".7" stop-color="#f1d6a2"/><stop offset="1" stop-color="#c98d45"/></radialGradient></defs>
<path d="M50 6 Q 92 6 92 46 Q 92 78 58 84 L 54 90 L 46 90 L 42 84 Q 8 78 8 46 Q 8 6 50 6 Z" fill="url(#skm)" stroke="#a8682c" stroke-width="2"/>
<path d="M24 30 Q 30 24 38 28 M60 22 Q 68 18 74 24 M30 56 Q 36 52 42 56" stroke="#b5732f" stroke-width="3" fill="none" stroke-linecap="round" opacity=".7"/>
<path d="M50 90 Q 46 100 50 110" stroke="#8a6a4a" stroke-width="1.6" fill="none"/>`);

const TUB = () => svg('0 0 140 80', `<defs><linearGradient id="skt" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d7dde6"/></linearGradient></defs>
<g class="sk-foam"><circle cx="22" cy="20" r="10" fill="#fff"/><circle cx="40" cy="14" r="12" fill="#fff"/><circle cx="104" cy="16" r="11" fill="#fff"/><circle cx="120" cy="21" r="9" fill="#fff"/><circle cx="60" cy="18" r="7" fill="#eef8ff"/><circle cx="88" cy="17" r="8" fill="#eef8ff"/></g>
<path d="M6 24 L 134 24 Q 132 62 104 68 L 36 68 Q 8 62 6 24 Z" fill="url(#skt)" stroke="#8b96a8" stroke-width="2.4"/>
<rect x="2" y="20" width="136" height="7" rx="3.5" fill="#f4f6f9" stroke="#8b96a8" stroke-width="2"/>
<path d="M34 68 L 28 78 M106 68 L 112 78" stroke="#c9a24a" stroke-width="4" stroke-linecap="round"/>
<g transform="translate(78 4) rotate(-8)"><rect x="0" y="0" width="30" height="20" rx="2" fill="#6b2f3a" stroke="#3a1820" stroke-width="1.4"/><rect x="14" y="0" width="2" height="20" fill="#e9d9b0"/><rect x="3" y="3" width="10" height="2" fill="#e9d9b0" opacity=".7"/></g>`);

/** 万敌的天谴之矛（掷出去钉在地上） */
export const SPEAR_SVG = `<svg viewBox="0 0 20 120" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="sks" x1="0" x2="1"><stop offset="0" stop-color="#ffd27a"/><stop offset=".5" stop-color="#e0462f"/><stop offset="1" stop-color="#8f1d14"/></linearGradient></defs>
<rect x="8.5" y="0" width="3" height="88" rx="1.5" fill="#7a2a1c"/><rect x="8" y="10" width="4" height="4" fill="#f0c060"/><rect x="8" y="40" width="4" height="4" fill="#f0c060"/>
<path d="M10 120 L 2 88 L 10 80 L 18 88 Z" fill="url(#sks)" stroke="#5a120c" stroke-width="1"/><path d="M10 116 L 10 84" stroke="#fff3c4" stroke-width="1" opacity=".8"/></svg>`;

export const SKILLS: Record<string, SkillDef> = {
  phn: {
    label: '🔥 逐火展翼', kind: 'fly', pos: 'back', prop: () => twoWings('#f7e7b4'), propCls: 'sk-glow', color: '#ffcf6a',
    trail: { cls: 'sk-ember', color: '#ff9a3c', every: 90 }, ms: [16000, 26000], hit: 'shatter', end: 'soft',
    say: { start: ['逐火之路，由我来走！', '展翼——'], end: ['火光燃尽了…慢慢落下吧'], hit: ['火翼散了！'], hurt: ['……我还能再站起来。'] },
  },
  mgg: {
    label: '🪽 羡慕的小翅膀', kind: 'fly', pos: 'back', prop: () => twoWings('#f6d2b8'), propCls: 'sk-tiny', color: '#f6d2b8',
    ceil: 130, dropP: 0.07, speed: 0.6, ms: [12000, 20000], hit: 'shatter', end: 'soft',
    say: { start: ['我也有翅膀啦！', '扑腾扑腾——'], end: ['飞不动了…'], hit: ['翅膀太小啦！'], hurt: ['呜…又掉下来了'] },
  },
  dh: {
    label: '🌊 踏浪', kind: 'fly', pos: 'feet', prop: STREAM, color: '#7fd0f0',
    trail: { cls: 'sk-drop', color: '#7fd0f0', every: 110 }, ms: [16000, 26000], hit: 'splash', end: 'soft',
    say: { start: ['水流，听我号令。', '踏浪。'], end: ['收。'], hit: ['……水散了。'], hurt: ['无妨。'] },
  },
  mydei: {
    label: '⚔️ 天谴之矛', kind: 'spear', pos: 'none', color: '#e0462f', ms: [2200, 2600], hit: 'stand', end: 'soft',
    say: { start: ['看矛！'], end: ['——天谴之矛！'], hit: ['这点力道，不够。'], hurt: ['再来。'] },
  },
  ratio: {
    label: '🛁 浴缸漂流', kind: 'fly', pos: 'tub', prop: TUB, color: '#9fd8ff', speed: 0.4, bodyRow: 8,
    trail: { cls: 'sk-bub', color: '#d8f1ff', every: 260 }, ms: [16000, 26000], hit: 'splash', end: 'soft', after: 'ratio',
    say: { start: ['别打扰我看书。', '……漂一会儿。'], end: ['泡够了。'], hit: ['哗——'], hurt: ['庸人。'] },
  },
  snake: {
    label: '☁️ 腾云', kind: 'fly', pos: 'feet', prop: CLOUD, color: '#eef6ff',
    trail: { cls: 'sk-puff', color: '#ffffff', every: 150 }, ms: [16000, 26000], hit: 'pop', end: 'fall',
    say: { start: ['腾云驾雾～', '小青上天啦'], end: ['云散了！哇——'], hit: ['云被戳散了！'], hurt: ['摔到尾巴了…'] },
  },
  lele: {
    label: '🚁 发夹竹蜻蜓', kind: 'fly', pos: 'head', prop: PROP, color: '#7cc46a', ms: [14000, 22000], hit: 'shatter', end: 'fall', spinFall: true,
    say: { start: ['发夹变身！起飞～'], end: ['没电了没电了——'], hit: ['螺旋桨掉了！'], hurt: ['晕…转晕了'] },
  },
  lelepx: {
    label: '🚀 像素火箭', kind: 'fly', pos: 'back', prop: ROCKET, color: '#ff7a1f', propCls: 'sk-px',
    trail: { cls: 'sk-pix', color: '#ffb02e', every: 80 }, ms: [14000, 22000], hit: 'shatter', end: 'fall', after: 'gameover',
    say: { start: ['READY? GO!'], end: ['燃料用完了！'], hit: ['被击中了！'], hurt: ['再投一个币…'] },
  },
  mimi: {
    label: '🫧 记忆泡泡', kind: 'fly', pos: 'around', prop: BUBBLE, color: '#cfe9ff', speed: 0.5,
    trail: { cls: 'sk-bub', color: '#e9f6ff', every: 300 }, ms: [16000, 26000], hit: 'pop', end: 'fall',
    say: { start: ['飘进回忆里～'], end: ['啵——泡泡破了'], hit: ['啵！'], hurt: ['轻轻落地～'] },
  },
  nmt: {
    label: '🎈 年糕热气球', kind: 'fly', pos: 'above', prop: MOCHI, color: '#f1d6a2', speed: 0.5, ms: [14000, 22000], hit: 'pop', end: 'fall', spinFall: true,
    say: { start: ['烤得鼓鼓的，飘起来啦'], end: ['嗤——漏气了！'], hit: ['被戳破了！嗤——'], hurt: ['瘪了…'] },
  },
};

const CHASE: SkillDef = {
  label: '🔴 追小红点', kind: 'chase', pos: 'none', color: '#ff3030', ms: [10000, 14000], hit: 'stand', end: 'soft',
  say: { start: ['！小红点！', '喵？！'], end: ['（舔爪）……我才没在追。', '（翻身）不玩了。'], hit: ['喵！'], hurt: ['（假装没事舔爪）'] },
};
for (const c of ['rcat', 'bcat', 'mcat', 'mjr', 'bcr']) SKILLS[c] = CHASE;

export const skillOf = (id: string): SkillDef | undefined => SKILLS[id];
