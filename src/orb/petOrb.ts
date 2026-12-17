/**
 * 「光球」角色（2026-12-13）：桌宠窗口里不画角色图，画一颗小光球。
 *  - 外观跟设置 → 语音对话 → 光球外观（流光丝/光环/虹彩液态/原来的样式/网格光球），画法用 orb/orbMake.ts 同一套；桌宠右键也能直接换
 *  - WebGL 三套在桌宠里球画大一点（半径占宽 0.42），2026-12-15 起光球角色默认也更大（chars.ts height）
 *  - 平时待机慢呼吸；语音对话小窗开着时，跟着那边的听/想/说变（views/orb.ts 发 'orb-state' 事件，带音量）
 *  - 小窗关了或 2 秒没收到心跳就回待机
 *  - 帧率：待机 30 帧，听/想/说跟光球自己的上限；窗口看不见时 rAF 本来就停
 */
import { listen } from '../platform';
import { registerSprite } from '../chars';
import { makeOrb, orbBroken, orbFps, orbSnapshot, GlOrbRenderer, type AnyOrb, type OrbState } from './orbMake';
import { orbCfg, orbColor } from './orbCfg';
import { subscribe } from '../store';

export const ORB_SPRITE = 'orb_idle';
/** 桌宠里 WebGL 光球的半径（占短边） */
const PET_RAD = 0.42;

export class PetOrb {
  orb: AnyOrb | null = null;
  private look = '';
  private last = 0;
  /** 语音小窗那边的状态 */
  remote: OrbState = 'idle';
  remoteLv = 0;
  remoteAt = 0;
  constructor(public cv: HTMLCanvasElement) {
    void listen<{ s: OrbState; lv?: number }>('orb-state', (p) => {
      if (!p || !p.s) return;
      this.remote = p.s;
      this.remoteLv = Math.max(0, Math.min(1, Number(p.lv) || 0));
      this.remoteAt = Date.now();
    });
  }

  /** 设置变了（外观/主题/颜色）：换渲染器或换颜色 */
  restyle() {
    const r = makeOrb(this.cv, this.orb, this.look, { rad: PET_RAD });
    this.orb = r.orb;
    this.look = r.look;
    this.cv = r.cv;
  }

  /** 现在该是什么状态：小窗心跳超过 2 秒没来就当它关了 */
  state(): OrbState {
    if (this.remote !== 'idle' && Date.now() - this.remoteAt > 2000) this.remote = 'idle';
    return this.remote;
  }

  /** 每帧调；自己限帧。返回这帧画没画 */
  draw(t: number): boolean {
    if (!this.orb || orbBroken(this.orb)) this.restyle();
    const o = this.orb!;
    const s = this.state();
    o.state = s;
    o.level = s === 'listen' || s === 'speak' ? this.remoteLv : 0;
    const cap = s === 'idle' ? Math.min(30, orbFps(o)) : orbFps(o);
    if (t - this.last < 1000 / cap - 2) return false;
    this.last = t;
    o.draw(t);
    return true;
  }

  clear() {
    if (this.orb instanceof GlOrbRenderer) this.orb.clear();
    else if (this.orb) { const g = this.cv.getContext('2d'); if (g) g.clearRect(0, 0, this.cv.width, this.cv.height); }
    this.last = 0;
  }
}

/**
 * 角色列表 / 聊天头像用的缩略图：用当前外观同一套画法画一张待机图，登记成 orb_idle（2026-12-15 起不再是写死的灰色网格）。
 * 每个窗口启动时画一次；外观、配色、颜色变了再画一次（store 订阅在各窗口的 view 之前登记，view 重绘时拿到的就是新图）。
 * 比例 4:5，跟没有锚点的角色卡片一样。
 */
let thumbSig = '';
export function registerOrbThumb() {
  const draw = () => {
    const o = orbCfg();
    const sig = [o.look, o.glVivid, orbColor(), o.meshTheme, o.meshBg].join('|');
    if (sig === thumbSig) return;
    thumbSig = sig;
    try { registerSprite(ORB_SPRITE, orbSnapshot(200, 250, 0.4)); }
    catch { /* 画不出来就用空图，列表里只是没有缩略图 */ }
  };
  draw();
  subscribe(draw);
}
