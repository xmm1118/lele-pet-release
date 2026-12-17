/**
 * 角色 & 人设 & 配饰。
 * 乐乐（水彩 Q 版 / 像素版）= 石头记、绿色心情；迷迷 = 翁法罗斯；蜜果羹 = 万敌；糯米团 = 丹恒；真理猫猫（紫色猫）= 真理医生。
 * 动作都由静态图 + CSS 变形/叠加做出来。
 */
import anchors from './anchors.json';

export type CharId = 'lele' | 'snake' | 'lelepx' | 'mimi' | 'mgg' | 'nmt' | 'rcat' | 'dh' | 'mydei' | 'phn' | 'ratio' | 'bcat' | 'mcat' | 'mjr' | 'bcr' | 'xh' | 'orb' | 'wx';
export type PetState = 'idle' | 'typing' | 'focus' | 'remind' | 'celebrate' | 'sleepy' | 'think';

export interface Voice {
  hello: string;
  greet: (modeCn: string) => string;
  placeholder: string;
  pomoStart: (m: number, task: string) => string;
  pomoEnd: string;
  breakEnd: string;
  remindPre: (title: string, min: number) => string;
  remindDue: (title: string) => string;
  done: (title: string) => string;
  sleepy: string;
  pokes: string[];
  saved: string;
  /** 番茄钟专注时刷别的：按角色说（label=在刷什么） */
  nudge?: (label: string) => string;
  /** 手动停番茄 */
  pomoStop?: string;
  /** 按住说话时 */
  listen?: string;
  /** 分身都回去 */
  bye?: string;
}

export interface CharDef {
  id: CharId;
  name: string;
  sub: string;
  /** 显示高度（px） */
  height: number;
  sprites: Record<'idle' | 'focus' | 'cheer' | 'sleep' | 'think', string> & { typing: string[] };
  /** 头和身子的分界（从上往下的比例），null = 整只一起歪头 */
  neck: number | null;
  pixel?: boolean;
  /** 眨眼：眼睛位置（比例），只有图上眼睛位置确定的乐乐 Q 版有 */
  eyes?: Array<{ x: number; y: number; w: number; h: number }>;
  skin?: string;
  /** 自带键盘/电脑的打字图：不再叠小键盘 */
  ownKeyboard?: boolean;
  color: string;
  voice: Voice;
  /** 代码现画的角色（小青蛇） */
  procedural?: boolean;
  /** 「光球」角色（2026-12-13）：桌宠里只画一颗光球（orb/petOrb.ts），单击开语音对话；走路/手打键盘/动作/陪伴场景都跳过 */
  orbChar?: boolean;
  /** 桌面模式的手臂/爪子颜色 */
  rig: { kind: 'paws' | 'tail'; sleeve: string; sleeveEdge: string; paw: string; pawEdge: string; beans: boolean };
  /** Codex 宠物 id（导入的） */
  codexId?: string;
  /** 桌前模式三帧：0 两手放下，1 左手抬起，2 右手抬起（正面、跟待机图同一视角） */
  deskFrames?: string[];
  /** 桌前用鼠标：眼睛看左 / 正前 / 看右 三帧 */
  mouseFrames?: string[];
}

/** 工作台里做好的番茄钟（整页搬过来，放在 public/clocks/<page>/），按角色对应 */
export interface ClockStyle { id: string; name: string }
export const CLOCKS: Record<string, { page: string; styles: ClockStyle[] }> = {
  lele: { page: 'lele', styles: [
    { id: 'study', name: '乐乐的自习室 · 看书打字写字，黄昏到星空' },
  ] },
  lelepx: { page: 'lele', styles: [{ id: 'farm', name: '像素番茄田 · 每 5 分钟熟一颗番茄' }] },
  mimi: { page: 'amphoreus', styles: [
    { id: 'amphoreus', name: '翁法罗斯 · 白厄倒走时钟' },
    { id: 'marble', name: '翁法罗斯·白金 · 白厄倒走时钟' },
    { id: 'light', name: '生命花园 · 奇美拉陆续来' },
    { id: 'dark', name: '逐火之旅 · 十三黄金裔接力' },
    { id: 'archive', name: '如我所书·未感染 · 行走白厄' },
    { id: 'ironwomb', name: '如我所书·铁幕感染 · 行走白厄' },
  ] },
  mgg: { page: 'mydei', styles: [
    { id: 'strife', name: '万敌·纷争 · 走长阶登神' },
    { id: 'cute', name: '万敌·小敌 · 伙伴们绕圈' },
  ] },
  nmt: { page: 'danheng', styles: [
    { id: 'linyuan', name: '丹恒·鳞渊 · 踏水卷轴' },
    { id: 'library', name: '丹恒·智库 · 看书书架渐满' },
  ] },
  rcat: { page: 'ratio', styles: [{ id: 'ratio', name: '真理医生 · 黑板写公式' }] },
  ratio: { page: 'ratio', styles: [{ id: 'ratio', name: '真理医生 · 黑板写公式' }] },
  dh: { page: 'danheng', styles: [
    { id: 'linyuan', name: '丹恒·鳞渊 · 踏水卷轴' },
    { id: 'library', name: '丹恒·智库 · 看书书架渐满' },
  ] },
  mydei: { page: 'mydei', styles: [
    { id: 'strife', name: '万敌·纷争 · 走长阶登神' },
    { id: 'cute', name: '万敌·小敌 · 伙伴们绕圈' },
  ] },
  /** 猫猫番茄钟页面（2026-12-03，src/views/catpomo.ts 的 CatPage，不是 iframe） */
  bcat: { page: 'cat', styles: [{ id: 'cat', name: '桃桃的书桌 · 贴着小电脑睡，花瓣落满身' }] },
  bcr: { page: 'cat', styles: [{ id: 'cat', name: '桃桃的书桌 · 贴着小电脑睡，花瓣落满身' }] },
  mcat: { page: 'cat', styles: [{ id: 'cat', name: '咪酱的梦 · 梦泡泡里追小鸟' }] },
  mjr: { page: 'cat', styles: [{ id: 'cat', name: '咪酱的梦 · 梦泡泡里追小鸟' }] },
  phn: { page: 'amphoreus', styles: [
    { id: 'amphoreus', name: '翁法罗斯 · 白厄倒走时钟' },
    { id: 'marble', name: '翁法罗斯·白金 · 白厄倒走时钟' },
    { id: 'archive', name: '如我所书·未感染 · 行走白厄' },
    { id: 'light', name: '生命花园 · 奇美拉陆续来' },
  ] },
};
/** 'simple' = 预设番茄钟（主题色 + 角色），新角色默认就是它 */
export function clockFor(charId: string, chosen?: string): { page: string; style: string } | null {
  const c = CLOCKS[charId];
  if (!c || chosen === 'simple') return null;
  const st = c.styles.find((x) => x.id === chosen) ?? c.styles[0];
  return { page: c.page, style: st.id };
}


const SNAKE_VOICE: Voice = {
  hello: '嘶～小青在这儿陪你～',
  greet: (m) => `嘶～小青来啦！现在是「${m}」模式。说一句话就行，比如「明天下午3点交督导材料」「帮我安排今天」，小青先用尾巴递一张卡片给你确认 ✨`,
  placeholder: '对小青说一句话…',
  pomoStart: (m, t) => `小青盘好啦，陪你专注 ${m} 分钟${t ? `：${t}` : ''} 🌱`,
  pomoEnd: '一轮专注完成！+5 星琼，伸个懒腰～',
  breakEnd: '休息好啦，嘶～再来一轮？',
  remindPre: (t, n) => `嘶，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `到点啦：${t}`,
  done: (t) => `「${t}」完成啦！+10 星琼，小青摇尾巴 ✨`,
  sleepy: '好晚啦……小青要盘起来睡觉了，你也早点休息～',
  pokes: ['嘶～', '小青陪着你', '尾巴帮你敲键盘！', '今天也慢慢来', '要不要喝口水？嘶～', '一件一件来，小青帮你记着'],
  saved: '嘶，记好啦～',
  nudge: (l) => `嘶——番茄钟还在走，${l}先放一放～`,
  pomoStop: '小青把番茄钟收起来啦',
  listen: '嘶，小青在听，说完松开～',
  bye: '分身们都钻回草丛啦，小青还在',
};

const LELE_VOICE: Voice = {
  hello: '乐乐陪着你～',
  greet: (m) => `乐乐陪着你～现在是「${m}」模式，我来帮你理一理 ✨ 说一句话就行，比如「明天下午3点交督导材料」「帮我安排今天」。输入「帮助」看看我会什么。`,
  placeholder: '对乐乐说一句话…',
  pomoStart: (m, t) => `乐乐陪你专注 ${m} 分钟${t ? `：${t}` : ''}，加油 ✨`,
  pomoEnd: '一轮专注完成！+5 星琼，起来喝口水吧～',
  breakEnd: '休息好啦，要不要再来一轮？',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}`,
  remindDue: (t) => `到点啦：${t}`,
  done: (t) => `「${t}」完成啦 ✨ +10 星琼`,
  sleepy: '已经很晚啦…乐乐有点困了，早点休息好不好？',
  pokes: ['乐乐陪着你～', '我来帮你理一理 ✨', '今天也辛苦啦', '有事就点我说一句', '今天也要好好记笔记哦', '喝口水，休息一下眼睛～'],
  saved: '记好啦 ✨',
  nudge: (l) => `番茄钟还在走哦，${l}先放一放？`,
  pomoStop: '番茄钟停下啦',
  listen: '乐乐在听，说完松开～',
  bye: '分身都回去了，乐乐还在',
};

const MIMI_VOICE: Voice = {
  hello: '迷迷来啦，开拓者～',
  greet: (m) => `迷迷来啦，开拓者～现在是「${m}」模式。说一句话就行，比如「明天下午3点交督导材料」「帮我安排今天」，迷迷先出一张卡片给你确认。`,
  placeholder: '对迷迷说一句话…',
  pomoStart: (m, t) => `迷迷陪你专注 ${m} 分钟${t ? `：${t}` : ''}，翁法罗斯的火种在发光～`,
  pomoEnd: '一轮专注完成！+5 星琼～',
  breakEnd: '休息结束啦，开拓者，再出发吗？',
  remindPre: (t, n) => `开拓者，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `时间到啦：${t}`,
  done: (t) => `「${t}」完成！+10 星琼～`,
  sleepy: '夜深了，开拓者…迷迷要睡着啦',
  pokes: ['迷迷在这儿～', '开拓者，今天也要加油', '点我说一句话就好', '奥赫玛的风软软的～', '要不要分迷迷一口点心？'],
  saved: '迷迷记下啦～',
  nudge: (l) => `开拓者，番茄钟还没结束呢，${l}待会儿再看嘛～`,
  pomoStop: '好吧，迷迷先把番茄钟收起来',
  listen: '迷迷竖起耳朵在听～',
  bye: '分身们回奥赫玛啦，迷迷还在',
};

const MGG_VOICE: Voice = {
  hello: '嗷呜！蜜果羹来啦～',
  greet: (m) => `嗷呜！蜜果羹来啦～现在是「${m}」模式。悬锋人的字典里没有「拖延」二字！说一句话就行，蜜果羹先叼一张卡片给你确认。`,
  placeholder: '对蜜果羹说一句话…',
  pomoStart: (m, t) => `嗷呜！专注 ${m} 分钟${t ? `：${t}` : ''}，冲！`,
  pomoEnd: '一轮拿下！+5 星琼，奖励一块甜点～',
  breakEnd: '歇够啦，再战一轮？',
  remindPre: (t, n) => `嗷呜，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `到点啦！${t}`,
  done: (t) => `「${t}」搞定！+10 星琼，嗷呜～`,
  sleepy: '呼……蜜果羹困了……',
  pokes: ['嗷呜！', '悬锋人的字典里没有「拖延」二字！', '想吃甜点……', '嗷！冲冲冲！', '蜜果羹守着你～'],
  saved: '叼回来啦，嗷呜～',
  nudge: (l) => `嗷！番茄钟还在走，${l}不许看！`,
  pomoStop: '嗷呜……番茄钟停啦',
  listen: '嗷？蜜果羹在听！',
  bye: '小蜜果羹们都跑回去啦，嗷呜',
};

const NMT_VOICE: Voice = {
  hello: '喵。糯米团在这儿～',
  greet: (m) => `喵。糯米团在这儿～现在是「${m}」模式。……这里好像没看到智库。没关系，说一句话就行，糯米团先叼一张卡片给你确认。`,
  placeholder: '对糯米团说一句话…',
  pomoStart: (m, t) => `喵。安静专注 ${m} 分钟${t ? `：${t}` : ''}。`,
  pomoEnd: '一轮结束。+5 星琼。喵。',
  breakEnd: '休息好了。……继续吗？',
  remindPre: (t, n) => `喵，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `喵。到点了：${t}`,
  done: (t) => `「${t}」完成。+10 星琼。`,
  sleepy: '……糯米团要缩进壳里睡了。',
  pokes: ['喵。', '……这里好像没看到智库。', '糯米团在。', '喵，慢慢来。'],
  saved: '喵，记下了。',
  nudge: (l) => `喵。……专注还没结束，${l}先关掉。`,
  pomoStop: '喵，番茄钟停了。',
  listen: '喵。糯米团在听。',
  bye: '喵，分身们都缩回壳里了。',
};

const BCAT_VOICE: Voice = {
  hello: '喵呜～桃桃在这儿陪你～',
  greet: (m) => `喵呜～桃桃在这儿陪你，现在是「${m}」模式。说一句话就行，桃桃先叼一张卡片给你确认～`,
  placeholder: '对桃桃说一句话…',
  pomoStart: (m, t) => `桃桃趴好啦，陪你专注 ${m} 分钟${t ? `：${t}` : ''}～`,
  pomoEnd: '一轮完成！+5 星琼，桃桃给你踩踩奶～',
  breakEnd: '休息好啦，喵～再来一轮？',
  remindPre: (t, n) => `喵，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `到点啦：${t}`,
  done: (t) => `「${t}」完成啦！+10 星琼，桃桃打个滚～`,
  sleepy: '好晚了……桃桃要团成一团睡觉了，你也早点睡～',
  pokes: ['喵？', '呼噜呼噜～', '要摸摸头吗？', '（蹭蹭你的手）', '喵～想挨着你的电脑睡觉'],
  saved: '记下啦～',
  nudge: (l) => `喵？番茄钟还在走，${l}先放下吧，陪我睡会儿～`,
  pomoStop: '喵呜……不专注了吗？',
  listen: '喵？桃桃竖起耳朵在听～',
  bye: '小猫们都回窝啦，桃桃还在',
};

const RCAT_VOICE: Voice = {
  hello: '喵。蓝莓在此——',
  greet: (m) => `喵。蓝莓在此——现在是「${m}」模式。别把时间浪费在犹豫上：说一句话就行，蓝莓先给你一张卡片确认。`,
  placeholder: '对蓝莓说一句话…',
  pomoStart: (m, t) => `专注 ${m} 分钟${t ? `：${t}` : ''}。别把时间浪费在犹豫上。`,
  pomoEnd: '一轮完成，+5 星琼。值得肯定。',
  breakEnd: '休息结束。继续推导下一步。',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}。别拖。`,
  remindDue: (t) => `时间到：${t}`,
  done: (t) => `「${t}」完成。+10 星琼。`,
  sleepy: '已经很晚了。睡眠不足会让推理变钝。',
  pokes: ['喵。', '别把时间浪费在犹豫上。', '有问题？说。', '喵，先做最难的。'],
  saved: '已记录。',
  nudge: (l) => `喵。专注时间还没结束，${l}没有学术价值。`,
  pomoStop: '喵。番茄钟中止。',
  listen: '喵。说。',
  bye: '喵。分身已撤回。',
};

const DH_VOICE: Voice = {
  hello: '……我在。',
  greet: (m) => `……我在。现在是「${m}」模式。说一句话就行，比如「明天下午3点交督导材料」「帮我安排今天」，我先整理成一张卡片给你确认。`,
  placeholder: '对丹恒说一句话…',
  pomoStart: (m, t) => `专注 ${m} 分钟${t ? `：${t}` : ''}。我在旁边看书，不打扰你。`,
  pomoEnd: '一轮结束，+5 星琼。歇一会儿吧。',
  breakEnd: '休息够了。继续？',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}。`,
  remindDue: (t) => `到时间了：${t}。`,
  done: (t) => `「${t}」完成了。+10 星琼。`,
  sleepy: '夜深了。……今天就到这里吧。',
  pokes: ['……嗯？', '我在。', '需要记什么，说一句就好。', '……书看累了就歇一会儿。', '列车上很安静，适合专注。'],
  saved: '记下了。',
  nudge: (l) => `……番茄钟还没结束。${l}，之后再看吧。`,
  pomoStop: '……番茄钟停了。',
  listen: '我在听。',
  bye: '……分身都回去了。',
};

const MYDEI_VOICE: Voice = {
  hello: '万敌在此。',
  greet: (m) => `万敌在此。现在是「${m}」模式。悬锋人从不退缩——说一句话就行，我先给你一张卡片确认。`,
  placeholder: '对万敌说一句话…',
  pomoStart: (m, t) => `专注 ${m} 分钟${t ? `：${t}` : ''}。迎战吧。`,
  pomoEnd: '一轮拿下。+5 星琼，战士也需要休整。',
  breakEnd: '休整结束，再战一轮。',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}。`,
  remindDue: (t) => `时候到了：${t}。`,
  done: (t) => `「${t}」已攻克。+10 星琼。`,
  sleepy: '夜深了。养足精神，明天再战。',
  pokes: ['万敌在此。', '悬锋人从不退缩。', '有什么要交给我？', '战斗之前，先把要做的事排好。', '站稳，再出手。'],
  saved: '收下了。',
  nudge: (l) => `专注还未结束。${l}，暂且搁下。`,
  pomoStop: '收兵。番茄钟已停。',
  listen: '说吧，万敌在听。',
  bye: '分身已归营。',
};

const PHN_VOICE: Voice = {
  hello: '白厄在这儿。今天也一起加油吧！',
  greet: (m) => `白厄在这儿！现在是「${m}」模式。有什么要做的，说一句就好，比如「明天下午3点交督导材料」「帮我安排今天」，我先整理成一张卡片给你确认。`,
  placeholder: '对白厄说一句话…',
  pomoStart: (m, t) => `专注 ${m} 分钟${t ? `：${t}` : ''}。别担心，我陪你走到最后。`,
  pomoEnd: '一轮完成！+5 星琼。歇一下，喝口水吧。',
  breakEnd: '休息好了吗？那就再出发吧！',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}。`,
  remindDue: (t) => `时间到了：${t}。`,
  done: (t) => `「${t}」完成了！+10 星琼，干得漂亮。`,
  sleepy: '已经很晚了。明天的太阳还会升起，先睡吧。',
  pokes: ['嗯？我在。', '今天也一起加油吧！', '一件一件来，总会走到终点的。', '累了就歇一会儿，我替你看着。', '有什么要记的，交给我。', '比个耶～'],
  saved: '记下了！',
  nudge: (l) => `番茄钟还在走哦。${l}，等会儿再看吧。`,
  pomoStop: '好，番茄钟先停下。',
  listen: '我在听，你说。',
  bye: '分身们都回来啦。',
};

const WX_VOICE: Voice = {
  hello: '无限。在。',
  greet: (m) => `无限。现在是「${m}」模式。要做什么，说一句就行，我先写成一张卡片给你看。`,
  placeholder: '对无限说一句话…',
  pomoStart: (m, t) => `${m} 分钟${t ? `：${t}` : ''}。开始。`,
  pomoEnd: '一轮结束。+5 星琼。喝口水。',
  breakEnd: '歇够了。继续。',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}。`,
  remindDue: (t) => `到时间了：${t}。`,
  done: (t) => `「${t}」，做完了。+10 星琼。不错。`,
  sleepy: '很晚了。睡吧。',
  pokes: ['……嗯。', '路？我不太认得。你认得就行。', '刚才又捡到一只小猫。先放你这儿。', '不急。慢慢来，也能到。', '饿了就去吃饭。', '你戳我，我也不会换表情。'],
  saved: '记住了。',
  nudge: (l) => `番茄钟还没结束。${l}，等会儿。`,
  pomoStop: '好，停了。',
  listen: '说吧。',
  bye: '走了。……这边是出口吗？',
};

const RATIO_VOICE: Voice = {
  hello: '上课时间到了。',
  greet: (m) => `上课时间到了。现在是「${m}」模式。把要做的事说清楚，一句话就行，我先写成一张卡片给你确认。`,
  placeholder: '对真理医生说一句话…',
  pomoStart: (m, t) => `专注 ${m} 分钟${t ? `：${t}` : ''}。别把时间浪费在犹豫上。`,
  pomoEnd: '一轮完成，+5 星琼。值得肯定。',
  breakEnd: '休息结束。继续推导下一步。',
  remindPre: (t, n) => `还有 ${n} 分钟：${t}。别拖。`,
  remindDue: (t) => `时间到：${t}`,
  done: (t) => `「${t}」完成。+10 星琼，进步可见。`,
  sleepy: '已经很晚了。睡眠不足会让推理变钝。',
  pokes: ['有问题？说。', '别把时间浪费在犹豫上。', '今天学到了什么？', '愚钝……不，是你还没开始。', '把桌面收拾干净，思路也会清楚。'],
  saved: '已记录。',
  nudge: (l) => `专注时间还没结束。${l}不会让你变聪明。`,
  pomoStop: '番茄钟中止。希望你有个好理由。',
  listen: '说。我在听。',
  bye: '分身已撤回。',
};

/** 导入的宠物：用它自己的名字说话，不借乐乐的台词（她 2026-11-30） */
function petVoice(n: string): Voice {
  return {
    hello: `${n}来啦～`,
    greet: (m) => `${n}在这儿～现在是「${m}」模式。说一句话就行，我先写成卡片给你确认。`,
    placeholder: `对${n}说一句话…`,
    pomoStart: (m, t) => `${n}陪你专注 ${m} 分钟${t ? `：${t}` : ''}`,
    pomoEnd: '一轮专注完成！+5 星琼',
    breakEnd: '休息好啦，再来一轮？',
    remindPre: (t, k) => `还有 ${k} 分钟：${t}`,
    remindDue: (t) => `到点啦：${t}`,
    done: (t) => `「${t}」完成！+10 星琼`,
    sleepy: `夜深了，${n}有点困了，早点休息吧～`,
    pokes: [`${n}在这儿～`, '点我说一句话就好', '要不要歇一会儿？'],
    saved: '记下啦～',
    nudge: (l) => `番茄钟还在走，${l}先放一放？`,
    pomoStop: '番茄钟停下啦',
    listen: `${n}在听，说完松开～`,
    bye: `分身都回去了，${n}还在`,
  };
}

const XH_VOICE: Voice = {
  hello: '喵！小黑来啦～',
  greet: (m) => `喵～小黑在这儿，现在是「${m}」模式。说一句话就行，小黑先叼一张卡片给你确认～`,
  placeholder: '对小黑说一句话…',
  pomoStart: (m, t) => `小黑窝进小木箱啦，陪你专注 ${m} 分钟${t ? `：${t}` : ''}～`,
  pomoEnd: '喵！一轮完成！+5 星琼，小黑拍拍小毛球给你庆祝～',
  breakEnd: '休息好啦，小黑再陪你一轮？',
  remindPre: (t, n) => `喵，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `喵！到点啦：${t}`,
  done: (t) => `「${t}」完成啦！+10 星琼，小黑甩甩长尾巴～`,
  sleepy: '好晚啦……小黑要团成一团睡觉了，你也早点睡～',
  pokes: ['喵？', '（眨巴大眼睛）', '小黑在呢～', '（拍拍小毛球）', '（尾巴卷一卷）'],
  saved: '喵，记下啦～',
  nudge: (l) => `喵？番茄钟还在走，${l}先放一放吧～`,
  pomoStop: '喵……不专注了吗？',
  listen: '喵？小黑竖起耳朵在听～',
  bye: '小家伙们都回窝啦，小黑还在',
};
const MCAT_VOICE: Voice = {
  hello: '喵～咪酱来啦～',
  greet: (m) => `喵～咪酱在这儿，现在是「${m}」模式。说一句话就行，咪酱先叼一张卡片给你确认～`,
  placeholder: '对咪酱说一句话…',
  pomoStart: (m, t) => `咪酱趴好啦，要去梦里追小鸟了，陪你专注 ${m} 分钟${t ? `：${t}` : ''}～`,
  pomoEnd: '喵～睡饱啦！+5 星琼，梦里抓到好多小鸟～',
  breakEnd: '休息好啦，咪酱再陪你做一个梦？',
  remindPre: (t, n) => `喵，还有 ${n} 分钟：${t}`,
  remindDue: (t) => `喵！到点啦：${t}`,
  done: (t) => `「${t}」完成啦！+10 星琼，咪酱翘屁股等你拍拍～`,
  sleepy: '好晚啦……咪酱要去梦里的田野了，你也早点睡～',
  pokes: ['喵～', '（翘屁股）拍拍！', '窗外有小鸟！', '咪酱想玩逗猫棒～', '（甩甩大尾巴）'],
  saved: '喵，记下啦～',
  nudge: (l) => `喵？番茄钟还在走，${l}先放下，咪酱还在做梦呢～`,
  pomoStop: '喵……梦醒啦',
  listen: '喵？咪酱竖起耳朵在听～',
  bye: '小咪酱们都回窝啦，咪酱还在',
};

export const CHARS: Record<CharId, CharDef> = {
  /** 光球（2026-12-13）：不是角色图，是语音对话那颗光球；外观跟「语音对话 → 光球外观」，缩略图启动时用同一套画法现画 */
  orb: {
    id: 'orb',
    name: '光球',
    sub: '单击就能语音对话',
    // 2026-12-15 光球重做：默认更大（原来 170）
    height: 220,
    sprites: { idle: 'orb_idle', typing: ['orb_idle'], focus: 'orb_idle', cheer: 'orb_idle', sleep: 'orb_idle', think: 'orb_idle' },
    neck: null,
    color: '#4f8cff',
    ownKeyboard: true,
    orbChar: true,
    voice: { ...petVoice('光球'), pokes: ['单击我就能说话'], listen: '我在听～' },
    rig: { kind: 'paws', sleeve: '#d9d2c3', sleeveEdge: '#7a6a58', paw: '#fffaf0', pawEdge: '#7a6a58', beans: false },
  },
  snake: {
    id: 'snake',
    name: '小青',
    sub: '小青蛇 · 属蛇专属',
    height: 240,
    sprites: { idle: 'snake_idle', typing: ['snake_idle'], focus: 'snake_idle', cheer: 'snake_cheer', sleep: 'snake_sleep', think: 'snake_idle' },
    neck: null,
    color: '#5a9a4e',
    voice: SNAKE_VOICE,
    rig: { kind: 'tail', sleeve: '#8cc97a', sleeveEdge: '#4f8f3a', paw: '#8cc97a', pawEdge: '#4f8f3a', beans: false },
  },
  lele: {
    id: 'lele',
    name: '乐乐',
    sub: '水彩 Q 版',
    height: 240,
    sprites: { idle: 'lele_idle', typing: ['lele_typing'], focus: 'lele_focus', cheer: 'lele_cheer', sleep: 'lele_read', think: 'lele_think' },
    neck: 0.52,
    eyes: [
      { x: 0.375, y: 0.352, w: 0.07, h: 0.05 },
      { x: 0.62, y: 0.338, w: 0.07, h: 0.05 },
    ],
    skin: '#FEE2C9',
    ownKeyboard: true,
    color: '#5a9a4e',
    voice: LELE_VOICE,
    rig: { kind: 'paws', sleeve: '#7fae5a', sleeveEdge: '#3f6e3a', paw: '#fee2c9', pawEdge: '#c08a6e', beans: false },
  },
  lelepx: {
    id: 'lelepx',
    name: '乐乐',
    sub: '像素版',
    height: 240,
    sprites: { idle: 'lelepx_idle', typing: ['lelepx_idle'], focus: 'lelepx_idle', cheer: 'lelepx_idle', sleep: 'lelepx_idle', think: 'lelepx_idle' },
    neck: 0.5,
    pixel: true,
    color: '#4f8f3a',
    voice: LELE_VOICE,
    rig: { kind: 'paws', sleeve: '#5ea04a', sleeveEdge: '#2f5d2a', paw: '#fbd9bf', pawEdge: '#a0715a', beans: false },
  },
  mimi: {
    id: 'mimi',
    name: '迷迷',
    sub: '翁法罗斯',
    height: 170,
    sprites: { idle: 'mimi_idle', typing: ['mimi_idle'], focus: 'mimi_idle', cheer: 'mimi_idle', sleep: 'mimi_idle', think: 'mimi_idle' },
    neck: null,
    color: '#e0679a',
    voice: MIMI_VOICE,
    rig: { kind: 'paws', sleeve: '#f6d2e4', sleeveEdge: '#c9789f', paw: '#fff3f8', pawEdge: '#c9789f', beans: true },
  },
  mgg: {
    id: 'mgg',
    name: '蜜果羹',
    sub: '万敌',
    height: 210,
    sprites: { idle: 'mgg_idle', typing: ['mgg_idle'], focus: 'mgg_idle', cheer: 'mgg_idle', sleep: 'mgg_idle', think: 'mgg_idle' },
    neck: 0.5,
    color: '#d9692c',
    voice: MGG_VOICE,
    rig: { kind: 'paws', sleeve: '#f0a35e', sleeveEdge: '#a85a22', paw: '#f6e2c4', pawEdge: '#a8774a', beans: true },
  },
  nmt: {
    id: 'nmt',
    name: '糯米团',
    sub: '丹恒',
    height: 165,
    sprites: { idle: 'nmt_idle', typing: ['nmt_hop0', 'nmt_hop1'], focus: 'nmt_think', cheer: 'nmt_cheer', sleep: 'nmt_sleep', think: 'nmt_think' },
    neck: null,
    color: '#2f8f87',
    voice: NMT_VOICE,
    rig: { kind: 'paws', sleeve: '#3a3a44', sleeveEdge: '#18181e', paw: '#4a4a56', pawEdge: '#18181e', beans: true },
  },
  rcat: {
    id: 'rcat',
    name: '蓝莓',
    sub: '紫色猫 · 真理医生',
    height: 200,
    sprites: { idle: 'rcat_idle', typing: ['rcat_walk0', 'rcat_walk1'], focus: 'rcat_think', cheer: 'rcat_cheer', sleep: 'rcat_sleep', think: 'rcat_think' },
    neck: 0.47,
    color: '#7653b8',
    voice: RCAT_VOICE,
    rig: { kind: 'paws', sleeve: '#6a55a6', sleeveEdge: '#2f2450', paw: '#7d68b8', pawEdge: '#2f2450', beans: true },
  },
  bcat: {
    id: 'bcat',
    name: '桃桃',
    sub: '俄罗斯蓝猫',
    height: 190,
    sprites: { idle: 'bcat_idle', typing: ['bcat_idle'], focus: 'bcat_idle', cheer: 'bcat_idle', sleep: 'bcat_idle', think: 'bcat_idle' },
    neck: null,
    color: '#6b7484',
    voice: BCAT_VOICE,
    rig: { kind: 'paws', sleeve: '#6b7484', sleeveEdge: '#2c3038', paw: '#7a8392', pawEdge: '#2c3038', beans: true },
  },
  /** 咪酱卡通版（2026-12-01 照桃桃卡通版做全套：正面全套、手打键盘整帧、纸箱+毛线球陪伴场景、拎起） */
  mcat: {
    id: 'mcat',
    name: '咪酱',
    sub: '长毛橘白猫',
    height: 190,
    sprites: { idle: 'mcat_idle', typing: ['mcat_idle'], focus: 'mcat_idle', cheer: 'mcat_idle', sleep: 'mcat_idle', think: 'mcat_idle' },
    neck: null,
    color: '#d98a3a',
    voice: MCAT_VOICE,
    rig: { kind: 'paws', sleeve: '#f3ede2', sleeveEdge: '#8a5a2a', paw: '#fbf7ef', pawEdge: '#8a5a2a', beans: true },
  },
  /** 咪酱写实版（她 2026-12-01：卡通版留着，另做一只像真猫的） */
  mjr: {
    id: 'mjr',
    name: '咪酱·真猫',
    sub: '长毛橘白猫（写实）',
    height: 190,
    sprites: { idle: 'mjr_idle', typing: ['mjr_idle'], focus: 'mjr_idle', cheer: 'mjr_cheer', sleep: 'mjr_sleep', think: 'mjr_idle' },
    neck: null,
    color: '#d98a3a',
    voice: MCAT_VOICE,
    rig: { kind: 'paws', sleeve: '#f3ede2', sleeveEdge: '#8a5a2a', paw: '#fbf7ef', pawEdge: '#8a5a2a', beans: true },
  },

  /** 桃桃写实版（她 2026-12-02：卡通桃桃留着，另做一只像真猫的；做法照咪酱·真猫） */
  bcr: {
    id: 'bcr',
    name: '桃桃·真猫',
    sub: '蓝灰英短（写实）',
    height: 190,
    sprites: { idle: 'bcr_idle', typing: ['bcr_idle'], focus: 'bcr_idle', cheer: 'bcr_cheer', sleep: 'bcr_sleep', think: 'bcr_idle' },
    neck: null,
    color: '#6b7484',
    voice: BCAT_VOICE,
    rig: { kind: 'paws', sleeve: '#6b7484', sleeveEdge: '#2c3038', paw: '#7a8392', pawEdge: '#2c3038', beans: true },
  },

  /** 小黑（2026-12-02 初版；2026-12-15 按官方 Q 版大圆头全部重画：白眼白大黑瞳、黄绿耳内、短尾、只坐/趴/四脚走）。正面图、拎起、手打键盘整帧（灰毛线球当鼠标）、陪伴场景（同一只干草木箱），素材 codexgen/xhB */
  xh: {
    id: 'xh',
    name: '小黑',
    sub: '黑色小猫妖',
    height: 190,
    sprites: { idle: 'xh_idle', typing: ['xh_idle'], focus: 'xh_idle', cheer: 'xh_cheer', sleep: 'xh_sleep', think: 'xh_idle' },
    neck: null,
    color: '#3a8f5c',
    voice: XH_VOICE,
    rig: { kind: 'paws', sleeve: '#2a2a2c', sleeveEdge: '#0e0e10', paw: '#333336', pawEdge: '#0e0e10', beans: false },
  },

  dh: {
    id: 'dh', name: '丹恒', sub: 'Q 版', height: 230,
    sprites: { idle: 'dh_idle', typing: ['dh_idle'], focus: 'dh_idle', cheer: 'dh_cheer', sleep: 'dh_sleep', think: 'dh_idle' },
    neck: null, color: '#2f8f87', voice: DH_VOICE,
    rig: { kind: 'paws', sleeve: '#f4f1ea', sleeveEdge: '#2f6f68', paw: '#fde3cf', pawEdge: '#b98a72', beans: false },
  },
  mydei: {
    id: 'mydei', name: '万敌', sub: 'Q 版', height: 230,
    sprites: { idle: 'mydei_idle', typing: ['mydei_idle'], focus: 'mydei_idle', cheer: 'mydei_cheer', sleep: 'mydei_sleep', think: 'mydei_idle' },
    neck: null, color: '#c0392b', voice: MYDEI_VOICE,
    rig: { kind: 'paws', sleeve: '#d8b26a', sleeveEdge: '#7a5a24', paw: '#fde3cf', pawEdge: '#b98a72', beans: false },
  },
  /** 白厄（她 2026-12-02 新加；2026-12-15 补全套 8×11、手打键盘正脸半身、冷静被拎） */
  phn: {
    id: 'phn', name: '白厄', sub: 'Q 版', height: 230,
    sprites: { idle: 'phn_idle', typing: ['phn_idle'], focus: 'phn_idle', cheer: 'phn_idle', sleep: 'phn_idle', think: 'phn_idle' },
    neck: null, color: '#3b6fd8', voice: PHN_VOICE,
    rig: { kind: 'paws', sleeve: '#f4f1ea', sleeveEdge: '#8a6a24', paw: '#fde3cf', pawEdge: '#b98a72', beans: false },
  },
  /** 无限（她 2026-12-02 新加；2026-12-15 补全套 8×11、手打键盘正脸半身、冷静被拎） */
  wx: {
    id: 'wx', name: '无限', sub: 'Q 版', height: 230,
    sprites: { idle: 'wx_idle', typing: ['wx_idle'], focus: 'wx_idle', cheer: 'wx_idle', sleep: 'wx_idle', think: 'wx_idle' },
    neck: null, color: '#5f7f8f', voice: WX_VOICE,
    rig: { kind: 'paws', sleeve: '#6b8795', sleeveEdge: '#2f4a5b', paw: '#fde3cf', pawEdge: '#b98a72', beans: false },
  },
  ratio: {
    id: 'ratio', name: '真理医生', sub: 'Q 版', height: 230,
    sprites: { idle: 'ratio_idle', typing: ['ratio_idle'], focus: 'ratio_idle', cheer: 'ratio_cheer', sleep: 'ratio_sleep', think: 'ratio_idle' },
    neck: null, color: '#5b3fa8', voice: RATIO_VOICE,
    rig: { kind: 'paws', sleeve: '#f4f1ea', sleeveEdge: '#3a2f6a', paw: '#fde3cf', pawEdge: '#b98a72', beans: false },
  },
};

const ALL_CHARS: CharId[] = ['lele', 'snake', 'lelepx', 'mimi', 'mgg', 'nmt', 'rcat', 'bcat', 'mcat', 'mjr', 'bcr', 'xh', 'wx', 'dh', 'mydei', 'phn', 'ratio', 'orb'];
/** 礼物版只放她挑的几个角色（打包时 LELE_GIFT_CHARS=lele,mydei,…） */
const GIFT_CHARS = (import.meta.env.VITE_GIFT_CHARS as string || '').split(',').filter(Boolean);
export const CHAR_ORDER: CharId[] = GIFT_CHARS.length ? ALL_CHARS.filter((c) => GIFT_CHARS.includes(c)) : ALL_CHARS;

type Anchor = { w: number; h: number; top: number; cx: number; hw: number };
export const ANCHORS = anchors as Record<string, Anchor>;
for (const id of ['lele', 'lelepx', 'mimi', 'mgg', 'nmt', 'rcat', 'snake', 'dh', 'mydei', 'ratio'] as const) {
  const c = (CHARS as Record<string, CharDef>)[id];
  if (c) c.deskFrames = [0, 1, 2].map((k) => `${id}_desk${k}`);
  if (c && anchors && (anchors as Record<string, unknown>)[`${id}_mouse0`]) c.mouseFrames = [0, 1, 2].map((k) => `${id}_mouse${k}`);
}

const generated = new Map<string, string>();
/** 代码画的角色/导入的宠物，先登记一张静态图（头像、设置页预览用） */
export function registerSprite(name: string, url: string) {
  generated.set(name, url);
}
export function spriteUrl(name: string): string {
  if (generated.has(name)) return generated.get(name)!;
  return `${import.meta.env.BASE_URL}chars/${name}.webp`;
}

/** 当前角色（也支持导入的 Codex 宠物：'codex:<id>'） */
export function charOf(id: string | undefined | null): CharDef {
  if (id && id.startsWith('codex:')) {
    const cid = id.slice(6);
    return {
      id: 'lele',
      codexId: cid,
      name: codexNames.get(cid) || '小伙伴',
      sub: 'Codex 宠物',
      height: 200,
      sprites: { idle: `codex_${cid}`, typing: [`codex_${cid}`], focus: `codex_${cid}`, cheer: `codex_${cid}`, sleep: `codex_${cid}`, think: `codex_${cid}` },
      neck: null,
      color: '#5a9a4e',
      voice: petVoice(codexNames.get(cid) || '小伙伴'),
      rig: { kind: 'paws', sleeve: '#d9d2c3', sleeveEdge: '#7a6a58', paw: '#fffaf0', pawEdge: '#7a6a58', beans: false },
    };
  }
  return CHARS[(id as CharId) || 'lele'] || CHARS.lele;
}
export const codexNames = new Map<string, string>();

/* ───────── 配饰（SVG 叠加，按角色分别开关） ───────── */

export interface Accessory {
  id: string;
  name: string;
  /** 相对头顶的摆放：dx/dy/size 都是「头宽」的倍数 */
  place: { dx: number; dy: number; size: number; rot?: number };
  svg: string;
}

export const ACCESSORIES: Accessory[] = [
  {
    id: 'clip',
    name: '发夹',
    place: { dx: 0.3, dy: 0.2, size: 0.26, rot: 20 },
    svg: `<svg viewBox="0 0 64 40"><path d="M32 20 L6 4 Q0 20 6 36 Z" fill="#ff8fb3" stroke="#c9547e" stroke-width="3"/><path d="M32 20 L58 4 Q64 20 58 36 Z" fill="#ff8fb3" stroke="#c9547e" stroke-width="3"/><circle cx="32" cy="20" r="7" fill="#ffd34d" stroke="#c9547e" stroke-width="3"/></svg>`,
  },
  {
    id: 'hat',
    name: '帽子',
    place: { dx: 0, dy: -0.12, size: 0.72, rot: -6 },
    svg: `<svg viewBox="0 0 120 70"><ellipse cx="60" cy="56" rx="58" ry="12" fill="#3f6e3a" stroke="#22421f" stroke-width="3"/><path d="M26 56 Q24 12 60 10 Q96 12 94 56 Z" fill="#5a9a4e" stroke="#22421f" stroke-width="3"/><rect x="26" y="40" width="68" height="9" fill="#f2d36b"/><circle cx="60" cy="9" r="6" fill="#f2d36b" stroke="#22421f" stroke-width="2"/></svg>`,
  },
  {
    id: 'headphones',
    name: '耳机',
    place: { dx: 0, dy: 0.18, size: 1.12 },
    svg: `<svg viewBox="0 0 140 100"><path d="M18 70 Q14 6 70 6 Q126 6 122 70" fill="none" stroke="#33333d" stroke-width="9" stroke-linecap="round"/><rect x="2" y="56" width="26" height="40" rx="10" fill="#ff8fb3" stroke="#33333d" stroke-width="4"/><rect x="112" y="56" width="26" height="40" rx="10" fill="#ff8fb3" stroke="#33333d" stroke-width="4"/></svg>`,
  },
  {
    id: 'laurel',
    name: '月桂冠',
    place: { dx: 0, dy: 0.02, size: 0.86 },
    svg: `<svg viewBox="0 0 120 50">${Array.from({ length: 7 })
      .map((_, i) => {
        const a = -60 + i * 20;
        const x = 60 + Math.sin((a * Math.PI) / 180) * 50;
        const y = 40 - Math.cos((a * Math.PI) / 180) * 28;
        return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="11" ry="5" transform="rotate(${a + 90} ${x.toFixed(1)} ${y.toFixed(1)})" fill="#e8c14a" stroke="#9a7417" stroke-width="2"/>`;
      })
      .join('')}</svg>`,
  },
];
