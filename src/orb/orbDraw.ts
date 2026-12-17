/**
 * 语音对话光球（纯代码画，Canvas 2D，2026-12-12）。四态全靠动效：
 *  idle  待机：约 6 秒一次慢呼吸
 *  listen 听：跟麦克风音量起伏（边缘也跟着轻轻起浪）
 *  think 想：里面的光缓慢旋转、往中间收拢，外面一道光弧绕着转
 *  speak 说：跟朗读声音的振幅脉动，往外泛一圈圈很淡的波纹
 * 深色、浅色桌面都要好看：外圈用带颜色的柔光（不是纯白加亮），球体有深一点的边缘和一道细亮边。
 */
export type OrbState = 'idle' | 'listen' | 'think' | 'speak';

type HSL = [number, number, number];

function hexToHsl(hex: string): HSL {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) || ['', '4f', '8c', 'ff'];
  const r = parseInt(m[1], 16) / 255, g = parseInt(m[2], 16) / 255, b = parseInt(m[3], 16) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}
const hsla = (h: number, s: number, l: number, a = 1) => `hsla(${((h % 360) + 360) % 360},${Math.round(s * 100)}%,${Math.round(Math.max(0, Math.min(1, l)) * 100)}%,${a})`;

interface Params { scale: number; glow: number; wob: number; swirl: number; gather: number; ring: number; ripple: number }
const TARGET: Record<OrbState, Params> = {
  idle: { scale: 1, glow: 0.8, wob: 0.012, swirl: 0.12, gather: 0, ring: 0, ripple: 0 },
  listen: { scale: 1.04, glow: 0.95, wob: 0.012, swirl: 0.2, gather: 0, ring: 0, ripple: 0 },
  think: { scale: 0.9, glow: 0.85, wob: 0.006, swirl: 0.55, gather: 1, ring: 1, ripple: 0 },
  speak: { scale: 1.02, glow: 1, wob: 0.014, swirl: 0.22, gather: 0.15, ring: 0, ripple: 1 },
};

export class OrbRenderer {
  state: OrbState = 'idle';
  /** 0~1：听的时候是麦克风音量，说的时候是朗读振幅（外面每帧喂） */
  level = 0;
  color = '#4f8cff';
  private p: Params = { ...TARGET.idle };
  private lv = 0;
  private spin = 0;
  private ringA = 0;
  private last = 0;
  private ripples: Array<{ r: number; a: number }> = [];
  private lastPeak = 0;
  constructor(private cv: HTMLCanvasElement) {}

  /** t = performance.now() */
  draw(t: number) {
    const cv = this.cv;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(cv.clientWidth * dpr)), H = Math.max(1, Math.round(cv.clientHeight * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0.016;
    this.last = t;
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, W, H);

    // 参数平滑过渡（换态不跳）
    const tg = TARGET[this.state];
    const k = 1 - Math.exp(-dt * 4);
    (Object.keys(tg) as (keyof Params)[]).forEach((n) => { this.p[n] += (tg[n] - this.p[n]) * k; });
    const want = this.state === 'listen' || this.state === 'speak' ? Math.max(0, Math.min(1, this.level)) : 0;
    this.lv += (want - this.lv) * (1 - Math.exp(-dt * (want > this.lv ? 18 : 7)));
    this.spin += dt * this.p.swirl * Math.PI * 2 * 0.35;
    this.ringA += dt * Math.PI * 2 * 0.22;

    const P = this.p, lv = this.lv;
    const sec = t / 1000;
    const breath = Math.sin((sec / 6) * Math.PI * 2); // 6 秒一次
    const breathAmt = this.state === 'idle' ? 1 : 0.25;
    let scale = P.scale * (1 + 0.045 * breath * breathAmt);
    if (this.state === 'listen') scale *= 1 + lv * 0.2;
    if (this.state === 'speak') scale *= 1 + lv * 0.16;
    if (this.state === 'think') scale *= 1 + 0.015 * Math.sin(sec * 2.4);
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * 0.3 * scale;

    const [h0, s0, l0] = hexToHsl(this.color);
    const h = h0, s = Math.max(0.55, Math.min(0.9, s0 + 0.15)), l = Math.max(0.45, Math.min(0.62, l0 + 0.08));

    // ① 外圈柔光：带颜色，浅色背景上也看得出
    const glowA = (0.3 + 0.12 * breath * breathAmt + lv * 0.25) * P.glow;
    const halo = g.createRadialGradient(cx, cy, R * 0.75, cx, cy, R * 1.9);
    halo.addColorStop(0, hsla(h, s, l, glowA));
    halo.addColorStop(0.45, hsla(h + 12, s, l + 0.05, glowA * 0.35));
    halo.addColorStop(1, hsla(h, s, l, 0));
    g.fillStyle = halo;
    g.beginPath(); g.arc(cx, cy, R * 1.9, 0, Math.PI * 2); g.fill();

    // ② 说话时往外泛的淡波纹
    if (this.state === 'speak' && lv > 0.45 && sec - this.lastPeak > 0.35) { this.ripples.push({ r: 1, a: 0.28 * Math.min(1, lv) }); this.lastPeak = sec; }
    this.ripples = this.ripples.filter((rp) => rp.a > 0.01);
    for (const rp of this.ripples) {
      rp.r += dt * 0.55; rp.a *= Math.exp(-dt * 2.2);
      g.strokeStyle = hsla(h, s, l + 0.1, rp.a * P.ripple);
      g.lineWidth = R * 0.035;
      g.beginPath(); g.arc(cx, cy, R * rp.r, 0, Math.PI * 2); g.stroke();
    }

    // ③ 球体：边缘有轻微起伏的圆
    const wob = P.wob + (this.state === 'listen' ? lv * 0.016 : this.state === 'speak' ? lv * 0.008 : 0);
    g.save();
    const path = new Path2D();
    const N = 96;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const rr = R * (1 + wob * (Math.sin(3 * a + sec * 1.7) * 0.6 + Math.sin(5 * a - sec * 2.3) * 0.4 + Math.sin(2 * a + sec * 0.9) * 0.25));
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      i ? path.lineTo(x, y) : path.moveTo(x, y);
    }
    path.closePath();
    const body = g.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R * 1.05);
    body.addColorStop(0, hsla(h - 8, s * 0.7, Math.min(0.88, l + 0.3), 1));
    body.addColorStop(0.55, hsla(h, s, l, 1));
    body.addColorStop(1, hsla(h + 10, s, l - 0.18, 1));
    g.fillStyle = body;
    g.fill(path);
    g.clip(path);

    // ④ 里面流动的光：几团柔光绕着转；想的时候转得快、往中间收
    g.globalCompositeOperation = 'screen';
    const blobs = 5;
    for (let i = 0; i < blobs; i++) {
      const ph = (i / blobs) * Math.PI * 2;
      const ang = this.spin * (i % 2 ? 1 : -0.7) + ph + Math.sin(sec * 0.4 + i) * 0.6;
      const orbit = R * (0.5 + 0.12 * Math.sin(sec * 0.7 + i * 1.3)) * (1 - 0.55 * P.gather);
      const bx = cx + Math.cos(ang) * orbit, by = cy + Math.sin(ang) * orbit * 0.85;
      const br = R * (0.55 + 0.1 * Math.sin(sec * 1.1 + i)) * (1 - 0.2 * P.gather) * (1 + lv * 0.25);
      const hh = h + [-28, 22, 40, -12, 8][i];
      const bg = g.createRadialGradient(bx, by, 0, bx, by, br);
      bg.addColorStop(0, hsla(hh, Math.min(1, s + 0.1), Math.min(0.82, l + 0.2), 0.55 + lv * 0.25));
      bg.addColorStop(1, hsla(hh, s, l, 0));
      g.fillStyle = bg;
      g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.fill();
    }
    // 中心亮核（说话时跟着亮）
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, R * 0.55);
    core.addColorStop(0, hsla(h, s * 0.5, 0.92, 0.35 + lv * 0.4 + P.gather * 0.15));
    core.addColorStop(1, hsla(h, s, l, 0));
    g.fillStyle = core;
    g.beginPath(); g.arc(cx, cy, R * 0.55, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'source-over';
    // 边缘压暗一点：白色桌面上也有轮廓
    const edge = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 1.08);
    edge.addColorStop(0, hsla(h, s, l, 0));
    edge.addColorStop(1, hsla(h + 15, s, Math.max(0.12, l - 0.3), 0.55));
    g.fillStyle = edge;
    g.fillRect(cx - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4);
    // 高光
    const hl = g.createRadialGradient(cx - R * 0.35, cy - R * 0.42, 0, cx - R * 0.35, cy - R * 0.42, R * 0.5);
    hl.addColorStop(0, 'rgba(255,255,255,0.42)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl;
    g.fillRect(cx - R, cy - R, R * 1.4, R * 1.4);
    g.restore();

    // 细亮边
    g.strokeStyle = hsla(h, s * 0.6, 0.9, 0.35);
    g.lineWidth = Math.max(1, R * 0.018);
    g.stroke(path);

    // ⑤ 想：外面一道光弧绕着转，慢慢收拢贴近球面
    if (P.ring > 0.02) {
      const rr = R * (1.12 + 0.06 * (1 - P.ring) + 0.02 * Math.sin(sec * 1.5));
      const a0 = this.ringA;
      for (let j = 0; j < 2; j++) {
        const st = a0 + j * Math.PI;
        const grad = g.createConicGradient ? g.createConicGradient(st, cx, cy) : null;
        if (grad) {
          grad.addColorStop(0, hsla(h, s, l + 0.2, 0));
          grad.addColorStop(0.28, hsla(h + 20, s, l + 0.22, 0.75 * P.ring));
          grad.addColorStop(0.42, hsla(h, s, l + 0.2, 0));
          grad.addColorStop(1, hsla(h, s, l + 0.2, 0));
          g.strokeStyle = grad;
        } else g.strokeStyle = hsla(h, s, l + 0.2, 0.5 * P.ring);
        g.lineWidth = R * 0.05;
        g.lineCap = 'round';
        g.beginPath(); g.arc(cx, cy, rr, st + 0.05, st + Math.PI * 0.84); g.stroke();
      }
    }
  }
}
