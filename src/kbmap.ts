/**
 * 「手打键盘」：角色坐在一把真键盘后面，你按哪个键，它就伸爪（小青用尾巴）拍画上那个键，
 * 键帽亮一下、字母弹起来。按键名只在内存里拿来播动画，不存、不写盘。
 * 坐标系：和 #anim 一样大的 0–100 视图框。
 */

type K = [string, string, number]; // [rdev 名, 显示, 宽度(键位)]
const ROWS: K[][] = [
  [['BackQuote', '`', 1], ['Num1', '1', 1], ['Num2', '2', 1], ['Num3', '3', 1], ['Num4', '4', 1], ['Num5', '5', 1], ['Num6', '6', 1], ['Num7', '7', 1], ['Num8', '8', 1], ['Num9', '9', 1], ['Num0', '0', 1], ['Minus', '-', 1], ['Equal', '=', 1], ['Backspace', '⌫', 2]],
  [['Tab', 'Tab', 1.5], ...'QWERTYUIOP'.split('').map((c): K => ['Key' + c, c, 1]), ['LeftBracket', '[', 1], ['RightBracket', ']', 1], ['BackSlash', '\\', 1.5]],
  [['CapsLock', 'Caps', 1.75], ...'ASDFGHJKL'.split('').map((c): K => ['Key' + c, c, 1]), ['SemiColon', ';', 1], ['Quote', "'", 1], ['Return', '↵', 2.25]],
  [['ShiftLeft', '⇧', 2.25], ...'ZXCVBNM'.split('').map((c): K => ['Key' + c, c, 1]), ['Comma', ',', 1], ['Dot', '.', 1], ['Slash', '/', 1], ['ShiftRight', '⇧', 2.75]],
  [['ControlLeft', 'Ctrl', 1.25], ['MetaLeft', '⊞', 1.25], ['Alt', 'Alt', 1.25], ['Space', '', 6.25], ['AltGr', 'Alt', 1.25], ['Function', 'Fn', 1.25], ['MetaRight', '☰', 1.25], ['ControlRight', 'Ctrl', 1.25]],
];

/** 键盘在视图框里的位置（默认：鼠标在我们看过去的左边；人形角色像《赛博牛马》那样把鼠标放右手边、键盘短一点） */
const KB = { x: 17, y: 74, w: 70, h: 20 };
/** 鼠标垫和鼠标 */
const MP = { x: 1, y: 75, w: 14.5, h: 19 };
const MC: [number, number] = [8.2, 85];
const PAD = 1.2;
interface Cap { id: string; label: string; x: number; y: number; w: number; h: number }
let CAPS: Cap[] = [];
let BY: Record<string, Cap> = {};
let layoutKey = '';
/** 鼠标在角色哪只手边：右撇子（默认）= 角色右手 = 我们看过去的左边；左撇子反过来。人形角色（compact）键盘短一点，手臂够得着 */
function layout(lefty: boolean, compact: boolean) {
  const key = `${lefty}|${compact}`;
  if (layoutKey === key) return;
  layoutKey = key;
  const kw = compact ? 60 : 70, mw = compact ? 13 : 14.5, gap = compact ? 2.5 : 1.5, edge = compact ? 8.5 : 1;
  if (!lefty) { MP.x = edge; MP.w = mw; KB.x = edge + mw + gap; KB.w = kw; }
  else { MP.x = 100 - edge - mw; MP.w = mw; KB.x = MP.x - gap - kw; KB.w = kw; }
  MC[0] = MP.x + mw / 2;
  CAPS = []; BY = {};
  const unit = (KB.w - PAD * 2) / 15;
  const rh = (KB.h - PAD * 2) / 5;
  ROWS.forEach((row, ri) => {
    let x = KB.x + PAD;
    for (const [id, label, w] of row) {
      // 键盘是朝着角色的：从我们这边看过去转了 180°，空格靠近角色、数字行靠近屏幕外
      const cw = w * unit - 0.5, ch = rh - 0.5;
      const x0 = x + 0.25, y0 = KB.y + PAD + ri * rh + 0.25;
      const c = { id, label, x: KB.x * 2 + KB.w - x0 - cw, y: KB.y * 2 + KB.h - y0 - ch, w: cw, h: ch };
      CAPS.push(c);
      BY[id] = c;
      x += w * unit;
    }
  });
  // 别名
  BY['Escape'] = BY['BackQuote'];
  BY['ControlRight'] = BY['ControlRight'] || BY['ControlLeft'];
}
layout(false, false);

/** 不在 60% 键盘上的键（F1、方向键、小键盘…）：拍到最近的一侧 */
function capFor(name: string): Cap {
  if (BY[name]) return BY[name];
  if (/^F\d+$/.test(name)) return BY['Num' + Math.min(9, Number(name.slice(1)) % 10)] || BY['Num5'];
  if (/^(UpArrow|DownArrow|LeftArrow|RightArrow|Delete|Insert|Home|End|PageUp|PageDown)$/.test(name)) return BY['ShiftRight'];
  if (/^Kp/.test(name)) return BY['Return'];
  return BY['KeyH'];
}

export function keyLabel(name: string): string {
  const c = BY[name];
  if (c && c.label) return c.label;
  if (name === 'Space') return '␣';
  if (name === 'Escape') return 'Esc';
  if (/^F\d+$/.test(name)) return name;
  const arrows: Record<string, string> = { UpArrow: '↑', DownArrow: '↓', LeftArrow: '←', RightArrow: '→' };
  return arrows[name] || name.replace(/^Key|^Num|^Kp/, '').slice(0, 4);
}

export interface Limb {
  kind: 'paws' | 'tail';
  /** 手臂（尾巴）颜色、描边色、肉垫色 */
  fur: string;
  line: string;
  pad: string;
  /** 肩膀位置（视图框坐标）；尾巴只用 right 作为尾巴根 */
  left: [number, number];
  right: [number, number];
  /** 毛的纹理（从角色自己的图上截的一小块），手臂用它填充，和身体看起来是一体的 */
  tex?: string;
  /** 手臂粗细（根部、手腕） */
  w?: [number, number];
  /** 人形角色：键盘短一点；手臂是直的一条（像《赛博牛马》），不鼓肘 */
  human?: boolean;
  /** 手的颜色，不填就和手臂一样；人形角色的手是圆拳头，没有肉垫 */
  hand?: string;
  /** 手臂上的横纹（万敌的绷带） */
  stripe?: string;
  /** 身体额外往右挪多少（视图框单位），按角色图量的 */
  shiftAdj?: number;
  /** 腿画在身体前面（Clack-Clack：正脸坐在键盘后，两条前腿从胸前伸到键盘上） */
  front?: boolean;
  /** 整套画好的打字帧（codexgen/kbhands）：横条 16 帧（0–11 按键，12 待机，13 眨眼，14 握鼠标，15 点鼠标），
   *  hands[i] = 第 i 帧按键那只手的位置（帧宽 %，hands.py 量的）。有它就不画代码键盘/手臂，整张图都是画的 */
  art?: { url: string; hands: [number, number][] };
  /** 赛博牛马式分层手臂（codexgen/kbhands/arms.py）：横条 6 帧 Lrest Lpress Rrest Rpress mouse click，
   *  帧是正方形、高 = 舞台高、水平居中；piv = 肩点，tips = 每帧指尖（都是帧 %）。按键/鼠标时整条手臂绕肩点转、伸缩，让画好的指尖落到真实的键上 */
  arms?: { url: string; pivL: [number, number]; pivR: [number, number]; tips: [number, number][] };
  /** 赛博牛马式分区动画：一组和原图对齐的整幅图层（身体、键盘、左右手抬/按、握鼠标、闭眼、嘴型），按状态换层 */
  rig?: { dir: string; w: number; h: number };
  /** 像素手臂：代码在低分辨率格子上画（上臂+小臂+袖口+手，两段关节），放大后像素块和原图一样大。
   *  gw×gh = 格子数（舞台 = 一格 3 个原图像素），sh = 肩点（舞台 %），pal = 从原图取的颜色 */
  px?: { gw: number; gh: number; shL: [number, number]; shR: [number, number]; restL: [number, number]; restR: [number, number]; up: number; fore: number; r: number; pal: { line: string; light: string; mid: string; dark: string; cuff: string; skin: string; skinD: string } };
  /** 身体从下往上切掉多少（%），角色自己画的手会露在键盘外时调大 */
  clip?: number;
  /** 身体往下挪多少（视图框单位 = 身体高度 %），让切口贴住键盘上沿，肩点一起挪 */
  dy?: number;
  /** 蛇：身体左右翻转，尾巴从角色右手边（画面左边，鼠标那边）伸出来 */
  flip?: boolean;
}

const ns = 'http://www.w3.org/2000/svg';

export class KbMap {
  el: HTMLDivElement;
  private svg!: SVGSVGElement;
  private arms!: SVGGElement;
  /** 手（爪）单独一层，盖在身体前面 */
  private hands!: SVGGElement;
  private caps: Record<string, SVGRectElement> = {};
  private limb: Limb;
  private hitL: { x: number; y: number; until: number } | null = null;
  private hitR: { x: number; y: number; until: number } | null = null;
  private lastSide = 1;
  private mo: [number, number] = [0, 0];
  private mouseAt = 0;
  /** 最近一次敲键：敲完爪子先悬在键盘上方缩着，过一会儿才放下（Clack-Clack 的节奏） */
  private typeAt = 0;
  /** 正在用鼠标（1.5 秒内动过）：身体往鼠标那边倾、眼睛看过去（照 Clack-Clack 的思路） */
  get mousing() { return performance.now() - this.mouseAt < 1500; }
  private clickAt = 0;
  private mouseG!: SVGGElement;
  showLabels = true;
  lefty = false;
  /** 身体左右挪多少（视图框单位），让角色对着键盘中间；肩膀也跟着挪 */
  shift = 0;

  constructor(limb: Limb, lefty = false) {
    this.limb = limb;
    this.lefty = lefty;
    this.el = document.createElement('div');
    this.el.className = 'kbmap';
    this.build();
  }

  private build() {
    layout(this.lefty, !!this.limb.human);
    this.shift = KB.x + KB.w / 2 - 50 + (this.limb.shiftAdj || 0);
    this.caps = {};
    this.el.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" class="kb-back"></svg><svg viewBox="0 0 100 100" preserveAspectRatio="none" class="kb-arms"><g></g></svg><svg viewBox="0 0 100 100" preserveAspectRatio="none" class="kb-hands"><g></g></svg><div class="kb-pops"></div>`;
    this.hands = this.el.querySelector('.kb-hands g') as SVGGElement;
    clearInterval(this.artTimer);
    this.artEl = null;
    this.el.classList.toggle('kb-art-on', !!this.limb.art);
    this.el.classList.toggle('kb-arms-on', !!this.limb.arms || !!this.limb.px);
    this.rigImgs = {};
    this.rigBox?.remove(); this.rigBox = null;
    if (this.limb.rig) {
      const box = document.createElement('div');
      box.className = 'kb-rig'; box.style.aspectRatio = `${this.limb.rig.w} / ${this.limb.rig.h}`;
      // 叠放顺序：键盘在最下（身体在键盘后面、手在键盘前面）
      for (const k of ['keyboard', 'body', 'L_up', 'L_down', 'L_hand', 'mouse', 'R_up', 'R_down', 'R_hand', 'eyes_closed', 'mouth_m', 'mouth_l']) {
        const im = document.createElement('img'); im.src = `${this.limb.rig.dir}/${k}.webp`; im.alt = ''; box.appendChild(im); this.rigImgs[k] = im;
        if (k === 'keyboard') { const fl = document.createElement('div'); fl.className = 'rig-flash'; box.appendChild(fl); this.rigFlash = fl; }
      }
      this.rigBox = box; // pet 那边把它挂到舞台上（不受原来小人尺寸限制）
      const t = setInterval(() => { if (box.isConnected) this.draw(); else if (this.rigBox !== box) clearInterval(t); }, 400);
    }
    this.pxCv = null;
    if (this.limb.px) {
      const c = document.createElement('canvas');
      c.className = 'kb-px'; c.width = this.limb.px.gw; c.height = this.limb.px.gh;
      this.el.appendChild(c); this.pxCv = c;
    }
    this.armL = []; this.armR = [];
    this.el.classList.toggle('kb-split', !!this.limb.arms);
    if (this.limb.arms) {
      // 2026-12-02 她指出身体被一刀平切、切口露在键盘上：改成「手臂(后) < 身体 < 键盘 < 手臂(前)」。
      // 身体不再切，下沿藏在键盘后面；同一条手臂画两份：后面那份在身体后面（袖子从身体侧面伸出来），
      // 前面那份只留键盘上沿以下（手和前臂压在键盘上）。两份变换相同，接缝处像素一样，看不出来。
      for (const layer of ['back', 'front'] as const) {
        const wrap = document.createElement('div');
        wrap.className = `kb-armset kb-armset-${layer}`;
        // 前面那份从键盘上沿往上多留 0.3%，盖住键盘描边的抗锯齿，不留细线
        if (layer === 'front') wrap.style.clipPath = `inset(${(KB.y - 0.3).toFixed(2)}% 0 0 0)`;
        for (const side of ['L', 'R'] as const) {
          const d = document.createElement('div');
          d.className = `kb-arm kb-arm-${side}${this.limb.arms.url.includes('lelepx') ? ' px' : ''}`;
          d.style.backgroundImage = `url(${this.limb.arms.url})`;
          wrap.appendChild(d);
          (side === 'L' ? this.armL : this.armR).push(d);
        }
        this.el.appendChild(wrap);
      }
    }
    if (this.limb.art) {
      const d = document.createElement('div');
      d.className = 'kb-art';
      d.style.backgroundImage = `url(${this.limb.art.url})`;
      // 横条帧数 = 打字帧（hands 条数）+ 待机、眨眼、握鼠标、点击 4 帧
      d.style.backgroundSize = `${(this.limb.art.hands.length + 4) * 100}% 100%`;
      this.el.appendChild(d);
      this.artEl = d;
      this.artTimer = window.setInterval(() => this.draw(), 120);
    }
    this.svg = this.el.querySelector('.kb-back') as SVGSVGElement;
    this.arms = this.el.querySelector('.kb-arms g') as SVGGElement;
    const body = `<rect x="${KB.x}" y="${KB.y}" width="${KB.w}" height="${KB.h}" rx="2.2" fill="#2e2a33"/><rect x="${KB.x + 0.6}" y="${KB.y + 0.5}" width="${KB.w - 1.2}" height="${KB.h - 1.4}" rx="1.8" fill="#f4f1ea"/>`;
    this.svg.innerHTML = body + `<rect x="${MP.x}" y="${MP.y}" width="${MP.w}" height="${MP.h}" rx="2" fill="#3a3542"/><rect x="${MP.x + 0.6}" y="${MP.y + 0.6}" width="${MP.w - 1.2}" height="${MP.h - 1.2}" rx="1.6" fill="#5b5468"/>`;
    this.mouseG = document.createElementNS(ns, 'g') as SVGGElement;
    for (const c of CAPS) {
      const r = document.createElementNS(ns, 'rect');
      r.setAttribute('x', String(c.x));
      r.setAttribute('y', String(c.y));
      r.setAttribute('width', String(c.w));
      r.setAttribute('height', String(c.h));
      r.setAttribute('rx', '0.6');
      const accent = c.id === 'Escape' || c.id === 'BackQuote' || c.id === 'Return' ? '#f2a65a' : /Shift|Control|Alt|Meta|Tab|Caps|Backspace|Function/.test(c.id) ? '#ddd6c8' : '#ffffff';
      r.setAttribute('fill', accent);
      r.setAttribute('stroke', '#cfc7b8');
      r.setAttribute('stroke-width', '0.25');
      r.dataset.base = accent;
      this.svg.appendChild(r);
      this.caps[c.id] = r;
    }
    this.svg.appendChild(this.mouseG);
    this.draw();
  }

  /** 真鼠标动了：画上的鼠标跟着挪，右爪（我们看是左边那只）去握住它 */
  mouseMoved(dx: number, dy: number) {
    const c = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    this.mo = [c(this.mo[0] * 0.85 + dx * 0.04, 2.6), c(this.mo[1] * 0.85 + dy * 0.04, 4)];
    this.mouseAt = performance.now();
    this.draw();
    clearTimeout(this.backT);
    this.backT = setTimeout(() => { this.mo = [0, 0]; this.draw(); }, 1600);
  }
  private backT: ReturnType<typeof setTimeout> | undefined;

  /** 真鼠标点了一下 */
  click() {
    this.clickAt = performance.now();
    this.mouseAt = this.clickAt;
    this.draw();
    setTimeout(() => this.draw(), 170);
  }

  setLimb(l: Limb, lefty = this.lefty) {
    this.limb = l;
    this.lefty = lefty;
    this.build();
  }

  /** 一次按键 */
  press(name: string, hold = 140) {
    const c = capFor(name);
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    const until = performance.now() + hold;
    this.lastPress = { x: cx, y: cy, w: c.w, t: performance.now() };
    this.typeAt = performance.now();
    if (this.limb.kind === 'tail') {
      this.hitR = { x: cx, y: cy, until };
    } else if (name === 'Space') {
      this.hitL = { x: cx - 6, y: cy, until };
      this.hitR = { x: cx + 6, y: cy, until };
    } else {
      // 左半边用左爪，右半边用右爪；正中间轮流
      const mid = KB.x + KB.w / 2;
      const side = cx < mid - 4 ? 0 : cx > mid + 4 ? 1 : 1 - this.lastSide;
      this.lastSide = side;
      if (side === 0) this.hitL = { x: cx, y: cy, until };
      else this.hitR = { x: cx, y: cy, until };
    }
    const r = this.caps[c.id];
    if (r) {
      r.setAttribute('fill', '#ffd36b');
      r.setAttribute('transform', 'translate(0 0.35)');
      setTimeout(() => {
        r.setAttribute('fill', r.dataset.base || '#fff');
        r.removeAttribute('transform');
      }, 150);
    }
    if (this.showLabels) this.pop(keyLabel(name), cx);
    this.draw();
    setTimeout(() => this.draw(), hold + 20);
  }

  private pop(text: string, x: number) {
    const host = this.el.querySelector('.kb-pops') as HTMLDivElement;
    if (host.childElementCount > 6) host.firstElementChild?.remove();
    const s = document.createElement('span');
    s.textContent = text;
    s.style.left = `${x}%`;
    host.appendChild(s);
    setTimeout(() => s.remove(), 700);
  }

  private rigImgs: Record<string, HTMLImageElement> = {};
  rigBox: HTMLDivElement | null = null;
  private lastPress: { x: number; y: number; w: number; t: number } | null = null;
  private rigFlash: HTMLDivElement | null = null;
  /** 说话时嘴巴开合到这个时刻（pet 那边说话气泡出来时设） */
  talkUntil = 0;
  private drawRig(now: number) {
    const R = this.rig; if (!R) return;
    const hl = !!(this.hitL && this.hitL.until > now), hr = !!(this.hitR && this.hitR.until > now);
    const mousing = now - this.mouseAt < 1500 && !hl;
    const blink = (now % 4200) < 140;
    const talk = now < this.talkUntil ? Math.floor(now / 130) % 3 : -1;
    const on: Record<string, boolean> = {
      keyboard: true, body: true,
      L_down: hl, L_hand: hl, L_up: !hl && !mousing, mouse: mousing,
      R_down: hr, R_hand: hr, R_up: !hr,
      eyes_closed: blink, mouth_m: talk === 1, mouth_l: talk === 2,
    };
    for (const k in this.rigImgs) this.rigImgs[k].style.visibility = on[k] ? 'visible' : 'hidden';
    // 按下的那只手（前臂+手）以手肘为轴转向、平移到真按的键（图里键盘 x 21–277、y 394–416）
    const aim = (img: HTMLImageElement | undefined, hit: { x: number; y: number } | null, hx: number) => {
      if (!img) return;
      if (!hit) { img.style.transform = ''; return; }
      const kx = 21 + ((hit.x - KB.x) / KB.w) * 256, ky = 394 + ((hit.y - KB.y) / KB.h) * 22;
      const dx = kx - hx, tx = Math.max(-26, Math.min(26, dx * 0.55));
      const ang = Math.max(-20, Math.min(20, (Math.atan2(dx - tx, 38) * 180) / Math.PI));
      const ty = Math.max(-6, Math.min(8, (ky - 400) * 0.6));
      img.style.transformOrigin = `${(hx / R.w) * 100}% ${(352 / R.h) * 100}%`;
      img.style.transform = `translate(${(tx / R.w) * 100}%, ${(ty / R.h) * 100}%) rotate(${-ang}deg)`;
    };
    aim(this.rigImgs.L_hand, hl ? this.hitL : null, 85.6);
    aim(this.rigImgs.R_hand, hr ? this.hitR : null, 219.3);
    // 按下的那个键在画上的键盘里亮一下（键盘画在图里 x 21–277、y 393–419，图 295×420）
    const f = this.rigFlash, lp = this.lastPress;
    if (f) {
      if (lp && now - lp.t < 220) {
        const kx = 21 + ((lp.x - KB.x) / KB.w) * 256, ky = 394 + ((lp.y - KB.y) / KB.h) * 22, kw = Math.max(8, (lp.w / KB.w) * 256);
        f.style.left = `${((kx - kw / 2) / R.w) * 100}%`; f.style.top = `${((ky - 4) / R.h) * 100}%`;
        f.style.width = `${(kw / R.w) * 100}%`; f.style.height = `${(8 / R.h) * 100}%`; f.style.opacity = '1';
      } else f.style.opacity = '0';
    }
    if (mousing || talk >= 0 || hl || hr) setTimeout(() => this.draw(), 120);
  }
  private get rig() { return this.limb.rig; }
  private pxCv: HTMLCanvasElement | null = null;
  /** 像素手臂：两段关节反解，手（指尖）落到 target；肘往外拐 */
  private drawPx(now: number, mx: number, my: number) {
    const P = this.limb.px!, cv = this.pxCv; if (!cv) return;
    const g = cv.getContext('2d')!; g.clearRect(0, 0, P.gw, P.gh);
    const sx = P.gw / 100, sy = P.gh / 100;
    const hl = this.hitL && this.hitL.until > now ? this.hitL : null;
    const hr = this.hitR && this.hitR.until > now ? this.hitR : null;
    const mousing = now - this.mouseAt < 1500, clicking = now - this.clickAt < 200;
    const N = P.gw * P.gh, mask = new Uint8Array(N); // 0 空 1 袖亮 2 袖中 3 袖暗 4 袖口 5 皮肤 6 皮肤暗
    const put = (x: number, y: number, v: number, over = true) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= P.gw || y >= P.gh) return; const i = y * P.gw + x; if (over || !mask[i]) mask[i] = v; };
    const seg = (a: [number, number], b: [number, number], r0: number, r1: number, side: number, cuffAt = -1) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      for (let t = 0; t <= 1.0001; t += 0.5 / L) {
        const cx = a[0] + (b[0] - a[0]) * t, cy = a[1] + (b[1] - a[1]) * t, r = r0 + (r1 - r0) * t;
        for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
          if (dx * dx + dy * dy > r * r + 0.3) continue;
          const d = (dx * nx + dy * ny) * side; // 外侧 > 0
          let v = d > r * 0.35 ? 3 : d < -r * 0.45 ? 1 : 2;
          if (cuffAt >= 0 && t > cuffAt) v = 4;
          put(cx + dx, cy + dy, v);
        }
      }
    };
    const arm = (sh: [number, number], tgt: [number, number], side: -1 | 1, press: boolean, grip: boolean) => {
      const S: [number, number] = [sh[0] * sx, sh[1] * sy];
      let T: [number, number] = [tgt[0] * sx, tgt[1] * sy];
      // 手掌中心在指尖上方一点
      const H: [number, number] = [T[0], T[1] - (grip ? 1.2 : 1.6)];
      const a = P.up, b = P.fore; let dx = H[0] - S[0], dy = H[1] - S[1]; let d = Math.hypot(dx, dy);
      const dm = Math.min(d, a + b - 0.01), ux = dx / (d || 1), uy = dy / (d || 1);
      const W: [number, number] = [S[0] + ux * dm, S[1] + uy * dm];
      const ca = Math.max(-1, Math.min(1, (a * a + dm * dm - b * b) / (2 * a * dm))), ang = Math.acos(ca);
      const base = Math.atan2(uy, ux), e = base + side * -ang; // 肘往外
      const E: [number, number] = [S[0] + Math.cos(e) * a, S[1] + Math.sin(e) * a];
      seg(S, E, P.r, P.r * 0.95, side);
      seg(E, W, P.r * 0.95, P.r * 0.85, side, 0.78);
      // 手：3×3 一团肤色，大拇指在里侧，按键时食指往下伸一格，握鼠标时两指搭在鼠标上
      const hx = W[0] + ux * 0.4, hy = W[1] + uy * 0.4;
      for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) put(hx + xx, hy + yy, yy === 1 && xx === side ? 6 : 5);
      put(hx - side * 2, hy, 5);
      if (press) put(hx, hy + 2, 5);
      if (grip) { put(hx - side, hy + 2, 5); put(hx, hy + 2, 5); }
    };
    const L = this.limb;
    const tL: [number, number] = hl ? [hl.x, hl.y] : mousing ? [mx, my - 3.6 + (clicking ? 0.6 : 0)] : P.restL;
    const tR: [number, number] = hr ? [hr.x, hr.y] : P.restR;
    arm(P.shL, tL, -1, !!hl || (mousing && clicking), !hl && mousing);
    arm(P.shR, tR, 1, !!hr, false);
    // 描边：任何空格子挨着有色格子就涂描边色
    const pal = [null, P.pal.light, P.pal.mid, P.pal.dark, P.pal.cuff, P.pal.skin, P.pal.skinD];
    const img = g.createImageData(P.gw, P.gh), D = img.data;
    const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const cols = pal.map((c) => (c ? hex(c) : null)), line = hex(P.pal.line);
    for (let y = 0; y < P.gh; y++) for (let x = 0; x < P.gw; x++) {
      const i = y * P.gw + x, v = mask[i]; let c: number[] | null = null;
      if (v) c = cols[v];
      else if ((x > 0 && mask[i - 1]) || (x < P.gw - 1 && mask[i + 1]) || (y > 0 && mask[i - P.gw]) || (y < P.gh - 1 && mask[i + P.gw])) c = line;
      if (c) { D[i * 4] = c[0]; D[i * 4 + 1] = c[1]; D[i * 4 + 2] = c[2]; D[i * 4 + 3] = 255; }
    }
    g.putImageData(img, 0, 0);
    void L;
    if (mousing && !hl) setTimeout(() => this.draw(), 1520);
  }
  private armL: HTMLDivElement[] = [];
  private armR: HTMLDivElement[] = [];
  /** 舞台坐标 → 手臂帧坐标（帧宽 = 舞台宽 × 208/192，居中） */
  private toFrame(x: number, y: number): [number, number] { return [50 + (x - 50) / 1.0833, y]; }
  private setArm(els: HTMLDivElement[], idx: number, piv: [number, number], target: [number, number] | null) {
    for (const el of els) this.setArm1(el, idx, piv, target);
  }
  private setArm1(el: HTMLDivElement, idx: number, piv: [number, number], target: [number, number] | null) {
    el.style.backgroundPosition = `${(idx / 5) * 100}% 0`;
    el.style.transformOrigin = `${piv[0]}% ${piv[1]}%`;
    if (!target) { el.style.transform = ''; return; }
    const tip = this.limb.arms!.tips[idx];
    const a0 = Math.atan2(tip[1] - piv[1], tip[0] - piv[0]), a1 = Math.atan2(target[1] - piv[1], target[0] - piv[0]);
    const sc = Math.max(0.75, Math.min(1.35, Math.hypot(target[0] - piv[0], target[1] - piv[1]) / Math.hypot(tip[0] - piv[0], tip[1] - piv[1])));
    el.style.transform = `rotate(${(((a1 - a0) * 180) / Math.PI).toFixed(2)}deg) scale(${sc.toFixed(3)})`;
  }
  private drawArms(now: number, mx: number, my: number) {
    const A = this.limb.arms!;
    const hl = this.hitL && this.hitL.until > now ? this.hitL : null;
    const hr = this.hitR && this.hitR.until > now ? this.hitR : null;
    const mousing = now - this.mouseAt < 1500;
    if (hl && hr && hl.until === hr.until && Math.abs(hr.x - hl.x - 12) < 0.5) {
      // 空格：两只手原地往下一按，不往中间拐（拐过去手会藏到身子后面）
      this.setArm(this.armL, 0, A.pivL, null); this.setArm(this.armR, 2, A.pivR, null);
      for (const el of [...this.armL, ...this.armR]) el.style.transform = 'translateY(1.6%)';
      return;
    }
    if (hl) this.setArm(this.armL, 1, A.pivL, this.toFrame(hl.x, hl.y));
    else if (mousing) this.setArm(this.armL, now - this.clickAt < 200 ? 5 : 4, A.pivL, this.toFrame(mx, my));
    else this.setArm(this.armL, 0, A.pivL, null);
    if (hr) this.setArm(this.armR, 3, A.pivR, this.toFrame(hr.x, hr.y));
    else this.setArm(this.armR, 2, A.pivR, null);
    if (mousing && !hl) setTimeout(() => this.draw(), 1520);
  }
  private artEl: HTMLDivElement | null = null;
  private artTimer = 0;
  /** 画好的帧：找手离按下的键最近的那一帧 */
  private drawArt(now: number) {
    const A = this.limb.art!;
    const hl = this.hitL && this.hitL.until > now ? this.hitL : null;
    const hr = this.hitR && this.hitR.until > now ? this.hitR : null;
    const hit = hl && hr ? (hl.until >= hr.until ? hl : hr) : hl || hr;
    const nT = A.hands.length;
    let idx = nT;
    if (hit) {
      // 帧是正方形、贴着舞台底边放：舞台 y% = 7.7 + 0.923 × 帧 y%
      const fx = hit.x, fy = (hit.y - 7.7) / 0.923, mid = KB.x + KB.w / 2;
      const want = hit === hl ? -1 : 1;
      let best = 1e9;
      A.hands.forEach(([x, y], i) => {
        const side = x < mid ? -1 : 1;
        const d = Math.hypot(x - fx, (y - fy) * 1.6) + (side === want ? 0 : 40);
        if (d < best) { best = d; idx = i; }
      });
    } else if (now - this.mouseAt < 1500) idx = now - this.clickAt < 200 ? nT + 3 : nT + 2;
    else if (now % 4200 < 170) idx = nT + 1;
    if (this.artEl) this.artEl.style.backgroundPosition = `${(idx / (nT + 3)) * 100}% 0`;
  }

  private draw() {
    const now = performance.now();
    const L = this.limb;
    if (L.art) { this.drawArt(now); return; }
    const restY = KB.y + 1.5;
    const mx = MC[0] + this.mo[0], my = MC[1] + this.mo[1];
    const clicking = now - this.clickAt < 160;
    this.mouseG.innerHTML = `<g transform="translate(${mx.toFixed(2)} ${(my + (clicking ? 0.4 : 0)).toFixed(2)})"><ellipse cx="0" cy="0" rx="4.8" ry="6.6" fill="#f4f1ea" stroke="#2e2a33" stroke-width="0.6"/><path d="M-4.7 1 L4.7 1 M0 1 L0 6.5" stroke="#b9b1a3" stroke-width="0.45"/>${clicking ? '<path d="M0 6.6 A4.8 6.6 0 0 1 -4.7 1 L0 1 Z" fill="#ffd36b"/>' : ''}<rect x="-0.6" y="2.4" width="1.2" height="2.4" rx="0.6" fill="#8a8296"/></g>`;
    if (L.rig) { this.drawRig(now); return; }
    if (L.px) { this.drawPx(now, mx, my); return; }
    if (L.arms) { this.drawArms(now, mx, my); return; }
    const mousing = now - this.mouseAt < 1500;
    // 爪子握在鼠标靠角色那头（上半），按键朝外露出来
    const onMouse: [number, number] = [mx, my - 3.6];
    let html = '';
    let handsHtml = '';
    const fill = L.tex ? 'url(#kbfur)' : L.fur;
    const defs = L.tex ? `<defs><pattern id="kbfur" patternUnits="userSpaceOnUse" width="9" height="9"><image href="${L.tex}" width="9" height="9" preserveAspectRatio="none"/></pattern></defs>` : '';
    /** 一条从肩膀里长出来的手臂：根部藏在身体里、不描边，越往外越细，外侧描边 */
    const arm = (from: [number, number], to: [number, number], side: -1 | 1) => {
      const [w0, w1] = L.w || [8, 5.6];
      // 根部往身体里多埋一截，接缝就藏在毛色里
      const root: [number, number] = [from[0] - side * 2, from[1] - 2];
      // 肘部往外鼓一点，像真的手臂
      const ctl: [number, number] = L.human ? [(root[0] + to[0]) / 2, (root[1] + to[1]) / 2] : [(root[0] + to[0]) / 2 + side * 2.5, Math.min(root[1], to[1]) + 1];
      const N = 14;
      const P: [number, number][] = [], A: [number, number][] = [], B: [number, number][] = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N, u = 1 - t;
        P.push([u * u * root[0] + 2 * u * t * ctl[0] + t * t * to[0], u * u * root[1] + 2 * u * t * ctl[1] + t * t * to[1]]);
      }
      for (let i = 0; i <= N; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(N, i + 1)];
        let nx = -(b[1] - a[1]), ny = b[0] - a[0];
        const l = Math.hypot(nx, ny) || 1;
        nx /= l; ny /= l;
        const w = (w0 + (w1 - w0) * (i / N)) / 2;
        A.push([P[i][0] + nx * w, P[i][1] + ny * w]);
        B.push([P[i][0] - nx * w, P[i][1] - ny * w]);
      }
      const f = (q: [number, number]) => `${q[0].toFixed(2)} ${q[1].toFixed(2)}`;
      const body = `M${A.map(f).join(' L')} L${B.slice().reverse().map(f).join(' L')} Z`;
      const from0 = 0; // 根部在身体后面，整条描边也看不到接缝
      const edge = (E: [number, number][]) => `M${E.slice(from0).map(f).join(' L')}`;
      let stripes = '';
      if (L.stripe) for (let i = 5; i < N; i += 2) stripes += `<path d="M${f(A[i])} L${f(B[i + 1] || B[i])}" stroke="${L.stripe}" stroke-width="0.55" stroke-linecap="round"/>`;
      return `${L.tex ? `<path d="${body}" fill="${L.fur}"/>` : ''}<path d="${body}" fill="${fill}"/>${stripes}<path d="${edge(A)}" stroke="${L.line}" stroke-width="0.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="${edge(B)}" stroke="${L.line}" stroke-width="0.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    };
    /** 爪子：圆圆的一团，下面三颗小肉垫 */
    const paw = (p: [number, number]) => {
      const [, w1] = L.w || [8, 5.6];
      const rx = w1 * (L.human ? 0.6 : 0.62), ry = w1 * (L.human ? 0.56 : 0.5);
      let h = `<ellipse cx="${p[0]}" cy="${p[1]}" rx="${rx}" ry="${ry}" fill="${L.hand || fill}" stroke="${L.line}" stroke-width="0.7"/>`;
      if (L.hand) return h;
      for (const dx of [-0.42, 0, 0.42]) h += `<ellipse cx="${(p[0] + dx * rx).toFixed(2)}" cy="${(p[1] + ry * 0.45).toFixed(2)}" rx="${(rx * 0.2).toFixed(2)}" ry="${(ry * 0.22).toFixed(2)}" fill="${L.pad}"/>`;
      return h;
    };
    if (L.kind === 'tail') {
      const h = this.hitR && this.hitR.until > now ? this.hitR : null;
      const tip: [number, number] = h ? [h.x, h.y] : mousing ? onMouse : L.flip ? [KB.x + 8, restY + 2] : [KB.x + KB.w - 8, restY + 2];
      const root: [number, number] = [L.right[0] + this.shift, L.right[1]];
      const mid: [number, number] = [(root[0] + tip[0]) / 2 + (L.flip ? -6 : 6), Math.min(root[1], tip[1]) - 10];
      if (mousing && !h) setTimeout(() => this.draw(), 1520);
      // 尾巴越往尖越细，尾巴尖是尖的（不画圆头）
      const N = 16, W0 = 2.6;
      const pt = (t: number) => [(1 - t) * (1 - t) * root[0] + 2 * (1 - t) * t * mid[0] + t * t * tip[0], (1 - t) * (1 - t) * root[1] + 2 * (1 - t) * t * mid[1] + t * t * tip[1]];
      const A: string[] = [], B: string[] = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N, [x, y] = pt(t);
        const dx = 2 * (1 - t) * (mid[0] - root[0]) + 2 * t * (tip[0] - mid[0]), dy = 2 * (1 - t) * (mid[1] - root[1]) + 2 * t * (tip[1] - mid[1]);
        const l = Math.hypot(dx, dy) || 1, w = W0 * Math.pow(1 - t, 0.8);
        A.push(`${(x - (dy / l) * w).toFixed(2)} ${(y + (dx / l) * w).toFixed(2)}`);
        B.unshift(`${(x + (dy / l) * w).toFixed(2)} ${(y - (dx / l) * w).toFixed(2)}`);
      }
      html += `<path d="M${A.join(' L')} L${B.join(' L')} Z" fill="${L.fur}"/><path d="M${A.join(' L')} L${B.join(' L')} Z" fill="${fill}" stroke="${L.line}" stroke-width="0.6" stroke-linejoin="round"/>`;
    } else {
      const hl = this.hitL && this.hitL.until > now ? this.hitL : null;
      const hr = this.hitR && this.hitR.until > now ? this.hitR : null;
      const mr = this.lefty;
      const sl: [number, number] = [L.left[0] + this.shift, L.left[1]], sr: [number, number] = [L.right[0] + this.shift, L.right[1]];
      // 刚敲过键：没在按的那只爪子悬在键盘上方、往身子缩一点，像准备下一下
      const lift = !L.human && now - this.typeAt < 900;
      const hover = (s0: [number, number], dx: number): [number, number] => (lift ? [s0[0] + dx * 0.6, restY - 6.5] : [s0[0] + dx, restY]);
      const lt: [number, number] = hl ? [hl.x, hl.y - 1] : mousing && !mr ? onMouse : hover(sl, 3);
      const rt: [number, number] = hr ? [hr.x, hr.y - 1] : mousing && mr ? onMouse : hover(sr, -3);
      if (lift) setTimeout(() => this.draw(), 920 - (now - this.typeAt));
      html += arm(sl, lt, -1) + arm(sr, rt, 1);
      handsHtml = paw(lt) + paw(rt);
      if (mousing && !(mr ? hr : hl)) setTimeout(() => this.draw(), 1520);
    }
    this.arms.innerHTML = defs + html;
    this.hands.innerHTML = defs.replace('kbfur', 'kbfur2') + handsHtml.split('url(#kbfur)').join('url(#kbfur2)');
  }
}

/** 每个角色的手臂颜色和肩膀位置（视图框坐标，按角色图大概量的） */
export function limbFor(id: string, color: string): Limb {
  const paws = (fur: string, line: string, pad: string, sy = 62, sx = 12): Limb => ({ kind: 'paws', fur, line, pad, left: [50 - sx, sy], right: [50 + sx, sy] });
  switch (id) {
    case 'rcat':
      return { ...paws('#685788', '#2f2740', '#c9b3e6', 62, 14.5), left: [33, 66], right: [51, 66], shiftAdj: 5, tex: `${import.meta.env.BASE_URL}chars/rcat_fur.webp`, w: [12.5, 8.6] };
    case 'bcat':
      // 桃桃卡通版（2026-12-01）：照番茄钟画风、按蓝猫整帧排版生成（codexgen/taotoon/art_taot.py）；旧即梦写实帧留给「桃桃·真猫」（taotoon/bcat_art_jm.webp）
      return { ...paws('#8e93a0', '#3a3d46', '#e8b4a8', 62, 14.5), human: true, art: { url: `${import.meta.env.BASE_URL}chars/bcat_art.webp`, hands: [[40.0, 79.0], [79.0, 78.0], [46.0, 79.0], [67.0, 79.0]] } };
    case 'mcat':
      // 咪酱卡通版（2026-12-01）：照桃桃卡通版排版生成整帧（codexgen/mjtoon/genkb.sh → fixfeet.py 去后脚 → art_mjt.py），4 帧打字 + 待机/眨眼/握鼠标/点击
      // 2026-12-02：第 1 帧（按最右边几个键）爪子悬在键盘右上方 → 换成以第 3 帧为底生图、左前爪落在右端键上的帧（codexgen/catfix/kbframe.py）
      return { ...paws('#f3ede2', '#8a5a2a', '#e8b4a8', 62, 14.5), human: true, art: { url: `${import.meta.env.BASE_URL}chars/mcat_art.webp`, hands: [[48.9, 82.1], [75.0, 83.0], [46.0, 82.1], [67.7, 82.2]] } };
    case 'bcr':
      // 桃桃·真猫（2026-12-02）：沿用桃桃改卡通前的即梦写实整帧（codexgen/taotoon/bcat_art_jm.webp，codexgen/bcat_jm/art.py 对齐），按下哪个键挑爪子最近的那帧
      // 2026-12-02：第 5、7、9、10、18 帧爪子抬在胸前/伸到半空没落键、第 0 帧两爪搭在键盘沿上没按键（按回车时选中第 9 帧两爪抬在胸前），坐标设成 -99 不再被选；补第 32 帧（以第 6 帧为底生图改成右前爪按在左端橙色回车键上，codexgen/catfix/kbframe.py）
      return { ...paws('#737b8a', '#2c3038', '#4a4f5a', 62, 14.5), human: true, art: { url: `${import.meta.env.BASE_URL}chars/bcr_art.webp`, hands: [[-99, -99], [37.6, 77.8], [44.3, 80.0], [67.6, 77.8], [47.5, 80.1], [-99, -99], [43.8, 80.2], [-99, -99], [47.4, 80.7], [-99, -99], [-99, -99], [43.8, 78.1], [66.1, 78.5], [44.6, 79.3], [46.4, 79.6], [64.4, 78.5], [45.7, 79.8], [48.5, 80.0], [-99, -99], [46.8, 78.8], [65.8, 78.8], [45.3, 77.7], [65.5, 78.5], [58.2, 79.4], [57.3, 79.3], [47.2, 79.6], [56.4, 79.7], [62.6, 79.0], [62.5, 79.0], [64.0, 78.5], [55.0, 79.5], [44.9, 79.4], [31.0, 83.5]] } };
    case 'xh':
      // 小黑新版（2026-12-15 官方 Q 版大圆头）：照咪酱卡通版键盘排版、鼠标换成灰毛线球生成整帧（codexgen/xhB/xhB_kb.png → key.py 品红抠图 → art_xhB.py；大头放不下，键盘缩到帧宽 53.6%、中线不变），4 帧打字 + 待机/眨眼/爪搭毛线球/按毛线球
      return { ...paws('#2a2a2c', '#0e0e10', '#3a3a3e', 62, 14.5), human: true, art: { url: `${import.meta.env.BASE_URL}chars/xh_art.webp`, hands: [[49.0, 87.2], [72.9, 89.1], [47.1, 87.2], [67.2, 86.7]] } };
    case 'mjr':
      // 咪酱·真猫（2026-12-01）：照蓝猫整帧排版生成（codexgen/mcatgen/kb/art_mjr.py），4 帧打字 + 待机/眨眼/握鼠标/点击
      return { ...paws('#f3ede2', '#8a5a2a', '#e8b4a8', 62, 14.5), human: true, art: { url: `${import.meta.env.BASE_URL}chars/mjr_art.webp`, hands: [[33.0, 79.0], [72.0, 78.0], [44.0, 79.0], [62.0, 79.0]] } };
    case 'mgg':
      // 蜜果羹：奶白短腿、浅棕肉垫（2026-11-29，照 Clack-Clack：敲完爪子悬着、用鼠标身子往那边倾）
      // 正脸半身（她 2026-11-29：手打键盘改正脸对镜头），前腿从毛领下面伸出来
      return { ...paws('#f4d7b3', '#6b3418', '#d9967a', 62, 14.5), left: [41, 64], right: [61, 64], clip: 26.5, front: true, w: [9, 7.2] };
    case 'nmt':
      // 糯米团（2026-12-01）：正脸糯米糕壳 + 壳口探出头的小黑猫（nmt_kb_sheet），黑色短前爪从壳口伸出来敲键（同蜜果羹）
      return { ...paws('#2b2626', '#0f0d0d', '#e9a0ad', 62, 14.5), left: [43, 72], right: [57, 72], clip: 26.5, front: true, w: [8.5, 7] }; // 壳身往下放、壳里自带的爪子和尾巴藏在键盘后，代码爪从小猫下巴底下伸出（她 2026-12-01：手和身体断层、多出爪子）
    case 'mydei':
      return { ...paws('#f3d3bf', '#7a2a22', '#f7e3d6', 62, 13), human: true, fur: '#e9d2a6', line: '#5a3a22', hand: '#b4874f', stripe: '#a0743f', left: [38, 63], right: [62, 63], w: [6, 5.6] };
    case 'dh':
      // 丹恒：赛博牛马式分区动画（她 2026-11-28）：从现有桌前图拆出身体、键盘、左右手抬/按、握鼠标、闭眼、嘴型
      return { ...paws('#f1d8c6', '#24434d', '#f7e6da', 62, 12), human: true, left: [38, 63], right: [62, 63], w: [6, 5.4], rig: { dir: `${import.meta.env.BASE_URL}chars/dhrig`, w: 295, h: 420 } };
    case 'ratio':
      // 真理医生：正脸半身（ratio_kb_sheet，图里自己的手藏在键盘后面）+ 代码画的两只手（她 2026-11-30：之前手臂重复）
      return { ...paws('#26243a', '#14131f', '#f7e6da', 62, 12), human: true, hand: '#f1d8c6', stripe: '#c9a24a', left: [40, 66], right: [60, 66], w: [6, 5.2], clip: 26 }; // 2026-12-16 手臂修法：不再 front，肩点抬进躯干（手臂根藏在身体后面、从身体侧边伸出），黑袖金条纹、肤色手（原来 y=73+front 根部露在键盘上沿像断开）
    case 'phn':
      // 白厄（2026-12-15）：照真理医生——正脸半身 phn_kb_sheet（手背在身后、下沿藏到键盘后）+ 代码画的两只手，白色铠甲袖、肤色手（codexgen/artA/kb2.py）
      return { ...paws('#f2eee6', '#4a4560', '#f7e6da', 62, 12), human: true, hand: '#f6dccb', left: [42, 66], right: [58, 66], w: [6, 5.2], clip: 26 };
    case 'wx':
      // 无限（2026-12-15）：同上，灰蓝宽袖、肤色手；身子比白厄宽，肩点往外放
      return { ...paws('#6f8f9c', '#2c4250', '#f7e6da', 62, 12), human: true, hand: '#f6e0cf', left: [38, 66], right: [62, 66], w: [6.4, 5.6], clip: 26 };
    case 'lele':
    case 'lelepx':
      // 绿色西装袖子 + 肤色小手；身体切到胸口，图里自己的两只手藏在键盘后面
      // 肩点放进身体里面（按录像量的身体宽度），手臂根部藏在身后
      // 照万敌的做法：半身像放大、下沿压住键盘上沿，肩点在身体下沿中间（手臂藏在身后，只露手），按 <id>_kb.json（build.py <id> 0.80 1.18|1.25 under）
      if (id === 'lelepx') {
        // 乐乐像素版：同 Q 版的赛博牛马分层手臂（她 2026-11-28；代码像素手臂她看了说放弃，回到这版）
        const base = { ...paws('#5c8f3b', '#24461a', '#f7e6da', 62, 12), human: true } as Limb;
        // 2026-12-02 修手臂和身体断开：帧里的外套碎块删掉，每帧从手腕补一截像素袖子通到肩点；肩点挪进身体里面（外套在 y64–74 横向 32.5–68.1 帧 %），
        // 右手待机帧往里挪 8% 和左手对称（原来露在身体外面像飘着）。离线合成自检脚本 work/lele-pet-upd-prev/{fixarms,sim,check}.py
        // 2026-12-02 晚：身体一刀平切的切口露在键盘上（鼠标时身体倾斜更明显）→ 不再切（clip 0），键盘盖住身体下沿，手臂分前后两份（见 build 的 kb-split）。
        // 离线对比 work/codexgen/pxcheck（sim2.py / compare.py / run_final.sh）
        return { ...base, clip: 0, arms: { url: `${import.meta.env.BASE_URL}chars/lelepx_arms.webp`, pivL: [41, 64], pivR: [59.6, 64], tips: [[34.6, 78.1], [41.5, 83.3], [65.4, 78.4], [68.2, 84.9], [15.2, 88.8], [18.2, 88.0]] } };
      }
      if (id === 'lele') {
        // 乐乐 Q 版：照赛博牛马的分层（身体 + 画好的整条手臂），手臂绕肩点转到真实按的键上（她 2026-11-28）
        const base = { ...paws('#789962', '#4f6b3f', '#f7e6da', 62, 12), human: true } as Limb;
        // 2026-12-02 晚：同像素版，身体不切、藏在键盘后面；手臂帧里外套碎块的平底（会掉到键盘上变绿条）擦掉（codexgen/pxcheck/fix_lele_arms.py）
        return { ...base, clip: 0, arms: { url: `${import.meta.env.BASE_URL}chars/lele_arms.webp`, pivL: [40, 62], pivR: [68, 62], tips: [[35, 84.1], [41.1, 84.1], [76.9, 84.9], [64.6, 84.1], [15.6, 85.7], [18.1, 85.2]] } };
      }
      return { ...paws(id === 'lelepx' ? '#5c8f3b' : '#789962', id === 'lelepx' ? '#24461a' : '#4f6b3f', '#f7e6da', 62, 12), tex: `${import.meta.env.BASE_URL}chars/${id}_fur.webp`, human: true, hand: '#f6d6c2', left: id === 'lelepx' ? [37.4, 70.7] : [42.8, 70.2], right: id === 'lelepx' ? [57.4, 70.7] : [58.8, 70.2], w: [6, 5.4], clip: 26 }; // 身体在键盘上沿处切掉，不压到键盘上（她 2026-11-28）
    case 'snake':
      // 身体切到键盘上沿，图里自己的尾巴藏起来，只剩代码画的这一条
      // 尾巴根在脖子正后面（藏在身体后），用身体上截的鳞片纹理上色
      // 键盘坐姿半身像里尾巴藏在身后；代码尾巴从身体正后方伸出来
      return { kind: 'tail', fur: '#8cbb6a', line: '#5d8f45', pad: '#e9f7dc', left: [60, 70], right: [47, 68], clip: 0, tex: `${import.meta.env.BASE_URL}chars/snake_fur.webp` };
    default:
      return paws('#f6dccb', color, '#fbe9df', 62, 12);
  }
}
