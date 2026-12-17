/**
 * 小青蛇（乐乐配色的 Q 版小蛇）：全部用 canvas 现画——头（大眼睛、腮红）、一节节的身体、尾巴尖。
 * 头跟着鼠标转，身体轻轻摇，尾巴敲迷你键盘、推迷你鼠标。
 */
type P = { x: number; y: number };

const C = {
  body: '#8cc97a',
  body2: '#a8d98f',
  edge: '#4f8f3a',
  belly: '#eef8e2',
  spot: '#6fb35f',
  cheek: '#ffb3b8',
  eye: '#2b2a33',
};

export interface SnakeState {
  desk: boolean;
  t: number;
  look: { a: number; x: number; y: number };
  mood: 'idle' | 'typing' | 'focus' | 'remind' | 'celebrate' | 'sleepy' | 'think';
  tail: P;
  tailPress: number;
  scale: number;
}

export class SnakeRenderer {
  back: HTMLCanvasElement;
  front: HTMLCanvasElement;
  head: { x: number; y: number; w: number; top: number; rot: number } = { x: 150, y: 175, w: 112, top: 130, rot: 0 };
  private dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));

  constructor(back: HTMLCanvasElement, front: HTMLCanvasElement) {
    this.back = back;
    this.front = front;
    [back, front].forEach((c) => {
      c.width = 300 * this.dpr;
      c.height = 400 * this.dpr;
    });
  }

  clear() {
    [this.back, this.front].forEach((c) => c.getContext('2d')!.clearRect(0, 0, c.width, c.height));
  }

  draw(s: SnakeState) {
    const b = this.back.getContext('2d')!;
    const f = this.front.getContext('2d')!;
    [b, f].forEach((g) => {
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      g.clearRect(0, 0, 300, 400);
      g.lineCap = 'round';
      g.lineJoin = 'round';
    });
    const sway = Math.sin(s.t / 900) * 5 + (s.mood === 'typing' ? Math.sin(s.t / 120) * 1.5 : 0);
    const bob = s.mood === 'celebrate' ? -Math.abs(Math.sin(s.t / 160)) * 14 : s.mood === 'remind' ? -Math.abs(Math.sin(s.t / 220)) * 10 : 0;
    const droop = s.mood === 'sleepy' ? 18 : 0;
    const sc = s.scale;

    // 身体盘起来的位置
    const base = s.desk ? { x: 150, y: 298 } : { x: 150, y: 368 };
    const headY = (s.desk ? 178 : 214) + bob + droop + (1 - sc) * 60;
    const hx = 150 + sway + s.look.x * 2.4;
    const hy = headY + s.look.y * 1.2;
    const rot = (s.look.a * 0.55 + (s.mood === 'sleepy' ? -10 : 0)) * (Math.PI / 180);

    // ① 盘着的身体（桌面模式大部分藏在桌子后面）
    if (s.desk) {
      this.ring(b, base.x, base.y, 78 * sc, 20 * sc, 30 * sc);
    } else {
      this.ring(b, base.x, base.y, 86 * sc, 22 * sc, 32 * sc);
      this.ring(b, base.x, base.y - 26 * sc, 62 * sc, 16 * sc, 28 * sc);
    }
    // ② 脖子：从盘的后面升起来到头
    const neckFrom: P = s.desk ? { x: base.x - 6, y: base.y - 8 } : { x: base.x - 4, y: base.y - 40 * sc };
    const ctrl: P = { x: (neckFrom.x + hx) / 2 - sway * 3 - 18, y: (neckFrom.y + hy) / 2 + 8 };
    this.tube(b, [neckFrom, ctrl, { x: hx, y: hy + 26 * sc }], 34 * sc, 30 * sc, true);

    // ③ 尾巴
    if (s.desk) {
      const fromRight = s.tail.x > 120;
      const start: P = fromRight ? { x: 232, y: 300 } : { x: 70, y: 300 };
      const tip: P = { x: s.tail.x, y: s.tail.y + s.tailPress * 4 - 4 };
      const mid: P = { x: (start.x + tip.x) / 2, y: Math.min(start.y, tip.y) - 22 };
      this.tube(f, [start, mid, tip], 17 * sc, 5 * sc, false);
    } else {
      const wag = Math.sin(s.t / 260) * 10;
      this.tube(b, [{ x: 226, y: base.y - 4 }, { x: 262, y: base.y - 10 }, { x: 270 + wag * 0.3, y: base.y - 40 + wag }], 16 * sc, 5 * sc, false);
    }

    // ④ 头
    this.drawHead(b, hx, hy, rot, sc, s);
    this.head = { x: hx, y: hy, w: 112 * sc, top: hy - 46 * sc, rot: rot * (180 / Math.PI) };
  }

  /** 盘起来的一圈：粗环（后半圈先画，前半圈后画） */
  private ring(g: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, w: number) {
    const arc = (a0: number, a1: number, col: string, lw: number) => {
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, 0, a0, a1);
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.stroke();
    };
    arc(Math.PI, Math.PI * 2, C.edge, w + 4);
    arc(Math.PI, Math.PI * 2, C.body, w);
    arc(0, Math.PI, C.edge, w + 4);
    arc(0, Math.PI, C.body, w);
    // 花纹
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.2;
      g.beginPath();
      g.fillStyle = C.spot;
      g.ellipse(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry - w * 0.18, w * 0.16, w * 0.1, 0, 0, Math.PI * 2);
      g.fill();
    }
    // 高光
    g.beginPath();
    g.ellipse(cx, cy - ry - w * 0.22, rx * 0.55, w * 0.08, 0, Math.PI * 1.1, Math.PI * 1.9);
    g.strokeStyle = 'rgba(255,255,255,.55)';
    g.lineWidth = 3;
    g.stroke();
  }

  /** 沿二次曲线画一节节的管子（粗 → 细） */
  private tube(g: CanvasRenderingContext2D, pts: P[], w0: number, w1: number, belly: boolean) {
    const [a, c, b] = pts;
    const N = 26;
    const pt = (t: number): P => ({
      x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
      y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
    });
    const seg = (col: string, extra: number) => {
      for (let i = 0; i < N; i++) {
        const p0 = pt(i / N);
        const p1 = pt((i + 1) / N);
        g.beginPath();
        g.moveTo(p0.x, p0.y);
        g.lineTo(p1.x, p1.y);
        g.strokeStyle = col;
        g.lineWidth = w0 + (w1 - w0) * (i / N) + extra;
        g.stroke();
      }
    };
    seg(C.edge, 4);
    seg(C.body, 0);
    // 一节一节的花纹
    for (let i = 2; i < N - 1; i += 3) {
      const p = pt(i / N);
      const w = w0 + (w1 - w0) * (i / N);
      g.beginPath();
      g.fillStyle = i % 2 ? C.spot : C.body2;
      g.ellipse(p.x, p.y, w * 0.22, w * 0.14, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (belly) {
      g.beginPath();
      for (let i = 4; i <= N; i++) {
        const p = pt(i / N);
        const w = w0 + (w1 - w0) * (i / N);
        if (i === 4) g.moveTo(p.x + w * 0.2, p.y);
        else g.lineTo(p.x + w * 0.2, p.y);
      }
      g.strokeStyle = C.belly;
      g.lineWidth = w0 * 0.3;
      g.stroke();
    }
  }

  private drawHead(g: CanvasRenderingContext2D, x: number, y: number, rot: number, sc: number, s: SnakeState) {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.scale(sc, sc);
    // 头形：圆圆的，下巴宽一点
    g.beginPath();
    g.ellipse(0, 0, 58, 46, 0, 0, Math.PI * 2);
    g.fillStyle = C.edge;
    g.fill();
    g.beginPath();
    g.ellipse(0, 0, 55, 43, 0, 0, Math.PI * 2);
    const grd = g.createRadialGradient(-14, -18, 6, 0, 0, 60);
    grd.addColorStop(0, '#b6e3a0');
    grd.addColorStop(1, C.body);
    g.fillStyle = grd;
    g.fill();
    // 头顶花纹
    [[-22, -30], [0, -36], [22, -30]].forEach(([dx, dy], i) => {
      g.beginPath();
      g.fillStyle = i === 1 ? C.spot : C.body2;
      g.ellipse(dx, dy, 8, 5, 0, 0, Math.PI * 2);
      g.fill();
    });
    // 下巴浅色
    g.beginPath();
    g.ellipse(0, 26, 34, 13, 0, 0, Math.PI);
    g.fillStyle = C.belly;
    g.fill();
    // 腮红
    g.fillStyle = C.cheek;
    g.globalAlpha = 0.75;
    g.beginPath();
    g.ellipse(-34, 14, 10, 6, 0, 0, Math.PI * 2);
    g.ellipse(34, 14, 10, 6, 0, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    // 眼睛
    const px = Math.max(-1, Math.min(1, s.look.x / 7)) * 4;
    const py = Math.max(-1, Math.min(1, s.look.y / 4)) * 3;
    const blink = s.mood !== 'sleepy' && s.t % 4200 < 140;
    [-22, 22].forEach((ex) => {
      if (s.mood === 'sleepy' || blink) {
        g.beginPath();
        g.arc(ex, 0, 9, 0.15 * Math.PI, 0.85 * Math.PI);
        g.strokeStyle = C.eye;
        g.lineWidth = 3.5;
        g.stroke();
      } else if (s.mood === 'celebrate') {
        g.beginPath();
        g.moveTo(ex - 9, 3);
        g.lineTo(ex, -6);
        g.lineTo(ex + 9, 3);
        g.strokeStyle = C.eye;
        g.lineWidth = 4;
        g.stroke();
      } else {
        g.beginPath();
        g.ellipse(ex, 0, 12, s.mood === 'focus' ? 10 : 13, 0, 0, Math.PI * 2);
        g.fillStyle = '#fff';
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = C.edge;
        g.stroke();
        g.beginPath();
        g.ellipse(ex + px, py, 8, s.mood === 'focus' ? 7 : 9, 0, 0, Math.PI * 2);
        g.fillStyle = C.eye;
        g.fill();
        g.beginPath();
        g.fillStyle = '#fff';
        g.arc(ex + px + 3, py - 4, 3, 0, Math.PI * 2);
        g.arc(ex + px - 3, py + 3, 1.5, 0, Math.PI * 2);
        g.fill();
      }
    });
    // 嘴：小小的 w
    g.beginPath();
    g.moveTo(-8, 20);
    g.quadraticCurveTo(-4, 25, 0, 20);
    g.quadraticCurveTo(4, 25, 8, 20);
    g.strokeStyle = C.eye;
    g.lineWidth = 2.5;
    g.stroke();
    // 偶尔吐一下小舌头
    if (s.mood !== 'sleepy' && s.t % 6000 > 5300) {
      g.beginPath();
      g.moveTo(0, 23);
      g.lineTo(0, 33);
      g.lineTo(-4, 38);
      g.moveTo(0, 33);
      g.lineTo(4, 38);
      g.strokeStyle = '#e0607e';
      g.lineWidth = 2.5;
      g.stroke();
    }
    g.restore();
  }
}
