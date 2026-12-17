/**
 * 桌面模式（参考 Bit Buddy / 赛博牛马）：角色坐在小桌子后面，桌上有迷你键盘和迷你鼠标。
 * - 每按一次真键盘：一只爪子敲一下迷你键盘（左右交替），被敲的键帽闪一下；
 * - 真鼠标移动：另一只爪子推着迷你鼠标往同一方向动；点击时鼠标按键按下去；
 * - 爪子/手臂/蛇尾都是代码画的独立图层，所有角色通用，不需要逐帧美术。
 * 只用「次数」和「移动方向」，从不读取按了什么键。
 */
import { option, type Outfit } from './outfit';

const NS = 'http://www.w3.org/2000/svg';
export const DESK_TOP = 300; // 桌面上沿（窗口坐标）

type P = { x: number; y: number };
export interface RigStyle {
  kind: 'paws' | 'tail' | 'none';
  sleeve: string;
  sleeveEdge: string;
  paw: string;
  pawEdge: string;
  beans: boolean;
}

const KB = { l0: 36, r0: 174, l1: 30, r1: 180, y0: 308, y1: 338 };
const ROWS = 3;
const COLS = 10;
const PAD = { x: 196, y: 306, w: 76, h: 34 };
const MOUSE_HOME = { x: 234, y: 323 };

export class Desk {
  desk: SVGSVGElement;
  rig: SVGSVGElement;
  style: RigStyle = { kind: 'paws', sleeve: '#7fae5a', sleeveEdge: '#3f6e3a', paw: '#fee2c9', pawEdge: '#a0715a', beans: false };
  outfit!: Outfit;
  private keys: SVGElement[][] = [];
  private mouseG!: SVGGElement;
  private mouseBtn!: SVGElement;
  private mouseOff: P = { x: 0, y: 0 };
  private mouseActiveUntil = 0;
  private pressL = 0;
  private pressR = 0;
  private clickPress = 0;
  private L: P = { x: 88, y: 322 };
  private R: P = { x: 150, y: 322 };
  private LT: P = { x: 88, y: 322 };
  private RT: P = { x: 150, y: 322 };
  private nextSide: 'L' | 'R' = 'L';
  private queue: number[] = [];
  /** 蛇尾巴：最近一次活动的位置 */
  tail: P = { x: 110, y: 322 };
  private tailT: P = { x: 110, y: 322 };
  tailPress = 0;
  shoulders: { L: P; R: P } = { L: { x: 120, y: 292 }, R: { x: 180, y: 292 } };

  /** 角色自带打字帧（正面坐在桌后）：只画正面桌子和平放键盘，不画代码手臂 */
  framed = false;
  private fKeys: SVGElement[] = [];
  private lastSide: 'L' | 'R' = 'L';

  setFramed(on: boolean) {
    if (this.framed === on) return;
    this.framed = on;
    if (this.outfit) this.drawDesk();
  }

  /** 当前该用哪一帧：0 两手放下；左手刚敲 → 2（右手抬起）；右手刚敲 → 1（左手抬起） */
  pose(): number {
    if (this.pressL > 0.3) return 2;
    if (this.pressR > 0.3) return 1;
    return 0;
  }

  private drawFrontDesk() {
    const k = option('kbd', this.outfit.kbd).colors!;
    const m = option('mouse', this.outfit.mouse).colors!;
    const d = option('desk', this.outfit.desk).colors!;
    let keys = '';
    const kx0 = 62, ky0 = 312, cols = 13, kw = 11, kh = 5.2, gap = 1.6;
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < cols; c++)
        keys += `<rect class="fk" x="${kx0 + 4 + c * (kw + gap) + r * 3}" y="${ky0 + 3 + r * (kh + gap)}" width="${kw}" height="${kh}" rx="1.4" fill="${k.key}" stroke="${k.edge}" stroke-width=".7"/>`;
    this.desk.innerHTML = `
      <ellipse cx="150" cy="384" rx="136" ry="7" fill="rgba(30,40,20,.2)"/>
      <path d="M8 330 L292 330 L292 366 Q292 374 284 374 L16 374 Q8 374 8 366 Z" fill="${d.front}" stroke="${d.edge}" stroke-width="2"/>
      <polygon points="16,312 284,312 292,330 8,330" fill="${d.top}" stroke="${d.edge}" stroke-width="2" stroke-linejoin="round"/>
      <rect x="${kx0}" y="${ky0}" width="${cols * (kw + gap) + 9}" height="${2 * (kh + gap) + 5}" rx="3" fill="${k.base}" stroke="${k.edge}" stroke-width="1.4"/>
      ${keys}
      <g class="mini-mouse"><ellipse cx="44" cy="320" rx="9" ry="6" fill="${m.body}" stroke="${m.edge}" stroke-width="1.4"/>
        <path class="mbtn" d="M35 320 Q35 314 44 314 L44 320 Z" fill="${m.btn}" stroke="${m.edge}" stroke-width=".8"/></g>`;
    this.fKeys = Array.from(this.desk.querySelectorAll('.fk')) as SVGElement[];
    this.keys = [];
    this.mouseG = this.desk.querySelector('.mini-mouse') as SVGGElement;
    this.mouseBtn = this.desk.querySelector('.mbtn') as SVGElement;
  }

  constructor(host: HTMLElement) {
    this.desk = document.createElementNS(NS, 'svg');
    this.desk.setAttribute('viewBox', '0 0 300 400');
    this.desk.classList.add('desk-layer');
    this.rig = document.createElementNS(NS, 'svg');
    this.rig.setAttribute('viewBox', '0 0 300 400');
    this.rig.classList.add('rig-layer');
    host.appendChild(this.desk);
    host.appendChild(this.rig);
  }

  setOutfit(o: Outfit) {
    const key = JSON.stringify(o);
    if (this.outfit && JSON.stringify(this.outfit) === key) return;
    this.outfit = o;
    this.drawDesk();
  }

  setStyle(s: RigStyle) {
    this.style = s;
  }

  /** 键盘上第 r 行第 c 列的键中心 */
  private keyCenter(r: number, c: number): P {
    const t = (r + 0.5) / ROWS;
    const y = KB.y0 + 3 + t * (KB.y1 - KB.y0 - 6);
    const l = KB.l0 + (KB.l1 - KB.l0) * t + 4;
    const rr = KB.r0 + (KB.r1 - KB.r0) * t - 4;
    return { x: l + ((c + 0.5) / COLS) * (rr - l), y };
  }

  private drawDesk() {
    if (this.framed) return this.drawFrontDesk();
    const k = option('kbd', this.outfit.kbd).colors!;
    const m = option('mouse', this.outfit.mouse).colors!;
    const d = option('desk', this.outfit.desk).colors!;
    let mat = '';
    if (d.mat === 'plaid') {
      mat = `<defs><pattern id="plaid" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#f6e7d0"/><rect width="10" height="3" fill="#e9b9b0" opacity=".6"/><rect width="3" height="10" fill="#b9d6ea" opacity=".6"/></pattern></defs>
      <polygon points="24,303 276,303 284,340 16,340" fill="url(#plaid)" stroke="${d.edge}" stroke-width="1"/>`;
    } else if (d.mat !== 'none') {
      mat = `<polygon points="24,303 276,303 284,340 16,340" fill="${d.mat}" stroke="#4f8f3a" stroke-width="1.5" opacity=".95"/>`;
    }
    let keysSvg = '';
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const p = this.keyCenter(r, c);
        keysSvg += `<rect class="kk" data-k="${r}-${c}" x="${(p.x - 5.6).toFixed(1)}" y="${(p.y - 3.6).toFixed(1)}" width="11.2" height="7.2" rx="1.8" fill="${k.key}" stroke="${k.edge}" stroke-width=".8"/>`;
      }
    this.desk.innerHTML = `
      <ellipse cx="150" cy="388" rx="140" ry="8" fill="rgba(30,40,20,.22)"/>
      <path d="M8 346 L292 346 L292 372 Q292 380 284 380 L16 380 Q8 380 8 372 Z" fill="${d.front}" stroke="${d.edge}" stroke-width="2"/>
      <polygon points="22,300 278,300 292,346 8,346" fill="${d.top}" stroke="${d.edge}" stroke-width="2" stroke-linejoin="round"/>
      ${mat}
      <polygon points="${KB.l0 - 4},${KB.y0 - 3} ${KB.r0 + 4},${KB.y0 - 3} ${KB.r1 + 5},${KB.y1 + 3} ${KB.l1 - 5},${KB.y1 + 3}" fill="${k.base}" stroke="${k.edge}" stroke-width="1.6" stroke-linejoin="round"/>
      <g class="keys">${keysSvg}</g>
      <rect x="${PAD.x}" y="${PAD.y}" width="${PAD.w}" height="${PAD.h}" rx="7" fill="${m.pad}" stroke="${k.edge}" stroke-width="1.2" opacity=".95"/>
      <g class="mini-mouse"><path d="M${MOUSE_HOME.x + 2} ${MOUSE_HOME.y - 12} Q${MOUSE_HOME.x + 14} ${MOUSE_HOME.y - 26} ${MOUSE_HOME.x + 30} ${MOUSE_HOME.y - 20}" stroke="${m.edge}" stroke-width="1.4" fill="none" opacity=".6"/>
        <ellipse cx="${MOUSE_HOME.x}" cy="${MOUSE_HOME.y}" rx="9.5" ry="12.5" fill="${m.body}" stroke="${m.edge}" stroke-width="1.6"/>
        <path class="mbtn" d="M${MOUSE_HOME.x - 9} ${MOUSE_HOME.y - 3} Q${MOUSE_HOME.x - 9} ${MOUSE_HOME.y - 12.5} ${MOUSE_HOME.x} ${MOUSE_HOME.y - 12.5} L${MOUSE_HOME.x} ${MOUSE_HOME.y - 3} Z" fill="${m.btn}" stroke="${m.edge}" stroke-width="1"/>
        <line x1="${MOUSE_HOME.x}" y1="${MOUSE_HOME.y - 12}" x2="${MOUSE_HOME.x}" y2="${MOUSE_HOME.y - 3}" stroke="${m.edge}" stroke-width="1"/></g>`;
    this.keys = Array.from({ length: ROWS }, (_, r) =>
      Array.from({ length: COLS }, (_, c) => this.desk.querySelector(`[data-k="${r}-${c}"]`) as SVGElement),
    );
    this.mouseG = this.desk.querySelector('.mini-mouse') as SVGGElement;
    this.mouseBtn = this.desk.querySelector('.mbtn') as SVGElement;
  }

  /* ───────── 输入 ───────── */

  keyPresses(n: number) {
    const k = Math.min(n, 6);
    for (let i = 0; i < k; i++) this.queue.push(performance.now() + (i * 110) / k);
  }

  mouseMoved(dx: number, dy: number) {
    this.mouseOff.x = Math.max(-24, Math.min(this.framed ? 8 : 26, this.mouseOff.x + dx * 0.05));
    this.mouseOff.y = Math.max(-9, Math.min(9, this.mouseOff.y + dy * 0.04));
    this.mouseActiveUntil = performance.now() + 1500;
  }

  clicks(n: number) {
    if (n <= 0) return;
    this.clickPress = 1;
    this.mouseActiveUntil = performance.now() + 1500;
  }

  /** 最近在用鼠标、且这会儿没在敲键盘 */
  usingMouse(): boolean {
    return this.mousing() && this.pressL < 0.05 && this.pressR < 0.05 && this.queue.length === 0;
  }

  private mousing() {
    return performance.now() < this.mouseActiveUntil;
  }

  private tap() {
    if (this.framed) {
      const side = this.lastSide === 'L' ? 'R' : 'L';
      this.lastSide = side;
      if (side === 'L') this.pressL = 1;
      else this.pressR = 1;
      const half = Math.floor(this.fKeys.length / 2);
      const cols = 13;
      const c = side === 'L' ? Math.floor(Math.random() * 6) : 7 + Math.floor(Math.random() * 6);
      const key = this.fKeys[(Math.random() < 0.5 ? 0 : cols) + c] ?? this.fKeys[half];
      if (key) {
        const kc = option('kbd', this.outfit.kbd).colors!;
        key.setAttribute('fill', kc.flash);
        setTimeout(() => key.setAttribute('fill', kc.key), 140);
      }
      return;
    }
    const mousing = this.mousing();
    const side: 'L' | 'R' = mousing ? 'L' : this.nextSide;
    this.nextSide = side === 'L' ? 'R' : 'L';
    const r = Math.floor(Math.random() * ROWS);
    const c = side === 'L' ? Math.floor(Math.random() * 5) : 5 + Math.floor(Math.random() * 5);
    const p = this.keyCenter(r, mousing ? Math.floor(Math.random() * 7) : c);
    if (this.style.kind === 'tail') {
      this.tailT = { x: p.x, y: p.y };
      this.tailPress = 1;
      this.lastTail = 'kbd';
    } else if (side === 'L') {
      this.LT = p;
      this.pressL = 1;
    } else {
      this.RT = p;
      this.pressR = 1;
    }
    const key = this.keys[r]?.[mousing ? Math.round(((p.x - KB.l0) / (KB.r0 - KB.l0)) * (COLS - 1)) : c];
    if (key) {
      const kc = option('kbd', this.outfit.kbd).colors!;
      key.setAttribute('fill', kc.flash);
      setTimeout(() => key.setAttribute('fill', kc.key), 140);
    }
  }
  private lastTail: 'kbd' | 'mouse' = 'kbd';

  /** 每帧调用 */
  frame() {
    const now = performance.now();
    while (this.queue.length && this.queue[0] <= now) {
      this.queue.shift();
      this.tap();
    }
    const mousing = this.mousing();
    // 鼠标慢慢回到中间
    if (!mousing) {
      this.mouseOff.x *= 0.96;
      this.mouseOff.y *= 0.96;
    }
    const mp = { x: MOUSE_HOME.x + this.mouseOff.x, y: MOUSE_HOME.y + this.mouseOff.y };
    const mk = this.framed ? 0.35 : 1;
    this.mouseG?.setAttribute('transform', `translate(${(this.mouseOff.x * mk).toFixed(1)} ${(this.mouseOff.y * mk * 0.5).toFixed(1)})`);
    this.mouseBtn?.setAttribute('transform', this.clickPress > 0.3 ? `translate(0 1.2)` : '');
    if (this.clickPress > 0.3) this.mouseBtn?.setAttribute('opacity', '.6');
    else this.mouseBtn?.setAttribute('opacity', '1');

    // 右手：在用鼠标就去扶鼠标，否则回键盘右半边
    if (mousing) this.RT = { x: mp.x + 1, y: mp.y - 2 };
    else if (Math.hypot(this.RT.x - 150, this.RT.y - 322) > 40) this.RT = { x: 150, y: 322 };
    const k = 0.35;
    this.L.x += (this.LT.x - this.L.x) * k;
    this.L.y += (this.LT.y - this.L.y) * k;
    this.R.x += (this.RT.x - this.R.x) * k;
    this.R.y += (this.RT.y - this.R.y) * k;
    if (this.style.kind === 'tail') {
      if (mousing && this.tailPress < 0.2) {
        this.tailT = { x: mp.x - 2, y: mp.y - 4 };
        this.lastTail = 'mouse';
      }
      this.tail.x += (this.tailT.x - this.tail.x) * 0.3;
      this.tail.y += (this.tailT.y - this.tail.y) * 0.3;
    }
    this.pressL *= 0.82;
    this.pressR *= 0.82;
    this.tailPress *= 0.82;
    this.clickPress *= 0.85;
    this.drawRig();
  }

  private drawRig() {
    const s = this.style;
    if (s.kind !== 'paws' || this.framed) {
      this.rig.innerHTML = '';
      return;
    }
    const arm = (sh: P, p: P, press: number, extra: number) => {
      const py = p.y + press * 4 + extra;
      const mx = (sh.x + p.x) / 2;
      const my = Math.min(sh.y, py) - 6;
      const d = `M${sh.x.toFixed(1)} ${sh.y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${p.x.toFixed(1)} ${(py - 6).toFixed(1)}`;
      const beans = s.beans
        ? [-5, 0, 5].map((dx) => `<circle cx="${(p.x + dx).toFixed(1)}" cy="${(py - 3.5).toFixed(1)}" r="1.6" fill="#ff9fb4"/>`).join('')
        : '';
      return `<path d="${d}" stroke="${s.sleeveEdge}" stroke-width="15" fill="none" stroke-linecap="round"/>
        <path d="${d}" stroke="${s.sleeve}" stroke-width="11.5" fill="none" stroke-linecap="round"/>
        <ellipse cx="${p.x.toFixed(1)}" cy="${(py - 3).toFixed(1)}" rx="${(10.5 - press).toFixed(1)}" ry="${(7.5 - press * 1.2).toFixed(1)}" fill="${s.paw}" stroke="${s.pawEdge}" stroke-width="1.8"/>${beans}`;
    };
    this.rig.innerHTML = arm(this.shoulders.L, this.L, this.pressL, 0) + arm(this.shoulders.R, this.R, this.pressR + this.clickPress * 0.8, 0);
  }
}
