# 第三方代码说明 / Third-party notices

乐乐桌宠的桌面原生部分参考并改写了下面两个开源桌宠项目的代码。许可证全文见 `third_party/`。

## 1. BongoCat — Apache License 2.0
- 来源：https://github.com/ayangweb/BongoCat ，标签 v1.1.0（Tauri v2 版本，commit 84f9f4ccfb11d8a4aefb9623934637878be0e384）
- Copyright ayangweb and BongoCat contributors
- 许可证：`third_party/BongoCat-LICENSE-Apache-2.0.txt`
- 用到的部分（均已改写，不是原样复制）：
  - `src-tauri/src/core/device.rs` 的 rdev 全局键鼠监听写法 → `src-tauri/src/lib.rs` `start_key_emitter`。改动：只在 KeyPress 时把计数 +1，不读取、不发送按键内容；不转发鼠标事件。
  - `src-tauri/src/plugins/window/src/commands/windows.rs` 的置顶加固（定时 `SetWindowPos(HWND_TOPMOST)`）→ `winhooks::start_topmost_keeper`。改动：用 windows-sys，间隔 300ms，只对桌宠窗口生效。
  - `src-tauri/src/lib.rs` 的 single-instance、autostart 插件接法，以及关窗改隐藏（`CloseRequested` → hide）。
  - `Cargo.lock`（依赖版本：tauri 2.10.3、tauri-plugin-autostart 2.5.1、tauri-plugin-single-instance 2.4.1、rdev kunkunsh 分支）与 `tauri.conf.json` / `tauri.windows.conf.json` 里的透明置顶窗口和 NSIS 配置（SimpChinese、sha256）。
- 依照 Apache-2.0 第 4 条：本文件即「修改说明」，被修改的文件里也写了来源注释。

## 2. WindowPet — MIT License
- 来源：https://github.com/SeakMengs/WindowPet （main 分支，commit aba8d3ab94d30f4f5abf92b3f3ec7dff50d3326b）
- Copyright (c) 2023 Seakmeng
- 许可证：`third_party/WindowPet-LICENSE-MIT.md`
- 用到的部分（思路移植到 Rust/TypeScript，已改写）：
  - `src/scenes/manager.ts` `InputManager`：轮询全局光标 → 对精灵做逐像素命中 → 切换 `setIgnoreCursorEvents`，以及「切到穿透前延迟 50ms」防抖。乐乐桌宠在 Rust 线程里做同样的判断（前端把精灵 alpha 遮罩发给 Rust）。
  - `src/scenes/Pets.ts` 的「宠物站在任务栏上方」：用屏幕工作区（去掉任务栏）的高度来摆放。

## 3. MediaPipe Tasks Vision + Face Landmarker 模型 — Apache License 2.0
- 来源：npm 包 `@mediapipe/tasks-vision` 1.2.3（https://github.com/google-ai-edge/mediapipe ），Copyright The MediaPipe Authors (Google LLC)
- 模型：`face_landmarker.task`（float16 / 版本 1），下载自 https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task ，sha256 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`；按 MediaPipe 模型卡以 Apache-2.0 发布
- 许可证：`third_party/MediaPipe-LICENSE-Apache-2.0.txt`
- 用到的部分（原样使用，未修改）：
  - `vision_bundle.mjs`（经 Vite 打进前端）与 `wasm/vision_wasm_internal.js`、`wasm/vision_wasm_internal.wasm`（构建前由 `ci/mediapipe-wasm.mjs` 拷进 `public/mediapipe/wasm/`）
  - `public/mediapipe/face_landmarker.task`
- 用途：设置里「摄像头看我专心吗」（默认关，`src/camwatch.ts`）。只在本机 WebView 里运行，模型和 WASM 跟着安装包走，不从网络下载；摄像头画面不保存、不上传。

## 4. 其它依赖
Tauri（MIT/Apache-2.0）、rdev（MIT）、windows-sys（MIT/Apache-2.0）、serde（MIT/Apache-2.0）、Vite（MIT）等按各自许可证使用，见 `src-tauri/Cargo.lock` 与 `package-lock.json`。

## 光球外观「流光丝 / 光环 / 虹彩液态」（2026-12-15）— 只参考了视觉效果，没有复制代码
- 视觉参考：React Bits（https://reactbits.dev ，https://github.com/DavidHDev/react-bits）的 Orb、Iridescence 等组件效果，以及 Apple Siri 新光球的观感。
- React Bits 的许可证是 MIT + Commons Clause（可以用、不能把它本身拿去卖）。`src/orb/glOrb.ts` 的着色器和渲染代码是自己写的纯 WebGL1，没有拷贝 React Bits 的源码，也没有引入 ogl。
- 以后如果直接借用 React Bits 的代码，要把它的版权和许可证全文放进 `third_party/`，并在这里写明用到哪一段；带 Commons Clause 的代码不能放进要收费出售的版本。

## 记录页「时间去哪了」与胶囊「现在在做什么」（2026-12-15）— Patina，MIT License，只借了思路和版式
- 来源：https://github.com/Ceceliaee/patina （Rust/GPUI 的本机时间追踪，MIT）
- 参考了 README 和截图里的版式与功能划分：今天页的分类占比环 + 每小时活动柱 + 最常用应用、历史页的时间线、数据页的年度热力图，以及迷你窗「当前活动 + 过去一小时时间线 + 小计时器」，还有「活跃时长不算离开/锁屏」的口径。
- 没有拷贝 Patina 的源码（它是 Rust/GPUI，乐乐桌宠这部分是 TypeScript + SVG/CSS 自己写的）：`src/activity.ts`（按天汇总、换天存档）、`src/views/activityView.ts`（图表）、`src/capAct.ts`（胶囊）。
- 以后如果直接借用 Patina 的代码，要把它的 MIT 许可证全文（含版权行）放进 `third_party/`，并在这里写明用到哪一段。
