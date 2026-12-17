/**
 * 「玩法」设置（照小黑桌宠 1.0.45 的玩法，她 2026-12-02 要的）。存在 settings.play 里，缺的项用默认值。
 * 手模式 / 上窗与摔哭 / 睡着后点他才醒 / 小跟班。
 */
export interface PlayCfg {
  /** 中键点宠物开关「手模式」 */
  handMode: boolean;
  /** 新窗口出现时跳上去趴着（只在 Windows 的站立模式） */
  perchOn: boolean;
  /** 出现新窗口时跳上去的机会（0–100 %） */
  perchChance: number;
  /** 两次上窗之间至少隔几分钟 */
  perchGapMin: number;
  /** 睡着后点他才醒：打字不吵醒，点一下伸懒腰醒来 */
  clickWake: boolean;
  /** 小跟班：idle = 闲着才出来；stay = 一直常驻 */
  helperMode: 'idle' | 'stay';
  /** 小跟班几只（0–5） */
  helperCount: number;
  /** 动作更顺：每帧各自的停顿、动作分进入/循环/退出、换动作淡入、走路按帧挪、落地压扁（2026-12-11）；关掉 = 以前的固定帧速和硬切 */
  smoothAnim: boolean;
  /** 闲久了犯困：没动键盘鼠标约 1 分钟发呆 → 2.5 分钟打盹 → 5.5 分钟睡着，一动就醒（2026-12-11） */
  idleTiers: boolean;
}

export const PLAY_DEFAULT: PlayCfg = {
  handMode: true,
  perchOn: true,
  perchChance: 50,
  perchGapMin: 3,
  clickWake: false,
  helperMode: 'idle',
  helperCount: 2,
  smoothAnim: true,
  idleTiers: true,
};

export function playCfg(s: { play?: Partial<PlayCfg> }): PlayCfg {
  return { ...PLAY_DEFAULT, ...(s.play || {}) };
}
