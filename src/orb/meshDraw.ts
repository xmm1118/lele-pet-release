/**
 * 网格光球（2026-12-12，仿她给的「酷炫 AI 对话界面」参考视频）。全部 Canvas 2D 代码画，不用图片/视频素材。
 *  - 深色细线的低多边形线框球：两层壳 + 一团虚化的内核，点位按方向噪声往外/往里推，边缘参差不齐，缓慢自转
 *  - 发光火花沿棱线流动（走到头会拐到相邻的棱上接着走），走过的棱会热一下发光；偶尔一个结点炸开成亮斑（星芒）
 *  - 球里有景深虚化的发光颗粒（余烬）
 *  - 外面两圈很细的同心圆环，其中一圈是随声音起伏的波浪线
 *  - 背景灰色渐变只画在球后面的圆形区域里（设置里可关；关了线条改浅灰，深浅桌面都看得到）
 * 四态：
 *  idle   待机：慢转 + 零星火花
 *  listen 听：火花随麦克风音量变多变亮，波浪环跟着起伏
 *  think  想：网格往里收拢、变规整，转得更快
 *  speak  说：随回答音量脉动，音量冲高时火花爆发
 * 帧率：外面按 fpsCap 控制；lite（省电）时粒子减半、帧率 30。画一帧太慢会自己切到 lite。
 */
import type { OrbState } from './orbDraw';

export type MeshTheme = 'orange' | 'blue';

interface Theme { core: string; mid: string; out: string; rgb: [number, number, number]; deep: [number, number, number] }
const THEMES: Record<MeshTheme, Theme> = {
  orange: { core: '#fff6df', mid: '#ffb24a', out: '#ff5a12', rgb: [255, 170, 70], deep: [255, 92, 24] },
  blue: { core: '#effdff', mid: '#5fe3ff', out: '#1f7bff', rgb: [96, 220, 255], deep: [34, 126, 255] },
};

interface Params { rot: number; gather: number; jag: number; spawn: number; bright: number; scale: number }
const TARGET: Record<OrbState, Params> = {
  idle: { rot: 0.045, gather: 0, jag: 1, spawn: 1.6, bright: 0.8, scale: 1 },
  listen: { rot: 0.06, gather: 0, jag: 1.05, spawn: 3, bright: 0.95, scale: 1.02 },
  think: { rot: 0.24, gather: 1, jag: 0.35, spawn: 4, bright: 0.9, scale: 0.9 },
  speak: { rot: 0.07, gather: 0.1, jag: 1, spawn: 5, bright: 1, scale: 1 },
};

/** 固定种子的随机数：每次打开网格长得一样 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

interface Node { d: [number, number, number]; rl: number; j: number; layer: 0 | 1 | 2 }
interface Spark { e: number; fwd: boolean; t: number; sp: number; hops: number; b: number }
interface Burst { n: number; age: number; dur: number; s: number; rays: number; ph: number }
interface Ember { p: [number, number, number]; v: [number, number, number]; s: number; tw: number }

function sprite(stops: Array<[number, string]>, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}

export class MeshOrbRenderer {
  state: OrbState = 'idle';
  level = 0;
  /** 兼容原光球的接口（网格光球用主题色，不看这个） */
  color = '';
  theme: MeshTheme = 'orange';
  bg = true;
  lite = false;
  /** 画一帧太慢时自己打开的省电 */
  autoLite = false;
  get fpsCap() { return this.lite || this.autoLite ? 30 : 45; }

  private p: Params = { ...TARGET.idle };
  private lv = 0;
  private ang = 0;
  private last = 0;
  private nodes: Node[] = [];
  private edges: Array<[number, number]> = [];
  private edgesOf: number[][] = [];
  private heat: Float32Array;
  private sparks: Spark[] = [];
  private bursts: Burst[] = [];
  private embers: Ember[] = [];
  private spawnAcc = 0;
  private nextBurst = 2;
  private lastPeak = 0;
  private prevLv = 0;
  private waves: Array<[number, number, number, number]> = [];
  private sprites: Record<string, HTMLCanvasElement> = {};
  private spriteTheme = '';
  private cost = 0;
  private slowFor = 0;
  private proj: Float32Array;
  private r = rng(20261212);

  constructor(private cv: HTMLCanvasElement) {
    const R = this.r;
    // 两层壳 + 内核：斐波那契球面取点再加抖动
    const add = (n: number, rl: number, layer: 0 | 1 | 2, jit: number) => {
      const off = R() * 10;
      for (let i = 0; i < n; i++) {
        const y = 1 - ((i + 0.5) / n) * 2;
        const rr = Math.sqrt(1 - y * y);
        const th = (i + off) * 2.399963 + (R() - 0.5) * jit;
        const yy = y + (R() - 0.5) * jit * 0.3;
        const v: [number, number, number] = [Math.cos(th) * rr, yy, Math.sin(th) * rr];
        const L = Math.hypot(...v) || 1;
        this.nodes.push({ d: [v[0] / L, v[1] / L, v[2] / L], rl, j: R() * 2 - 1, layer });
      }
    };
    add(360, 1, 0, 0.9);
    add(180, 0.86, 1, 1.2);
    add(60, 0.42, 2, 1.6);
    // 每个点连最近的 3~4 个（同层为主，内外两层之间也会搭几根，形成厚厚的壳）
    const N = this.nodes.length;
    const key = new Set<string>();
    for (let i = 0; i < N; i++) {
      const a = this.nodes[i];
      const ds: Array<[number, number]> = [];
      for (let j = 0; j < N; j++) {
        if (j === i) continue;
        const b = this.nodes[j];
        if ((a.layer === 2) !== (b.layer === 2)) continue;
        const dx = a.d[0] * a.rl - b.d[0] * b.rl, dy = a.d[1] * a.rl - b.d[1] * b.rl, dz = a.d[2] * a.rl - b.d[2] * b.rl;
        ds.push([dx * dx + dy * dy + dz * dz, j]);
      }
      ds.sort((x, y) => x[0] - y[0]);
      const k = a.layer === 2 ? 3 : 3 + (i % 3 === 0 ? 1 : 0);
      for (let m = 0; m < k; m++) {
        const j = ds[m][1];
        const kk = i < j ? `${i}_${j}` : `${j}_${i}`;
        if (key.has(kk)) continue;
        key.add(kk);
        this.edges.push([i, j]);
      }
    }
    this.edgesOf = Array.from({ length: N }, () => []);
    this.edges.forEach(([a, b], ei) => { this.edgesOf[a].push(ei); this.edgesOf[b].push(ei); });
    this.heat = new Float32Array(this.edges.length);
    this.proj = new Float32Array(N * 3);
    // 方向噪声用的几个波
    for (let i = 0; i < 5; i++) {
      const v = [R() * 2 - 1, R() * 2 - 1, R() * 2 - 1];
      const L = Math.hypot(...v) || 1;
      const f = 1.8 + R() * 2.2;
      this.waves.push([(v[0] / L) * f, (v[1] / L) * f, (v[2] / L) * f, R() * 6.28]);
    }
    for (let i = 0; i < 90; i++) this.embers.push(this.newEmber());
  }

  private newEmber(): Ember {
    const R = this.r;
    const u = R() * 2 - 1, th = R() * 6.28, rad = Math.cbrt(R()) * 0.72;
    const s = Math.sqrt(1 - u * u);
    return { p: [Math.cos(th) * s * rad, u * rad, Math.sin(th) * s * rad], v: [(R() - 0.5) * 0.04, 0.02 + R() * 0.05, (R() - 0.5) * 0.04], s: 0.4 + R() * 1, tw: R() * 6.28 };
  }

  private ensureSprites() {
    if (this.spriteTheme === this.theme) return;
    const T = THEMES[this.theme];
    const [r, g, b] = T.rgb, [dr, dg, db] = T.deep;
    this.sprites = {
      glow: sprite([[0, 'rgba(255,255,255,1)'], [0.12, T.core], [0.35, `rgba(${r},${g},${b},0.55)`], [0.7, `rgba(${dr},${dg},${db},0.12)`], [1, `rgba(${dr},${dg},${db},0)`]]),
      bokeh: sprite([[0, `rgba(${dr},${dg},${db},0.45)`], [0.6, `rgba(${r},${g},${b},0.4)`], [0.85, `rgba(${r},${g},${b},0.55)`], [1, `rgba(${r},${g},${b},0)`]]),
      ember: sprite([[0, T.core], [0.25, `rgba(${r},${g},${b},0.95)`], [0.55, `rgba(${dr},${dg},${db},0.5)`], [1, `rgba(${dr},${dg},${db},0)`]], 32),
      flare: sprite([[0, 'rgba(255,255,255,0.95)'], [0.08, T.core], [0.25, `rgba(${r},${g},${b},0.45)`], [0.6, `rgba(${dr},${dg},${db},0.12)`], [1, `rgba(${dr},${dg},${db},0)`]], 128),
    };
    this.spriteTheme = this.theme;
  }

  private noise(d: [number, number, number], t: number) {
    let s = 0;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      s += Math.sin(d[0] * w[0] + d[1] * w[1] + d[2] * w[2] + w[3] + t * (0.25 + i * 0.07));
    }
    return s / this.waves.length;
  }

  private spawnSpark(b = 1, e?: number) {
    const cap = this.lite || this.autoLite ? 45 : 100;
    if (this.sparks.length >= cap) return;
    const ei = e ?? Math.floor(this.r() * this.edges.length);
    this.sparks.push({ e: ei, fwd: this.r() < 0.5, t: 0, sp: 1.1 + this.r() * 1.8, hops: 2 + Math.floor(this.r() * 5), b });
  }

  private burst(n?: number, big = 1) {
    const node = n ?? (() => { for (let i = 0; i < 12; i++) { const k = Math.floor(this.r() * this.nodes.length); if (this.nodes[k].layer !== 2 && this.proj[k * 3 + 2] > -0.2) return k; } return 0; })();
    this.bursts.push({ n: node, age: 0, dur: 0.55 + this.r() * 0.45, s: (0.6 + this.r() * 0.6) * big, rays: 5 + Math.floor(this.r() * 4), ph: this.r() * 6.28 });
    for (const ei of this.edgesOf[node]) {
      this.heat[ei] = 1;
      const [a] = this.edges[ei];
      this.sparks.push({ e: ei, fwd: a === node, t: 0, sp: 1.8 + this.r() * 1.5, hops: 1 + Math.floor(this.r() * 3), b: 1.2 });
    }
  }

  draw(t: number) {
    const t0 = performance.now();
    const cv = this.cv;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(cv.clientWidth * dpr)), H = Math.max(1, Math.round(cv.clientHeight * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0.016;
    this.last = t;
    const g = cv.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, W, H);
    this.ensureSprites();
    const T = THEMES[this.theme];
    const [cr, cg, cb] = T.rgb;
    const sec = t / 1000;

    const tg = TARGET[this.state];
    const k = 1 - Math.exp(-dt * 3);
    (Object.keys(tg) as (keyof Params)[]).forEach((n) => { this.p[n] += (tg[n] - this.p[n]) * k; });
    const want = this.state === 'listen' || this.state === 'speak' ? Math.max(0, Math.min(1, this.level)) : 0;
    this.lv += (want - this.lv) * (1 - Math.exp(-dt * (want > this.lv ? 16 : 6)));
    const P = this.p, lv = this.lv;
    this.ang += dt * P.rot * Math.PI * 2;

    // 缩放：待机 7 秒一次很轻的呼吸；说随音量脉动；听随音量微微鼓起
    let scale = P.scale * (1 + 0.018 * Math.sin((sec / 7) * Math.PI * 2));
    if (this.state === 'speak') scale *= 1 + lv * 0.1;
    if (this.state === 'listen') scale *= 1 + lv * 0.05;
    const cx = W / 2, cy = H / 2;
    const Rpx = Math.min(W, H) * 0.31 * scale;
    const Rbase = Math.min(W, H) * 0.31;

    // ① 背景：只在球后面的圆里，灰色渐变，边缘淡出
    if (this.bg) {
      const bgR = Rbase * 1.5;
      const gr = g.createRadialGradient(cx - Rbase * 0.2, cy - Rbase * 0.35, Rbase * 0.1, cx, cy, bgR);
      gr.addColorStop(0, 'rgba(214,214,214,0.96)');
      gr.addColorStop(0.55, 'rgba(160,160,162,0.94)');
      gr.addColorStop(0.86, 'rgba(112,112,116,0.9)');
      gr.addColorStop(1, 'rgba(96,96,100,0)');
      g.fillStyle = gr;
      g.beginPath(); g.arc(cx, cy, bgR, 0, Math.PI * 2); g.fill();
    }
    const ink = this.bg ? [30, 26, 24] : [168, 172, 182];

    // ② 外圈两道细同心圆（在球后面）
    g.lineWidth = Math.max(1, dpr * 0.8);
    g.strokeStyle = this.bg ? 'rgba(60,60,64,0.28)' : 'rgba(210,214,224,0.3)';
    g.beginPath(); g.arc(cx, cy, Rbase * 1.36, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = this.bg ? 'rgba(60,60,64,0.16)' : 'rgba(210,214,224,0.18)';
    g.beginPath(); g.arc(cx, cy, Rbase * 1.44, 0.3, Math.PI * 1.7); g.stroke();

    // ③ 点位：方向噪声推出参差不齐的边缘；想的时候收拢、变规整
    const jag = 0.16 * P.jag * (1 + (this.state === 'listen' ? lv * 0.4 : 0));
    const gatherK = 1 - 0.16 * P.gather;
    const ca = Math.cos(this.ang), sa = Math.sin(this.ang);
    const tilt = 0.38 + 0.08 * Math.sin(sec * 0.21);
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const D = 3.4;
    const N = this.nodes.length;
    const pr = this.proj;
    for (let i = 0; i < N; i++) {
      const n = this.nodes[i];
      const nz = this.noise(n.d, sec);
      let r = n.rl * (n.layer === 2 ? 1 + 0.25 * nz : 1 + jag * nz + 0.05 * P.jag * n.j);
      r *= n.layer === 2 ? 1 - 0.3 * P.gather : gatherK;
      let x = n.d[0] * r, y = n.d[1] * r, z = n.d[2] * r;
      const x1 = x * ca + z * sa; z = -x * sa + z * ca; x = x1;
      const y1 = y * ct - z * st; z = y * st + z * ct; y = y1;
      const ps = D / (D - z);
      pr[i * 3] = cx + x * Rpx * ps; pr[i * 3 + 1] = cy + y * Rpx * ps; pr[i * 3 + 2] = z;
    }

    // ④ 远处的余烬（在网格后面）
    const emb = this.lite || this.autoLite ? 45 : this.embers.length;
    const drawEmber = (front: boolean) => {
      // 灰底上用叠加会洗成白色，改普通叠放才保住橙/蓝的颜色
      g.globalCompositeOperation = this.bg ? 'source-over' : 'lighter';
      for (let i = 0; i < emb; i++) {
        const e = this.embers[i];
        let x = e.p[0], y = e.p[1], z = e.p[2];
        const x1 = x * ca + z * sa; z = -x * sa + z * ca; x = x1;
        const y1 = y * ct - z * st; z = y * st + z * ct; y = y1;
        if (front !== z > 0.05) continue;
        const ps = D / (D - z);
        const defocus = Math.abs(z - 0.05);
        const size = Rpx * (0.02 + defocus * 0.07) * e.s * (1 + lv * 0.4);
        const a = (0.45 + 0.4 * (0.5 + 0.5 * Math.sin(sec * 2 + e.tw))) * (1 - defocus * 0.5) * P.bright * (0.75 + lv * 0.7);
        g.globalAlpha = Math.max(0, Math.min(1, a));
        g.drawImage(defocus > 0.25 ? this.sprites.bokeh : this.sprites.ember, cx + x * Rpx * ps - size, cy + y * Rpx * ps - size, size * 2, size * 2);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    };
    for (const e of this.embers) {
      e.p[1] -= e.v[1] * dt * (1 + lv * 2) * 0.5;
      e.p[0] += e.v[0] * dt; e.p[2] += e.v[2] * dt;
      if (Math.hypot(...e.p) > 0.78) { const ne = this.newEmber(); e.p = ne.p; }
    }
    drawEmber(false);

    // ⑤ 中间一团暗暗的虚化内核（参考视频里球心那团烟）
    if (this.bg) {
      const core = g.createRadialGradient(cx, cy, 0, cx, cy, Rpx * 0.6);
      core.addColorStop(0, 'rgba(70,64,60,0.32)');
      core.addColorStop(0.6, 'rgba(50,46,44,0.18)');
      core.addColorStop(1, 'rgba(50,46,44,0)');
      g.fillStyle = core;
      g.beginPath(); g.arc(cx, cy, Rpx * 0.6, 0, Math.PI * 2); g.fill();
    }

    // ⑥ 网格线：内核粗而淡（像失焦），后面的淡，前面的深
    const buckets: Path2D[] = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (let ei = 0; ei < this.edges.length; ei++) {
      const [a, b] = this.edges[ei];
      const z = (pr[a * 3 + 2] + pr[b * 3 + 2]) / 2;
      const inner = this.nodes[a].layer === 2;
      const bi = inner ? 3 : z < -0.35 ? 0 : z < 0.3 ? 1 : 2;
      buckets[bi].moveTo(pr[a * 3], pr[a * 3 + 1]);
      buckets[bi].lineTo(pr[b * 3], pr[b * 3 + 1]);
    }
    const lw = Math.max(0.6, Rpx * 0.0042);
    const inkS = (a: number) => `rgba(${ink[0]},${ink[1]},${ink[2]},${a})`;
    g.lineJoin = 'round';
    g.strokeStyle = inkS(this.bg ? 0.18 : 0.12); g.lineWidth = lw * 4.5; g.stroke(buckets[3]);
    g.strokeStyle = inkS(this.bg ? 0.12 : 0.1); g.lineWidth = lw * 2.4; g.stroke(buckets[3]);
    g.strokeStyle = inkS(this.bg ? 0.32 : 0.28); g.lineWidth = lw * 0.9; g.stroke(buckets[0]);
    g.strokeStyle = inkS(this.bg ? 0.55 : 0.45); g.lineWidth = lw; g.stroke(buckets[1]);
    g.strokeStyle = inkS(this.bg ? 0.82 : 0.66); g.lineWidth = lw * 1.15; g.stroke(buckets[2]);
    // 前面的结点画一个小点（线框交点的颗粒感）
    g.fillStyle = inkS(this.bg ? 0.7 : 0.55);
    for (let i = 0; i < N; i++) {
      if (pr[i * 3 + 2] < 0.2 || this.nodes[i].layer === 2) continue;
      g.fillRect(pr[i * 3] - lw, pr[i * 3 + 1] - lw, lw * 2, lw * 2);
    }

    // ⑦ 火花：数量随状态和音量变化
    const rate = P.spawn * (this.state === 'listen' ? 1 + lv * 9 : this.state === 'speak' ? 1 + lv * 6 : 1);
    this.spawnAcc += dt * rate * (this.lite || this.autoLite ? 0.6 : 1);
    while (this.spawnAcc > 1) { this.spawnAcc -= 1; this.spawnSpark(this.state === 'listen' ? 0.8 + lv * 0.9 : 1); }
    // 炸开：待机偶尔；说的时候音量冲高就炸；听的时候声音大也会炸
    this.nextBurst -= dt;
    if (this.nextBurst <= 0) {
      this.burst();
      this.nextBurst = this.state === 'think' ? 1.2 + this.r() * 1.2 : this.state === 'idle' ? 3.5 + this.r() * 4 : 1.8 + this.r() * 2;
    }
    if ((this.state === 'speak' && lv > 0.5) || (this.state === 'listen' && lv > 0.72)) {
      if (lv - this.prevLv > 0.015 && sec - this.lastPeak > (this.state === 'speak' ? 0.28 : 0.5)) {
        this.lastPeak = sec;
        this.burst(undefined, 0.8 + lv * 0.6);
        for (let i = 0; i < 4; i++) this.spawnSpark(1.3);
      }
    }
    this.prevLv = lv;

    g.globalCompositeOperation = 'lighter';
    // 热起来的棱发光
    const decay = Math.exp(-dt * 1.6);
    const hot = new Path2D(), hot2 = new Path2D();
    for (let ei = 0; ei < this.heat.length; ei++) {
      const h = (this.heat[ei] *= decay);
      if (h < 0.06) continue;
      const [a, b] = this.edges[ei];
      if (this.nodes[a].layer === 2) continue;
      (h > 0.45 ? hot2 : hot).moveTo(pr[a * 3], pr[a * 3 + 1]);
      (h > 0.45 ? hot2 : hot).lineTo(pr[b * 3], pr[b * 3 + 1]);
    }
    const br = P.bright * (0.75 + lv * 0.6);
    g.strokeStyle = `rgba(${T.deep[0]},${T.deep[1]},${T.deep[2]},${0.4 * br})`; g.lineWidth = lw * 3; g.stroke(hot);
    g.strokeStyle = `rgba(${cr},${cg},${cb},${0.55 * br})`; g.lineWidth = lw * 1.2; g.stroke(hot);
    g.strokeStyle = `rgba(${T.deep[0]},${T.deep[1]},${T.deep[2]},${0.6 * br})`; g.lineWidth = lw * 4; g.stroke(hot2);
    g.strokeStyle = `rgba(${cr},${cg},${cb},${0.9 * br})`; g.lineWidth = lw * 1.6; g.stroke(hot2);
    g.strokeStyle = `rgba(255,255,255,${0.5 * br})`; g.lineWidth = lw * 0.7; g.stroke(hot2);

    // 火花本体
    const live: Spark[] = [];
    for (const s of this.sparks) {
      s.t += dt * s.sp * (this.state === 'think' ? 1.6 : 1);
      let [a, b] = this.edges[s.e];
      if (!s.fwd) [a, b] = [b, a];
      if (s.t >= 1) {
        s.hops--;
        if (s.hops <= 0) continue;
        const nxt = this.edgesOf[b].filter((x) => x !== s.e);
        if (!nxt.length) continue;
        s.e = nxt[Math.floor(this.r() * nxt.length)];
        s.fwd = this.edges[s.e][0] === b;
        s.t = 0;
        [a, b] = this.edges[s.e];
        if (!s.fwd) [a, b] = [b, a];
      }
      this.heat[s.e] = Math.min(1, this.heat[s.e] + dt * 2.2 * s.b);
      const z = pr[a * 3 + 2] * (1 - s.t) + pr[b * 3 + 2] * s.t;
      const hx = pr[a * 3] + (pr[b * 3] - pr[a * 3]) * s.t, hy = pr[a * 3 + 1] + (pr[b * 3 + 1] - pr[a * 3 + 1]) * s.t;
      const tt = Math.max(0, s.t - 0.35);
      const tx = pr[a * 3] + (pr[b * 3] - pr[a * 3]) * tt, ty = pr[a * 3 + 1] + (pr[b * 3 + 1] - pr[a * 3 + 1]) * tt;
      const depth = 0.55 + 0.45 * Math.max(-1, Math.min(1, z));
      g.strokeStyle = `rgba(${cr},${cg},${cb},${0.85 * depth * s.b * br})`;
      g.lineWidth = lw * 1.8;
      g.beginPath(); g.moveTo(tx, ty); g.lineTo(hx, hy); g.stroke();
      const sz = Rpx * 0.05 * depth * Math.min(1.6, s.b) * (1 + lv * 0.5);
      g.globalAlpha = Math.min(1, depth * s.b * br);
      g.drawImage(this.sprites.glow, hx - sz, hy - sz, sz * 2, sz * 2);
      g.globalAlpha = 1;
      live.push(s);
    }
    this.sparks = live;

    // 炸开的亮斑：星芒 + 大光晕
    this.bursts = this.bursts.filter((bs) => (bs.age += dt) < bs.dur);
    for (const bs of this.bursts) {
      const x = pr[bs.n * 3], y = pr[bs.n * 3 + 1], z = pr[bs.n * 3 + 2];
      const f = bs.age / bs.dur;
      const env = f < 0.15 ? f / 0.15 : Math.pow(1 - (f - 0.15) / 0.85, 1.6);
      const depth = 0.6 + 0.4 * Math.max(-1, Math.min(1, z));
      const sz = Rpx * 0.38 * bs.s * (0.6 + 0.6 * f) * depth;
      g.globalAlpha = Math.min(1, env * depth * 1.1);
      g.drawImage(this.sprites.flare, x - sz, y - sz, sz * 2, sz * 2);
      g.strokeStyle = `rgba(255,248,230,${0.85 * env})`;
      g.lineWidth = lw * 1.1;
      g.beginPath();
      for (let i = 0; i < bs.rays; i++) {
        const a = bs.ph + (i / bs.rays) * Math.PI * 2 + Math.sin(i * 7.3) * 0.3;
        const L = sz * (0.55 + 0.45 * Math.abs(Math.sin(i * 3.1 + bs.ph))) * (0.5 + f);
        g.moveTo(x + Math.cos(a) * L * 0.12, y + Math.sin(a) * L * 0.12);
        g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L);
      }
      g.stroke();
      g.globalAlpha = 1;
    }

    // ⑧ 前面的余烬（大一点、更虚）
    drawEmber(true);
    g.globalCompositeOperation = 'source-over';

    // ⑨ 随声音起伏的波浪环（两段弧，慢慢转）
    const amp = Rbase * (0.006 + lv * 0.05 + (this.state === 'think' ? 0.004 : 0));
    const rr = Rbase * 1.27;
    g.strokeStyle = this.bg ? `rgba(${Math.round(cr * 0.9)},${Math.round(cg * 0.85)},${Math.round(cb * 0.8)},0.75)` : `rgba(${cr},${cg},${cb},0.7)`;
    if (this.theme === 'orange' && this.bg) g.strokeStyle = 'rgba(236,206,150,0.85)';
    g.lineWidth = Math.max(1, dpr * 0.9);
    const rot = sec * (this.state === 'think' ? 0.5 : 0.12);
    for (const [a0, a1] of [[-0.5, 1.9], [2.6, 4.4]]) {
      g.beginPath();
      const steps = 120;
      for (let i = 0; i <= steps; i++) {
        const a = rot + a0 + ((a1 - a0) * i) / steps;
        const taper = Math.sin((Math.PI * i) / steps);
        const w = Math.sin(a * 34 + sec * 4) * 0.6 + Math.sin(a * 13 - sec * 2.6) * 0.4;
        const r = rr + amp * w * taper;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }

    // 画一帧太慢（低配机）就自己省电
    const c = performance.now() - t0;
    this.cost = this.cost * 0.92 + c * 0.08;
    if (!this.lite && !this.autoLite) {
      this.slowFor = this.cost > 12 ? this.slowFor + dt : 0;
      if (this.slowFor > 3) this.autoLite = true;
    }
  }

  /** 自检用 */
  stats() { return { sparks: this.sparks.length, bursts: this.bursts.length, edges: this.edges.length, nodes: this.nodes.length, cost: +this.cost.toFixed(2), lite: this.lite || this.autoLite, theme: this.theme }; }
}
