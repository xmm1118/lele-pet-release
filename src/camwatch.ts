/**
 * 摄像头专注识别（她 2026-12-04 同意）：设置里「摄像头看我专心吗」，默认关。
 *  - 只在番茄钟专注阶段开摄像头；休息、暂停、没在专注时把摄像头关掉（灯随之灭）。
 *  - 全部在本机识别：MediaPipe Face Landmarker（Apache-2.0）的 WASM + 模型都在 public/mediapipe/，不走 CDN；
 *    画面只在内存里一帧一帧地看，不存、不上传。
 *  - 约 2 帧/秒，识别三种：离座（一直看不到脸）、低头看手机（头往下低得多且持续）、打瞌睡（PERCLOS 高且持续）。
 *  - 触发后交给桌宠（views/pet.ts）走分心提醒那道闸（rhythm/gate.ts），并记进当天统计（camstats.ts）。
 *  - 打不开摄像头（没有 / 拒绝 / 被占用）：自动把开关关掉，原因写进设置（monitor.camWhy）。
 * 不做「精力打分」。
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { getStore, mutate, nowMs } from './store';
import { recordCam, type CamKind } from './camstats';

/* ───────── 阈值（都在这里改） ───────── */
/** 看几次 / 秒：0.5 秒一帧 ≈ 2 fps */
export const CAM_FRAME_MS = 500;
/** 摄像头分辨率（小一点省电，识别够用） */
export const CAM_W = 320;
export const CAM_H = 240;
/** 离座：连续看不到脸超过 60 秒 */
export const AWAY_MS = 60_000;
/** 低头看手机：头比「平时看屏幕」再往下低超过这么多度 */
export const PHONE_PITCH_DEG = 20;
/** …且持续超过 30 秒 */
export const PHONE_MS = 30_000;
/** 低头时脸偶尔丢一两帧（手机挡住 / 低太多）不算断，空档最多这么久 */
export const PHONE_GAP_MS = 4_000;
/** 一帧算「闭眼」：左右眼 eyeBlink 平均分超过它 */
export const EYE_CLOSED = 0.55;
/** PERCLOS 统计窗口：最近 10 秒里闭眼帧的比例 */
export const PERCLOS_WIN_MS = 10_000;
/** PERCLOS 超过它算「眼睛大多闭着」 */
export const PERCLOS_HIGH = 0.7;
/** …且持续超过 20 秒才算打瞌睡 */
export const DOZE_MS = 20_000;
/** 键盘鼠标在这么多秒内动过 → 不算看手机 / 打瞌睡（低头看键盘打字、眼睛往下看时 eyeBlink 也会偏高，照片实测
 *  往下看手机 0.58–0.70、真闭眼 0.62，单看眼睛分不开，所以要配合「手没在动」） */
export const INPUT_ACTIVE_S = 15;
/** 专注一开始先看这么久的头部角度当「平时看屏幕的样子」（摄像头装得高低不同，比绝对角度准） */
export const BASELINE_MS = 12_000;
/** 没量到基准前先用这个（度，向下为正） */
export const BASELINE_DEFAULT = 0;

/* ───────── 一帧的读数 → 判断（纯逻辑，可单测） ───────── */
/** idle：键盘鼠标多少秒没动（拿不到就不填，当作没在动） */
export interface CamSample { t: number; face: boolean; pitch: number; blink: number; idle?: number }
export type CamEvent = { kind: CamKind; t: number } | { kind: 'back'; t: number; awayMs: number };

export class CamJudge {
  private start = 0;
  private lastFace = 0;
  private awayFired = false;
  private awaySince = 0;
  private downSince = 0;
  private downLast = 0;
  private dozeSince = 0;
  private hist: { t: number; closed: boolean }[] = [];
  private base: number[] = [];
  baseline = BASELINE_DEFAULT;
  /** 最近一次读数（设置页 / 自检看） */
  last: { pitch: number; blink: number; perclos: number; face: boolean } = { pitch: 0, blink: 0, perclos: 0, face: false };

  reset(t: number) {
    this.start = t; this.lastFace = t; this.awayFired = false; this.awaySince = 0;
    this.downSince = 0; this.downLast = 0; this.dozeSince = 0; this.hist = []; this.base = []; this.baseline = BASELINE_DEFAULT;
  }

  push(s: CamSample): CamEvent[] {
    if (!this.start) this.reset(s.t);
    const out: CamEvent[] = [];
    const t = s.t;
    // 基准：开头一段时间里的头部角度中位数
    if (s.face && t - this.start < BASELINE_MS) {
      this.base.push(s.pitch);
      const b = [...this.base].sort((a, c) => a - c);
      this.baseline = Math.max(-15, Math.min(25, b[Math.floor(b.length / 2)]));
    }
    const dPitch = s.pitch - this.baseline;
    const active = s.idle != null && s.idle < INPUT_ACTIVE_S;
    const down = s.face && dPitch > PHONE_PITCH_DEG;

    // 离座 / 回来
    if (s.face) {
      if (this.awayFired) out.push({ kind: 'back', t, awayMs: t - this.awaySince });
      this.awayFired = false;
      this.lastFace = t;
    } else if (!this.awayFired && t - this.lastFace > AWAY_MS) {
      this.awayFired = true;
      this.awaySince = this.lastFace;
      out.push({ kind: 'away', t });
    }

    // 低头看手机：允许短暂丢脸
    if (down && !active) {
      if (!this.downSince || t - this.downLast > PHONE_GAP_MS) this.downSince = t;
      this.downLast = t;
      if (t - this.downSince > PHONE_MS) { out.push({ kind: 'phone', t }); this.downSince = t; }
    } else if (active || s.face || t - this.downLast > PHONE_GAP_MS) {
      this.downSince = 0;
    }

    // 打瞌睡：只看有脸、没在低头的帧（低头看手机时眼皮也会垂下来，不算闭眼）
    if (s.face && !down) this.hist.push({ t, closed: s.blink > EYE_CLOSED });
    while (this.hist.length && t - this.hist[0].t > PERCLOS_WIN_MS) this.hist.shift();
    const enough = this.hist.length >= (PERCLOS_WIN_MS / CAM_FRAME_MS) * 0.5;
    const perclos = this.hist.length ? this.hist.filter((h) => h.closed).length / this.hist.length : 0;
    if (active) { this.dozeSince = 0; } else if (enough && perclos >= PERCLOS_HIGH) {
      this.dozeSince ||= t;
      if (t - this.dozeSince > DOZE_MS) { out.push({ kind: 'doze', t }); this.dozeSince = 0; this.hist = []; }
    } else this.dozeSince = 0;

    this.last = { pitch: Math.round(dPitch), blink: Math.round(s.blink * 100) / 100, perclos: Math.round(perclos * 100) / 100, face: s.face };
    return out;
  }
}

/* ───────── 摄像头 + 模型 ───────── */
const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
let lmP: Promise<FaceLandmarker> | null = null;
let lastTs = 0;
/** 送给 detectForVideo 的时间戳必须一直变大（同一个识别器开关多次也一样） */
export function nextTs(): number { lastTs = Math.max(lastTs + 1, performance.now()); return lastTs; }

/** 加载 Face Landmarker（第一次约 1–3 秒；之后复用） */
export function loadLandmarker(): Promise<FaceLandmarker> {
  lmP ||= (async () => {
    const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const fs = await FilesetResolver.forVisionTasks(new URL(`${BASE}mediapipe/wasm`, location.href).href.replace(/\/$/, ''));
    return FaceLandmarker.createFromOptions(fs, {
      baseOptions: { modelAssetPath: new URL(`${BASE}mediapipe/face_landmarker.task`, location.href).href, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  })();
  lmP.catch(() => { lmP = null; });
  return lmP;
}

/**
 * 头往下低的角度（度，向下为正）。
 * MediaPipe 的变换矩阵按列存（data[列*4+行]），脸的「正前方」是第 3 列；低头 θ 时它是 (0, -sinθ, cosθ)，
 * 所以 θ = asin(-R[1][2]) = asin(-data[9])。
 */
export function pitchOf(m: { data: number[] } | undefined): number {
  if (!m || m.data.length < 16) return 0;
  return (Math.asin(Math.max(-1, Math.min(1, -m.data[9]))) * 180) / Math.PI;
}

export function blinkOf(c: { categories: { categoryName: string; score: number }[] } | undefined): number {
  if (!c) return 0;
  const g = (n: string) => c.categories.find((x) => x.categoryName === n)?.score ?? 0;
  return (g('eyeBlinkLeft') + g('eyeBlinkRight')) / 2;
}

/** 摄像头打不开的原因，说人话 */
export function camErrText(e: unknown): string {
  const n = (e as { name?: string })?.name || '';
  if (!navigator.mediaDevices?.getUserMedia) return '这台电脑的网页内核不支持摄像头';
  if (n === 'NotAllowedError' || n === 'SecurityError') return '摄像头权限被拒绝了（Windows：设置 → 隐私和安全性 → 摄像头，允许桌面应用使用；Mac：系统设置 → 隐私与安全性 → 摄像头）';
  if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return '没找到摄像头';
  if (n === 'NotReadableError' || n === 'TrackStartError') return '摄像头被别的软件占用了';
  if (n === 'AbortError') return '摄像头启动失败';
  return `摄像头打不开：${String((e as Error)?.message || e).slice(0, 60)}`;
}

/** 键盘鼠标空闲秒数：专注监测（monitor.ts）每 5 秒告诉这里一次；超过 20 秒没更新就当不知道 */
let idleS: { v: number; at: number } | null = null;
export function camInputIdle(sec: number) { idleS = { v: sec, at: nowMs() }; }
const idleNow = (t: number) => (idleS && t - idleS.at < 20_000 ? idleS.v + (t - idleS.at) / 1000 : undefined);

/** 一个看摄像头的小眼睛：start 开摄像头、stop 关（灯灭） */
export class CamEye {
  stream: MediaStream | null = null;
  video: HTMLVideoElement | null = null;
  private timer = 0;
  judge = new CamJudge();
  frames = 0;
  get on() { return !!this.stream; }

  async start(onEvents: (ev: CamEvent[]) => void): Promise<void> {
    if (this.stream) return;
    const lm = await loadLandmarker();
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: CAM_W }, height: { ideal: CAM_H }, frameRate: { ideal: 5, max: 10 }, facingMode: 'user' }, audio: false });
    this.stream = stream;
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.autoplay = true;
    v.srcObject = stream;
    this.video = v;
    await v.play().catch(() => { /* 有的内核不放也能读帧 */ });
    this.judge.reset(nowMs());
    this.frames = 0;
    this.timer = window.setInterval(() => {
      if (!this.video || this.video.readyState < 2) return;
      const ts = nextTs();
      let s: CamSample;
      try {
        const r = lm.detectForVideo(this.video, ts);
        const face = !!r.faceLandmarks?.length;
        const t = nowMs();
        s = { t, face, pitch: face ? pitchOf(r.facialTransformationMatrixes?.[0]) : 0, blink: face ? blinkOf(r.faceBlendshapes?.[0]) : 0, idle: idleNow(t) };
      } catch { return; }
      this.frames++;
      const ev = this.judge.push(s);
      if (ev.length) onEvents(ev);
    }, CAM_FRAME_MS);
    // 设备被拔掉 / 系统收回权限
    for (const tr of stream.getVideoTracks()) tr.addEventListener('ended', () => this.stop());
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    for (const tr of this.stream?.getTracks() || []) tr.stop();
    this.stream = null;
    if (this.video) { this.video.srcObject = null; this.video = null; }
  }
}

/* ───────── 接到桌宠 ───────── */
export interface CamHost {
  /** 识别到了（已经记进统计）；back 是离座后回来 */
  react(ev: CamEvent): void;
  /** 摄像头开不了，已经自动关掉开关 */
  failed(why: string): void;
}

export const camOn = () => {
  const m = (getStore().settings as unknown as { monitor?: { cam?: boolean | string } }).monitor;
  return m?.cam === true || m?.cam === 'true';
};
/** 现在该不该开着：开关开 + 番茄专注中（不是暂停、不是试玩） */
export function camWanted(): boolean {
  const p = getStore().pomo;
  return camOn() && p.phase === 'focus' && !p.paused && !p.trial && !getStore().trial.active;
}

/** 把开关关掉并写上原因（设置窗读 monitor.camWhy 显示） */
export async function camDisable(why: string) {
  await mutate((d) => {
    const x = d.settings as unknown as { monitor?: Record<string, unknown> };
    x.monitor = { ...(x.monitor || {}), cam: false, camWhy: why };
  });
}

let eye: CamEye | null = null;
let starting = false;
export function camState() { return { on: !!eye?.on, frames: eye?.frames || 0, last: eye?.judge.last, baseline: eye?.judge.baseline }; }

export function startCamWatch(host: CamHost) {
  if (eye) return;
  eye = new CamEye();
  const tick = async () => {
    if (!eye || starting) return;
    const want = camWanted();
    if (!want && eye.on) eye.stop();
    if (want && !eye.on) {
      starting = true;
      try {
        await eye.start((evs) => {
          for (const ev of evs) {
            if (ev.kind !== 'back') void recordCam(ev.kind, ev.t);
            try { host.react(ev); } catch { /* 桌宠那边出错不影响识别 */ }
          }
        });
        if (!camWanted()) eye.stop(); // 加载模型那几秒里番茄已经停了
      } catch (e) {
        eye.stop();
        const why = e instanceof DOMException || !navigator.mediaDevices?.getUserMedia ? camErrText(e) : `识别模型加载失败：${String((e as Error)?.message || e).slice(0, 60)}`;
        await camDisable(why);
        host.failed(why);
      } finally { starting = false; }
    }
  };
  setInterval(() => void tick(), 2000);
  void tick();
}
