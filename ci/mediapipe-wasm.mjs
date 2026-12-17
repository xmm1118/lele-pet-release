// 摄像头专注识别（src/camwatch.ts）用的 MediaPipe WASM：构建前从 node_modules 拷进 public/mediapipe/wasm/，
// 跟着安装包走、不走 CDN。wasm 约 14 MB，不进 git（.gitignore），每次 npm run dev / build 前自动拷。
import fs from 'node:fs';
import path from 'node:path';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dst = 'public/mediapipe/wasm';
fs.mkdirSync(dst, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  const a = path.join(src, f), b = path.join(dst, f);
  if (!fs.existsSync(a)) { console.error(`缺 ${a}：先 npm ci`); process.exit(1); }
  const sa = fs.statSync(a);
  if (fs.existsSync(b) && fs.statSync(b).size === sa.size) continue;
  fs.copyFileSync(a, b);
}
if (!fs.existsSync('public/mediapipe/face_landmarker.task')) { console.error('缺 public/mediapipe/face_landmarker.task'); process.exit(1); }
console.log('mediapipe wasm ok');
