/**
 * WebGL 光球（2026-12-15「光球重做」，她嫌原来的光球难看，要 ReactBits 那种炫酷动效）。
 * 纯 WebGL1（不引 ogl），一个全屏三角形 + 每套一段片元着色器。思路参考 reactbits.dev 的 Orb / Iridescence
 * 等组件的视觉效果，着色器是自己写的，没有拷它的代码（见 THIRD_PARTY_NOTICES.md）。
 *
 * 三套外观：
 *  strands 流光丝：烟色磨砂玻璃球里几根彩色光丝流动、交叠（类新 Siri）
 *  halo    光环：一圈带噪声起伏、颜色沿圈流转的光环，中间通透
 *  iris    虹彩液态：球里是流动的虹彩液体，边缘像水滴一样轻轻起伏
 * 四态（和原来的光球一样，外面每帧喂 state + level）：
 *  idle 待机：6 秒一次慢呼吸，流得慢
 *  listen 听：随麦克风音量，光丝振幅/光环起伏/液面起浪跟着变大变亮
 *  think 想：往中间收拢、转得快，边上一道光弧绕着转
 *  speak 说：随朗读振幅脉动，往外泛很淡的波纹
 * 透明窗口：输出预乘 alpha，窗口外面完全透明；浅色、深色桌面都要看得清（球体有暗一点的玻璃底和亮边）。
 * 省电：待机 30 帧、窗口没焦点的待机 20 帧；lite 时分辨率 ×0.6、帧率最多 30。WebGL 建不起来时构造函数抛错，外面退回 Canvas。
 */
import type { OrbState } from './orbDraw';

export type GlLook = 'strands' | 'halo' | 'iris';
export const GL_LOOKS: GlLook[] = ['strands', 'halo', 'iris'];

const VERT = `attribute vec2 aP; void main(){ gl_Position = vec4(aP, 0.0, 1.0); }`;

/** 共用的头：坐标、调色板、hsv */
const HEAD = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uT;      // 秒
uniform float uLv;     // 平滑后的音量 0~1
uniform float uEn;     // 活跃度（待机 0.25 / 听说 0.5+）
uniform float uGa;     // 想：收拢 0~1
uniform float uRing;   // 想：外圈光弧 0~1
uniform float uSp;     // 说：波纹 0~1
uniform float uScale;  // 呼吸 + 音量后的缩放
uniform float uRad;    // 球半径（占短边的比例）
uniform float uHue;    // 主色 hue 0~1
uniform float uVivid;  // 1 炫彩 / 0 跟主色
uniform float uSpin;   // 累计转角（CPU 积分，换态不跳）
uniform float uFlow;   // 累计流动相位
vec3 hsv(float h, float s, float v){ vec3 k = clamp(abs(mod(h*6.0 + vec3(0.0,4.0,2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); return v * mix(vec3(1.0), k, s); }
vec3 pal(float i){
  vec3 a;
  if (i < 0.5) a = vec3(1.0, 0.31, 0.64);
  else if (i < 1.5) a = vec3(0.42, 0.36, 1.0);
  else if (i < 2.5) a = vec3(0.18, 0.82, 1.0);
  else if (i < 3.5) a = vec3(1.0, 0.62, 0.26);
  else a = vec3(0.27, 0.94, 0.69);
  vec3 m = hsv(fract(uHue + (i - 2.0) * 0.045), 0.75 - 0.08 * mod(i, 2.0), 1.0);
  return mix(m, a, uVivid);
}
// 贴着画布边缘淡出：外圈柔光不会在小窗口/桌宠框边上切出一条硬边
float edgeFade(){ vec2 g = min(gl_FragCoord.xy, uRes - gl_FragCoord.xy) / min(uRes.x, uRes.y); return smoothstep(0.0, 0.12, min(g.x, g.y)); }
vec2 rot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c*p.x - s*p.y, s*p.x + c*p.y); }
`;

/** 流光丝：烟色玻璃 + 5 根光丝 */
const FRAG_STRANDS = HEAD + `
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float R = uRad * uScale;
  vec2 q = p / R;
  float r = length(q);
  vec3 col = vec3(0.0); float a = 0.0;
  // 外面柔光（颜色取几根丝的平均）
  vec3 avg = (pal(0.0) + pal(1.0) + pal(2.0) + pal(3.0)) * 0.25;
  float halo = exp(-max(r - 1.0, 0.0) * 5.5) * (0.22 + 0.35 * uEn + 0.25 * uLv) * smoothstep(0.9, 1.02, r);
  col += avg * halo; a += halo * 0.9;
  // 说话波纹
  if (uSp > 0.01) {
    for (int k = 0; k < 2; k++) {
      float ph = fract(uT * 0.55 + float(k) * 0.5);
      float rr = 1.02 + ph * 0.42;
      float w = exp(-pow((r - rr) / 0.018, 2.0)) * (1.0 - ph) * uSp * (0.35 + 0.65 * uLv) * 0.5;
      col += avg * w; a += w;
    }
  }
  if (r < 1.0) {
    float z = sqrt(max(0.0, 1.0 - r * r));
    // 玻璃底：中间透、边缘深一点（白桌面上也有轮廓）
    float fres = pow(1.0 - z, 2.2);
    vec3 glass = mix(vec3(0.05, 0.06, 0.12), vec3(0.10, 0.10, 0.20), z);
    float ga = 0.72 + 0.25 * fres;
    vec3 c = glass * ga; float ca = ga;
    // 光丝：透镜一样边缘压一点，像在球里
    vec2 s = q * (1.0 + 0.28 * (1.0 - z));
    float amp0 = 0.16 + 0.22 * uEn + 0.42 * uLv;
    vec3 sl = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
      vec2 u = rot(s, fi * 0.62 + uSpin * dir * (0.6 + 0.15 * fi) + 0.25 * sin(uFlow * 0.13 + fi));
      float off = (fi - 2.0) * 0.12 * (1.0 - 0.85 * uGa);
      float amp = amp0 * (0.7 + 0.3 * sin(uFlow * 0.31 + fi * 1.7)) * (1.0 - 0.6 * uGa);
      float y = off + amp * sin(u.x * (2.1 + 0.35 * fi) + uFlow * (0.9 + 0.17 * fi) + fi * 1.3) * (1.0 - 0.35 * u.x * u.x)
              + 0.07 * sin(u.x * 5.3 - uFlow * 1.4 + fi * 2.1);
      float d = abs(u.y - y);
      float w = 0.018 + 0.016 * uEn + 0.02 * uLv;
      float g = exp(-d * d / (w * w)) + 0.42 * exp(-d / (w * 4.5));
      g *= smoothstep(1.05, 0.55, abs(u.x)) * (0.75 + 0.25 * sin(u.x * 3.0 - uFlow * 1.1 + fi));
      vec3 pc = pal(fi);
      sl += pc * g * (0.75 + 0.5 * uEn + 0.5 * uLv);
      ca += g * 0.55;
    }
    // 柔和压高光：光丝叠在一起不会糊成一片白
    c += (1.0 - exp(-sl * 1.15)) * 1.08;
    // 中心亮核（想/说时亮一点）
    float core = exp(-r * r * 7.0) * (0.08 + 0.16 * uGa + 0.16 * uLv * uSp);
    c += vec3(1.0, 0.96, 1.0) * core; ca += core * 0.5;
    // 磨砂：一点点颗粒
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    c += (n - 0.5) * 0.025;
    // 高光 + 亮边
    float hl = exp(-pow(length(q - vec2(-0.34, 0.42)) / 0.32, 2.0)) * 0.38 * z;
    float rim = smoothstep(0.86, 0.995, r) * (0.35 + 0.25 * uEn);
    c += vec3(1.0) * hl + mix(avg, vec3(1.0), 0.55) * rim;
    ca += hl * 0.6 + rim * 0.5;
    float edge = smoothstep(1.0, 0.985, r);
    ca = clamp(ca, 0.0, 1.0);
    col = mix(col, c, edge); a = mix(a, ca, edge);
  }
  // 想：外圈两段光弧绕着转
  if (uRing > 0.01) {
    float ang = atan(q.y, q.x);
    float rr = 1.1 + 0.05 * (1.0 - uRing);
    float band = exp(-pow((r - rr) / 0.022, 2.0));
    float arc = pow(max(0.0, sin(ang * 1.0 - uT * 2.6)), 10.0) + pow(max(0.0, sin(ang * 1.0 - uT * 2.6 + 3.1416)), 10.0);
    float v = band * arc * uRing;
    col += mix(avg, vec3(1.0), 0.4) * v; a += v;
  }
  a = clamp(a, 0.0, 1.0);
  float ef = edgeFade(); col *= ef; a *= ef;
  gl_FragColor = vec4(min(col, vec3(a)), a);
}`;

/** 光环：一圈起伏的光，颜色沿圈流转 */
const FRAG_HALO = HEAD + `
float wave(float ang, float t){
  return sin(ang * 3.0 + t * 1.1) * 0.5 + sin(ang * 5.0 - t * 1.7) * 0.3 + sin(ang * 8.0 + t * 2.3) * 0.2;
}
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float R = uRad * uScale;
  vec2 q = p / R;
  float r = length(q);
  float ang = atan(q.y, q.x);
  float t = uFlow;
  float amp = 0.022 + 0.025 * uEn + uLv * mix(0.065, 0.025, uSp);
  float base = 0.8 - 0.12 * uGa + 0.07 * uLv * uSp;
  float ringR = base + amp * wave(ang + uSpin, t);
  float w = 0.07 + 0.05 * uEn + 0.06 * uLv - 0.02 * uGa;
  float d = r - ringR;
  float core = exp(-d * d / (w * w * 0.18));
  float glow = exp(-abs(d) / (w * 1.4)) * 0.55;
  float inner = smoothstep(ringR, 0.0, r) * 0.22 * (0.6 + uEn);
  // 颜色沿圈转：三段调色板混
  float h = fract((ang + uSpin * 1.3) / 6.2832 + 0.5);
  vec3 c1 = pal(0.0), c2 = pal(2.0), c3 = pal(1.0);
  vec3 cc = h < 0.333 ? mix(c1, c2, h * 3.0) : h < 0.666 ? mix(c2, c3, (h - 0.333) * 3.0) : mix(c3, c1, (h - 0.666) * 3.0);
  vec3 col = cc * glow + mix(cc, vec3(1.0), 0.55) * core * (0.8 + 0.5 * uLv) + cc * inner;
  float a = clamp(glow * 0.85 + core + inner * 0.8, 0.0, 1.0);
  // 中间一层很淡的烟色，白桌面上也看得到圈
  float disk = smoothstep(ringR, ringR - 0.08, r) * 0.18;
  col += vec3(0.06, 0.06, 0.12) * disk; a = max(a, disk);
  // 想：一颗亮点拖着尾巴绕圈
  if (uRing > 0.01) {
    float head = mod(ang - uT * 3.2, 6.2832);
    float tail = exp(-head * 1.6) * exp(-d * d / (w * w * 0.3));
    col += vec3(1.0) * tail * uRing; a = max(a, tail * uRing);
  }
  // 说：往外泛的回声圈
  if (uSp > 0.01) {
    for (int k = 0; k < 2; k++) {
      float ph = fract(uT * 0.6 + float(k) * 0.5);
      float rr = base + 0.12 + ph * 0.45;
      float e = exp(-pow((r - rr) / 0.02, 2.0)) * (1.0 - ph) * uSp * (0.3 + 0.7 * uLv) * 0.6;
      col += cc * e; a = max(a, e);
    }
  }
  float ef = edgeFade(); col *= ef; a *= ef;
  gl_FragColor = vec4(min(col, vec3(a)), a);
}`;

/** 虹彩液态：球里流动的虹彩，边缘像水滴 */
const FRAG_IRIS = HEAD + `
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float R = uRad * uScale;
  vec2 q = p / R;
  float r = length(q);
  float ang = atan(q.y, q.x);
  float wob = 0.01 + 0.015 * uEn + 0.032 * uLv;
  float edgeR = 1.0 + wob * (sin(ang * 3.0 + uFlow * 1.3) * 0.6 + sin(ang * 5.0 - uFlow * 1.9) * 0.4 + sin(ang * 2.0 + uFlow * 0.7) * 0.3);
  float rn = r / edgeR;
  vec3 col = vec3(0.0); float a = 0.0;
  vec3 avg = (pal(0.0) + pal(1.0) + pal(2.0)) / 3.0;
  float halo = exp(-max(rn - 1.0, 0.0) * 6.0) * smoothstep(0.92, 1.02, rn) * (0.2 + 0.3 * uEn + 0.3 * uLv);
  col += avg * halo; a += halo;
  if (uSp > 0.01) {
    float ph = fract(uT * 0.55);
    float e = exp(-pow((rn - 1.05 - ph * 0.4) / 0.02, 2.0)) * (1.0 - ph) * uSp * (0.3 + 0.7 * uLv) * 0.5;
    col += avg * e; a += e;
  }
  if (rn < 1.0) {
    float z = sqrt(max(0.0, 1.0 - rn * rn));
    vec2 uv = rot(q, uSpin) * (1.25 - 0.45 * uGa) * (1.0 + 0.3 * (1.0 - z));
    float t = uFlow * 0.5;
    for (int i = 1; i < 6; i++) {
      float fi = float(i);
      uv.x += 0.42 / fi * cos(fi * 1.9 * uv.y + t + fi * 0.7);
      uv.y += 0.42 / fi * cos(fi * 1.5 * uv.x - t * 0.8 + fi * 1.9);
    }
    vec3 rb = 0.55 + 0.45 * cos(uFlow * 0.35 + uv.xyx * 1.1 + vec3(0.0, 2.1, 4.2));
    rb = mix(rb, vec3(1.0, 0.97, 1.0), 0.22);
    vec3 mono = hsv(fract(uHue + 0.06 * sin(uv.x * 1.3 + uv.y)), 0.55 + 0.3 * sin(uv.y * 1.7), 0.75 + 0.25 * sin(uv.x * 2.0));
    vec3 liq = mix(mono, rb, uVivid);
    // 球体明暗：边缘暗、左上亮
    float shade = 0.55 + 0.45 * z;
    vec3 c = liq * shade * (0.86 + 0.16 * uEn + 0.14 * uLv);
    c += vec3(1.0) * exp(-r * r * 5.0) * (0.1 + 0.35 * uGa);
    float hl = exp(-pow(length(q - vec2(-0.35, 0.42)) / 0.28, 2.0)) * 0.5;
    float rim = smoothstep(0.84, 0.995, rn) * 0.4;
    c = c * (1.0 - rim * 0.45) + vec3(1.0) * hl + mix(avg, vec3(1.0), 0.6) * rim * 0.5;
    // 白桌面上要有轮廓：最外一圈压暗
    c *= 1.0 - 0.35 * smoothstep(0.93, 1.0, rn);
    float edge = smoothstep(1.0, 0.985, rn);
    col = mix(col, c, edge); a = mix(a, 0.97, edge);
  }
  if (uRing > 0.01) {
    float rr = 1.12 + 0.05 * (1.0 - uRing);
    float band = exp(-pow((r - rr) / 0.02, 2.0));
    float arc = pow(max(0.0, sin(ang - uT * 2.6)), 12.0) + pow(max(0.0, sin(ang - uT * 2.6 + 3.1416)), 12.0);
    float v = band * arc * uRing;
    col += mix(avg, vec3(1.0), 0.5) * v; a += v;
  }
  a = clamp(a, 0.0, 1.0);
  float ef = edgeFade(); col *= ef; a *= ef;
  gl_FragColor = vec4(min(col, vec3(a)), a);
}`;

const FRAGS: Record<GlLook, string> = { strands: FRAG_STRANDS, halo: FRAG_HALO, iris: FRAG_IRIS };

interface Params { scale: number; en: number; ga: number; ring: number; sp: number; spin: number; flow: number }
const TARGET: Record<OrbState, Params> = {
  idle: { scale: 1, en: 0.25, ga: 0, ring: 0, sp: 0, spin: 0.05, flow: 0.55 },
  listen: { scale: 1.03, en: 0.55, ga: 0, ring: 0, sp: 0, spin: 0.08, flow: 0.9 },
  think: { scale: 0.92, en: 0.45, ga: 1, ring: 1, sp: 0, spin: 0.45, flow: 1.6 },
  speak: { scale: 1.02, en: 0.65, ga: 0.1, ring: 0, sp: 1, spin: 0.1, flow: 1.1 },
};

function hexHue(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) || ['', '4f', '8c', 'ff'];
  const r = parseInt(m[1], 16) / 255, g = parseInt(m[2], 16) / 255, b = parseInt(m[3], 16) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx === mn) return 0.6;
  const d = mx - mn;
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h / 6;
}

const UNI = ['uRes', 'uT', 'uLv', 'uEn', 'uGa', 'uRing', 'uSp', 'uScale', 'uRad', 'uHue', 'uVivid', 'uSpin', 'uFlow'] as const;

export class GlOrbRenderer {
  state: OrbState = 'idle';
  level = 0;
  color = '#4f8cff';
  /** true 炫彩（默认）/ false 跟光球颜色 */
  vivid = true;
  /** 省电：分辨率 ×0.6，帧率最多 30 */
  lite = false;
  /** 球半径占短边的比例（语音小窗 0.34，桌宠里 0.4） */
  rad = 0.34;
  /** 上下文丢了（显卡驱动重置等）：外面看到就换回 Canvas 画法 */
  failed = false;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private u: Record<(typeof UNI)[number], WebGLUniformLocation | null>;
  private p: Params = { ...TARGET.idle };
  private lv = 0;
  private spin = 0;
  private flow = 0;
  private last = 0;
  constructor(readonly cv: HTMLCanvasElement, readonly look: GlLook, opts: { preserve?: boolean } = {}) {
    const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: !!opts.preserve, powerPreference: 'low-power' }) as WebGLRenderingContext | null;
    if (!gl) throw new Error('no webgl');
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAGS[look]));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(prog));
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aP');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(UNI.map((n) => [n, gl.getUniformLocation(prog, n)])) as GlOrbRenderer['u'];
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.failed = true; });
  }

  /** 帧率上限：待机 30（窗口没焦点 20），听/想/说 60；省电最多 30 */
  get fpsCap(): number {
    if (this.state === 'idle') return typeof document !== 'undefined' && !document.hasFocus() ? 20 : 30;
    return this.lite ? 30 : 60;
  }

  draw(t: number) {
    if (this.failed) return;
    const gl = this.gl;
    const cv = this.cv;
    const dpr = (window.devicePixelRatio || 1) * (this.lite ? 0.6 : 1);
    const W = Math.max(1, Math.round(cv.clientWidth * dpr)), H = Math.max(1, Math.round(cv.clientHeight * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const dt = this.last ? Math.min(0.1, (t - this.last) / 1000) : 0.016;
    this.last = t;
    const tg = TARGET[this.state];
    const k = 1 - Math.exp(-dt * 4);
    (Object.keys(tg) as (keyof Params)[]).forEach((n) => { this.p[n] += (tg[n] - this.p[n]) * k; });
    const want = this.state === 'listen' || this.state === 'speak' ? Math.max(0, Math.min(1, this.level)) : 0;
    this.lv += (want - this.lv) * (1 - Math.exp(-dt * (want > this.lv ? 16 : 6)));
    this.spin += dt * this.p.spin * Math.PI * 2 * 0.35;
    this.flow += dt * (this.p.flow + this.lv * 1.2);
    const sec = t / 1000;
    const breath = Math.sin((sec / 6) * Math.PI * 2);
    let scale = this.p.scale * (1 + 0.04 * breath * (this.state === 'idle' ? 1 : 0.25));
    if (this.state === 'listen') scale *= 1 + this.lv * 0.14;
    if (this.state === 'speak') scale *= 1 + this.lv * 0.1;
    const u = this.u;
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.uRes, W, H);
    gl.uniform1f(u.uT, sec % 1000);
    gl.uniform1f(u.uLv, this.lv);
    gl.uniform1f(u.uEn, this.p.en);
    gl.uniform1f(u.uGa, this.p.ga);
    gl.uniform1f(u.uRing, this.p.ring);
    gl.uniform1f(u.uSp, this.p.sp);
    gl.uniform1f(u.uScale, scale);
    gl.uniform1f(u.uRad, this.rad);
    gl.uniform1f(u.uHue, hexHue(this.color));
    gl.uniform1f(u.uVivid, this.vivid ? 1 : 0);
    gl.uniform1f(u.uSpin, this.spin % (Math.PI * 200));
    gl.uniform1f(u.uFlow, this.flow % 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  clear() {
    if (this.failed) return;
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.last = 0;
  }

  /** 不用了：放掉显卡上下文（换外观、缩略图画完时） */
  dispose() {
    try { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* 没有就算了 */ }
    this.failed = true;
  }
}
