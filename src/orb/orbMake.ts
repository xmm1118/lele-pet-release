/**
 * 光球画法的共用入口（2026-12-13，2026-12-15 加 WebGL 三套）：语音对话小窗（views/orb.ts）、桌宠里的「光球」角色（orb/petOrb.ts）、
 * 角色列表/聊天头像缩略图都从这里按设置拿同一套画法，不各自复制一份。
 *  - 流光丝 / 光环 / 虹彩液态：WebGL（orb/glOrb.ts）；建不起来（显卡/驱动不支持）或上下文丢了就退回 Canvas「原来的样式」
 *  - 原来的样式 / 网格光球：Canvas 2D
 * 一块 canvas 拿了 2D 上下文就拿不到 WebGL（反过来也一样），所以换类型时把 canvas 换成一块新的（id/class/style 照抄），返回新的那块。
 */
import { OrbRenderer, type OrbState } from './orbDraw';
import { MeshOrbRenderer } from './meshDraw';
import { GlOrbRenderer } from './glOrb';
import { isGlLook, orbCfg, orbColor, type OrbLook } from './orbCfg';

export type AnyOrb = OrbRenderer | MeshOrbRenderer | GlOrbRenderer;

/** 这台电脑 WebGL 建不起来：以后都直接用 Canvas，不反复试 */
let glBroken = false;
export const webglBroken = () => glBroken;

function ctxKind(orb: AnyOrb | null) { return orb instanceof GlOrbRenderer ? 'gl' : '2d'; }

/** 换一块新 canvas（属性照抄，原位替换） */
function freshCanvas(cv: HTMLCanvasElement): HTMLCanvasElement {
  const n = cv.cloneNode(false) as HTMLCanvasElement;
  cv.replaceWith(n);
  return n;
}

export interface MakeOpts { rad?: number; preserve?: boolean }

/**
 * 按现在的外观设置建（或换）渲染器；外观没变就沿用旧的。换的时候保留状态和音量。
 * 返回的 cv 可能是新的一块（换了上下文类型时），调用方要用它替换手里的引用。
 */
export function makeOrb(cv: HTMLCanvasElement, prev: AnyOrb | null, prevLook: string, opts: MakeOpts = {}): { orb: AnyOrb; look: OrbLook; cv: HTMLCanvasElement } {
  const o = orbCfg();
  // 上下文丢了（显卡驱动重置等）：这次会话里都用 Canvas
  const prevFailed = prev instanceof GlOrbRenderer && prev.failed;
  if (prevFailed) glBroken = true;
  let look: OrbLook = o.look;
  if (isGlLook(look) && glBroken) look = 'classic';
  let orb = prev;
  if (!orb || look !== prevLook || prevFailed) {
    const want = isGlLook(look) ? 'gl' : '2d';
    // 这块 canvas 用过另一种上下文，或者是 WebGL（旧上下文要放掉，放掉后这块 canvas 就不能再用）→ 换一块
    if (prev && (ctxKind(prev) !== want || prev instanceof GlOrbRenderer)) cv = cv.isConnected ? freshCanvas(cv) : (cv.cloneNode(false) as HTMLCanvasElement);
    if (prev instanceof GlOrbRenderer) prev.dispose();
    orb = null;
    if (want === 'gl') {
      try { orb = new GlOrbRenderer(cv, look as 'strands', { preserve: opts.preserve }); }
      catch (e) {
        console.warn('[光球] WebGL 不可用，退回 Canvas', e);
        glBroken = true;
        look = 'classic';
        // 可能已经拿到了 WebGL 上下文（着色器编不过），这块 canvas 不能再拿 2D 了
        cv = cv.isConnected ? freshCanvas(cv) : (cv.cloneNode(false) as HTMLCanvasElement);
      }
    }
    if (!orb) orb = look === 'mesh' ? new MeshOrbRenderer(cv) : new OrbRenderer(cv);
    if (prev) { orb.state = prev.state; orb.level = prev.level; }
  }
  styleOrb(orb, opts);
  return { orb, look, cv };
}

/** 颜色 / 网格光球主题、灰底、省电 / WebGL 配色跟着设置走 */
export function styleOrb(orb: AnyOrb, opts: MakeOpts = {}) {
  const o = orbCfg();
  orb.color = orbColor();
  if (orb instanceof MeshOrbRenderer) { orb.theme = o.meshTheme; orb.bg = o.meshBg; orb.lite = o.meshLite; }
  if (orb instanceof GlOrbRenderer) { orb.vivid = o.glVivid; orb.lite = o.meshLite; if (opts.rad) orb.rad = opts.rad; }
}

/** 帧率上限：网格光球、WebGL 三套按它们自己的（待机降帧、省电 30），原来的样式 60 */
export function orbFps(orb: AnyOrb): number {
  return orb instanceof MeshOrbRenderer || orb instanceof GlOrbRenderer ? orb.fpsCap : 60;
}

/** 渲染器是不是该换了（WebGL 上下文丢了） */
export function orbBroken(orb: AnyOrb | null): boolean {
  return orb instanceof GlOrbRenderer && orb.failed;
}

/**
 * 画一张静态缩略图（dataURL）：角色列表、聊天头像、点击遮罩用。用和当前外观一样的画法，待机态。
 * w×h 是 CSS 像素；rad 不给就按 4:5 角色卡片取 0.4。
 */
export function orbSnapshot(w = 200, h = 250, rad = 0.4): string {
  const cv = document.createElement('canvas');
  cv.style.cssText = `position:fixed;left:-10000px;top:0;width:${w}px;height:${h}px;pointer-events:none;opacity:0`;
  document.body.appendChild(cv);
  try {
    const { orb, cv: c2 } = makeOrb(cv, null, '', { rad, preserve: true });
    orb.state = 'idle';
    if (orb instanceof GlOrbRenderer) orb.lite = false;
    // 呼吸到中间、网格火花攒一点再取
    for (let i = 0; i < 24; i++) orb.draw(1500 + i * 33);
    const url = c2.toDataURL('image/png');
    if (orb instanceof GlOrbRenderer) orb.dispose();
    c2.remove();
    return url;
  } finally {
    cv.remove();
  }
}

export { OrbRenderer, MeshOrbRenderer, GlOrbRenderer, type OrbState };
