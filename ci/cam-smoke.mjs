// 摄像头专注识别自检（不用真摄像头）：
//   npx vite --port 5179 &   然后   node ci/cam-smoke.mjs [chrome路径]
// Chrome 用 --use-fake-device-for-media-stream 给一路假画面：验证能加载模型、开关摄像头不报错、关掉后轨道真的停了。
// 可选 CAM_IMG_DIR=目录（front.jpg 正脸、down*.jpg 低头看手机）：用照片量一下低头角度的正负号。
// 判断逻辑（CamJudge）用合成读数跑一遍离座 / 回来 / 看手机 / 打瞌睡。
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
const exe = process.argv[2] || process.env.CHROME;
const url = process.env.CAM_URL || 'http://localhost:5179/ci/cam-smoke.html';
const imgDir = process.env.CAM_IMG_DIR || '';
const b = await chromium.launch({ executablePath: exe, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await b.newContext({ permissions: ['camera'] });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(String(e)));
p.on('console', (m) => { if (m.type() === 'error' && !/XNNPACK/.test(m.text())) errs.push(m.text().slice(0, 300)); });
if (imgDir) await p.route('**/__img/*', (r) => r.fulfill({ path: path.join(imgDir, path.basename(new URL(r.request().url()).pathname)) }));
await p.goto(url);
await p.waitForFunction(() => window.__ready, null, { timeout: 30000 });
const res = await p.evaluate(async (imgs) => {
  const C = window.__cam;
  const out = {};
  const t0 = performance.now();
  const lm = await C.loadLandmarker();
  out.modelMs = Math.round(performance.now() - t0);
  out.modelOk = !!lm;
  // 照片：量低头角度
  out.photos = {};
  // 照片一张张不连续，用 IMAGE 模式（VIDEO 模式会沿用上一张的脸框）
  const M = window.__mp;
  const lmi = imgs.length ? await M.FaceLandmarker.createFromOptions(await M.FilesetResolver.forVisionTasks(new URL('/mediapipe/wasm', location.href).href), { baseOptions: { modelAssetPath: '/mediapipe/face_landmarker.task', delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true }) : null;
  for (const f of imgs) {
    const im = new Image(); im.src = `/__img/${f}`; await im.decode();
    const r = lmi.detect(im);
    out.photos[f] = r.faceLandmarks.length ? { pitch: Math.round(C.pitchOf(r.facialTransformationMatrixes[0])), blink: Math.round(C.blinkOf(r.faceBlendshapes[0]) * 100) / 100 } : 'no face';
  }
  // 假摄像头：开 → 跑 3 秒 → 关；再开再关一次
  const eye = new C.CamEye();
  const cycles = [];
  for (let i = 0; i < 2; i++) {
    let evs = 0;
    await eye.start(() => { evs++; });
    const tracks = eye.stream.getVideoTracks();
    const label = tracks[0]?.label;
    await new Promise((r) => setTimeout(r, 3000));
    const frames = eye.frames;
    eye.stop();
    cycles.push({ label, frames, liveAfterStop: tracks.map((t) => t.readyState), streamNull: eye.stream === null, evs });
  }
  out.cycles = cycles;
  // 判断逻辑：合成读数（2 fps）
  const J = new C.CamJudge();
  const run = (secs, f) => { const ev = []; for (let k = 0; k < secs * 2; k++) { T += 500; ev.push(...J.push({ t: T, ...f(k) })); } return ev.map((e) => e.kind); };
  let T = 1_000_000;
  const log = {};
  log.calib = run(15, () => ({ face: true, pitch: 5, blink: 0.1 }));
  log.away = run(65, () => ({ face: false, pitch: 0, blink: 0 }));
  log.back = run(2, () => ({ face: true, pitch: 5, blink: 0.1 }));
  log.phone = run(35, (k) => (k % 10 === 0 ? { face: false, pitch: 0, blink: 0 } : { face: true, pitch: 32, blink: 0.8 }));
  log.shortPhone = run(20, () => ({ face: true, pitch: 32, blink: 0.8 }));
  log.reset = run(3, () => ({ face: true, pitch: 5, blink: 0.1 }));
  log.doze = run(35, (k) => ({ face: true, pitch: 8, blink: k % 5 === 0 ? 0.2 : 0.9 }));
  log.blinks = run(40, (k) => ({ face: true, pitch: 5, blink: k % 6 === 0 ? 0.9 : 0.1 }));
  // 一边打字一边低头 / 眼睛往下看（键盘 3 秒前还在动）：都不算
  log.typingDown = run(40, () => ({ face: true, pitch: 32, blink: 0.7, idle: 3 }));
  log.typingEyes = run(40, () => ({ face: true, pitch: 5, blink: 0.7, idle: 3 }));
  log.idleDoze = run(35, () => ({ face: true, pitch: 5, blink: 0.7, idle: 60 }));
  out.judge = log;
  // 接到番茄钟：开关开 + 专注 → 摄像头开；换成休息 → 关；本地统计能记
  const S = window.__store;
  const setPomo = (phase) => S.mutate((d) => { d.pomo = { ...d.pomo, phase, startedAt: Date.now(), endsAt: Date.now() + 25 * 60000, totalSec: 1500, task: 'x' }; d.trial = { ...d.trial, active: false }; });
  await S.mutate((d) => { d.settings.monitor = { ...(d.settings.monitor || {}), cam: true }; });
  const reacts = [];
  C.startCamWatch({ react: (e) => reacts.push(e.kind), failed: (w) => reacts.push('failed:' + w) });
  await setPomo('focus');
  await new Promise((r) => setTimeout(r, 5000));
  const onFocus = C.camState();
  await setPomo('break');
  await new Promise((r) => setTimeout(r, 3000));
  const onBreak = C.camState();
  await window.__camstats.recordCam('phone');
  out.flow = { onFocus: onFocus.on, framesFocus: onFocus.frames, onBreak: onBreak.on, reacts, today: window.__camstats.camToday(), note: window.__camstats.camNoteBetween(S.getStore(), Date.now() - 60000, Date.now()) };
  out.baseline = J.baseline;
  out.consts = { AWAY_MS: C.AWAY_MS, PHONE_PITCH_DEG: C.PHONE_PITCH_DEG, PHONE_MS: C.PHONE_MS, EYE_CLOSED: C.EYE_CLOSED, PERCLOS_WIN_MS: C.PERCLOS_WIN_MS, PERCLOS_HIGH: C.PERCLOS_HIGH, DOZE_MS: C.DOZE_MS, CAM_FRAME_MS: C.CAM_FRAME_MS };
  return out;
}, imgDir ? fs.readdirSync(imgDir).filter((f) => /\.jpe?g$/i.test(f)).sort() : []);
// 拒绝权限：开关应自动关掉并写上原因
{
  const b2 = await chromium.launch({ executablePath: exe, args: ['--use-fake-device-for-media-stream', '--deny-permission-prompts'] });
  const p2 = await (await b2.newContext()).newPage();
  p2.on('pageerror', (e) => errs.push('denied page: ' + String(e)));
  await p2.goto(url);
  await p2.waitForFunction(() => window.__ready, null, { timeout: 30000 });
  res.denied = await p2.evaluate(async () => {
    const C = window.__cam, S = window.__store;
    await S.mutate((d) => { d.settings.monitor = { ...(d.settings.monitor || {}), cam: true, camWhy: '' }; d.pomo = { ...d.pomo, phase: 'focus', startedAt: Date.now(), endsAt: Date.now() + 1500000, totalSec: 1500, task: 'x' }; d.trial = { ...d.trial, active: false }; });
    const fails = [];
    C.startCamWatch({ react: () => {}, failed: (w) => fails.push(w) });
    await new Promise((r) => setTimeout(r, 6000));
    const m = S.getStore().settings.monitor;
    return { cam: m.cam, camWhy: m.camWhy, fails, on: C.camState().on };
  });
  await b2.close();
}
res.errors = errs;
console.log(JSON.stringify(res, null, 1));
await b.close();
const j = res.judge;
const ok = res.modelOk && res.cycles.every((c) => c.frames > 2 && c.streamNull && c.liveAfterStop.every((s) => s === 'ended'))
  && j.away.join() === 'away' && j.back.join() === 'back' && j.phone.join() === 'phone' && j.shortPhone.length === 0 && j.doze.includes('doze') && j.blinks.length === 0 && j.typingDown.length === 0 && j.typingEyes.length === 0 && j.idleDoze.join() === 'doze' && res.flow.onFocus && !res.flow.onBreak && res.flow.today.phone >= 1 && res.denied.cam === false && !!res.denied.camWhy && !res.denied.on && !errs.length;
console.log(ok ? 'CAM SMOKE OK' : 'CAM SMOKE FAIL');
process.exit(ok ? 0 : 1);
