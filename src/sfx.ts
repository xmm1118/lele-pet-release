/**
 * 音效全家桶：全部用 WebAudio 现合成，不下载、不打包任何音效文件。
 * 用法：import { play } from './sfx'; play('slap')。
 * 总开关默认关（她上课时别吵），每类可单独开关、总音量可调（设置 → 小玩法与音效）。
 *
 * 名字 → 分类：
 *   key 敲键盘 · wing 扑扇翅膀 / break 翅膀碎掉（飞行）· slap 拍飞 · stretch 伸懒腰 · lift 被拎起
 *   drop 掉落 · cry 哭泣呜呜 · boing 按压 Q 弹 / pat 摸头（手模式）· sing 唱一小段 · hole 钻进洞 / pop 从洞里冒出
 */
import { fxCfg, type SfxCat } from './fxcfg';

export type SfxName = 'key' | 'wing' | 'break' | 'slap' | 'stretch' | 'lift' | 'drop' | 'cry' | 'boing' | 'pat' | 'sing' | 'hole' | 'pop';

export const SFX_CAT_OF: Record<SfxName, SfxCat> = {
  key: 'key', wing: 'fly', break: 'fly', slap: 'slap', stretch: 'stretch', lift: 'lift', drop: 'drop',
  cry: 'cry', boing: 'hand', pat: 'hand', sing: 'sing', hole: 'hole', pop: 'hole',
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function ac(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.connect(ctx.destination);
    // 浏览器内核要求先有一次点击才能出声：点一下桌宠就解锁
    const unlock = () => void ctx?.resume().catch(() => {});
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

function noise(c: AudioContext) {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = c.createBufferSource();
  s.buffer = noiseBuf;
  return s;
}

/** 包络：从 0 起，attack 秒升到 peak，再在 dur 秒内衰减 */
function env(c: AudioContext, t: number, peak: number, attack: number, dur: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  return g;
}

function tone(c: AudioContext, out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, peak: number, attack = 0.005, glide = dur) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + glide);
  const g = env(c, t, peak, attack, dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}

function hiss(c: AudioContext, out: AudioNode, t: number, ftype: BiquadFilterType, f0: number, f1: number, q: number, dur: number, peak: number, attack = 0.004) {
  const s = noise(c);
  const f = c.createBiquadFilter();
  f.type = ftype;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = env(c, t, peak, attack, dur);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.05);
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const NOTE = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

const SYNTH: Record<SfxName, (c: AudioContext, o: AudioNode, t: number) => number> = {
  key(c, o, t) {
    hiss(c, o, t, 'bandpass', rnd(2600, 4200), rnd(2000, 3000), 2.5, 0.035, 0.5);
    tone(c, o, t, 'square', rnd(1500, 2100), 900, 0.025, 0.05);
    return 0.06;
  },
  wing(c, o, t) {
    hiss(c, o, t, 'lowpass', 900, 180, 0.8, 0.16, 0.55, 0.03);
    hiss(c, o, t + 0.05, 'bandpass', 420, 200, 1.2, 0.12, 0.25, 0.02);
    return 0.2;
  },
  break(c, o, t) {
    // 翅膀碎掉：几颗清脆的碎片声 + 一股气
    for (let i = 0; i < 7; i++) tone(c, o, t + i * rnd(0.025, 0.05), 'triangle', rnd(1800, 3400), rnd(1200, 2200), rnd(0.08, 0.16), 0.12);
    hiss(c, o, t, 'highpass', 3000, 1500, 0.7, 0.3, 0.25);
    return 0.45;
  },
  slap(c, o, t) {
    hiss(c, o, t, 'highpass', 1400, 900, 0.7, 0.09, 1.0, 0.002);
    tone(c, o, t, 'sine', 220, 90, 0.12, 0.7, 0.002);
    return 0.15;
  },
  stretch(c, o, t) {
    // 「嗯——啊」：往上滑再落下，带一点颤
    const osc = tone(c, o, t, 'triangle', 300, 300, 0.85, 0.32, 0.08);
    osc.frequency.setValueAtTime(300, t);
    osc.frequency.linearRampToValueAtTime(560, t + 0.45);
    osc.frequency.linearRampToValueAtTime(380, t + 0.85);
    const lfo = c.createOscillator();
    const lg = c.createGain();
    lfo.frequency.value = 6;
    lg.gain.value = 9;
    lfo.connect(lg).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + 0.9);
    return 0.9;
  },
  lift(c, o, t) {
    tone(c, o, t, 'sine', 480, 1250, 0.26, 0.35, 0.01, 0.22);
    hiss(c, o, t, 'bandpass', 1200, 3000, 3, 0.2, 0.12);
    return 0.28;
  },
  drop(c, o, t) {
    tone(c, o, t, 'sine', 950, 260, 0.28, 0.25, 0.01, 0.26);
    tone(c, o, t + 0.27, 'sine', 120, 55, 0.22, 0.9, 0.003);
    hiss(c, o, t + 0.27, 'lowpass', 500, 120, 0.8, 0.18, 0.5, 0.003);
    return 0.5;
  },
  cry(c, o, t) {
    // 「呜——呜——」两声，带抽噎的颤音
    for (const [dt, f] of [[0, 520], [0.55, 470]] as const) {
      const osc = tone(c, o, t + dt, 'triangle', f, f * 0.82, 0.45, 0.3, 0.06);
      const lfo = c.createOscillator();
      const lg = c.createGain();
      lfo.frequency.value = 7.5;
      lg.gain.value = 14;
      lfo.connect(lg).connect(osc.frequency);
      lfo.start(t + dt);
      lfo.stop(t + dt + 0.5);
    }
    return 1.05;
  },
  boing(c, o, t) {
    const osc = tone(c, o, t, 'sine', 180, 180, 0.35, 0.45, 0.005);
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.08);
    osc.frequency.exponentialRampToValueAtTime(260, t + 0.35);
    return 0.38;
  },
  pat(c, o, t) {
    hiss(c, o, t, 'lowpass', 1500, 700, 0.7, 0.07, 0.35);
    tone(c, o, t, 'sine', 700, 500, 0.06, 0.08);
    return 0.08;
  },
  sing(c, o, t) {
    // 五声音阶随机哼一小段（约 3 秒）
    const scale = [60, 62, 64, 67, 69, 72, 74, 76];
    let i = 2 + Math.floor(Math.random() * 3);
    let at = t;
    for (let n = 0; n < 10; n++) {
      i = Math.max(0, Math.min(scale.length - 1, i + [-2, -1, 1, 1, 2][Math.floor(Math.random() * 5)]));
      const d = n === 9 ? 0.55 : [0.22, 0.22, 0.33][Math.floor(Math.random() * 3)];
      const f = NOTE(scale[i]);
      const osc = tone(c, o, at, 'triangle', f, f, d * 0.95, 0.22, 0.02);
      if (d > 0.3) {
        const lfo = c.createOscillator();
        const lg = c.createGain();
        lfo.frequency.value = 5.5;
        lg.gain.value = f * 0.012;
        lfo.connect(lg).connect(osc.frequency);
        lfo.start(at);
        lfo.stop(at + d);
      }
      tone(c, o, at, 'sine', f * 2, f * 2, d * 0.6, 0.04, 0.02);
      at += d;
    }
    return at - t;
  },
  hole(c, o, t) {
    tone(c, o, t, 'sine', 900, 160, 0.2, 0.45, 0.005, 0.18);
    return 0.22;
  },
  pop(c, o, t) {
    tone(c, o, t, 'sine', 180, 1100, 0.14, 0.45, 0.004, 0.1);
    tone(c, o, t + 0.09, 'sine', 1300, 1300, 0.06, 0.12);
    return 0.18;
  },
};

/** 这个音效现在能不能响（总开关 + 分类开关） */
export function sfxAllowed(name: SfxName, force = false): boolean {
  const f = fxCfg();
  if (!force && !f.sfxOn) return false;
  const cat = SFX_CAT_OF[name];
  return !!cat && f.sfx[cat] !== false;
}

const lastAt = new Map<string, number>();
/**
 * 播一个音效。force = 试听（不管总开关，设置页「试听」用）。
 * 同一个名字 40ms 内只响一次，免得连按时叠成噪音。返回这个音效大概多长（秒），没响返回 0。
 */
export function play(name: SfxName | string, opts: { force?: boolean; vol?: number } = {}): number {
  const n = name as SfxName;
  if (!SYNTH[n] || !sfxAllowed(n, opts.force)) return 0;
  const now = performance.now();
  if (now - (lastAt.get(n) || 0) < 40) return 0;
  lastAt.set(n, now);
  const c = ac();
  if (!c || !master) return 0;
  try {
    const f = fxCfg();
    master.gain.value = Math.max(0, Math.min(1, f.vol)) * (opts.vol ?? 1) * 0.6;
    return SYNTH[n](c, master, c.currentTime + 0.01);
  } catch {
    return 0;
  }
}
