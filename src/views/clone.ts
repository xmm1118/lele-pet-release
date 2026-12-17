/**
 * 自由模式的「分身」和「伙伴」：只会在屏幕底边走、坐、被拖了会掉下来；不能对话，不记数据。
 * - 分身（?w=clone&n=3）：跟着主桌宠的角色。
 * - 伙伴（?w=clone&n=3&char=snake，窗口 clone-b3）：固定是另一个角色（她 2026-12-02「叫个伙伴来」）。
 * - 小伙伴（比格奇美拉，src/duo.ts 的 MINI_BUDDIES）：有帧图（chimera/<id>_sheet.webp，2026-12-16）就按帧画——站着呼吸/眨眼、
 *   偶尔坐下或趴着睡、四脚走路按帧挪、被拖用拎后颈帧、掉下来落地压扁弹一下；帧图读不出来回退单图 + CSS 走/跳/晃，再不行画彩色圆。
 *   还没合进来的角色（例：白厄 phn）也一样：先试全套图，再试 <id>_idle.webp，都没有就彩色圆，不报错。
 * 单击放个动作，双击自己回去；主桌宠菜单里「清掉分身」只收分身，伙伴在「🤝 叫个伙伴来」里单独送回去。
 * 和别的桌宠互动（打招呼、一起坐、追着跑…）在 src/buddy.ts，组合彩蛋在 src/duo.ts。
 */
import { BUILTIN_SHEETS, CELL_H, CELL_W, FREE_SHEETS, freeRow, getCodexPet, type CodexPet } from '../codex';
import { CHARS, charOf, spriteUrl } from '../chars';
import { miniOf } from '../duo';
import { CHIM_CELL, CHIM_ROWS, type ChimRow } from '../chimera';
import { getStore, subscribe } from '../store';
import { currentWindow, emit, IS_TAURI, listen, QS, setWinPos, setWinSize, winPos } from '../platform';
import { BUDDY_SIZES, visFrac } from '../vis';
import { mutate } from '../store';
import { startRoam, type Roamer } from '../roam';
import { keyForRow, loopCol, walkPlan } from '../clip';
import { clampCx, startDuo, type Pose, type PoseRow } from '../buddy';

export async function mountClone(el: HTMLElement) {
  document.documentElement.classList.add('transparent');
  el.innerHTML = `<div class="clone-stage"><div class="duo-say" id="say" hidden></div><div class="clone-body" id="cb"></div></div>`;
  const body = el.querySelector<HTMLElement>('#cb')!;
  const sayEl = el.querySelector<HTMLElement>('#say')!;
  let H = 170; // 角色框高（CSS 像素），分身窗口 200×230，伙伴 220×270（上面留地方冒气泡）；伙伴会按主桌宠身高重算（fitSize）
  /** 伙伴：固定角色；分身：跟主桌宠 */
  const fixedChar = (QS.get('char') || '').trim();
  const charId = () => fixedChar || getStore().settings.character;
  let sheet: CodexPet | null = null;
  let sprite = '';
  let curId = '';
  /** 单图模式：url 读不出来时 ok=false，画 color 的圆 */
  let single: { url: string; color: string; h: number; ok: boolean } | null = null;
  /** 奇美拉帧图：读出来 ok=true 才用，否则退回 single */
  let chim: { url: string; ok: boolean; calm: boolean; say: string[] } | null = null;
  const mkChim = (url: string, calm: boolean, say: string[]) => {
    const c = { url, ok: false, calm, say };
    const img = new Image();
    img.onload = () => { c.ok = img.naturalWidth >= CHIM_CELL.w * 2; };
    img.onerror = () => { c.ok = false; };
    img.src = url;
    return c;
  };
  const mkSingle = (url: string, color: string, h: number) => {
    const s = { url, color, h, ok: false };
    const img = new Image();
    img.onload = () => { s.ok = true; };
    img.onerror = () => { s.ok = false; };
    img.src = url;
    return s;
  };
  const load = async () => {
    const id = charId();
    curId = id;
    sheet = null;
    single = null;
    chim = null;
    const mini = miniOf(id);
    if (mini) {
      single = mkSingle(mini.url, mini.color, mini.height);
      if (mini.sheet) chim = mkChim(mini.sheet, !!mini.calm, mini.say);
      return;
    }
    if (!(id in CHARS) && !id.startsWith('codex:')) {
      // 角色还没合进这一版：先试全套图，没有就用待机单图 / 彩色圆
      try { sheet = await getCodexPet(`builtin:${id}`); } catch { sheet = null; }
      if (!sheet) single = mkSingle(`${import.meta.env.BASE_URL}chars/${id}_idle.webp`, '#9a8fd0', 150);
      return;
    }
    const c = charOf(id);
    if (c.codexId) sheet = await getCodexPet(c.codexId);
    else if (FREE_SHEETS.has(c.id)) sheet = await getCodexPet(`builtin:${c.id}_free`);
    else if (BUILTIN_SHEETS.has(c.id)) sheet = await getCodexPet(`builtin:${c.id}`);
    sprite = spriteUrl(c.sprites.idle);
  };
  await load();
  if (!fixedChar) subscribe(() => { if (charId() !== curId) load(); });
  let mainH = 0;
  /** 伙伴已经按主桌宠身高算过大小 */
  let sized = false;


  const seed = Math.random() * 30000; // 每只错开冒心心/蹦跳的时间
  const speed = 40 + Math.random() * 16;
  // 有套图的伙伴：走路也按帧挪（clip.ts walkPlan）
  const wplan = () => (chim?.ok ? walkPlan(CHIM_ROWS.walkR[1], speed, curId)
    : sheet && (sheet.frames[1] || 0) >= 2 ? walkPlan(sheet.frames[1], speed, realId()) : null);
  let roam: Roamer = startRoam({ footPad: () => 6, speed, walkPlan: wplan });
  /** 互动在演、自己在挪窗口：roam 停着 */
  let scripted = false;
  let selfMoveAt = 0;
  let pose: Pose | null = null;
  let heldUntil = 0;

  const realId = () => charOf(charId()).id;
  const isFreeSheet = () => FREE_SHEETS.has(realId()) && !charOf(charId()).codexId;
  /** 语义动作 → 精灵图的行 */
  const rowOf = (r: PoseRow, t: number): number => {
    const free = isFreeSheet();
    switch (r) {
      case 'walkR': return 1;
      case 'walkL': return 2;
      case 'wave': return 3;          // 有自由套图的角色这行是冒心心
      case 'jump': return 4;
      case 'sit': return free ? freeRow('sit', t, realId()) : 6;
      case 'think': return free ? 3 : 8;
      case 'held': return free ? freeRow('held', t, realId()) : 4;
      default: return 0;
    }
  };

  /* 奇美拉帧动画 */
  let sitKind: 'sit' | 'sleep' = 'sit';
  let sitLock: 'sit' | 'sleep' | null = null;   // 只给浏览器自检用
  let lastMode = '';
  const chimCell = (row: ChimRow, col: number) => [CHIM_ROWS[row][0], col % CHIM_ROWS[row][1]] as const;
  const drawChim = (t: number, mode: string, held: boolean, p: Pose | null) => {
    const c = chim!;
    const h = sized ? H : 110;
    const w = (h * CHIM_CELL.w) / CHIM_CELL.h, k = h / CHIM_CELL.h;
    if (mode !== lastMode) {
      // 每次坐下决定：坐着发呆还是趴下睡（比格夜更爱睡）
      if (mode === 'sit') sitKind = sitLock || (Math.random() < (c.calm ? 0.65 : 0.4) ? 'sleep' : 'sit');
      lastMode = mode;
    }
    const tt = t + seed;
    const blink = tt % 5600 < 160;
    let cell: readonly [number, number];
    let rot = 0, origin = '50% 100%', sy = 1;
    const walking = (mode === 'walk' && !scripted && !p) ;
    if (held || p?.row === 'held') {
      const ms = c.calm ? 420 : 140;
      cell = chimCell('held', Math.floor(tt / ms));
      rot = Math.sin(t / (c.calm ? 260 : 95)) * (c.calm ? 2.5 : 6);
      origin = '50% 6%';
    } else if (mode === 'fall') {
      cell = chimCell('fall', 0);
      rot = Math.sin(t / 160) * 4;
    } else if (performance.now() - roam.landedAt < 380 && !p) {
      cell = chimCell('fall', 1);          // 落地：压扁弹一下
      const q = (performance.now() - roam.landedAt) / 380;
      sy = 1 + Math.sin(q * Math.PI) * 0.06;
    } else if (walking) {
      const n = CHIM_ROWS.walkR[1];
      cell = chimCell(roam.dir > 0 ? 'walkR' : 'walkL', roam.walkCol >= 0 ? roam.walkCol : Math.floor(tt / 120) % n);
    } else if (p?.row === 'walkL' || p?.row === 'walkR') {
      cell = chimCell(p.row, Math.floor(tt / 110));
    } else if (p?.row === 'wave') {
      cell = chimCell('pet', Math.floor(tt / 600));
    } else if (p?.row === 'jump') {
      cell = chimCell('howl', Math.floor(tt / 450));
    } else if (p?.row === 'sit' || p?.row === 'think') {
      cell = chimCell('sit', blink || p.row === 'think' ? 1 : 0);
    } else if (mode === 'sit' && !scripted) {
      cell = sitKind === 'sleep' ? chimCell('sleep', Math.floor(tt / 1100)) : chimCell('sit', blink || (c.calm && tt % 9000 > 6000) ? 1 : 0);
      if (sitKind === 'sleep') sy = 1 + Math.sin(tt / 700) * 0.015;
    } else {
      cell = chimCell('idle', blink ? 1 : 0);
      sy = 1 + Math.max(0, Math.sin(tt / 900)) * 0.012;   // 平时慢慢呼吸
    }
    body.style.width = `${w}px`;
    body.style.height = `${h}px`;
    body.style.backgroundImage = `url(${c.url})`;
    body.style.backgroundSize = `${CHIM_CELL.cols * CHIM_CELL.w * k}px ${CHIM_CELL.rows * CHIM_CELL.h * k}px`;
    body.style.backgroundPosition = `${-cell[1] * CHIM_CELL.w * k}px ${-cell[0] * CHIM_CELL.h * k}px`;
    body.style.transformOrigin = origin;
    body.style.transform = `rotate(${rot.toFixed(1)}deg) scaleY(${sy.toFixed(3)})`;
  };

  const draw = () => {
    const t = performance.now();
    const mode = roam.mode;
    const held = mode === 'held' || t < heldUntil;
    const p = pose && t < pose.until ? pose : null;
    if (chim?.ok) {
      drawChim(t, mode, held, p);
    } else if (single) {
      // 单图小伙伴：走 = 一颠一颠 + 左右歪，跳 = 往上蹦，坐 = 压扁一点，挥手 = 左右晃，被拎 = 吊着晃
      const h = sized ? H : single.h;
      const walking = (mode === 'walk' && !scripted) || p?.row === 'walkL' || p?.row === 'walkR';
      let ty = 0, rot = 0, sy = 1;
      if (held || p?.row === 'held') rot = Math.sin(t / 95) * 9;
      else if (walking) { ty = -Math.abs(Math.sin(t / 110)) * 7; rot = Math.sin(t / 110) * 6; }
      else if (p?.row === 'jump' || mode === 'fall') ty = -Math.abs(Math.sin(t / 130)) * 26;
      else if (p?.row === 'wave') rot = Math.sin(t / 120) * 10;
      else if (p?.row === 'think') rot = 8;
      else if (p?.row === 'sit' || (mode === 'sit' && !scripted)) sy = 0.88;
      else ty = -Math.max(0, Math.sin((t + seed) / 900)) * 2;   // 平时轻轻呼吸
      body.style.width = `${h}px`;
      body.style.height = `${h}px`;
      body.style.backgroundImage = single.ok
        ? `url(${single.url})`
        : `radial-gradient(circle at 38% 42%, #fff 0 5%, transparent 6%), radial-gradient(circle at 62% 42%, #fff 0 5%, transparent 6%), radial-gradient(circle at 50% 55%, ${single.color} 0 40%, rgba(0,0,0,.18) 41% 43%, transparent 44%)`;
      body.style.backgroundSize = 'contain';
      body.style.backgroundPosition = 'center bottom';
      body.style.transformOrigin = '50% 100%';
      body.style.transform = `translateY(${ty.toFixed(1)}px) rotate(${rot.toFixed(1)}deg) scaleY(${sy})`;
    } else if (sheet) {
      const w = (H * CELL_W) / CELL_H, sx = w / CELL_W;
      let row = 0;
      const free = isFreeSheet();
      if (p?.art && !held) {
        // 互动用的额外横图（leap：无限张手接住/抱着 wx_catch.webp），不在正面图里
        body.style.width = `${w}px`;
        body.style.height = `${H}px`;
        body.style.backgroundImage = `url(${p.art.url})`;
        body.style.backgroundSize = `${p.art.n * CELL_W * sx}px ${CELL_H * sx}px`;
        body.style.backgroundPosition = `${-p.art.col * CELL_W * sx}px 0px`;
        body.style.transformOrigin = '50% 100%';
        body.style.transform = 'none';
        requestAnimationFrame(draw);
        return;
      }
      if (p?.row && !held) row = rowOf(p.row, t + seed);
      else if (mode === 'walk' && !scripted) row = roam.dir > 0 ? 1 : 2;
      else if (free) row = freeRow(held ? 'held' : scripted ? 'idle' : mode, t + seed, realId());
      else if (mode === 'fall' || held) row = 4;
      else if (mode === 'sit' && !scripted) row = 0;
      if (row >= sheet.rows) row = 0;
      const n = sheet.frames[row] || sheet.frames[0] || 1;
      // 走路按帧挪的那一格；别的行按 clip.ts 的每帧时长表（关键姿势多停一下）
      const ck = row === 0 ? null : keyForRow(row, free ? 'free' : 'std', realId());
      let col = mode === 'walk' && !scripted && !p && roam.walkCol >= 0 ? roam.walkCol % n
        : ck ? loopCol(ck, n, t + seed, realId()) : Math.floor(t / 260) % n;
      // 互动直接点名的一格（leap：猫起跳/星星眼/趴头顶）
      if (p?.cell && !held && p.cell[0] < sheet.rows) [row, col] = p.cell;
      body.style.width = `${w}px`;
      body.style.height = `${H}px`;
      body.style.backgroundImage = `url(${sheet.sheet})`;
      body.style.backgroundSize = `${8 * CELL_W * sx}px ${sheet.rows * CELL_H * sx}px`;
      body.style.backgroundPosition = `${-col * CELL_W * sx}px ${-row * CELL_H * sx}px`;
      body.style.transformOrigin = held ? '50% 6%' : '50% 100%';   // 被拎：绕头顶晃；互动的歪/蹭/放大：以脚底为轴
      body.style.transform = held ? `rotate(${Math.sin(t / 95) * 6}deg)` : 'none';
    } else {
      body.style.width = `${H * 0.62}px`;
      body.style.height = `${H}px`;
      body.style.backgroundImage = `url(${sprite})`;
      body.style.backgroundSize = 'contain';
      body.style.backgroundPosition = 'center bottom';
      const walking = (mode === 'walk' && !scripted) || p?.row === 'walkL' || p?.row === 'walkR';
      const bob = walking ? Math.abs(Math.sin(t / 140)) * -5 : p?.row === 'jump' ? -Math.abs(Math.sin(t / 120)) * 14 : 0;
      const tilt = walking ? Math.sin(t / 140) * 4 : held ? Math.sin(t / 95) * 7 : p?.row === 'wave' ? Math.sin(t / 160) * 6 : 0;
      body.style.transformOrigin = held ? '50% 6%' : '50% 100%';
      body.style.transform = `translateY(${bob}px) rotate(${tilt}deg)`;
    }
    requestAnimationFrame(draw);
  };
  draw();
  // 浏览器预览自检（?w=clone&char=byeye）：__clone.pose('jump') / __clone.mode('sit'|'fall'|'held'|'walk', dir) / __clone.land()
  if (!IS_TAURI) (window as unknown as { __clone: unknown }).__clone = {
    pose: (row: PoseRow, ms = 60000) => { pose = { row, until: performance.now() + ms }; },
    mode: (m: Roamer['mode'], dir: 1 | -1 = 1) => { roam.stop(); scripted = false; pose = null; roam.mode = m; roam.dir = dir; roam.walkCol = -1; },
    sit: (k: 'sit' | 'sleep') => { roam.stop(); scripted = false; pose = null; roam.mode = 'sit'; lastMode = 'sit'; sitKind = k; sitLock = k; },
    land: () => { roam.landedAt = performance.now() - 120; roam.mode = 'idle'; },
    ok: () => !!chim?.ok,
  };

  const win = currentWindow();
  const label = win?.label || `clone-${fixedChar ? 'b' : ''}${QS.get('n') || '0'}`;

  /* 伙伴大小（她 2026-12-02）：角色本身的身高 = 主桌宠站着时的身高 × 这个伙伴的大小档（小 0.8 / 中 1 / 大 1.25，记在 settings.buddySize） */
  const sizeK = () => Math.min(1.6, Math.max(0.5, getStore().settings.buddySize?.[fixedChar] ?? 1));
  const bodyW = (h: number) => (chim?.ok ? (h * CHIM_CELL.w) / CHIM_CELL.h : single ? h : sheet ? (h * CELL_W) / CELL_H : h * 0.62);
  const fitSize = async () => {
    if (!fixedChar || !mainH) return;
    const f = chim?.ok ? CHIM_CELL.standH / CHIM_CELL.h : single ? await visFrac(single.url, 'contain') : sheet ? await visFrac(sheet.sheet, 'cell') : await visFrac(sprite, 'full');
    const want = Math.round(Math.min(460, Math.max(60, (mainH * sizeK()) / f)));
    if (sized && Math.abs(want - H) < 2) return;
    H = want;
    sized = true;
    // 窗口跟着变：宽至少 220，高 = 角色 + 上面冒气泡的地方；脚底和中心不动
    const nw = Math.max(220, Math.round(bodyW(H) + 50)), nh = Math.round(H + 100);
    if (!IS_TAURI || !win) return;
    try {
      const p = await winPos();
      if (Math.abs(p.w / p.sf - nw) < 2 && Math.abs(p.h / p.sf - nh) < 2) return;
      await setWinSize(nw, nh);
      selfMoveAt = performance.now();
      await setWinPos(p.x + (p.w - nw * p.sf) / 2, p.y + (p.h - nh * p.sf));
      // 自己溜达的那套记着旧窗口大小，重开一个（在演互动就等演完 release 时重开）
      if (!scripted) { roam.stop(); roam = startRoam({ footPad: () => 6, speed, walkPlan: wplan }); }
    } catch { /* 窗口关了 */ }
  };
  if (fixedChar) {
    await listen<{ h: number }>('main-h', (p) => { if (p?.h && Math.abs(p.h - mainH) > 1) { mainH = p.h; void fitSize(); } });
    subscribe(() => void fitSize());
    setTimeout(() => void emit('main-h-ask', {}), 300);
  }

  /* 拖 / 单击 / 双击：动了 5 像素才算拖（交给系统拖窗口，松手后由 roam 让它掉下来） */
  let down: { x: number; y: number } | null = null;
  let clickT = 0;
  let shotN = 0;
  body.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    down = { x: e.screenX, y: e.screenY };
  });
  body.addEventListener('pointermove', (e) => {
    if (!down || !(e.buttons & 1)) return;
    if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 5) {
      down = null;
      heldUntil = performance.now() + 400;
      roam.held();
      win?.startDragging().catch(() => {});
    }
  });
  body.addEventListener('pointerup', () => {
    if (!down) return;
    down = null;
    // 单击：放个动作（等一下，看是不是双击）
    clearTimeout(clickT);
    clickT = window.setTimeout(() => {
      const rows: PoseRow[] = ['wave', 'jump', 'think'];
      const row = rows[shotN++ % rows.length];
      pose = { row, until: performance.now() + 2200 };
      // 奇美拉：摸一下眯眼 / 嗷呜一声（只会「嗷呜」）/ 坐下
      if (chim?.ok && row === 'jump') say(chim.say[Math.floor(Math.random() * chim.say.length)], 1500);
    }, 260);
  });
  body.addEventListener('dblclick', () => { clearTimeout(clickT); win?.close(); });
  // 伙伴右键：换大小 小 → 中 → 大（记住这个角色的大小）
  if (fixedChar) body.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const cur = sizeK();
    const i = BUDDY_SIZES.findIndex(([k]) => Math.abs(k - cur) < 0.01);
    const [k, name] = BUDDY_SIZES[(i + 1) % BUDDY_SIZES.length];
    void mutate((d) => { d.settings.buddySize = { ...(d.settings.buddySize || {}), [fixedChar]: k }; });
    say(`变${name}啦`, 1500);
  });
  if (win) win.onMoved(() => {
    if (performance.now() - selfMoveAt < 160 || roam.selfMoving()) return;
    heldUntil = performance.now() + 400;
    roam.held();
  });
  // 「清掉分身」只收分身，伙伴留着
  await listen('close-clones', () => { if (!fixedChar) win?.close(); });

  /* 气泡（伙伴不能对话，只在和别的桌宠互动时冒一句） */
  let sayT = 0;
  const say = (text: string, ms: number) => {
    if (!text) return;
    sayEl.textContent = text;
    sayEl.hidden = false;
    clearTimeout(sayT);
    sayT = window.setTimeout(() => { sayEl.hidden = true; }, ms);
  };

  /* 互动时自己挪窗口 */
  // 用排版框（offsetLeft/Top/Width/Height）量，不受 CSS scale/translate 影响：leap 里猫缩小时落点照样算得准
  const bodyCenterOff = () => {
    let x = 0, y = 0;
    for (let e: HTMLElement | null = body; e; e = e.offsetParent as HTMLElement | null) { x += e.offsetLeft; y += e.offsetTop; }
    if (!body.offsetWidth) { const r = body.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, hw: r.width / 2 }; }
    return { x: x + body.offsetWidth / 2, y: y + body.offsetHeight / 2, hw: body.offsetWidth / 2 };
  };
  const winXY = async () => {
    if (!win) return { x: 0, y: 0, sf: 1 };
    const [p, sf] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
    return { x: p.x, y: p.y, sf };
  };
  const moveWin = async (x: number, y: number) => { selfMoveAt = performance.now(); await setWinPos(x, y).catch(() => {}); };

  const freeze = () => {
    if (scripted) return;
    scripted = true;
    roam.stop();
  };
  const release = () => {
    if (!scripted) return;
    scripted = false;
    roam = startRoam({ footPad: () => 6, speed, walkPlan: wplan });   // 重新读位置；在半空就掉下来
  };

  await startDuo({
    label,
    char: charId,
    bodyEl: () => body,
    fxEl: () => body,
    canMove: () => IS_TAURI && !!win,
    held: () => roam.mode === 'held' || performance.now() < heldUntil,
    say,
    pose: (p) => { pose = p; },
    freeze,
    release,
    grounded: () => roam.mode !== 'fall' && roam.mode !== 'held',
    raise: () => { if (win) void win.setAlwaysOnTop(false).then(() => win.setAlwaysOnTop(true)).catch(() => {}); },
    async walkTo(cx, spd, maxMs, abort) {
      const w0 = await winXY();
      const off = bodyCenterOff();
      let x = w0.x;
      const y = w0.y;
      const target = await clampCx(cx, y + off.y * w0.sf, off.hw * w0.sf);
      const end = performance.now() + maxMs;
      let last = performance.now();
      while (performance.now() < end && !abort()) {
        const t = performance.now();
        const dt = Math.min(0.1, (t - last) / 1000);
        last = t;
        const cur = x + off.x * w0.sf;
        const dx = target - cur;
        if (Math.abs(dx) < 4 * w0.sf) break;
        const step = Math.sign(dx) * Math.min(Math.abs(dx), spd * w0.sf * dt);
        x += step;
        pose = { row: step < 0 ? 'walkL' : 'walkR', until: t + 200 };
        await moveWin(x, y);
        await new Promise((r) => setTimeout(r, 33));
      }
      pose = null;
    },
    async path(fn, ms, rowFn, abort) {
      const w0 = await winXY();
      const off = bodyCenterOff();
      const t0 = performance.now();
      let prevX = fn(0).cx;
      while (!abort()) {
        const k = Math.min(1, (performance.now() - t0) / ms);
        const p = fn(k);
        pose = { ...(pose || {}), row: rowFn(k, p.cx - prevX), until: performance.now() + 250 };
        prevX = p.cx;
        await moveWin(p.cx - off.x * w0.sf, p.cy - off.y * w0.sf);
        if (k >= 1) break;
        await new Promise((r) => setTimeout(r, 33));
      }
    },
  });

  // 只有身子那块能点，其它地方点穿到下面的窗口
  if (IS_TAURI && win) {
    const { cursorPosition } = await import('@tauri-apps/api/window');
    let ignoring: boolean | null = null;
    setInterval(async () => {
      try {
        const [c, p, sf] = await Promise.all([cursorPosition(), win.outerPosition(), win.scaleFactor()]);
        const r = body.getBoundingClientRect();
        const lx = (c.x - p.x) / sf, ly = (c.y - p.y) / sf;
        const inside = lx >= r.left && lx <= r.right && ly >= r.top && ly <= r.bottom;
        if (ignoring !== !inside) { ignoring = !inside; await win.setIgnoreCursorEvents(!inside); }
      } catch { /* 窗口关了 */ }
    }, 90);
  }
}
