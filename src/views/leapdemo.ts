/**
 * 「奔向师父」预览（?w=leapdemo）：只给浏览器自检/录关键帧用，不在 Tauri 里开。
 * 真桌宠里两只各在自己的窗口（src/buddy.ts perform 'leap'）；这里把两只画在一页上，
 * 用同一套几何（src/leap.ts）和同一份图表（src/duo.ts LEAP_ART）按时间轴摆，方便看动作顺不顺。
 * window.__leap.at(ms) 定到某一刻；__leap.play() 从头放。
 */
import { CELL_H, CELL_W } from '../codex';
import { LEAP_PERCH_LINE, linesFor } from '../duo';
import { arc, bez, catcherOf, chestPt, easeIO, easeOut, headPt, jumpCell, jumperOf, LEAP_T, leapScale, loopPick, perchCell, shoulderPt, type Box, type Pt } from '../leap';

export function mountLeapDemo(el: HTMLElement) {
  const B = import.meta.env.BASE_URL;
  const W = 1000, GROUND = 400, H = 230, BW = (H * CELL_W) / CELL_H;
  el.innerHTML = `<div id="ld" style="position:relative;width:${W}px;height:440px;background:linear-gradient(#eef3f8,#dfe8ef);overflow:hidden;font-family:sans-serif">
    <div style="position:absolute;left:0;right:0;top:${GROUND}px;height:2px;background:#9aa9b5"></div>
    <div id="wx" style="position:absolute;width:${BW}px;height:${H}px;background-repeat:no-repeat;transform-origin:50% 100%"></div>
    <div id="xh" style="position:absolute;width:${BW}px;height:${H}px;background-repeat:no-repeat;transform-origin:50% 100%"></div>
    <div id="sw" class="duo-say" hidden style="position:absolute"></div><div id="sx" class="duo-say" hidden style="position:absolute"></div>
    <div id="cap" style="position:absolute;left:10px;top:8px;font-size:14px;color:#456"></div></div>`;
  const css = document.createElement('style');
  css.textContent = `.duo-say{padding:4px 10px;border-radius:12px;background:#fffdf7;border:2px solid #4f8a3c;font-size:14px;white-space:nowrap;transform:translateX(-50%)}`;
  document.head.appendChild(css);
  const wxEl = el.querySelector<HTMLElement>('#wx')!, xhEl = el.querySelector<HTMLElement>('#xh')!;
  const sw = el.querySelector<HTMLElement>('#sw')!, sx = el.querySelector<HTMLElement>('#sx')!, cap = el.querySelector<HTMLElement>('#cap')!;
  const C = catcherOf('wx')!, J = jumperOf('xh')!;
  const [la, lb] = linesFor('leap', 'xh', 'wx');
  const k = BW / CELL_W;
  const sheetCell = (e: HTMLElement, url: string, rows: number, n: number, r: number, c: number) => {
    e.style.backgroundImage = `url(${url})`;
    e.style.backgroundSize = `${n * CELL_W * k}px ${rows * CELL_H * k}px`;
    e.style.backgroundPosition = `${-c * CELL_W * k}px ${-r * CELL_H * k}px`;
  };
  const WX = `${B}chars/wx_sheet.webp`, XH = `${B}chars/xh_sheet.webp`, ART = `${B}chars/${C.art}`;
  // 时间轴（毫秒）
  const T = { run: 0, crouch: 1800, jump: 2060, arms: 2060 + LEAP_T.jump, climb: 0, perch: 0, down: 0, end: 0 };
  T.climb = T.arms + LEAP_T.arms; T.perch = T.climb + LEAP_T.climb; T.down = T.perch + 9000; T.end = T.down + LEAP_T.down;
  const wx0 = 280;
  const wxBox = (t: number): Box => {
    // 猫在头顶时师父慢慢往右走 90px 再走回来一点
    let dx = 0;
    if (t > T.perch + 1500 && t < T.down) dx = Math.min(1, (t - T.perch - 1500) / 3500) * 90 - Math.max(0, Math.min(1, (t - T.perch - 5600) / 2400)) * 40;
    if (t >= T.down) dx = 50;
    return { x: wx0 + dx, y: GROUND - H, w: BW, h: H };
  };
  const wxWalking = (t: number) => (t > T.perch + 1500 && t < T.perch + 5000 ? 1 : t > T.perch + 5600 && t < T.perch + 8000 ? -1 : 0);
  const side = 1;
  const s = leapScale({ w: BW }, { w: BW }, J);
  const startX = 880;
  const runEnd: Pt = { x: wx0 + BW / 2 + side * 175, y: GROUND };
  const at = (e: HTMLElement, p: Pt, sc: number, flip: number) => {
    e.style.left = `${p.x - BW / 2}px`; e.style.top = `${p.y - H}px`;
    e.style.scale = `${(sc * flip).toFixed(3)} ${sc.toFixed(3)}`;
  };
  const bubble = (b: HTMLElement, text: string, p: Pt) => { b.hidden = !text; b.textContent = text; b.style.left = `${p.x}px`; b.style.top = `${p.y}px`; };

  function draw(t: number) {
    const wb = wxBox(t);
    // ── 无限
    const wcol = (c: number) => sheetCell(wxEl, ART, 1, C.n, 0, c);
    wxEl.style.left = `${wb.x}px`; wxEl.style.top = `${wb.y}px`;
    let phase = '';
    if (t >= T.run + 500 && t < T.arms) wcol(C.ready);
    else if (t >= T.arms && t < T.arms + LEAP_T.catchFlash) wcol(C.catchCol);
    else if (t >= T.arms && t < T.climb) wcol(C.hold[Math.floor((t - T.arms - LEAP_T.catchFlash) / 1400) % C.hold.length]);
    else if (t >= T.climb && t < T.climb + LEAP_T.climb * 0.6) wcol(C.hold[0]);
    else if (wxWalking(t)) sheetCell(wxEl, WX, 11, 8, wxWalking(t) > 0 ? 1 : 2, Math.floor(t / 150) % 8);
    else sheetCell(wxEl, WX, 11, 8, 0, [0, 1, 2, 3, 2, 1][Math.floor(t / 700) % 6]);
    // ── 小黑
    let p: Pt, sc = 1, flip = 1;
    if (t < T.crouch) {
      const q = Math.min(1, t / (T.crouch - 200));
      p = { x: startX + (runEnd.x - startX) * q, y: GROUND };
      sheetCell(xhEl, XH, 11, 8, 2, Math.floor(t / 90) % 8); phase = '跑过去';
    } else if (t < T.jump) {
      p = runEnd; sheetCell(xhEl, XH, 11, 8, ...J.jump[0]); phase = '蹲一下';
    } else if (t < T.arms) {
      const q = (t - T.jump) / LEAP_T.jump;
      p = arc(runEnd, chestPt(wb, C), 65, easeOut(q)); sc = 1 + (s - 1) * easeIO(q); flip = -1;
      sheetCell(xhEl, XH, 11, 8, ...jumpCell(J, q)); phase = '跳进怀里';
    } else if (t < T.climb) {
      p = chestPt(wb, C); sc = s; sheetCell(xhEl, XH, 11, 8, ...loopPick(J.arms, t - T.arms, 300)); phase = '被接住';
    } else if (t < T.perch) {
      const q = (t - T.climb) / LEAP_T.climb;
      p = bez(chestPt(wb, C), shoulderPt(wb, C, side), headPt(wb, C), easeIO(q)); p.y -= Math.abs(Math.sin(q * Math.PI * 6)) * 4; sc = s;
      sheetCell(xhEl, XH, 11, 8, q < 0.45 ? 1 : 2, Math.floor(t / 90) % 8); phase = '爬上头顶';
    } else if (t < T.down) {
      p = headPt(wb, C); sc = s; sheetCell(xhEl, XH, 11, 8, ...perchCell(J, t - T.perch)); phase = wxWalking(t) ? '趴在头顶跟着走' : '趴在头顶';
    } else {
      const q = Math.min(1, (t - T.down) / LEAP_T.down);
      const land = { x: wb.x + wb.w / 2 + side * 130, y: GROUND };
      p = arc(headPt(wb, C), land, 60, q); sc = s + (1 - s) * easeIO(q);
      sheetCell(xhEl, XH, 11, 8, ...(q < 1 ? jumpCell(J, q) : [0, 0] as [number, number])); phase = q < 1 ? '跳下来' : '落地';
    }
    at(xhEl, p, sc, flip);
    bubble(sx, t > 200 && t < 2600 ? la : t > T.perch + 500 && t < T.perch + 3500 ? LEAP_PERCH_LINE.xh : '', { x: p.x, y: p.y - H * sc - 34 });
    bubble(sw, t > T.arms + 250 && t < T.arms + 2850 ? lb : '', { x: wb.x + wb.w / 2 - 60, y: wb.y - 6 });
    cap.textContent = `${(t / 1000).toFixed(1)}s · ${phase}`;
  }
  let raf = 0;
  const api = {
    T,
    at(t: number) { cancelAnimationFrame(raf); draw(t); },
    play() { const t0 = performance.now(); const loop = () => { const t = performance.now() - t0; draw(t); if (t < T.end + 1500) raf = requestAnimationFrame(loop); }; loop(); },
  };
  (window as unknown as { __leap: typeof api }).__leap = api;
  api.at(0);
}
