/**
 * 猫猫番茄钟（她 2026-11-30 起，2026-12-03 扩成「页面 + 小版本 + 互动」）
 *
 * 四只猫：桃桃 bcat（卡通）、桃桃·真猫 bcr（写实）、咪酱 mcat（卡通）、咪酱·真猫 mjr（写实）。
 * 猫只用现成的番茄钟帧（public/chars/pomo/<name>.webp，每格 300×230 的横条），背景、小电脑、坐垫、花瓣、梦泡泡、小鸟、云朵都是代码画的。
 *
 * 一、桌宠旁边的小版本（CatPomo，挂在桌宠窗口 #petRoot 里，番茄钟走起来时替换桌宠本体）：
 *  - 桃桃 bcat：不靠电脑——蜷在粉色小坐垫上睡，花瓣一片片落在身上（越久越多），计时是一块小花牌；结束站起来抖花；休息翻肚皮。
 *  - 桃桃·真猫 bcr、咪酱·真猫 mjr：保持原来那样（贴着小笔记本睡，屏幕显示计时，花瓣飘；结束抖毛+头拱屏幕；休息翻肚皮）。她 2026-12-03 说 bcr 不改。
 *  - 咪酱 mcat：保留梦泡泡（她常只看小角色）。
 * 二、计时屏上的页面（CatPage，timer.ts 里 clockFor 返回 page='cat' 时整屏放它）：
 *  - 桃桃两只：暖色书桌 + 银色小笔记本，屏幕里是大倒计时；专注时猫贴着电脑睡，小花一片片落在身上；结束站起抖花、头拱屏幕；休息翻肚皮。
 *  - 咪酱两只：猫趴垫子睡，头顶大梦泡泡（田野、小猫追鸟，小鸟随进度变多）；倒计时在泡泡下的云朵上；结束泡泡破、伸懒腰；休息翘屁股伸懒腰（真猫 mjrr_butt 2026-12-15 补画）。
 *  - 卡通/真猫同一个场景，只换猫图。
 * 三、专注时的互动（两处都有，CatFun）：单击猫 → 小抖动 + ♪（咕噜），不打断计时；30 秒内点太多 → 睁一只眼 +「专心哦」；
 *    切去娱乐软件（monitor 判成 distract）→ 睁一只眼瞥你；休息时摸肚皮/拍屁股冒小爱心；每完成一轮得一根小鱼干（settings.catFish），点一下喂给猫；
 *    设置里可关「专注时点猫」（settings.catTap）。
 *    「睁一只眼」：桃桃卡通用 tao_sleep 第 6 帧；其它三只 2026-12-15 补画成睡觉条第 9 格（同一姿势只睁开一只眼，codexgen/catB/peek.py）。
 */
import './catpomo.css';
import { getStore, mutate, nowMs } from '../store';

const BASE = `${import.meta.env.BASE_URL}chars/pomo/`;
type Phase = 'focus' | 'end' | 'break' | 'idle';
type Scene = 'cushion' | 'lap' | 'dream';

/** 每只猫用哪些帧 */
interface CatDef {
  name: string;
  /** 页面用哪个场景（桃桃 = 书桌电脑 desk；咪酱 = 梦泡泡 dream） */
  page: 'desk' | 'dream';
  /** 小版本用哪个场景 */
  mini: Scene;
  sleep: string;
  sleepSeq: number[];
  wake: string;
  /** 结束后半段：头拱屏幕（没有就继续用 wake） */
  nudge?: string;
  rest: string;
  restSeq?: number[];
  /** 睁一只眼：[帧条, 第几格]；exact=false 表示是近似 */
  peek: [string, number, boolean];
  /** 梦里跑的小猫 */
  run: string;
  /** 互动特效的位置（占猫这块图的百分比）：头、休息时摸的地方 */
  head: [number, number];
  restSpot: [number, number];
  restWord: string;
}

const TAO_SEQ = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 4, 5, 4, 0, 1, 2, 3, 2, 1, 6, 7, 0];
export const CAT_DEFS: Record<string, CatDef> = {
  bcat: { name: '桃桃', page: 'desk', mini: 'cushion', sleep: 'tao_sleep', sleepSeq: TAO_SEQ, wake: 'tao_wake', nudge: 'tao_nudge', rest: 'tao_belly', peek: ['tao_sleep', 6, true], run: 'mj_run', head: [20, 62], restSpot: [46, 62], restWord: '摸肚皮' },
  bcr: { name: '桃桃', page: 'desk', mini: 'lap', sleep: 'taor_sleep', sleepSeq: TAO_SEQ, wake: 'taor_wake', nudge: 'taor_nudge', rest: 'taor_belly', peek: ['taor_sleep', 8, true], run: 'mj_run', head: [22, 70], restSpot: [48, 62], restWord: '摸肚皮' },
  mcat: { name: '咪酱', page: 'dream', mini: 'dream', sleep: 'mj_sleep', sleepSeq: [0, 1, 0, 1, 2, 3, 4, 0, 1, 0, 1, 2, 3, 4, 0, 1] /* 第 5-7 帧甩尾画成了两条尾巴，2026-12-01 起不用 */, wake: 'mj_wake', rest: 'mj_butt', restSeq: [0, 1, 2, 3, 3, 2, 1, 1], peek: ['mj_sleep', 8, true], run: 'mj_run', head: [72, 42], restSpot: [22, 52], restWord: '拍屁股' },
  // 咪酱·真猫休息（她 2026-12-15）：翘屁股伸懒腰 mjrr_butt（8 格，朝右；第 2–5 格屁股翘最高），不再用翻肚皮代替
  mjr: { name: '咪酱', page: 'dream', mini: 'lap', sleep: 'mjrr_sleep', sleepSeq: TAO_SEQ, wake: 'mjrr_wake', nudge: 'mjrr_nudge', rest: 'mjrr_butt', restSeq: [0, 1, 2, 3, 3, 4, 5, 4, 3, 2, 6, 7, 0, 0], peek: ['mjrr_sleep', 8, true], run: 'mj_run', head: [26, 70], restSpot: [36, 44], restWord: '拍屁股' },
};
/** 兼容旧名字（smoke 等处按 id 查） */
export const POMO_CATS: Record<string, string> = { bcat: 'tao', mcat: 'mj', bcr: 'taor', mjr: 'mjrr' };

/** 每条横条的帧数（翻肚皮卡通 12 帧，翘屁股/跑步 4 帧，其余 8 帧；taor/mjrr/mj 的睡觉条第 9 格是「睁一只眼」，2026-12-15 补画） */
const N: Record<string, number> = { tao_sleep: 8, tao_wake: 8, tao_nudge: 8, tao_belly: 12, mj_sleep: 9, mj_wake: 8, mj_butt: 4, mj_run: 4, taor_sleep: 9, taor_wake: 8, taor_nudge: 8, taor_belly: 8, mjrr_sleep: 9, mjrr_butt: 8, mjrr_wake: 8, mjrr_nudge: 8, mjrr_belly: 8 };

export function fmt(s: number) {
  s = Math.max(0, Math.ceil(s));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
/** 固定的伪随机（花瓣每次落在同一个位置） */
function rnd(i: number) {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}
const seq = (list: number[], ms: number, pt: number) => list[Math.floor(pt / ms) % list.length];

/** 把横条的第 f 格放到元素上（+ 一点点呼吸起伏） */
function paintFrame(el: HTMLElement, name: string, f: number, breathe = 0) {
  const n = N[name] || 4;
  const url = `url(${BASE}${name}.webp)`;
  if (el.dataset.img !== name) { el.style.backgroundImage = url; el.style.backgroundSize = `${n * 100}% 100%`; el.dataset.img = name; }
  el.style.backgroundPosition = `${((f % n) * 100) / (n - 1)}% 0`;
  el.style.scale = breathe ? `${(1 + breathe * 0.004).toFixed(4)} ${(1 + breathe * 0.014).toFixed(4)}` : '';
}

/** 番茄钟现在处在哪一段（end = 专注刚结束的 6 秒） */
class PhaseClock {
  last: string = getStore().pomo.phase;
  endUntil = 0;
  force: { phase: Phase; prog: number } | null = null;
  read(): { phase: Phase; prog: number; left: number; total: number } {
    const p = getStore().pomo;
    const t = nowMs();
    let phase: Phase = p.phase === 'focus' ? 'focus' : p.phase === 'break' ? 'break' : 'idle';
    if (this.last === 'focus' && p.phase !== 'focus') this.endUntil = t + 6000;
    this.last = p.phase;
    if (phase !== 'focus' && t < this.endUntil) phase = 'end';
    const total = p.totalSec || getStore().settings.pomoFocus * 60;
    let left = p.phase !== 'idle' ? Math.max(0, (p.endsAt - t) / 1000) : getStore().settings.pomoFocus * 60;
    let prog = p.phase !== 'idle' && total ? 1 - left / total : 0;
    if (this.force) { phase = this.force.phase; prog = this.force.prog; left = (1 - prog) * (phase === 'break' ? getStore().settings.pomoBreak : getStore().settings.pomoFocus) * 60; }
    return { phase, prog: Math.max(0, Math.min(1, prog)), left, total };
  }
  sinceEnd() { return 6000 - (this.endUntil - nowMs()); }
}

/**
 * 互动（页面和小版本共用）：单击 / 点太多 / 分心瞥你 / 休息摸摸 / 喂小鱼干。
 * 只管状态和特效层，画哪一帧由场景决定（peeking() 时换成睁一只眼那格）。
 */
class CatFun {
  private taps: number[] = [];
  peekUntil = 0;
  wiggleUntil = 0;
  feedUntil = 0;
  private sayText = '';
  private sayUntil = 0;
  constructor(private fx: HTMLElement, private catEl: () => HTMLElement, private def: () => CatDef) {}

  peeking() { return nowMs() < this.peekUntil; }
  say(normal: string) { return nowMs() < this.sayUntil ? this.sayText : normal; }
  speak(t: string, ms = 2600) { this.sayText = t; this.sayUntil = nowMs() + ms; }

  /** 单击猫。返回做了什么（smoke 记日志用） */
  tap(phase: Phase): string {
    const t = nowMs();
    const d = this.def();
    if (phase === 'focus') {
      if (getStore().settings.catTap === false) return 'off';
      this.taps = this.taps.filter((x) => t - x < 30000);
      this.taps.push(t);
      if (this.taps.length >= 6) {
        this.taps = [];
        this.peek('tap');
        return 'peek';
      }
      this.wiggleUntil = t + 650;
      this.spawn('cf-note', this.taps.length % 3 === 0 ? '咕噜～' : '♪', d.head[0] + 4, d.head[1] - 22);
      return 'purr';
    }
    if (phase === 'break') {
      for (let i = 0; i < 3; i++) setTimeout(() => this.spawn('cf-heart', '❤', d.restSpot[0] + (i - 1) * 8, d.restSpot[1] - 6), i * 140);
      if (Math.random() < 0.35) this.speak(d.restWord === '拍屁股' ? '再拍拍～' : '舒服～', 1600);
      return 'heart';
    }
    this.wiggleUntil = t + 650;
    this.spawn('cf-note', '♪', d.head[0] + 4, d.head[1] - 22);
    return 'purr';
  }

  /** 睁一只眼：点太多（tap）或者切去娱乐软件（distract） */
  peek(why: 'tap' | 'distract') {
    this.peekUntil = nowMs() + 2800;
    this.speak(why === 'tap' ? '专心哦～' : '（睁一只眼）专心哦', 2800);
  }

  /** 喂一根小鱼干：专注时不吃（不打断），别的时候吃掉、冒爱心 */
  async feed(phase: Phase): Promise<string> {
    const f = getStore().settings.catFish || { have: 0, fed: 0 };
    if (f.have <= 0) { this.speak('完成一轮番茄就有小鱼干～', 2200); return 'none'; }
    if (phase === 'focus') { this.speak('休息的时候再吃～', 2000); return 'later'; }
    await mutate((d) => { const x = d.settings.catFish || { have: 0, fed: 0 }; d.settings.catFish = { have: Math.max(0, x.have - 1), fed: x.fed + 1 }; });
    const d = this.def();
    this.feedUntil = nowMs() + 1400;
    this.spawn('cf-fishfly', '🐟', d.head[0], d.head[1]);
    setTimeout(() => { for (let i = 0; i < 3; i++) setTimeout(() => this.spawn('cf-heart', '❤', d.head[0] + (i - 1) * 7, d.head[1] - 10), i * 120); }, 700);
    this.speak('吧唧吧唧～', 1800);
    return 'fed';
  }

  /** 在猫身上某处冒一个飘走的小东西（x/y = 占猫图的百分比） */
  spawn(cls: string, text: string, x: number, y: number) {
    const c = this.catEl().getBoundingClientRect();
    const h = this.fx.getBoundingClientRect();
    if (!c.width || !h.width) return;
    const i = document.createElement('i');
    i.className = `cf ${cls}`;
    i.textContent = text;
    i.style.left = `${c.left - h.left + (c.width * x) / 100}px`;
    i.style.top = `${c.top - h.top + (c.height * y) / 100}px`;
    i.style.fontSize = `${Math.max(12, Math.round(c.width / 13))}px`;
    this.fx.appendChild(i);
    setTimeout(() => i.remove(), 1700);
  }

  /** 每帧：抖一抖 */
  wiggle(el: HTMLElement, pt: number) {
    const w = nowMs() < this.wiggleUntil;
    el.style.rotate = w ? `${(Math.sin(pt / 45) * 1.6).toFixed(2)}deg` : '';
    el.style.translate = w ? `${(Math.sin(pt / 30) * 1.2).toFixed(1)}px 0` : '';
  }
}

const fishHTML = (cls: string) => `<button type="button" class="${cls}" data-catfish="1" title="小鱼干：每完成一轮番茄得一根，点一下喂给猫" hidden></button>`;
function paintFish(btn: HTMLElement, show: boolean) {
  const f = getStore().settings.catFish;
  const n = f?.have || 0;
  btn.hidden = !show || n <= 0;
  const t = `🐟×${n}`;
  if (btn.textContent !== t) btn.textContent = t;
}

/* ═════════════════════ 一、桌宠旁边的小版本 ═════════════════════ */

export class CatPomo {
  el: HTMLDivElement;
  private cat: HTMLDivElement;
  private extra: HTMLDivElement;
  private fx: HTMLDivElement;
  private fish: HTMLButtonElement;
  private id = '';
  private clock = new PhaseClock();
  private phase: Phase = 'idle';
  fun: CatFun;
  /** 测试用：强制显示某个阶段（smoke 的 pomoScene） */
  get force() { return this.clock.force; }
  set force(v) { this.clock.force = v; }
  get endUntil() { return this.clock.endUntil; }
  set endUntil(v) { this.clock.endUntil = v; }

  constructor(host: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'cat-pomo';
    this.el.hidden = true;
    this.el.innerHTML = `<div class="cp-extra"></div><div class="cp-cat"></div><div class="cp-fx"></div>${fishHTML('cp-fish')}`;
    this.extra = this.el.querySelector('.cp-extra') as HTMLDivElement;
    this.cat = this.el.querySelector('.cp-cat') as HTMLDivElement;
    this.fx = this.el.querySelector('.cp-fx') as HTMLDivElement;
    this.fish = this.el.querySelector('.cp-fish') as HTMLButtonElement;
    this.fun = new CatFun(this.fx, () => this.cat, () => CAT_DEFS[this.id] || CAT_DEFS.bcat);
    this.fish.addEventListener('click', (e) => { e.stopPropagation(); void this.fun.feed(this.phase); });
    this.fish.addEventListener('pointerdown', (e) => e.stopPropagation());
    host.appendChild(this.el);
  }

  /** 猫图这块（pet.ts 在上面挂拖动/单击） */
  get catEl() { return this.cat; }
  /** 单击猫（pet.ts 调） */
  tap() { return this.fun.tap(this.phase); }
  /** 分心瞥你（pet.ts 收到 monitor 判成娱乐时调） */
  peek() { if (this.phase === 'focus') this.fun.peek('distract'); }

  /** 返回这一帧有没有在演（演的时候桌宠本体藏起来） */
  update(charId: string): boolean {
    const def = CAT_DEFS[charId];
    const r = this.clock.read();
    this.phase = r.phase;
    const on = !!def && r.phase !== 'idle';
    this.el.hidden = !on;
    if (!on) { this.id = ''; return false; }
    if (this.id !== charId) { this.id = charId; this.extra.innerHTML = ''; this.extra.dataset.k = ''; this.cat.dataset.img = ''; }
    const pt = performance.now();
    this.el.dataset.scene = def.mini;
    if (def.mini === 'dream') this.dream(def, r.phase, r.prog, r.left, pt);
    else this.tao(def, r.phase, r.prog, r.left, pt, def.mini);
    this.fun.wiggle(this.cat, pt);
    paintFish(this.fish, true);
    return true;
  }

  /** 睡 / 醒 / 休息帧，睁一只眼时换那一格 */
  private sleepFrame(def: CatDef, pt: number, breathe: number) {
    if (this.fun.peeking()) return paintFrame(this.cat, def.peek[0], def.peek[1]);
    paintFrame(this.cat, def.sleep, seq(def.sleepSeq, 450, pt), breathe);
  }

  /** 桃桃式：lap = 贴着小笔记本（bcr、mjr 原样）；cushion = 坐垫 + 小花牌（卡通桃桃 bcat，她 2026-12-03） */
  private tao(def: CatDef, phase: Phase, prog: number, left: number, pt: number, scene: Scene) {
    const x = this.extra;
    const k = `${scene}:${def.sleep}`;
    if (x.dataset.k !== k) {
      x.dataset.k = k;
      x.innerHTML = scene === 'lap'
        ? `<div class="cp-laptop"><div class="cp-screen"><b class="cp-time"></b><i class="cp-bar"><s></s></i></div><div class="cp-base"></div></div><div class="cp-petals"></div><div class="cp-fall"></div><div class="cp-say"></div>`
        : `<div class="cp-cushion"><i></i></div><div class="cp-tag"><span class="cp-flower"><i></i><i></i><i></i><i></i><i></i><em></em></span><b class="cp-time"></b><i class="cp-bar"><s></s></i></div><div class="cp-petals"></div><div class="cp-fall"></div><div class="cp-say"></div>`;
    }
    const time = x.querySelector('.cp-time') as HTMLElement;
    const bar = x.querySelector('.cp-bar s') as HTMLElement;
    const petals = x.querySelector('.cp-petals') as HTMLElement;
    const fall = x.querySelector('.cp-fall') as HTMLElement;
    const say = x.querySelector('.cp-say') as HTMLElement;
    x.classList.toggle('lap-nudge', false);
    let line = '';
    if (phase === 'focus') {
      this.sleepFrame(def, pt, Math.sin(pt / 700));
      time.textContent = fmt(left);
      bar.style.width = `${Math.round(prog * 100)}%`;
      // 花瓣：专注越久落在身上的越多（最多 30 片），每片位置固定
      const n = Math.min(30, Math.floor(prog * 30));
      if (petals.childElementCount !== n) {
        petals.innerHTML = Array.from({ length: n }, (_, i) => {
          const px = 34 + rnd(i) * 46, py = 62 + rnd(i + 99) * 22, r = Math.round(rnd(i + 7) * 360);
          return `<i style="left:${px.toFixed(1)}%;top:${py.toFixed(1)}%;rotate:${r}deg;--h:${Math.round(330 + rnd(i + 3) * 40)}"></i>`;
        }).join('');
      }
      petals.classList.remove('fly');
      if (!fall.childElementCount) fall.innerHTML = '<i></i><i></i>';
      fall.hidden = false;
    } else if (phase === 'end') {
      // 醒来：先抖花（花瓣飞散），再用头拱屏幕；坐垫版没有屏幕，就多抖一会儿再站好
      const since = this.clock.sinceEnd();
      const shake = since < 3000 || scene === 'cushion' || !def.nudge;
      if (shake) {
        const i = Math.floor(since / 300);
        paintFrame(this.cat, def.wake, since > 4600 ? 7 : i < 8 ? i : 4 + (Math.floor(pt / 130) % 3));
      } else paintFrame(this.cat, def.nudge as string, Math.min(7, Math.floor((since - 3000) / 375)));
      petals.classList.add('fly');
      fall.hidden = true;
      x.classList.toggle('lap-nudge', scene === 'lap' && !shake && [2, 3, 4].includes(Math.floor((since - 3000) / 375)));
      time.textContent = '00:00';
      bar.style.width = '100%';
      line = since > 3000 ? '喵～该休息啦' : '';
    } else {
      // 休息：翻肚皮
      paintFrame(this.cat, def.rest, def.restSeq ? seq(def.restSeq, 420, pt) : Math.floor(pt / 380) % (N[def.rest] || 8), Math.sin(pt / 600) * 0.6);
      petals.innerHTML = '';
      fall.hidden = true;
      time.textContent = fmt(left);
      bar.style.width = '0%';
    }
    say.textContent = this.fun.say(line);
    x.classList.toggle('rest', phase === 'break');
    x.classList.toggle('woke', phase === 'end');
  }

  private dream(def: CatDef, phase: Phase, prog: number, left: number, pt: number) {
    const x = this.extra;
    if (x.dataset.k !== 'mj') {
      x.dataset.k = 'mj';
      x.innerHTML = `<div class="cp-dream"><div class="cp-field"></div><div class="cp-birds"></div><div class="cp-runner" style="background-image:url(${BASE}${def.run}.webp)"></div></div><div class="cp-dots"><i></i><i></i><i></i></div><b class="cp-time2"></b><div class="cp-say"></div>`;
    }
    const dream = x.querySelector('.cp-dream') as HTMLElement;
    const say = x.querySelector('.cp-say') as HTMLElement;
    (x.querySelector('.cp-time2') as HTMLElement).textContent = fmt(left);
    let line = '';
    if (phase === 'focus') {
      this.sleepFrame(def, pt, Math.sin(pt / 750));
      dream.classList.remove('pop');
      dream.hidden = false;
      (x.querySelector('.cp-dots') as HTMLElement).hidden = false;
      drawBirds(x.querySelector('.cp-birds') as HTMLElement, 2 + Math.min(8, Math.floor(prog * 9)), pt);
      drawRunner(x.querySelector('.cp-runner') as HTMLElement, pt);
    } else if (phase === 'end') {
      const since = this.clock.sinceEnd();
      dream.classList.add('pop');
      (x.querySelector('.cp-dots') as HTMLElement).hidden = true;
      paintFrame(this.cat, def.wake, Math.min(7, Math.floor(since / 600)));
      line = since > 3300 ? '喵～睡饱啦，休息一下吧' : '';
    } else {
      dream.hidden = true;
      (x.querySelector('.cp-dots') as HTMLElement).hidden = true;
      paintFrame(this.cat, def.rest, def.restSeq ? seq(def.restSeq, 420, pt) : Math.floor(pt / 380) % (N[def.rest] || 8), Math.sin(pt / 420) * 0.8);
    }
    say.textContent = this.fun.say(line);
    x.classList.toggle('rest', phase === 'break');
  }
}

/** 小鸟：各自绕着飞，翅膀一扇一扇 */
function drawBirds(birds: HTMLElement, n: number, pt: number) {
  if (birds.childElementCount !== n) birds.innerHTML = Array.from({ length: n }, () => '<i><svg viewBox="0 0 20 10"><path d="M1 6 Q5 0 10 6 Q15 0 19 6" fill="none" stroke="#4a3b2a" stroke-width="2" stroke-linecap="round"/></svg></i>').join('');
  [...birds.children].forEach((b, i) => {
    const s = (pt / 1000) * (0.35 + rnd(i) * 0.3) + rnd(i + 5) * 6.28;
    const bx = 50 + Math.cos(s) * (30 + rnd(i + 2) * 14);
    const by = 30 + Math.sin(s * 1.7) * 14 + rnd(i + 4) * 10;
    const el = b as HTMLElement;
    el.style.left = `${bx.toFixed(1)}%`;
    el.style.top = `${by.toFixed(1)}%`;
    el.style.transform = `scaleY(${Math.sin(pt / 110 + i) > 0 ? 1 : 0.4}) scaleX(${-Math.sin(s) > 0 ? 1 : -1})`;
  });
}
/** 梦里的小猫：在田野上来回跑，追鸟 */
function drawRunner(runner: HTMLElement, pt: number) {
  const cyc = (pt / 9000) % 1;
  const goRight = cyc < 0.5;
  const rx = goRight ? 8 + cyc * 2 * 70 : 78 - (cyc - 0.5) * 2 * 70;
  runner.style.left = `${rx.toFixed(1)}%`;
  runner.style.backgroundPosition = `${(Math.floor(pt / 110) % 4) * (100 / 3)}% 0`;
  runner.style.translate = `-50% ${(Math.abs(Math.sin(pt / 140)) * -4).toFixed(1)}px`;
  runner.style.transform = goRight ? '' : 'scaleX(-1)';
}

/* ═════════════════════ 二、计时屏上的页面 ═════════════════════ */

export interface CatPageHost {
  /** 底栏：今日专注、轮数、当前任务 */
  stats(): { focusMin: number; rounds: number; task: string };
  start(): void;
  stop(): void;
  skipBreak(): void;
  close(): void;
  /** 准备画面（pomoPrep.prepHTML） */
  prep(): string;
}

export class CatPage {
  el: HTMLDivElement;
  private stage: HTMLDivElement;
  private cat: HTMLDivElement;
  private fx: HTMLDivElement;
  private fish: HTMLButtonElement;
  private clock = new PhaseClock();
  private phase: Phase = 'idle';
  private sceneKey = '';
  private prepOpen: boolean;
  fun: CatFun;

  constructor(root: HTMLElement, private charId: string, private host: CatPageHost) {
    this.prepOpen = !getStore().settings.pomoRemember;
    root.innerHTML = `<div class="cg">
      <div class="cg-stage-box"><div class="cg-stage"><div class="cg-scene"></div><div class="cg-cat"></div><div class="cg-front"></div><div class="cg-fx"></div><div class="cg-say"></div>${fishHTML('cg-fish')}</div></div>
      <div class="cg-bar"><div class="cg-stats"></div><div class="cg-task"></div><div class="cg-btns"></div></div>
      <div class="cg-prep" hidden></div>
      <button class="ts-close cg-close" data-cg="close">✕ 关闭（Esc）</button>
    </div>`;
    this.el = root.querySelector('.cg') as HTMLDivElement;
    this.stage = root.querySelector('.cg-stage') as HTMLDivElement;
    this.cat = root.querySelector('.cg-cat') as HTMLDivElement;
    this.fx = root.querySelector('.cg-fx') as HTMLDivElement;
    this.fish = root.querySelector('.cg-fish') as HTMLButtonElement;
    this.fun = new CatFun(this.fx, () => this.cat, () => this.def);
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cg],[data-catfish]');
      if (!b) return;
      if (b.dataset.catfish) return void this.fun.feed(this.phase);
      const k = b.dataset.cg;
      if (k === 'close') this.host.close();
      if (k === 'start') { this.prepOpen = true; this.paintPrep(); } // 2026-12-09：先选这轮做什么（勾了「记住上次」只出任务选择）
      if (k === 'stop') this.host.stop();
      if (k === 'skip') this.host.skipBreak();
    });
    this.cat.addEventListener('click', () => this.tap());
    this.paintPrep();
    const loop = () => { if (!this.el.isConnected) return; this.frame(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    // 测试/录像用
    (window as unknown as { __catPage: unknown }).__catPage = {
      force: (phase: Phase | null, prog = 0.5) => { this.clock.force = phase ? { phase, prog } : null; if (phase === 'end') this.clock.endUntil = nowMs() + 6000; this.prepOpen = false; this.paintPrep(); },
      tap: () => this.tap(),
      peek: () => this.fun.peek('distract'),
      feed: () => this.fun.feed(this.phase),
      prep: (o: boolean) => { this.prepOpen = o; this.paintPrep(); },
      setChar: (c: string) => this.setChar(c),
    };
  }

  get def() { return CAT_DEFS[this.charId] || CAT_DEFS.bcat; }
  setChar(c: string) { this.charId = c; this.sceneKey = ''; this.cat.dataset.img = ''; }
  tap() { return this.fun.tap(this.phase); }
  peek() { if (this.phase === 'focus') this.fun.peek('distract'); }
  /** 准备画面那边点了开始 / ✕ */
  closePrep() { this.prepOpen = false; this.paintPrep(); }

  private paintPrep() {
    const box = this.el.querySelector('.cg-prep') as HTMLElement;
    const show = this.prepOpen && this.phase === 'idle' && !this.clock.force;
    if (show && box.hidden) box.innerHTML = this.host.prep();
    box.hidden = !show;
  }

  private frame() {
    const r = this.clock.read();
    if (r.phase !== this.phase) { this.phase = r.phase; if (r.phase === 'idle') this.prepOpen = !getStore().settings.pomoRemember; this.paintPrep(); }
    const def = this.def;
    const pt = performance.now();
    const k = `${def.page}:${this.charId}`;
    if (this.sceneKey !== k) { this.sceneKey = k; this.build(def); }
    this.el.dataset.scene = def.page;
    this.el.dataset.char = this.charId;
    this.el.dataset.phase = r.phase;
    if (def.page === 'desk') this.desk(def, r.phase, r.prog, r.left, pt);
    else this.dream(def, r.phase, r.prog, r.left, pt);
    this.fun.wiggle(this.cat, pt);
    paintFish(this.fish, true);
    this.paintBar(r.phase);
  }

  private build(def: CatDef) {
    const sc = this.stage.querySelector('.cg-scene') as HTMLElement;
    const fr = this.stage.querySelector('.cg-front') as HTMLElement;
    if (def.page === 'desk') {
      sc.innerHTML = `<div class="cg-wall"></div><div class="cg-window"><i></i><i></i><b></b></div><div class="cg-frame"><i></i></div><div class="cg-glow"></div><div class="cg-desk"><i></i></div><div class="cg-lamp"><i></i><b></b><s></s></div><div class="cg-plant"><i></i><i></i><i></i><b></b></div><div class="cg-mug"><i></i></div>
        <div class="cg-laptop"><div class="cg-lid"><div class="cg-scr"><em class="cg-lbl"></em><b class="cg-time"></b><i class="cg-bar2"><s></s></i></div></div><div class="cg-kb"><i></i></div></div>`;
      fr.innerHTML = `<div class="cg-petals"></div><div class="cg-fall">${Array.from({ length: 7 }, (_, i) => `<i style="left:${(8 + rnd(i + 40) * 84).toFixed(1)}%;animation-delay:${(-rnd(i + 50) * 9).toFixed(2)}s;animation-duration:${(7 + rnd(i + 60) * 4).toFixed(2)}s;--h:${Math.round(330 + rnd(i + 70) * 40)}"></i>`).join('')}</div>`;
    } else {
      sc.innerHTML = `<div class="cg-wall dream"></div><div class="cg-moon"></div><div class="cg-floor"></div><div class="cg-cushion"><i></i></div>
        <div class="cg-bubble"><div class="cg-sky"></div><div class="cg-sun"></div><div class="cg-hill h1"></div><div class="cg-hill h2"></div><div class="cg-flowers"></div><div class="cg-birds"></div><div class="cg-runner" style="background-image:url(${BASE}${def.run}.webp)"></div></div>
        <div class="cg-dots"><i></i><i></i><i></i></div>
        <div class="cg-cloud"><i></i><i></i><i></i><em class="cg-lbl"></em><b class="cg-time"></b></div>`;
      fr.innerHTML = `<div class="cg-burst">${Array.from({ length: 12 }, (_, i) => `<i style="--a:${i * 30}deg"></i>`).join('')}</div>`;
    }
  }

  private sleepFrame(def: CatDef, pt: number, breathe: number) {
    if (this.fun.peeking()) return paintFrame(this.cat, def.peek[0], def.peek[1]);
    paintFrame(this.cat, def.sleep, seq(def.sleepSeq, 450, pt), breathe);
  }

  private desk(def: CatDef, phase: Phase, prog: number, left: number, pt: number) {
    const st = this.stage;
    const time = st.querySelector('.cg-time') as HTMLElement;
    const lbl = st.querySelector('.cg-lbl') as HTMLElement;
    const bar = st.querySelector('.cg-bar2 s') as HTMLElement;
    const petals = st.querySelector('.cg-petals') as HTMLElement;
    const fall = st.querySelector('.cg-fall') as HTMLElement;
    let line = '';
    let nudge = false;
    if (phase === 'focus' || phase === 'idle') {
      if (phase === 'idle') paintFrame(this.cat, def.sleep, 0, Math.sin(pt / 900));
      else this.sleepFrame(def, pt, Math.sin(pt / 700));
      time.textContent = fmt(left);
      lbl.textContent = phase === 'idle' ? `${def.name}等你开始` : getStore().pomo.paused ? '暂停中' : '专注中';
      bar.style.width = `${Math.round(prog * 100)}%`;
      const n = Math.min(45, Math.floor(prog * 45));
      if (petals.childElementCount !== n) {
        petals.innerHTML = Array.from({ length: n }, (_, i) => {
          const px = 30 + rnd(i) * 52, py = 58 + rnd(i + 99) * 28, r = Math.round(rnd(i + 7) * 360);
          return `<i style="left:${px.toFixed(1)}%;top:${py.toFixed(1)}%;rotate:${r}deg;--h:${Math.round(330 + rnd(i + 3) * 40)}"></i>`;
        }).join('');
      }
      petals.classList.remove('fly');
      fall.hidden = phase !== 'focus';
    } else if (phase === 'end') {
      const since = this.clock.sinceEnd();
      const shake = since < 3000 || !def.nudge;
      if (shake) { const i = Math.floor(since / 300); paintFrame(this.cat, def.wake, i < 8 ? i : 4 + (Math.floor(pt / 130) % 3)); }
      else paintFrame(this.cat, def.nudge as string, Math.min(7, Math.floor((since - 3000) / 375)));
      nudge = !shake && [2, 3, 4].includes(Math.floor((since - 3000) / 375));
      petals.classList.add('fly');
      fall.hidden = true;
      time.textContent = '00:00';
      lbl.textContent = '完成一轮 🌸';
      bar.style.width = '100%';
      line = since > 3000 ? '喵～该休息啦' : '';
    } else {
      paintFrame(this.cat, def.rest, def.restSeq ? seq(def.restSeq, 420, pt) : Math.floor(pt / 380) % (N[def.rest] || 8), Math.sin(pt / 600) * 0.6);
      petals.innerHTML = '';
      fall.hidden = true;
      time.textContent = fmt(left);
      lbl.textContent = `休息中 · ${def.restWord}`;
      bar.style.width = `${Math.round(prog * 100)}%`;
    }
    this.el.classList.toggle('cg-nudge', nudge);
    (st.querySelector('.cg-say') as HTMLElement).textContent = this.fun.say(line);
  }

  private dream(def: CatDef, phase: Phase, prog: number, left: number, pt: number) {
    const st = this.stage;
    const bubble = st.querySelector('.cg-bubble') as HTMLElement;
    const dots = st.querySelector('.cg-dots') as HTMLElement;
    const cloud = st.querySelector('.cg-cloud') as HTMLElement;
    const burst = st.querySelector('.cg-burst') as HTMLElement;
    (st.querySelector('.cg-time') as HTMLElement).textContent = fmt(left);
    const lbl = st.querySelector('.cg-lbl') as HTMLElement;
    let line = '';
    if (phase === 'focus' || phase === 'idle') {
      if (phase === 'idle') paintFrame(this.cat, def.sleep, 0, Math.sin(pt / 900));
      else this.sleepFrame(def, pt, Math.sin(pt / 750));
      bubble.classList.remove('pop');
      bubble.hidden = dots.hidden = cloud.hidden = false;
      burst.classList.remove('on');
      lbl.textContent = phase === 'idle' ? `${def.name}等你开始` : getStore().pomo.paused ? '暂停中' : '做梦中…';
      // 小鸟：越专注越多（2–14 只）；田野里的花也慢慢开
      drawBirds(st.querySelector('.cg-birds') as HTMLElement, 2 + Math.min(12, Math.floor(prog * 13)), pt);
      drawRunner(st.querySelector('.cg-runner') as HTMLElement, pt);
      const fl = st.querySelector('.cg-flowers') as HTMLElement;
      const nf = Math.min(24, Math.floor(prog * 24));
      if (fl.childElementCount !== nf) fl.innerHTML = Array.from({ length: nf }, (_, i) => `<i style="left:${(4 + rnd(i + 200) * 92).toFixed(1)}%;bottom:${(4 + rnd(i + 300) * 30).toFixed(1)}%;--h:${Math.round(rnd(i + 400) * 60) + 330}"></i>`).join('');
    } else if (phase === 'end') {
      const since = this.clock.sinceEnd();
      bubble.classList.add('pop');
      dots.hidden = true;
      cloud.hidden = false;
      lbl.textContent = '醒啦';
      burst.classList.toggle('on', since < 1400);
      paintFrame(this.cat, def.wake, Math.min(7, Math.floor(since / 600)));
      line = since > 3300 ? '喵～睡饱啦，休息一下吧' : '';
    } else {
      bubble.hidden = dots.hidden = true;
      cloud.hidden = false;
      burst.classList.remove('on');
      lbl.textContent = `休息中 · ${def.restWord}`;
      paintFrame(this.cat, def.rest, def.restSeq ? seq(def.restSeq, 420, pt) : Math.floor(pt / 380) % (N[def.rest] || 8), Math.sin(pt / 420) * 0.8);
    }
    (st.querySelector('.cg-say') as HTMLElement).textContent = this.fun.say(line);
  }

  private paintBar(phase: Phase) {
    const s = this.host.stats();
    const fish = getStore().settings.catFish;
    const stats = `<span>今日专注 <b>${s.focusMin}</b> 分钟</span><span><b>${s.rounds}</b> 轮</span><span>🐟 小鱼干 <b>${fish?.have || 0}</b>${fish?.fed ? `<small>（喂过 ${fish.fed}）</small>` : ''}</span>`;
    const so = this.el.querySelector('.cg-stats') as HTMLElement;
    if (so.dataset.h !== stats) { so.innerHTML = stats; so.dataset.h = stats; }
    const tk = this.el.querySelector('.cg-task') as HTMLElement;
    const tt = s.task ? `当前任务：${s.task}` : '';
    if (tk.textContent !== tt) tk.textContent = tt;
    const sset = getStore().settings;
    const btn = phase === 'idle' || (phase === 'end' && getStore().pomo.phase === 'idle')
      ? `<button class="primary" data-cg="start">🍅 ${sset.pomoRemember ? `开始 ${sset.pomoFocus}+${sset.pomoBreak}` : '开始番茄钟'}</button>`
      : phase === 'break' || getStore().pomo.phase === 'break' ? '<button data-cg="skip">跳过休息</button>' : '<button data-cg="stop">停止</button>';
    const bo = this.el.querySelector('.cg-btns') as HTMLElement;
    if (bo.dataset.h !== btn) { bo.innerHTML = btn; bo.dataset.h = btn; }
  }
}
