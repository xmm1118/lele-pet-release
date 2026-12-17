/**
 * 小玩法与音效的设置（陪你敲键盘、小跟班捣乱、音效全家桶）。
 * 放在 settings.fx 这一个对象里，不改 Settings 的类型定义（store 合并时会原样保留这个键）。
 */
import { getStore, type StoreData } from './store';

/** 音效分类：设置里每类一个开关 */
export const SFX_CATS = [
  ['key', '敲键盘', '陪你敲键盘时的咔嗒声'],
  ['fly', '翅膀/飞行', '扑扇翅膀、翅膀碎掉'],
  ['slap', '拍飞小跟班', '按空格那一巴掌「啪」'],
  ['stretch', '伸懒腰', '醒来伸懒腰'],
  ['lift', '被拎起来', '拎起来时「咻」一声'],
  ['drop', '掉落', '落地「咚」'],
  ['cry', '哭泣', '摔疼了「呜呜」'],
  ['hand', '手模式', '摸头、按压的 Q 弹声'],
  ['sing', '唱歌', '拿话筒唱的小调'],
  ['hole', '钻洞', '躲起来/叫出来的「啵」'],
] as const;
export type SfxCat = (typeof SFX_CATS)[number][0];

export interface FxCfg {
  /** 站立/自由模式打字时搬来小键盘陪敲 */
  typeAlong: boolean;
  /** 小跟班大约每几分钟（打字时）来捣乱一次；0 = 不来 */
  prankMin: number;
  /** 音效总开关（默认关，免得上课时吵） */
  sfxOn: boolean;
  /** 总音量 0–1 */
  vol: number;
  /** 每类开关；没写的算开 */
  sfx: Partial<Record<SfxCat, boolean>>;
}

export const FX_DEFAULT: FxCfg = { typeAlong: true, prankMin: 5, sfxOn: false, vol: 0.6, sfx: {} };

export function fxOf(d: StoreData): FxCfg {
  const raw = (d.settings as unknown as { fx?: Partial<FxCfg> }).fx || {};
  return { ...FX_DEFAULT, ...raw, sfx: { ...(raw.sfx || {}) } };
}

export function fxCfg(): FxCfg {
  return fxOf(getStore());
}

/** 在 mutate 里改 fx */
export function setFx(d: StoreData, patch: Partial<FxCfg>) {
  const s = d.settings as unknown as { fx?: Partial<FxCfg> };
  s.fx = { ...fxOf(d), ...patch };
}
