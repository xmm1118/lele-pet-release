import { jiaowuBriefLine } from '../jiaowu';
/**
 * 桌宠窗口：透明、无边框、置顶。
 * 状态：待机（呼吸/眨眼）· 打字 · 专注（番茄钟）· 提醒（气泡+弹跳）· 撒花 · 深夜犯困 · 贴边探头
 * 这个窗口也是「引擎」：番茄钟走时、到点提醒、按键次数入账都在这里做。
 */
import { KbMap, limbFor } from '../kbmap';
import { BAR_BTNS, BAR_DEFAULT } from '../petbar';
import { bindReorder, reordering } from '../reorder';
import { ANCHORS, CHARS, charOf, CHAR_ORDER, codexNames, spriteUrl, type CharDef, type CharId, type PetState } from '../chars';
import { clockFor } from '../chars';
import { Desk, DESK_TOP } from '../desk';
import { SnakeRenderer } from '../snake';
import { PetOrb } from '../orb/petOrb';
import { ORB_LOOKS, normLook, orbCfg, setOrb } from '../orb/orbCfg';
import { option, outfitFor } from '../outfit';
import { startRoam, type Roamer } from '../roam';
import { FREE_SHEETS, freeRow } from '../codex';
import { IDLE_TIER_MS, Picker, RowPlayer, idleTier, keyForRow, loopCol, onceMs, onceSeqDef, sampleSeq, walkPlan, type ClipKey, type PoolItem, type Seq } from '../clip';
import { CatPomo } from './catpomo';
import { startMonitor, onMonitorTick } from '../monitor';
import { capActHtml, swHtml, swReset, swToggle, swUsed } from '../capAct';
import { CAT_DEFS } from './catpomo';
import { beginPomo, bindPrep, prepHTML, skipPrep } from '../pomoPrep';
import { popText, startSysNotify, syncNotifyWatch, SYS_NOTIFY_OK } from '../sysnotify';
import { checkUpdate, installUpdate, onUpdState, updPct, updProgressHtml, type UpdateInfo, type UpdState } from '../update';
import { BUILTIN_SHEETS, CELL_H, CELL_W, gazeCell, getCodexPet, rowFor, type CodexPet } from '../codex';
import { completeTodo, fmtMMSS, pausePomo, pomoElapsedMin, stopPomo, tickPomo } from '../actions';
import { getStore, isOpenTodo, isoDay, mutate, now, nowMs, subscribe, todayStats, type StoreData, type TodoItem } from '../store';
import { startRecording, stopRecording, transcribe, recording } from '../ai';
import { shrinkImage } from '../meals';
import {
  IS_TAURI,
  QS,
  invoke,
  listen,
  emit,
  monitors,
  monAt,
  sameMon,
  roleOf,
  onMoved,
  openWindow,
  setWinPos,
  setWinSize,
  currentWindow,
  showSelf,
  startDrag,
  winPos,
  visibleFrac,
  bestMon,
  clampInto,
  onScaleChanged,
  autostart,
  autostartDiag,
  type CursorInfo,
  type MonitorInfo,
} from '../platform';
import { $, esc } from '../util';
import { weekHtml, weekData } from '../week';
import { postponeTodo } from '../actions';
import { pickHand } from '../handlines';
import { initPlay, playAsleep, playClick, playHitEls, playRow, sleepGate, perchActive, cancelPerch, handActive, toggleHand } from '../play';
import { fxCfg, setFx } from '../fxcfg';
import { initWallOnBoot, toggleWall, wallCfg } from '../wall';
import { playCfg } from '../playcfg';
import { Play, type PlayView } from '../fun';
import type { ActSheet } from '../fun/acts';
import { visFrac } from '../vis';
import { buddyPanelHtml, callPinned, onBuddyAct, onPeers, sendAllBuddies, startDuo, type Pose } from '../buddy';
import { eveningBrief, initRhythmPet, morningHint, onPetAct, petCardHtml, rhMenuBtn } from '../rhythm/nudge';
import { installRhythm } from '../rhythm/pethook';
import { installChatq } from '../chatq/card';
import { installVitals, vitalsBias, vitalsMenuLine, vitalsPet } from '../vitals';
import { awCardHtml, installAppWatch, onAwAct } from '../appwatch';
import { requestEdit } from '../rhythm/taskedit';
import { estimate as planEstimate, stuck as planStuck, today as todayPlan } from '../rhythm/today';
import { gateBusy, gateMark, gateOpen } from '../rhythm/gate';
import { camInputIdle, startCamWatch, type CamEvent } from '../camwatch';
import { srcName, EV_ICO, EV_TEXT, hm as agHm, type AgentTask } from '../agent';
import { bindCal, calEsc, calHtml, calDragging, calTest, capSummary, fixedDue } from '../cal/view';
import { hm as calHm } from '../cal/model';


const W = 300;
const H = 400;
/** 桌宠下面那排按钮的高度（窗口坐标，跟着一起缩放） */
const BAR = 40;
const WIN_H = H + BAR;
/** 当前缩放（0.5–1.5）：整个舞台 300×440 按它缩放，窗口也跟着变大变小，比例不变 */
let scale = 1;
let capsule = false;
let catPomo: CatPomo | null = null;
let capsuleBack: { x: number; y: number } | null = null;
// 胶囊展开（学岛仔：平时一条，单击展开待办+输入，右键快捷菜单；双击或 ↩ 还原桌宠）
let capOpen: '' | 'panel' | 'menu' | 'week' | 'sys' = '';
/** 胶囊里闪一下刚来的电脑通知 */
let capFlash: { text: string; until: number } | null = null;
const CAP_W = 380, CAP_H = 46, CAP_PANEL_H = 330, CAP_WEEK_H = 460;
/** 2026-12-12 胶囊单击展开周/月日历：窗口放宽 */
const CAP_CAL_W = 780, CAP_CAL_H = 560;
const CAP_MENU_H = SYS_NOTIFY_OK ? 330 : 290; // 2026-12-08 两两并成一行：面板/时间轴、今天待办/本周、记一条/现在做这件、设置/还原；另有 📨、🍅 各一行
let inputOpen = false;
let noticeOpen = false;
/** 下面那块面板现在放的是通知还是本周安排 */
let panelKind: 'notice' | 'week' | 'sys' | 'buddy' = 'notice';
let hoverUntil = 0;

let root: HTMLElement;
let char: CharDef;
let desk: Desk;
let snake: SnakeRenderer;
/** 「光球」角色（2026-12-13）：桌宠里画的那颗光球 */
let petOrb: PetOrb;
let orbDrawn = false;
const isOrb = () => !!char?.orbChar;
let codex: CodexPet | null = null;
let codexLoading = '';
let dragDir = 0;
let isFree = false;
let roamer: Roamer | null = null;
let dragDirUntil = 0;
let lastCursor: { x: number; y: number; sf: number } | null = null;
let gaze: { dx: number; dy: number } | null = null;
let pendingClicks = 0;
let isDesk = true;
let curSprite = '';
let state: PetState = 'idle';
let peek: '' | 'left' | 'right' = '';
let typingUntil = 0;
let celebrateUntil = 0;
let remind: { text: string; todoId?: string; until: number; agent?: string } | null = null;
/** 开工/收工小结气泡；left = 收工时今天还没做完的待办 */
let brief: { kind: 'start' | 'end'; text: string; left: string[]; until: number; rh?: 'pick' | 'review' } | null = null;
let say: { text: string; until: number } | null = null;
let menuOpen = false;
let tilt = { a: 0, x: 0, y: 0 };
let tiltTarget = { a: 0, x: 0, y: 0 };
let lastCursorMove = 0;
let pendingKeys = 0;
let sessionKeys = 0;
let mons: MonitorInfo[] = [];
let lastPhase = 'idle';
let sleepyShownFor = '';
/** 查到的新版本（🔔 面板里显示「立即更新」和下载进度） */
let petUpd: UpdateInfo | null = null;
let updSayAt = 0;
const DEMO = QS.get('demo') || '';

/* ───────── 精灵图 alpha（用来算点击遮罩） ───────── */
const alphaCache = new Map<string, { cols: number; rows: number; a: Uint8Array }>();
function loadAlpha(name: string) {
  if (alphaCache.has(name)) return;
  const img = new Image();
  img.onload = () => {
    const cols = 48;
    const rows = Math.max(8, Math.round((48 * img.naturalHeight) / img.naturalWidth));
    const c = document.createElement('canvas');
    c.width = cols;
    c.height = rows;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, cols, rows);
    const px = g.getImageData(0, 0, cols, rows).data;
    const a = new Uint8Array(cols * rows);
    for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3] > 12 ? 1 : 0; // 低阈值：猫毛半透明的边也算身上（她 2026-12-03 选不中、光标乱闪）
    alphaCache.set(name, { cols, rows, a });
  };
  img.src = spriteUrl(name);
}

export async function mountPet(el: HTMLElement) {
  root = el;
  document.documentElement.classList.add('transparent');
  el.innerHTML = `
  <div class="stage" id="stage">
  <div class="pet-root" id="petRoot">
    <canvas id="snakeBack" class="snake-layer back"></canvas>
    <canvas id="confetti" width="${W}" height="${H}"></canvas>
    <div class="desk-host" id="deskHost"></div>
    <img class="side-desk" id="sideDesk" alt="" hidden/>
    <canvas id="snakeFront" class="snake-layer front"></canvas>
    <div class="acc snake-acc" id="snakeAcc"></div>
    <div class="desk-stats" id="deskStats" hidden></div>
    <div class="bubble" id="bubble" hidden></div>
    <div class="agent-mini" id="agentMini" hidden></div>
    <div class="quick-menu" id="menu" hidden></div>
    <div class="pet" id="pet">
      <canvas class="orbchar-cv" id="orbCharCv"></canvas>
      <div class="anim" id="anim">
        <div class="shadow"></div>
        <div class="layer body" id="body"></div>
        <div class="layer head" id="head"><div class="lids" id="lids"></div><div class="acc" id="accHead"></div></div>
        <div class="acc" id="accBody"></div>
        <div class="kbd" id="kbd">${kbdSVG()}</div>
        <div class="zzz" id="zzz"><span>Z</span><span>z</span><span>z</span></div>
      </div>
      <div class="badge" id="badge" hidden></div>
      <div class="keycount" id="keycount" hidden></div>
      <div class="resize-grip" id="grip" title="按住拖动调大小">⤡</div>
    </div>
    <form class="pet-input" id="petInput" hidden><textarea id="petInputText" rows="1" autocomplete="off" placeholder="说一句：记待办、记一餐…（Shift+回车换行）"></textarea><button type="submit">发送</button></form>
    <div class="notice-panel" id="noticePanel" hidden></div>
  </div>
  <div class="pet-bar" id="petBar">${BAR_BTNS.map((b) => `<button data-act="${b.act}" data-bar="${b.id}"${b.id === 'voice' ? ' id="barVoice"' : ''} title="${b.title}">${b.ico}${b.id === 'notice' ? '<i class="dot" id="noticeDot" hidden></i>' : ''}</button>`).join('')}
  </div>
  </div>
  <div class="capsule" id="capsule" hidden></div>`;

  CHAR_ORDER.forEach((id) => [...Object.values(CHARS[id].sprites).flat(), ...(CHARS[id].deskFrames ?? [])].forEach(loadAlpha));
  desk = new Desk($('#deskHost', root));
  catPomo = new CatPomo($('#petRoot', root));
  bindCatPomo();
  if (!DEMO) installRhythm(root, showSay); // 我的节奏：右键/胶囊入口、提醒、跑流程（src/rhythm/pethook.ts）
  snake = new SnakeRenderer($<HTMLCanvasElement>('#snakeBack', root), $<HTMLCanvasElement>('#snakeFront', root));
  petOrb = new PetOrb($<HTMLCanvasElement>('#orbCharCv', root));
  // 光球角色：中键不开手模式（光球没有压扁/挤小跟班这些）。挂在 root 捕获阶段，先于 play.ts 的手模式
  root.addEventListener('pointerdown', (e) => { if (isOrb() && e.button === 1 && $('#pet', root).contains(e.target as Node)) { e.preventDefault(); e.stopPropagation(); } }, true);
  applyChar();
  subscribe(() => applyChar());

  bindPointer();
  bindExtras();
  play = new Play({
    root,
    // 光球角色对玩法报「桌前」：陪敲小键盘、小跟班捣乱都不出
    view: () => (isOrb() ? 'desk' : isDesk ? 'desk' : isKbd ? 'kbd' : isFree ? 'free' : 'stand'),
    baseView: () => (QS.get('view') || getStore().settings.view || 'desk') as PlayView,
    charId: () => char.id,
    setViewOverride: (v) => { viewOverride = v; applyChar(); },
    say: (t, ms) => showSay(t, ms),
    mons: () => mons,
    landed: () => { if (!isFree) void afterMove(); },
    actSheet,
    playRow: forceRow,
  });
  applyChar();
  await listen<CursorInfo>('cursor', onCursor);
  await listen<{ total: number; delta: number }>('keys', onKeys);
  await listen<{ text: string; kind: string }>('pet-say', (p) => {
    showSay(p.text, p.kind === 'remind' ? 8000 : 4500);
    if (p.kind === 'remind') void addNotice(p.text);
  });
  await listen<{ text: string; jade: number }>('pet-celebrate', (p) => celebrate(char.voice.done(p.text)));
  await listen<string>('tray', onTray);
  await listen<AgentTask & { cleared?: boolean }>('agent-status', (p) => void onAgent(p));
  agentTasks = (await invoke<AgentTask[]>('agent_tasks').catch(() => [])) || [];
  paintAgentMini();
  await listen<string>('move-pet', async (key) => {
    if (capsule) return;
    mons = await monitors();
    const m = sameMon(mons, key);
    if (m) {
      setPeek('');
      pinned = false;
      if (play) await play.moveWithHole(() => moveToMonitor(m));
      else await moveToMonitor(m);
    }
  });

  if (!DEMO) {
    await syncFlags().catch(() => {});
    // 开机自启（带 --autostart 拉起来）：屏幕信息、任务栏、WebView2 可能还没就绪，等 3 秒再定位（她 2026-12-04）
    const diag = await autostartDiag();
    bootByAutostart = !!diag?.by_autostart;
    if (bootByAutostart) await new Promise((r) => setTimeout(r, 3000));
    await placeOnStartup();
    void healAutostart();
    await listen<boolean>('pet-recheck', () => { void syncWinSize(true); void ensureVisible(true); });
    await onScaleChanged(() => setTimeout(() => void syncWinSize(true), 300));
    window.addEventListener('resize', debounce(() => void syncWinSize(), 500));
    let lastX: number | null = null;
    await onMoved(() => {
      if (play?.busy()) return; // 飞行时是自己在挪窗口
      // 自由模式自己走的不算被拖；被人拖着就告诉走路的那套（松手后会掉下来）
      if (roamer) {
        if (roamer.selfMoving()) return;
        roamer.held();
      }
      // 上窗 / 掉落是自己挪的窗口，不算被拖（不换成拎起来那几帧）
      if (perchActive() && !dragging) return;
      winPos().then((p) => {
        if (lastX != null && p.x !== lastX) {
          dragDir = Math.sign(p.x - lastX);
          dragDirUntil = nowMs() + 500;
        }
        lastX = p.x;
      });
    });
    await onMoved(debounce(afterMove, 450));
    mons = await monitors();
    // 接上/拔掉扩展屏、改分辨率或排列后，屏幕列表要跟着更新（以前只在启动时读一次）
    setInterval(async () => { try { mons = await monitors(); } catch { /* ignore */ } void ensureVisible().catch(() => {}); }, 5000);
  }
  applyDemo();

  (window as unknown as Record<string, unknown>).__petDbg = {
    info: () => ({ sprite: curSprite, cls: $('#petRoot', root).className, body: $('#body', root).style.transform, gaze, peek, mouse: desk.usingMouse(), cursorEvts, cursorPolls, pollErr }),
    peek: (p: '' | 'left' | 'right') => setPeek(p),
  };
  setInterval(engineTick, 1000);
  startCursorPoll();
  if (!DEMO) import('../sync/feishu').then((m) => m.startFeishuLoop());
  if (!DEMO) import('../sync/pomoSync').then((m) => m.startPomoSync());
  setInterval(render, 200);
  // 侧身工位逐帧动画要比 render 的 200 ms 更快地换帧
  setInterval(() => { const r = root.querySelector<HTMLElement>('#petRoot'); if (r && r.classList.contains('side-on')) sideDesk(r); }, 55);
  if (!DEMO) startMonitor((t, ms) => showSay(t, ms));
  // 猫猫番茄钟：专注时切去娱乐软件 → 猫睁一只眼瞥你（桌宠身边 + 计时屏那页；30 秒最多一次）
  if (!DEMO) onMonitorTick((x) => {
    if (x.kind !== 'distract' || getStore().pomo.phase !== 'focus' || !CAT_DEFS[char.id] || nowMs() - catPeekAt < 30000) return;
    catPeekAt = nowMs();
    catPomo?.peek();
    void emit('cat-peek', { why: 'distract' });
  });
  // 摄像头专注识别（她 2026-12-04，默认关；src/camwatch.ts）：只在专注阶段开摄像头，本机识别
  if (!DEMO) startCamWatch({ react: camReact, failed: (why) => showSay(`摄像头先关掉了：${why}`, 7000) });
  if (!DEMO) onMonitorTick((x) => camInputIdle(x.idle));
  // 节奏（她 2026-12-03）：主动问要不要专注、早上挑一件、三句日复盘、开个头（src/rhythm/）
  gateBusy('brief', () => !!brief && nowMs() < brief.until);
  if (!DEMO) initRhythmPet({
    say: (t, ms) => showSay(t, ms),
    render: () => render(),
    canShow: () => !capsule && !remind && !(brief && nowMs() < brief.until) && !menuOpen && !dragging && !(say && nowMs() < say.until),
    toChat: (text) => toAssistant({ text }),
    // 2026-12-09：「开始专注」先选这轮做什么（最重要的一件默认选中，可以新增），选好再开始
    focus: async (task) => { if (getStore().pomo.phase === 'idle') openPrep(task); },
  });
  // 聊天模式（2026-12-15，src/chatq/）：不定时弹 1–3 道小问题；专注/全屏/勿扰/刚聊过/离开电脑时不弹
  if (!DEMO || QS.get('chatq')) installChatq(root, {
    say: (t, ms) => showSay(t, ms),
    canShow: () => !capsule && !remind && !(brief && nowMs() < brief.until) && !menuOpen && !dragging && !inputOpen && !noticeOpen && !(say && nowMs() < say.until),
    toChat: (text) => toAssistant({ text }),
    focus: async (task) => { if (getStore().pomo.phase === 'idle') openPrep(task); },
    charId: () => getStore().settings.character,
    charName: () => char.name,
  });
  // 状态机四数值（2026-12-15，src/vitals/，默认关）：每分钟结算、低了冒泡
  if (!DEMO || QS.get('vitals')) installVitals({
    say: (t, ms) => showSay(t, ms),
    canShow: () => !capsule && !remind && !(brief && nowMs() < brief.until) && !menuOpen && !dragging && !inputOpen && !noticeOpen && !(say && nowMs() < say.until),
    charName: () => char.name,
  });
  // 打开软件就开工（2026-12-15，src/appwatch/，默认关）：前台切到勾选的软件满 N 分钟 → 问要不要开番茄 / 直接开 / 只陪着
  if (!DEMO || QS.get('appwatch')) installAppWatch({
    say: (t, ms) => showSay(t, ms),
    render: () => render(),
    canShow: () => !capsule && !remind && !(brief && nowMs() < brief.until) && !menuOpen && !dragging && !inputOpen && !noticeOpen && !(say && nowMs() < say.until),
    startPomo: async (task) => { if (getStore().pomo.phase === 'idle') { await beginPomo(getStore().settings.pomoFocus || 25, getStore().settings.pomoBreak || 5, undefined, task, true, true); void afterBegin(); } },
    company: (on) => {
      if (char.orbChar) return;
      if (on && !viewOverride && (QS.get('view') || getStore().settings.view || 'desk') !== 'desk') { viewOverride = 'desk'; awCompany = true; applyChar(); }
      if (!on && awCompany) { awCompany = false; if (viewOverride === 'desk') { viewOverride = ''; applyChar(); } }
    },
  });
  // 对话窗里「开个头」的一步开始了番茄（2026-12-06）：桌宠说一句，有主题番茄钟页面的角色照常打开计时屏
  if (!DEMO) void listen('pomo-began', () => void afterBegin());
  // 电脑通知（她 2026-12-02）：别的软件弹通知时桌宠冒泡；缩成胶囊时在胶囊里闪 8 秒
  // 上次开着视频壁纸：接着放（2026-12-15）
  if (!DEMO) void initWallOnBoot();
  if (!DEMO) void startSysNotify((n) => {
    const t = popText(n);
    if (capsule) { capFlash = { text: t, until: nowMs() + 8000 }; paintCapsule(); }
    else showSay(t, 7000);
    if (noticeOpen && panelKind === 'sys') paintSysNotes();
  });
  if (!DEMO) {
    setInterval(flushKeys, 30_000);
    const upd = async () => {
      try {
        const info = await checkUpdate();
        if (!info) return;
        petUpd = info;
        if (noticeOpen && panelKind === 'notice') paintNotices();
        if (getStore().settings.updNoticed === info.build) return;
        await mutate((d) => { d.settings.updNoticed = info.build; });
        await addNotice(`有新版本了${info.notes ? '：' + info.notes : ''}。点🔔最上面的「立即更新」，或右键 → ⚙️ 设置 → 通用与数据 → 最上面「立即更新」`);
        showSay('有新版本啦，点🔔看看', 5000);
      } catch { /* 下次再查 */ }
    };
    onUpdState(onUpd);
    setTimeout(upd, 60_000);
    setInterval(upd, 6 * 3600_000);
    setInterval(checkReminders, 20_000);
    setTimeout(checkReminders, 3000);
    setInterval(checkBrief, 30_000);
    setTimeout(checkBrief, 8000);
  }
  // 伙伴 & 角色互动（她 2026-12-02）：主桌宠也广播位置、参加互动，但不会被挪窗口
  if (!DEMO) {
    void startDuo({
      label: 'pet',
      char: () => getStore().settings.character,
      bodyEl: () => root.querySelector<HTMLElement>('#pet'),
      fxEl: () => root.querySelector<HTMLElement>('#anim'),
      canMove: () => false,
      held: () => dragging || roamer?.mode === 'held',
      off: () => capsule,
      say: (t, ms) => showSay(t, ms),
      pose: duoPose,
      buddiesOk: baseFree,
    });
    onPeers(() => { if (noticeOpen && panelKind === 'buddy') paintBuddies(); });
    // 伙伴按主桌宠的身高来定大小：告诉它们主角色站着时实际有多高（CSS 像素）
    let lastH = 0;
    const tellH = async (force = false) => {
      const h = await mainVisH().catch(() => 0);
      if (h && (force || Math.abs(h - lastH) > 1)) { lastH = h; void emit('main-h', { h }); }
    };
    void listen('main-h-ask', () => void tellH(true));
    setInterval(() => void tellH(), 2000);
  }
  requestAnimationFrame(frame);
  setInterval(sendMask, 250);
  setInterval(checkPops, 250); // 气泡/卡片超出可见范围就挪进来（fitPops）
  setInterval(paintExtras, 1000);

  // 玩法：手模式 / 上窗摔哭 / 点他才醒 / 小跟班 / 更新气泡（src/play.ts，她 2026-12-02）
  initPlay({
    root,
    say: (t, ms) => showSay(t, ms),
    lift: liftPet,
    charId: () => char.id,
    view: () => (isDesk ? 'desk' : isKbd ? 'kbd' : isFree ? 'free' : 'stand'),
    // 飞行/钻洞（src/fun）时也算忙：不出手模式、不跳上窗
    busy: () => menuOpen || capsule || !!peek || inputOpen || noticeOpen || !!play?.busy() || isOrb(),
    // 光球角色：小跟班不出来（也不跳上窗口，见 busy）
    hidden: () => capsule || !!peek || isOrb(),
    dragging: () => dragging,
    petState: () => state,
    render,
  });

  // 第一次打开：进试玩
  const d = getStore();
  if (!DEMO && !d.trial.done && !d.trial.active) openWindow('guide');
}

async function syncFlags() {
  const s = getStore().settings;
  await invoke('set_flags', { typing: s.typingLink, autohide: s.autoHideFullscreen });
}

/* ───────── 角色 / 配饰 ───────── */

const sheetChars = new Map<string, CharDef>();
/** 桌前全套动作图的放大倍数：让头和「握鼠标」图一样大 */
const DESK_SHEET_K: Record<string, number> = { rcat: 1.5 };
const KB_BODY = new Set(['lele', 'lelepx', 'snake', 'mgg', 'ratio', 'nmt', 'phn', 'wx']);
const kbBodies = new Map<string, CharDef>();
function kbBodyOf(c: CharDef): CharDef {
  if (!kbBodies.has(c.id)) kbBodies.set(c.id, { ...c, codexId: `builtin:${c.id}_kb`, deskFrames: undefined, mouseFrames: undefined, ownKeyboard: true });
  return kbBodies.get(c.id)!;
}
const freeChars = new Map<string, CharDef>();
function freeCharOf(c: CharDef): CharDef {
  if (!freeChars.has(c.id)) freeChars.set(c.id, { ...c, codexId: `builtin:${c.id}_free`, deskFrames: undefined, mouseFrames: undefined, ownKeyboard: true });
  return freeChars.get(c.id)!;
}
function sheetChar(c: CharDef): CharDef {
  if (!sheetChars.has(c.id)) sheetChars.set(c.id, { ...c, codexId: `builtin:${c.id}`, deskFrames: undefined, mouseFrames: undefined, ownKeyboard: true });
  return sheetChars.get(c.id)!;
}

let isKbd = false;
let kbmap: KbMap | null = null;
/** 小玩法（src/play）：陪敲、飞一会儿、唱歌、钻洞 */
let play: Play | null = null;
/** 飞行/唱歌时临时换成站立（'' = 按设置） */
let viewOverride = '';
/** 打开软件就开工「只进陪伴」临时切到桌前（离开软件切回） */
let awCompany = false;
/** 主角色站着时角色本身有多高（屏幕上的 CSS 像素，透明边不算）。手打键盘、桌前也按站着算 */
async function mainVisH(): Promise<number> {
  const d = getStore();
  const c = charOf(d.settings.character);
  const boxH = c.height * (d.settings.petScale || 1) * scale;
  let f = 1;
  if (c.codexId) { const p = await getCodexPet(c.codexId); if (p) f = await visFrac(p.sheet, 'cell'); }
  else if (BUILTIN_SHEETS.has(c.id)) f = await visFrac(`${import.meta.env.BASE_URL}chars/${c.id}_sheet.webp`, 'cell');
  else f = await visFrac(spriteUrl(c.sprites.idle), 'full');
  return Math.round(boxH * f);
}
/** 她选的模式是不是自由模式（不算飞行/动作时临时站起来） */
/** 窗口底边到脚底的距离（CSS 像素）；舞台藏起来（胶囊）时量不到，就用上一次的 */
let lastFootPad = 0;
function footPadCss(): number {
  const r = $('#pet', root).getBoundingClientRect();
  if (capsule || r.height < 4) return lastFootPad;
  lastFootPad = Math.max(0, Math.min(window.innerHeight, window.innerHeight - r.bottom));
  return lastFootPad;
}

function baseFree() { return (QS.get('view') || getStore().settings.view || 'desk') === 'free'; }
let lastBaseFree: boolean | null = null;

function applyChar() {
  const d = getStore();
  let next = charOf(d.settings.character);
  // 有全套动作图的自带角色：按 Codex 宠物的方式播（原来那张图只当头像/图标用）
  // 光球角色只有「站着一颗球」这一种样子：桌前/手打键盘/自由走路都不进，设置里的模式不动（换回别的角色照旧）
  const wantView = next.orbChar ? 'stand' : viewOverride || QS.get('view') || d.settings.view || 'desk';
  if (!next.codexId && BUILTIN_SHEETS.has(next.id)) next = sheetChar(next);
  // 手打键盘：有专门「键盘坐姿」图的角色换成那张（手背在身后，代码画的手臂从肩后伸出来）
  if (wantView === 'kbd' && KB_BODY.has(next.id)) next = kbBodyOf(next);
  if (wantView === 'free' && FREE_SHEETS.has(next.id)) next = freeCharOf(next);
  const changed = next !== char;
  char = next;
  root.style.setProperty('--accent', char.color);
  const pet = $('#pet', root);
  pet.classList.toggle('pixel', !!char.pixel);
  // 手打键盘：没有这套图的角色就退回坐在桌前
  isDesk = wantView === 'desk';
  isKbd = wantView === 'kbd';
  isFree = wantView === 'free';
  // 伙伴只在自由模式：切出去就都送回去（常驻名单留着），切回来再叫常驻的（她 2026-12-02）
  const bf = baseFree();
  if (lastBaseFree !== null && bf !== lastBaseFree && !DEMO) {
    if (!bf) {
      void sendAllBuddies().then((n) => { if (n) showSay('伙伴们先回去啦，切回自由模式再来玩', 3000); });
      if (noticeOpen && panelKind === 'buddy') { noticeOpen = false; $('#noticePanel', root).hidden = true; }
    } else setTimeout(() => void callPinned(), 900);
  }
  lastBaseFree = bf;
  // 自由模式：自己在屏幕底边走来走去（她 2026-11-29，照 Shimeji 那类桌宠）
  // 胶囊模式下不走路：以前自由模式的走路循环在胶囊里还在跑，舞台藏起来后脚底算成 0，把胶囊一路「掉」到屏幕底下（她 2026-12-03）
  if (isFree && !roamer && !capsule && IS_TAURI && !DEMO) {
    setPeek('');
    roamer = startRoam({ footPad: footPadCss, onChange: () => render(), walkPlan: () => (smoothOn() && codex && (codex.frames[1] || 0) >= 2 ? walkPlan(codex.frames[1], 46, char.id) : null) });
  } else if ((!isFree || capsule) && roamer) {
    roamer.stop();
    roamer = null;
  }
  if (isKbd) {
    const limb = limbFor(char.id, char.color);
    const lefty = (d.settings.lefty || []).includes(d.settings.character);
    if (!kbmap) kbmap = new KbMap(limb, lefty);
    else kbmap.setLimb(limb, lefty);
    root.style.setProperty('--kbtx', `${limb.kind === 'paws' ? kbmap.shift : 0}%`);
    root.style.setProperty('--kbclip', `${limb.clip ?? 26}%`);
    root.style.setProperty('--kbty', `${limb.dy ?? 0}%`);
    kbmap.showLabels = d.settings.keyLabels !== false;
    if (!kbmap.el.isConnected) $('#anim', root).appendChild(kbmap.el);
    if (kbmap.rigBox && !kbmap.rigBox.isConnected) $('#petRoot', root).appendChild(kbmap.rigBox);
  } else { kbmap?.el.remove(); kbmap?.rigBox?.remove(); }
  if (IS_TAURI && !DEMO) void invoke('set_keymap', { on: (isKbd || !!play?.wantsKeyNames(wantView as PlayView)) && d.settings.typingLink }).catch(() => {});
  const outfit = outfitFor(d.settings.outfits, d.settings.character);
  desk.setOutfit(outfit);
  desk.setStyle(char.rig);
  if (char.codexId && (!codex || codex.id !== char.codexId) && codexLoading !== char.codexId) {
    codexLoading = char.codexId;
    getCodexPet(char.codexId).then((p) => {
      // 切走再切回来要能重新加载，不然真理猫猫会消失
      codexLoading = '';
      if (p && p.id !== char.codexId) return;
      codex = p;
      if (p) codexNames.set(p.id, p.name);
      curSprite = '';
      render();
    });
  }
  if (!char.codexId) codex = null;
  // 桌前：全套动作图里的角色画得比「握鼠标」那组小，放大到头一样大，切换时不会忽大忽小（rcat 量过是 1.5）
  const deskK = isDesk && sheetChars.get(char.id) === char ? DESK_SHEET_K[char.id] ?? 1.5 : 1;
  const ph = Math.round(char.height * (d.settings.petScale || 1) * (isDesk ? 0.92 : 1) * deskK);
  pet.style.setProperty('--h', `${ph}px`);
  $('#petRoot', root).style.setProperty('--bh', `${ph}px`);
  if (changed) curSprite = '';
  if (char.orbChar) {
    petOrb.restyle();
    // 手模式开着就关掉；正在演的动作/位移清掉
    if (handActive()) toggleHand();
    forced.until = 0;
    oneShot.until = 0;
    idleAct = null;
  }
  syncFlags().catch(() => {});
  syncNotifyWatch();
  const ns = sizeFor(d);
  if (!capsule && Math.abs(ns - scale) > 0.001 && !gripping) void applyScale(ns, true);
  paintExtras();
  render();
}

/** 有单独眼珠图层的待机图 → 角色 id（视线跟随用）。丹恒有了正面图（2026-12-02）后站立走全套的视线两行，这里只在退回单张待机图时用 */
const EYE_RIG: Record<string, string> = { dh_idle: 'dh' };
function setSprite(name: string) {
  if (name === curSprite) return;
  curSprite = name;
  const pet0 = $('#pet', root);
  if (char.procedural || char.codexId || char.orbChar) {
    // 小青蛇、光球在 canvas 上现画；Codex 宠物按帧切精灵图
    const h0 = parseFloat(getComputedStyle(pet0).getPropertyValue('--h')) || char.height;
    pet0.style.width = `${Math.round(char.codexId ? (h0 * CELL_W) / CELL_H : h0 * 0.8)}px`;
    pet0.style.height = `${h0}px`;
    $('#body', root).style.backgroundImage = char.codexId && codex ? `url(${codex.sheet})` : 'none';
    $('#body', root).style.clipPath = 'none';
    $('#head', root).hidden = true;
    $('#lids', root).innerHTML = '';
    pet0.dataset.split = '0';
    $('#accHead', root).innerHTML = '';
    $('#accBody', root).innerHTML = '';
    return;
  }
  $('#body', root).style.backgroundSize = '100% 100%';
  $('#body', root).style.backgroundPosition = '';
  const an = ANCHORS[name];
  const url = `url(${spriteUrl(name)})`;
  const pet = $('#pet', root);
  const h = parseFloat(getComputedStyle(pet).getPropertyValue('--h')) || char.height;
  let w = an ? (h * an.w) / an.h : h;
  if (an && /_(desk|mouse)\d$/.test(name)) {
    // 桌前三帧：宽不超过 230，高不超过 210，手正好落在键盘上
    const hh = Math.min(210, (230 * an.h) / an.w);
    w = (hh * an.w) / an.h;
    pet.style.width = `${Math.round(w)}px`;
    pet.style.height = `${Math.round(hh)}px`;
  } else {
    pet.style.width = `${Math.round(w)}px`;
    pet.style.height = `${h}px`;
  }
  const body = $('#body', root);
  const head = $('#head', root);
  body.style.backgroundImage = url;
  head.style.backgroundImage = url;
  const neck = char.neck;
  // 乐乐打字/写字图带桌子，头的位置不同：这些图整只一起微微转
  const splitOk = neck != null && name.endsWith('_idle');
  if (splitOk) {
    body.style.clipPath = `inset(${neck! * 100}% 0 0 0)`;
    head.style.clipPath = `inset(0 0 ${(1 - neck! - 0.015) * 100}% 0)`;
    head.style.transformOrigin = `50% ${neck! * 100}%`;
    head.hidden = false;
  } else {
    body.style.clipPath = 'none';
    head.hidden = true;
  }
  pet.dataset.split = splitOk ? '1' : '0';
  // 视线：丹恒待机图把眼珠单独拆出来，跟着鼠标在眼眶里转（分区动画，她 2026-11-29）
  const host = pet.dataset.split === '1' ? head : body;
  root.querySelectorAll('.eye-rig').forEach((e) => e.remove());
  const er = EYE_RIG[name];
  if (er) {
    const d = document.createElement('div');
    d.className = 'eye-rig';
    const b = import.meta.env.BASE_URL;
    d.innerHTML = `<img src="${b}chars/${er}_eye_socket.webp" alt=""/><div class="iris-clip" style="-webkit-mask-image:url(${b}chars/${er}_eye_socket.webp);mask-image:url(${b}chars/${er}_eye_socket.webp)"><img class="iris" src="${b}chars/${er}_eye_iris.webp" alt=""/></div>`;
    host.appendChild(d);
  }
  // 眨眼：只有乐乐 Q 版待机图知道眼睛在哪
  const lids = $('#lids', root);
  lids.innerHTML =
    char.eyes && name === 'lele_idle'
      ? char.eyes
          .map(
            (e) =>
              `<i style="left:${(e.x - e.w / 2) * 100}%;top:${(e.y - e.h / 2) * 100}%;width:${e.w * 100}%;height:${e.h * 100}%;background:${char.skin}"></i>`,
          )
          .join('')
      : '';
  placeAccessories(name, w, h, splitOk);
}

function headItems(): string[] {
  const o = outfitFor(getStore().settings.outfits, getStore().settings.character);
  return [o.hat, o.face];
}

function accHTML(cx: number, top: number, hw: number): string {
  const [hat, face] = headItems();
  return [option('hat', hat), option('face', face)]
    .filter((o) => o.svg && o.place)
    .map((o) => {
      const size = o.place!.size * hw;
      const x = cx + o.place!.dx * hw;
      const y = top + o.place!.dy * hw;
      return `<div class="acc-item" style="left:${x - size / 2}px;top:${y - size * 0.35}px;width:${size}px;transform:rotate(${o.place!.rot || 0}deg)">${o.svg}</div>`;
    })
    .join('');
}

function placeAccessories(name: string, w: number, h: number, split: boolean) {
  const an = ANCHORS[name];
  const html = an ? accHTML(an.cx * w, an.top * h, an.hw * w) : '';
  $('#accHead', root).innerHTML = split ? html : '';
  $('#accBody', root).innerHTML = split ? '' : html;
}

/* ───────── 状态机 ───────── */

function computeState(): PetState {
  const t = nowMs();
  const p = getStore().pomo;
  if (t < celebrateUntil) return 'celebrate';
  if (remind && t < remind.until) return 'remind';
  // 「睡着后点他才醒」：深夜犯困时打字不吵醒（没开这个设置就和原来一样）
  {
    const s0 = getStore().settings, h0 = now().getHours();
    if (sleepGate(s0.sleepyOn !== false && (h0 >= s0.sleepyHour || h0 < 5), t < typingUntil)) return 'sleepy';
  }
  if (t < typingUntil) return 'typing';
  if (p.phase === 'focus') return 'focus';
  const h = now().getHours();
  const st = getStore().settings;
  if (st.sleepyOn !== false && (h >= st.sleepyHour || h < 5)) return 'sleepy';
  return 'idle';
}

/** 看左/正前/右三张握鼠标图：带回差 + 至少停 350ms，不会来回乱跳 */
let lookIdx = 1;
let lookSince = 0;
function lookFrame(): number {
  const gx = gaze ? gaze.dx : 0;
  const want = lookIdx === 1 ? (gx < -150 ? 0 : gx > 150 ? 2 : 1) : lookIdx === 0 ? (gx > -70 ? 1 : 0) : gx < 70 ? 1 : 2;
  if (want !== lookIdx && nowMs() - lookSince > 350) {
    lookIdx = want;
    lookSince = nowMs();
  }
  return lookIdx;
}

/** 单击或闲久了放一遍的状态动画（站立/自由用全套图的行；陪伴场景用额外姿势）
 *  2026-12-11：从第 0 帧按 clip.ts 的时长表放（以前从随机一帧开始、固定 0.15 秒一帧）；
 *  挑哪个动作 = 加权随机，单击不连着两次一样，闲着自己放的不重复、大动作（跳）10 分钟最多一次 */
let oneShot: { row: number; pose: string; until: number; t0: number } = { row: 0, pose: '', until: 0, t0: 0 };
let lastAutoShot = 0;
const clickPick = new Picker<string>();
const autoPick = new Picker<string>();
/** 这只角色有图的行（少于 2 帧当没有） */
const hasRow = (r: number) => !!codex && r < codex.rows && (codex.frames[r] || 0) >= 2;
function shotPool(src: 'click' | 'auto'): PoolItem<string>[] {
  if (isDesk) {
    const ex = SIDE_EXTRA[char.id] || [];
    return [
      { v: 'p:coffee', w: 3, gap: src === 'auto' ? 1 : 0 },
      { v: 'p:stretch', w: 2, gap: 1, capMs: src === 'auto' ? 10 * 60_000 : 15_000 },
      ...ex.map((e) => ({ v: `p:${e}`, w: 2, gap: 1 })),
    ];
  }
  const big = src === 'auto' ? 10 * 60_000 : 20_000;   // 跳是大动作：自己放 10 分钟最多一次，点他 20 秒最多一次
  const items: PoolItem<string>[] = src === 'click'
    ? [{ v: 'r:3', w: 3 }, { v: 'r:8', w: 3 }, { v: 'r:4', w: 2, capMs: big }, { v: 'r:7', w: 1, gap: 2 }]
    : [{ v: 'r:3', w: 3, gap: 1 }, { v: 'r:8', w: 3, gap: 1 }, { v: 'r:7', w: 2, gap: 2 }, { v: 'r:4', w: 1, capMs: big }];
  return items.filter((it) => hasRow(Number(it.v.slice(2))));
}
function playOneShot(src: 'click' | 'auto' = 'auto') {
  const v = (src === 'click' ? clickPick : autoPick).pick(shotPool(src), nowMs());
  if (!v) return;
  const t0 = performance.now();
  if (v.startsWith('p:')) {
    const pose = v.slice(2);
    oneShot = { row: 3, pose, until: nowMs() + sidePoseMs(char.id, pose), t0 };
  } else {
    const row = Number(v.slice(2));
    const dur = smoothOn() && codex ? onceMs(row, codex.frames[row] || 1, char.id, sheetKind()) : 2400;
    oneShot = { row, pose: '', until: nowMs() + dur, t0 };
  }
  lastAutoShot = nowMs();
  lastShot = v;
}
/** 上一次放的是什么（smoke 检查单击两次不一样） */
let lastShot = '';
const smoothOn = () => playCfg(getStore().settings).smoothAnim !== false;
/** 现在这张套图是哪种（时长表行义不同） */
function sheetKind(): 'std' | 'free' | 'codex' {
  const id = char.codexId || '';
  if (id.startsWith('builtin:')) return id.endsWith('_free') ? 'free' : 'std';
  return 'codex';
}

/* ── 闲置分级（2026-12-11）：没动键盘鼠标 ~1 分钟发呆 → 2.5 分钟打盹 → 5.5 分钟睡着；一动就醒 ── */
let pokeAt = 0;
let tierForce: number | null = null;   // smoke 用
function curIdleTier(): 0 | 1 | 2 | 3 {
  if (tierForce != null) return tierForce as 0 | 1 | 2 | 3;
  if (!pokeAt) pokeAt = nowMs();   // 刚启动：从现在算起，别一开就睡
  if (!playCfg(getStore().settings).idleTiers || state !== 'idle' || isKbd || capsule || peek || menuOpen || dragging || DEMO) return 0;
  if (play?.busy() || perchActive()) return 0;
  const last = Math.max(lastActivity, typingUntil, lastCursorMove, pokeAt, userDragAt);
  // 状态数值：精力低时更快犯困（关着 = ×1）
  return idleTier((nowMs() - last) * vitalsBias().sleepyMul);
}
/** 分级用哪一行、哪张时长表 */
function tierRow(t: number): { row: number; key: ClipKey } | null {
  if (!codex || t <= 0) return null;
  const twoFree = sheetKind() === 'free' && (char.id === 'mgg' || char.id === 'nmt');
  if (t === 1) {
    const r = twoFree ? 6 : 8;
    return hasRow(r) ? { row: r, key: 'daze' } : null;
  }
  const r = twoFree ? 7 : 6;
  return hasRow(r) ? { row: r, key: t === 2 ? 'doze' : 'sleep' } : null;
}

/* ── 帧播放器、淡入、落地压扁 ── */
const player = new RowPlayer();
function fadeIn(el: HTMLElement) {
  try { el.animate([{ opacity: 0.68 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' }); } catch { /* 老 WebView */ }
}
let lastSquash = 0;
function squash() {
  if (!smoothOn() || performance.now() - lastSquash < 500) return;
  lastSquash = performance.now();
  const o = '50% 100%';
  try {
    $('#body', root).animate([
      { scale: '1 1', transformOrigin: o },
      { scale: '1.12 0.86', transformOrigin: o, offset: 0.28 },
      { scale: '0.96 1.05', transformOrigin: o, offset: 0.62 },
      { scale: '1 1', transformOrigin: o },
    ], { duration: 420, easing: 'ease-out' });
  } catch { /* ignore */ }
}
let roamLanded = 0;

/** 右键 🎬 动作 点的通用动作：放一遍某一行（盖过平时的行），放完回到平时（她 2026-12-02） */
let forced: { row: number; t0: number; ms: number; until: number; walk: boolean } = { row: 0, t0: 0, ms: 0, until: 0, walk: false };
let forcedRestore = 0;
function forceRow(row: number, ms: number, walk = false) {
  forced = { row, t0: performance.now(), ms, until: nowMs() + ms, walk };
  lastActivity = 0;
  if (isFree && roamer) roamer.pause(ms + 300);
  // 桌前 / 手打键盘：临时站起来演，演完坐回去
  const base = QS.get('view') || getStore().settings.view || 'desk';
  if ((base === 'desk' || base === 'kbd') && !viewOverride) {
    viewOverride = 'stand';
    applyChar();
    clearTimeout(forcedRestore);
    forcedRestore = window.setTimeout(() => {
      if (viewOverride === 'stand' && !play?.busy() && nowMs() >= forced.until) { viewOverride = ''; applyChar(); }
    }, ms + 250);
  }
  render();
}
/** 这只角色站立/自由时用哪张套图（通用动作清单按它的行列） */
async function actSheet(): Promise<ActSheet | null> {
  const base = charOf(getStore().settings.character);
  const base0 = QS.get('view') || getStore().settings.view || 'desk';
  let cid = '', kind: ActSheet['kind'] = 'std';
  if (base.codexId) { cid = base.codexId; kind = 'codex'; }
  else if (base0 === 'free' && FREE_SHEETS.has(base.id)) { cid = `builtin:${base.id}_free`; kind = 'free'; }
  else if (BUILTIN_SHEETS.has(base.id)) cid = `builtin:${base.id}`;
  else return null;
  const p = await getCodexPet(cid).catch(() => null);
  return p ? { kind, id: base.id, rows: p.rows, frames: p.frames } : null;
}

/** 没事干时偶尔来个小动作（想事情 / 挥手 / 伸懒腰），几秒就回去 */
let idleAct: { name: 'think' | 'wave' | 'stretch' | 'look'; until: number } | null = null;
const cssActPick = new Picker<'think' | 'wave' | 'stretch' | 'look'>();
function maybeIdleAct() {
  if (state !== 'idle' || menuOpen || peek || capsule) return;
  if (idleAct && nowMs() < idleAct.until) return;
  idleAct = null;
  if (nowMs() - lastActivity < 12000 || nowMs() - typingUntil < 8000) return;
  // 打盹/睡着时不自己放动作（发呆时可以，放完回去接着发呆）
  if (curIdleTier() >= 2) return;
  // 有全套图/陪伴场景的角色：闲着至少 45 秒才自己放一遍状态动画
  if (codex || isDesk) {
    if (nowMs() - lastAutoShot > 45000) playOneShot('auto');
    return;
  }
  if (Math.random() > 1 / 150) return;
  const bw = vitalsBias().w;   // 状态数值：心情低少挥手、精力低多伸懒腰（关着 = 原来的 3/3/3/1）
  const name = cssActPick.pick([{ v: 'think', w: bw.think }, { v: 'wave', w: bw.wave }, { v: 'look', w: bw.look }, { v: 'stretch', w: bw.stretch, capMs: 5 * 60_000 }].filter((x) => x.w > 0) as PoolItem<'think' | 'wave' | 'look' | 'stretch'>[], nowMs()) || 'look';
  idleAct = { name, until: nowMs() + 3600 };
}

/** 某个状态有没有自己的图（有的角色只画了一张待机图） */
function ownSprite(s: PetState): string | null {
  const sp = char.sprites;
  const n = s === 'focus' ? sp.focus : s === 'sleepy' ? sp.sleep : s === 'celebrate' ? sp.cheer : s === 'think' ? sp.think : null;
  return n && n !== sp.idle ? n : null;
}

function spriteFor(s: PetState): string {
  const sp = char.sprites;
  // 桌前也要有表情：专注 / 犯困 / 小动作时换成那张图（坐在桌子后面），不再一直是打字图
  if (isDesk && !peek && char.deskFrames && nowMs() > typingUntil) {
    const act = s === 'idle' && idleAct && nowMs() < idleAct.until ? idleAct.name : null;
    const ex = act === 'think' ? ownSprite('think') : act === 'wave' ? ownSprite('celebrate') : s === 'focus' || s === 'sleepy' ? ownSprite(s) : null;
    if (ex && !(char.mouseFrames && desk.usingMouse() && s !== 'sleepy')) return ex;
  }
  if (isDesk && !peek && char.mouseFrames && s !== 'celebrate' && desk.usingMouse()) {
    // 在用鼠标：换成手握鼠标的那组，眼睛跟着鼠标看左 / 正前 / 右
    return char.mouseFrames[lookFrame()];
  }
  if (isDesk && !peek && char.deskFrames && s !== 'celebrate') return char.deskFrames[desk.pose()];
  if (isDesk && char.ownKeyboard) {
    // 乐乐 Q 版自带桌子和电脑的画：直接用她自己的打字图/写字图，不再叠代码画的手（否则会多出两只手）
    if (s === 'typing' || s === 'idle' || s === 'remind') return sp.typing[0];
    if (s === 'focus') return sp.focus;
  }
  if (isDesk) {
    // 坐在桌前：爪子在敲键盘，身体用待机图；专注时换「思考」图
    if (s === 'typing' || s === 'idle' || s === 'remind') return sp.idle;
    if (s === 'focus') return char.id === 'lele' ? sp.think : sp.focus;
  }
  switch (s) {
    case 'typing': {
      const f = sp.typing;
      return f[Math.floor(nowMs() / 260) % f.length];
    }
    case 'focus':
      return sp.focus;
    case 'celebrate':
      return sp.cheer;
    case 'sleepy':
      return sp.sleep;
    case 'think':
      return sp.think;
    default:
      return sp.idle;
  }
}

/** 桌前（侧身工位）：有这套图的角色，桌前模式整张换成侧身坐在书桌前的画——
 *  打字看屏幕、握鼠标（鼠标在键盘右边桌上）、闲下来喝咖啡、伸懒腰、回头看你 */
const SIDE_DESK = new Set(['xh', 'bcr', 'mcat', 'mjr', 'rcat', 'mydei', 'lelepx', 'dh', 'mgg', 'bcat', 'nmt', 'lele', 'ratio']);
// 侧身：每个姿势是一串逐帧动画（8 帧，握鼠标 6 帧），帧间隔按动作快慢
const SIDE_POSES = ['idle', 'type', 'mouse', 'coffee', 'stretch', 'doze', 'shout', 'pillow'];
/** 只有部分角色有的额外闲置动作（蜜果羹：立起来叫、趴在红枕头上，她 2026-11-29） */
const SIDE_EXTRA: Record<string, string[]> = { mgg: ['shout', 'pillow'] };
const SIDE_N0: Record<string, number> = { idle: 8, type: 8, mouse: 6, coffee: 8, stretch: 8, doze: 8 };
// 万敌：coffee 这一组画的是端红酒杯；握鼠标只有 2 帧
const SIDE_NX: Record<string, Record<string, number>> = { mydei: { mouse: 2 }, lelepx: { stretch: 6 }, dh: { coffee: 4, mouse: 4 }, mgg: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 3, doze: 4, shout: 4, pillow: 4 }, bcat: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 4, doze: 4 }, nmt: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 4, doze: 4 }, mjr: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 4, doze: 4 }, mcat: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 4, doze: 4 }, bcr: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 4, doze: 4 }, xh: { idle: 4, type: 4, mouse: 4, coffee: 4, stretch: 4, doze: 4 },
  // 水彩乐乐 / 真理医生（2026-12-02 side3）：生图画不出「手握鼠标」，mouse 暂用看屏幕打字那帧（1 帧）；乐乐打盹是闭眼坐着 + Z
  lele: { idle: 4, type: 2, mouse: 1, coffee: 2, stretch: 2, doze: 2 }, ratio: { idle: 4, type: 2, mouse: 1, coffee: 4, stretch: 2, doze: 2 } };
const sideN = (id: string, f: string) => SIDE_NX[id]?.[f] ?? SIDE_N0[f];
const SIDE_MS: Record<string, number> = { idle: 420, type: 110, mouse: 170, coffee: 280, stretch: 260, doze: 340, shout: 300, pillow: 360 };
let sideForce: string | null = null;
/** 桌前额外姿势「放一遍」：中间那格停久一点，首尾各一格进出（2026-12-11） */
function sidePoseSeq(id: string, f: string): Seq {
  const b = SIDE_MS[f] || 300;
  return onceSeqDef({ base: b, hold: [[0.5, b + 220]], inN: 1, outN: 1, minMs: 3600, maxMs: 4600 }, sideN(id, f));
}
function sidePoseMs(id: string, f: string): number {
  return smoothOn() ? sidePoseSeq(id, f).reduce((a, x) => a + x[1], 0) : 4200;
}
let sidePoseKey = '';
const sidePre = new Map<string, HTMLImageElement>();
function sidePreload(id: string) {
  for (const f of SIDE_POSES) for (let i = 0; i < ((f === 'shout' || f === 'pillow') && !SIDE_EXTRA[id]?.includes(f) ? 0 : sideN(id, f)); i++) {
    const k = `${id}_side_${f}_${i}`;
    if (sidePre.has(k)) continue;
    const im = new Image(); im.src = `${import.meta.env.BASE_URL}chars/${k}.webp`; sidePre.set(k, im);
  }
}
let sideKey = '';
function sideDesk(r: HTMLElement) {
  const id = char.id;
  const on = isDesk && !peek && SIDE_DESK.has(id);
  r.classList.toggle('side-on', on);
  const img = $<HTMLImageElement>('#sideDesk', root);
  img.hidden = !on;
  if (!on) return;
  sidePreload(id);
  const t = nowMs();
  let f: string;
  if (sideForce) f = sideForce;
  else if (t < camAct.until) f = camAct.pose;
  else if (state === 'celebrate') f = 'stretch';
  else if (playAsleep()) f = 'doze';
  else if (desk.usingMouse()) f = 'mouse';
  else if (t < typingUntil || state === 'typing' || state === 'focus') f = 'type';
  else {
    // 闲着：大多时候看着你，隔一会儿喝口咖啡，偶尔伸个懒腰
    // 平时就坐着看你（慢慢动）；单击或闲 45 秒放一个别的动作，放完回来（她 2026-11-30）
    // 闲久了：发呆 = 看着你但更慢，打盹/睡着 = 打盹那组（2026-12-11）
    const tier = curIdleTier();
    f = state === 'sleepy' ? 'doze' : t < oneShot.until && oneShot.pose ? oneShot.pose : tier >= 2 ? 'doze' : 'idle';
  }
  const slow = f === 'idle' && curIdleTier() === 1 ? 1.7 : f === 'doze' && curIdleTier() === 3 ? 1.6 : 1;
  const once = smoothOn() && !sideForce && f === oneShot.pose && t < oneShot.until;
  const fi = once ? sampleSeq(sidePoseSeq(id, f), performance.now() - oneShot.t0).col : Math.floor(t / (SIDE_MS[f] * slow)) % sideN(id, f);
  if (f !== sidePoseKey) { if (sidePoseKey && smoothOn()) fadeIn(img); sidePoseKey = f; }
  const key = `${id}_side_${f}_${fi}`;
  if (key !== sideKey) {
    sideKey = key;
    img.src = `${import.meta.env.BASE_URL}chars/${key}.webp`;
    curSprite = key;
  }
}

// 这几个角色的旧「握鼠标」图把鼠标画在键盘上，桌前不再换成它，等侧身工位做好再接
const NO_DESK_MOUSE = new Set(['lele', 'lelepx', 'snake']);
// 桌前：两只手中间那段身体（裙子）藏到桌面后面，不盖在桌上
const DESK_CUT = new Set(['lele', 'lelepx']);
// 这几个角色桌前用旧的「手放桌上」图（有桌子），但去掉握鼠标那组
const deskOnly = new Map<string, CharDef>();
function deskOnlyOf(c: CharDef): CharDef {
  if (!deskOnly.has(c.id)) deskOnly.set(c.id, { ...c, mouseFrames: undefined });
  return deskOnly.get(c.id)!;
}
function render() {
  if (!char) return;
  state = computeState();
  state = (play?.stateOverride(state) as PetState | null) ?? state;
  // 有全套动作图的角色，桌前一用鼠标就换回原来那组「手握鼠标、眼睛跟着看」的图，停下 1.5 秒后再回全套动作
  const sh = sheetChars.get(char.id);
  if (sh && (char === sh || char === charOf(char.id) || char === deskOnly.get(char.id))) {
    const bs = charOf(char.id);
    const want = NO_DESK_MOUSE.has(char.id)
      ? isDesk && !peek && state !== 'celebrate' ? deskOnlyOf(bs) : sh
      : isDesk && !peek && bs.mouseFrames && desk.usingMouse() && state !== 'celebrate' && state !== 'sleepy' ? bs : sh;
    if (want !== char) {
      char = want;
      curSprite = '';
    }
  }
  const r = $('#petRoot', root);
  maybeIdleAct();
  const actCls = state === 'idle' && idleAct && nowMs() < idleAct.until ? `act-${idleAct.name}` : '';
  r.className = `pet-root state-${state} ${actCls} ${isDesk ? 'view-desk' : isKbd ? 'view-stand view-kbd' : 'view-stand'} ${char.procedural ? 'is-snake' : ''} ${char.orbChar ? 'is-orbchar' : ''} ${char.codexId ? 'is-codex' : ''} ${isKbd && kbmap && (limbFor(char.id, char.color).kind === 'paws' || limbFor(char.id, char.color).clip != null) ? 'kb-paws' : ''} ${isDesk && DESK_CUT.has(char.id) && char === deskOnly.get(char.id) ? 'desk-cut' : ''} ${isKbd && kbmap && limbFor(char.id, char.color).flip ? 'kb-flip' : ''} ${isKbd && kbmap && limbFor(char.id, char.color).front ? 'kb-front' : ''} ${isKbd && kbmap && limbFor(char.id, char.color).art ? 'kb-art' : ''} ${isKbd && kbmap && limbFor(char.id, char.color).rig ? 'rig-on' : ''} ${peek ? `peek peek-${peek}` : ''} ${menuOpen ? 'menu-open' : ''}`;
  // 没有全套图的角色闲久了（打盹/睡着）：换成自己的犯困图
  const tierNow = curIdleTier();
  r.classList.add(`idle-t${tierNow}`);
  setSprite(spriteFor(!codex && !isDesk && state === 'idle' && tierNow >= 2 ? 'sleepy' : state));
  sideDesk(r);
  $('#kbd', root).hidden = isDesk || isKbd || !(state === 'typing' && !char.ownKeyboard || (state === 'typing' && char.procedural));
  const framed = isDesk && !!char.deskFrames && (!!char.deskFrames.includes(curSprite) || !!char.mouseFrames?.includes(curSprite));
  desk.setFramed(framed);
  r.classList.toggle('framed', framed);
  r.classList.toggle('mousing', !!(framed && char.mouseFrames && curSprite.includes('_mouse')));
  const rigOn = isDesk && !peek && (framed || !char.ownKeyboard);
  desk.desk.style.display = rigOn ? '' : 'none';
  desk.rig.style.display = rigOn ? '' : 'none';
  r.classList.toggle('own-desk', isDesk && !framed && !!char.ownKeyboard);

  // 气泡：提醒 > 说话 > 犯困
  const b = $('#bubble', root);
  let html = '';
  if (menuOpen) html = '';
  else if (state === 'remind' && remind)
    html = remind.agent
      ? `<div class="b-text">🔔 ${esc(remind.text)}</div><div class="b-btns"><button data-act="ack">知道了</button><button data-act="agent-open" data-id="${esc(remind.agent)}" class="primary">去看看</button></div>`
      : `<div class="b-text">⏰ ${esc(remind.text)}</div><div class="b-btns"><button data-act="ack">知道了</button>${remind.todoId ? '<button data-act="done" class="primary">完成了</button>' : ''}</div>`;
  else if (brief && nowMs() < brief.until)
    html = `<div class="b-text">${brief.kind === 'start' ? '☀️' : '🌙'} ${esc(brief.text)}</div><div class="b-btns">${brief.rh === 'pick' ? '<button data-act="rh-pick" class="primary">挑一件</button>' : ''}${brief.rh === 'review' ? '<button data-act="rh-review" class="primary">复盘今天</button>' : ''}${brief.kind === 'start' ? '<button data-act="brief-week">看本周</button>' : brief.left.length ? '<button data-act="brief-move">顺延到明天</button>' : ''}<button data-act="brief-ok" ${brief.rh ? '' : 'class="primary"'}>好</button></div>`;
  else if (petCardHtml()) html = petCardHtml();
  else if (awCardHtml()) html = awCardHtml();
  else if (say && nowMs() < say.until) html = `<div class="b-text">${esc(say.text)}</div>`;
  b.hidden = !html;
  if (b.dataset.html !== html) {
    b.innerHTML = html;
    b.dataset.html = html;
    // 换内容：先回到默认位置（上一条可能被 fitPops 钉住/限高过），再重新量
    b.style.top = b.style.bottom = b.style.translate = b.style.maxHeight = '';
    b.classList.remove('pop-fit');
    if (html) popsSoon();
  }

  // 番茄钟角标
  const p = getStore().pomo;
  const badge = $('#badge', root);
  if (p.phase !== 'idle') {
    const left = (p.endsAt - nowMs()) / 1000;
    const frac = Math.min(1, Math.max(0, 1 - left / p.totalSec));
    badge.hidden = false;
    badge.className = `badge ${p.phase}`;
    badge.style.setProperty('--p', `${frac * 360}deg`);
    // 2026-12-09：角标上加 ⏸/▶ 和 ⏹（都先确认）；按钮只在状态变了时重画，时间只改文字（每秒重画会吞掉点击）
    const bk = `${p.phase}|${p.paused ? 1 : 0}`;
    if (badge.dataset.k !== bk) {
      badge.dataset.k = bk;
      badge.innerHTML = `<span class="bd-t"></span>${p.phase === 'focus' ? (p.paused ? '<button class="bd-b" data-act="pomo-resume" title="继续">▶</button>' : '<button class="bd-b" data-act="pomo-pause" title="暂停">⏸</button>') : ''}<button class="bd-b" data-act="pomo-end" title="${p.phase === 'focus' ? '终止这轮番茄' : '结束休息'}">⏹</button>`;
    }
    const tt = `${p.paused ? '⏸ 已暂停 ' : p.phase === 'focus' ? '🍅 ' : '☕ '}${fmtMMSS(left)}`;
    const ts = badge.querySelector('.bd-t');
    if (ts && ts.textContent !== tt) ts.textContent = tt;
    badge.classList.toggle('paused', !!p.paused);
  } else { badge.hidden = true; badge.dataset.k = ''; }
  paintPomoAsk();

  const kc = $('#keycount', root);
  if (state === 'typing') {
    kc.hidden = false;
    kc.textContent = `今天打字 ${(todayKeys() + pendingKeys).toLocaleString('zh-CN')} 下`;
  } else if (isDesk && state === 'idle' && nowMs() - lastActivity < 4000) {
    kc.hidden = false;
    kc.textContent = `今天点击 ${(todayClicks() + pendingClicks).toLocaleString('zh-CN')} 下`;
  } else kc.hidden = true;
}

let lastActivity = 0;
function todayClicks() {
  const d = structuredClone(getStore());
  return todayStats(d).clicks || 0;
}

function todayKeys() {
  const d = structuredClone(getStore());
  return todayStats(d).keys;
}

/* ───────── 每帧：头跟着鼠标 ───────── */

function frame() {
  const k = 0.07;
  tilt.a += (tiltTarget.a - tilt.a) * k;
  tilt.x += (tiltTarget.x - tilt.x) * k;
  tilt.y += (tiltTarget.y - tilt.y) * k;
  if (nowMs() - lastCursorMove > 20000 && !DEMO) tiltTarget = { a: 0, x: 0, y: 0 };
  const pet = $('#pet', root);
  const split = pet.dataset.split === '1';
  const head = $('#head', root);
  const body = $('#body', root);
  // 深夜犯困时，只要鼠标在动（她还醒着）也照样跟着看
  const follow = getStore().settings.followMouse && !peek && (state !== 'sleepy' || nowMs() - lastCursorMove < 3000);
  const a = follow ? tilt.a : 0;
  const x = follow ? tilt.x : 0;
  const y = follow ? tilt.y : 0;
  // 转头看鼠标：画上的眼睛是画死的，所以让整个头（拆不开头的角色就是整个身体）带透视地转向鼠标
  const nx = a / 13;
  const ny = y / 4;
  if (split) {
    // 拆开的头只平移和轻轻歪头，不做 3D 翻转（翻转会让头和身子之间裂开一条缝、图也会被拉歪）
    head.style.transform = `translate(${x * 1.1}px, ${y * 1.4}px) rotate(${a * 0.6}deg)`;
    body.style.transform = `rotate(${a * 0.1}deg)`;
  } else {
    body.style.transform = `translateX(${x * 1.1}px) translateY(${ny * 3}px) rotate(${a * 0.35}deg)`;
    $('#accBody', root).style.transform = body.style.transform;
  }
  // 眼珠跟着鼠标：最多偏 2 个像素（图宽 248），上下少一点
  const iris = root.querySelector<HTMLElement>('.eye-rig .iris');
  if (iris) {
    const gx = follow && gaze ? Math.max(-1, Math.min(1, gaze.dx / 160)) : 0;
    const gy = follow && gaze ? Math.max(-1, Math.min(1, gaze.dy / 160)) : 0;
    iris.style.transform = `translate(${(gx * 4.2 / 248) * 100}%, ${(gy * 2.8 / 440) * 100}%)`;
  }
  // 手打键盘用鼠标：整个身子往鼠标那边倾一点
  if (isKbd && kbmap) {
    const lefty = (getStore().settings.lefty || []).includes(getStore().settings.character);
    root.style.setProperty('--kblean', kbmap.mousing ? `${lefty ? 5 : -5}deg` : '0deg');
  }
  // 桌面模式：肩膀跟着角色走
  if (isDesk && !peek) {
    const pr = local($('#pet', root));
    const cx = pr.left + pr.width / 2 + (split ? x : 0);
    const sh = Math.min(DESK_TOP - 4, pr.top + pr.height * 0.62);
    desk.shoulders = { L: { x: cx - pr.width * 0.2, y: sh }, R: { x: cx + pr.width * 0.2, y: sh } };
    desk.frame();
  }
  if (char.procedural) {
    snake.draw({
      desk: isDesk && !peek,
      t: performance.now(),
      look: follow ? { a: tilt.a, x: tilt.x, y: tilt.y } : { a: 0, x: 0, y: 0 },
      mood: state,
      tail: desk.tail,
      tailPress: desk.tailPress,
      scale: (getStore().settings.petScale || 1) * (peek ? 0.55 : 1),
    });
    const h = snake.head;
    const sa = $('#snakeAcc', root);
    const html = accHTML(h.w / 2, 0, h.w * 0.62);
    if (sa.dataset.h !== html) {
      sa.innerHTML = html;
      sa.dataset.h = html;
    }
    sa.style.transform = `translate(${h.x - h.w / 2}px, ${h.top + 4}px) rotate(${h.rot}deg)`;
    sa.style.width = `${h.w}px`;
  } else if (snakeDrawn) {
    snake.clear();
    $('#snakeAcc', root).innerHTML = '';
    $('#snakeAcc', root).dataset.h = '';
  }
  snakeDrawn = !!char.procedural;
  if (char.orbChar) { petOrb.draw(performance.now()); orbDrawn = true; }
  else if (orbDrawn) { petOrb.clear(); orbDrawn = false; }
  if (char.codexId && codex) drawCodexFrame();
  else drawPlainDrag();
  if (catPomo) $('#petRoot', root).classList.toggle('pomo-scene-on', catPomo.update(char.id) && !capsule);
  if (isDesk && char.deskFrames && !peek && state !== 'celebrate') setSprite(spriteFor(state));
  requestAnimationFrame(frame);
}
let snakeDrawn = false;

/** 没有全套图的角色（丹恒）站着被拎：也换成 <id>_drag.webp 那 4 帧 */
let plainDragOn = false;
function drawPlainDrag() {
  const body = $('#body', root);
  const on = !char.procedural && !isKbd && !isDesk && !isFree && DRAG_SHEETS.has(char.id) && nowMs() < dragDirUntil;
  if (on) {
    const t = performance.now(), held = t - dragStartAt;
    const calm = CALM_DRAG.has(char.id);
    const f = loopCol(calm ? 'dragCalm' : 'drag', 4, held, char.id);
    body.style.backgroundImage = `url(${import.meta.env.BASE_URL}chars/${char.id}_drag.webp)`;
    // 拎起来那张是 192×208 一格，宠物框按这个比例放宽，不然会被挤窄（她 2026-11-30）
    const pe = $('#pet', root), hh = pe.offsetHeight;
    pe.style.width = `${Math.round((hh * CELL_W) / CELL_H)}px`;
    body.style.backgroundSize = '400% 100%';
    body.style.backgroundPosition = `${(f / 3) * 100}% 0`;
    body.style.clipPath = 'none';
    $('#head', root).hidden = true;
    root.querySelectorAll<HTMLElement>('.eye-rig').forEach((e) => (e.style.display = 'none'));
    body.style.transformOrigin = '50% 4%';
    body.style.transform = calm ? `rotate(${(Math.sin(t / 380) * 2.5 + dragDir * 2).toFixed(2)}deg)` : `rotate(${(Math.sin(t / 95) * 6 + dragDir * 4).toFixed(2)}deg)`;
    plainDragOn = true;
  } else {
    if (!plainDragOn) dragStartAt = performance.now();
    if (plainDragOn) {
      plainDragOn = false;
      squash();
      body.style.transform = '';
      body.style.backgroundPosition = '';
      root.querySelectorAll<HTMLElement>('.eye-rig').forEach((e) => (e.style.display = ''));
      curSprite = '';
    }
  }
}

/** Codex 宠物：按状态选行、按时间选帧；待机且鼠标在动时用 v2 的「视线」行 */
let dragStartAt = 0;
let dragShown = false;
const DRAG_SHEETS = new Set(['xh', 'bcr', 'mcat', 'mjr', 'rcat', 'mydei', 'snake', 'lele', 'lelepx', 'mgg', 'bcat', 'ratio', 'dh', 'nmt', 'phn', 'wx']);
// 冷静被拎：抱胸悬空，只轻轻晃（她 2026-11-30：真理医生、丹恒不适合张牙舞爪）
// 白厄、无限也是冷静型（2026-12-15 补了 phn_drag / wx_drag：抱胸被拎后衣领）
const CALM_DRAG = new Set(['ratio', 'dh', 'phn', 'wx']);
let gazeHold: [number, number] = [0, 0];
let gazeHoldAt = 0;
/** 互动用的额外横图（leap：wx_catch.webp），until 之前画它的第 col 格 */
let duoArt: { url: string; n: number; col: number; until: number } | null = null;
function drawCodexFrame() {
  if (!codex) return;
  const body = $('#body', root);
  const pr = $('#pet', root);
  const h = pr.offsetHeight;
  const w = (h * CELL_W) / CELL_H;
  const sx = w / CELL_W;
  // 手打键盘：坐着不动（打字由键盘上的爪子来演），其余状态照常
  let row = isKbd && (state === 'typing' || state === 'focus' || state === 'idle') ? 0 : rowFor(state, { dragDir: nowMs() < dragDirUntil ? dragDir : 0 });
  // 自由模式：走路用左右跑步行，掉下来用跳的那行，坐着用等待行
  if (isFree && roamer && nowMs() >= dragDirUntil && state !== 'celebrate' && state !== 'remind') {
    if (roamer.mode === 'walk') row = roamer.dir > 0 ? 1 : 2;
    else if (FREE_SHEETS.has(char.id)) row = freeRow(roamer.mode, nowMs(), char.id);
    else if (roamer.mode === 'fall') row = 4;
    else if (roamer.mode === 'sit') row = 0;
  }
  // 单击/偶尔：放一遍状态动画（挥手/跳/想事情），放完回到平时
  let once: { t0: number } | undefined;
  let ckey: ClipKey | undefined;
  if (!isKbd && !isDesk && row === 0 && state === 'idle' && nowMs() < oneShot.until && !(isFree && roamer?.mode === 'walk')) { row = oneShot.row; once = { t0: oneShot.t0 }; }
  // 闲久了：发呆 / 打盹 / 睡着（自由模式先停下不走）
  else if (!isKbd && !isDesk && row === 0 && state === 'idle' && !(isFree && roamer?.mode === 'walk' && roamer.walkPhase !== 'stop')) {
    const tr = tierRow(curIdleTier());
    if (tr) { row = tr.row; ckey = tr.key; }
  }
  if (isFree && roamer && curIdleTier() >= 1 && roamer.mode !== 'held' && roamer.mode !== 'fall') roamer.settle(1500);
  // 玩法临时换行：跳上窗口、摔下来沮丧、伸懒腰（src/play.ts）
  const pRow = isKbd ? null : playRow();
  if (pRow != null && pRow < (codex.frames.length || 9) && (codex.frames[pRow] || 0) > 0) { row = pRow; once = undefined; ckey = undefined; }
  let col: number;
  // 🎬 动作 里点的通用动作：从第 0 帧放起
  const fOn = !isKbd && !isDesk && nowMs() < forced.until;
  if (fOn) {
    const el = performance.now() - forced.t0;
    row = forced.walk ? (el < forced.ms / 2 ? 1 : 2) : forced.row;   // 走两步：先朝右，再朝左走回来
    if (row >= codex.rows) row = 0;
    once = forced.walk ? undefined : { t0: forced.t0 };
    ckey = undefined;
  }
  // 按 clip.ts 的每帧时长表取格；切行时不硬切（状态动作先放退出段、换行淡入）
  const smooth = smoothOn();
  const cx = codex;
  const st = player.step({ charId: char.id, row: isKbd && row === 0 ? 0 : row, frames: (r) => cx.frames[r] || 1, now: performance.now(), kind: sheetKind(), once, key: ckey, smooth });
  row = st.row;
  const walkCol = isFree && roamer && roamer.mode === 'walk' && !fOn && (row === 1 || row === 2) && roamer.walkCol >= 0 ? roamer.walkCol % (codex.frames[row] || 1) : -1;
  if (walkCol >= 0) col = walkCol;
  else if (st.col != null) col = st.col;
  else if (row === 0 && !isKbd) {
    // 平时只微微动：慢慢呼吸（前 4 帧来回，每帧 0.7 秒），每 6 秒眨一次眼（她 2026-11-30：之前太快、一直在动）
    const t0 = performance.now(), ph = t0 % 6000;
    const nF = codex.frames[0] || 1;
    col = ph > 5650 && nF > 4 ? 4 : [0, 1, 2, 3, 2, 1][Math.floor(t0 / 700) % 6] % nF;
  } else col = Math.floor(performance.now() / 380) % (codex.frames[row] || 1);
  if (st.switched && smooth && !(nowMs() < dragDirUntil)) fadeIn(body);
  // 自由模式掉下来落地：压扁一下再弹回
  if (roamer && roamer.landedAt && roamer.landedAt !== roamLanded) { roamLanded = roamer.landedAt; squash(); }
  if (!fOn && row === 0 && codex.rows >= 11 && gaze && nowMs() - lastCursorMove < 2500 && getStore().settings.followMouse && Math.hypot(gaze.dx, gaze.dy) > 110) {
    const want = gazeCell(gaze.dx, gaze.dy);
    // 换方向至少停 160ms，不会一格一格乱闪
    if ((want[0] !== gazeHold[0] || want[1] !== gazeHold[1]) && nowMs() - gazeHoldAt > 160) {
      gazeHold = want;
      gazeHoldAt = nowMs();
    }
    [row, col] = gazeHold;
  }
  // 手打键盘用鼠标：眼睛看向鼠标那边（鼠标在角色右手边 = 画面左下）
  if (isKbd && kbmap?.mousing && codex.rows >= 11 && !char.codexId?.endsWith('_kb')) {
    const lefty = (getStore().settings.lefty || []).includes(getStore().settings.character);
    [row, col] = gazeCell(lefty ? 220 : -220, 150);
  }
  // 站着被拖着走：换成「被拎起来」那 4 帧（悬空晃腿），松手 0.5 秒后回去（她 2026-11-28）
  if (!isKbd && !isDesk && DRAG_SHEETS.has(char.id) && nowMs() < dragDirUntil) {
    // 挣扎：头一帧吓一跳，之后在 2–4 帧里乱蹬；整只以被拎的地方（顶上中间）为轴来回晃（她 2026-11-29：别像走路）
    const t = performance.now(), held = t - dragStartAt;
    const calm = CALM_DRAG.has(char.id);
    const f = loopCol(calm ? 'dragCalm' : 'drag', 4, held, char.id);
    dragShown = true;
    body.style.backgroundImage = `url(${import.meta.env.BASE_URL}chars/${char.id}${isFree && char.id === 'mgg' ? '_free' : ''}_drag.webp)`;
    body.style.backgroundSize = `${4 * CELL_W * sx}px ${CELL_H * sx}px`;
    body.style.backgroundPosition = `${-f * CELL_W * sx}px 0px`;
    body.style.transformOrigin = '50% 4%';
    body.style.transform = calm ? `rotate(${(Math.sin(t / 380) * 2.5 + dragDir * 2).toFixed(2)}deg)` : `rotate(${(Math.sin(t / 95) * 6 + dragDir * 4).toFixed(2)}deg)`;
    return;
  }
  dragStartAt = performance.now();
  // 站着被拎、松手：落地压扁再弹回（自由模式等掉到地面再压）
  if (dragShown) { dragShown = false; if (!isFree) squash(); }
  if (duoArt && performance.now() < duoArt.until && !isKbd && !isDesk) {
    body.style.backgroundImage = `url(${duoArt.url})`;
    body.style.backgroundSize = `${duoArt.n * CELL_W * sx}px ${CELL_H * sx}px`;
    body.style.backgroundPosition = `${-duoArt.col * CELL_W * sx}px 0px`;
    body.style.transform = 'none';
    return;
  }
  body.style.backgroundImage = `url(${codex.sheet})`;
  body.style.backgroundSize = `${8 * CELL_W * sx}px ${codex.rows * CELL_H * sx}px`;
  body.style.backgroundPosition = `${-col * CELL_W * sx}px ${-row * CELL_H * sx}px`;
  body.style.transform = 'none';
}

let cursorEvts = 0;
let cursorPolls = 0;
let pollErr = '';
let lastEvtAt = 0;
/** Rust 那边的 cursor 事件万一没送到，就自己每 60ms 问一次光标位置（保底） */
function startCursorPoll() {
  if (!IS_TAURI || DEMO) return;
  let busyPoll = false;
  let px = -1e9, py = -1e9;
  setInterval(async () => {
    if (busyPoll || nowMs() - lastEvtAt < 600) return;
    busyPoll = true;
    try {
      const wm = await import('@tauri-apps/api/window');
      const w = wm.getCurrentWindow();
      const [c, p, s, sf] = await Promise.all([wm.cursorPosition(), w.outerPosition(), w.innerSize(), w.scaleFactor()]);
      if (Math.abs(c.x - px) >= 1 || Math.abs(c.y - py) >= 1) {
        px = c.x; py = c.y;
        cursorPolls++;
        handleCursor({ x: c.x, y: c.y, wx: p.x, wy: p.y, ww: s.width, wh: s.height, sf });
      }
    } catch (e) {
      pollErr = String(e).slice(0, 120);
    } finally {
      busyPoll = false;
    }
  }, 60);
}

function onCursor(c: CursorInfo) {
  cursorEvts++;
  lastEvtAt = nowMs();
  handleCursor(c);
}

function handleCursor(c: CursorInfo) {
  lastCursorMove = nowMs();
  if (lastCursor) {
    const dx = (c.x - lastCursor.x) / c.sf;
    const dy = (c.y - lastCursor.y) / c.sf;
    if (Math.abs(dx) + Math.abs(dy) > 0.5 && isKbd && kbmap) kbmap.mouseMoved(dx, dy);
    if (Math.abs(dx) + Math.abs(dy) > 0.5 && desk) {
      desk.mouseMoved(dx, dy);
      lastActivity = nowMs();
    }
  }
  lastCursor = { x: c.x, y: c.y, sf: c.sf };
  const pet = $('#pet', root).getBoundingClientRect();
  // 头的大致位置（窗口内 CSS px）→ 屏幕物理坐标
  const hx = c.wx + (pet.left + pet.width / 2) * c.sf;
  const hy = c.wy + (pet.top + pet.height * 0.25) * c.sf;
  const dx = (c.x - hx) / c.sf;
  const dy = (c.y - hy) / c.sf;
  const nx = Math.max(-1, Math.min(1, dx / 500));
  const ny = Math.max(-1, Math.min(1, dy / 260));
  tiltTarget = { a: nx * 13, x: nx * 7, y: ny * 4 };
  gaze = { dx, dy };
  play?.cursor(c);
  followScreen(c);
}

/* ───────── 跟着鼠标换屏 ───────── */
let screenWait: { key: string; since: number } | null = null;
/** 手动把桌宠拖到某块屏后就钉在那里，不再跟着鼠标跑（「叫乐乐过来」或重新打开开关才解除） */
let pinned = false;
let lastFollow = false;
function followScreen(c: CursorInfo) {
  const s = getStore().settings;
  if (s.followCursorScreen && !lastFollow) pinned = false;
  lastFollow = !!s.followCursorScreen;
  if (!s.followCursorScreen || pinned || capsule || !mons.length || peek || dragging || perchActive() || play?.busy()) return;
  const m = mons.find((m) => c.x >= m.x && c.x < m.x + m.w && c.y >= m.y && c.y < m.y + m.h);
  const cur = monAt(mons, c.wx + c.ww / 2, c.wy + c.wh / 2);
  if (!m || m === cur) {
    screenWait = null;
    return;
  }
  const role = roleOf(s.screens, m, (x) => (x.primary ? 'work' : 'none'));
  if (role === 'bgm' || role === 'timer') return;
  if (!screenWait || screenWait.key !== m.key) {
    screenWait = { key: m.key, since: nowMs() };
    return;
  }
  if (nowMs() - screenWait.since > 1500) {
    screenWait = null;
    moveToMonitor(m);
  }
}

async function moveToMonitor(m: MonitorInfo) {
  autoMoveAt = nowMs();
  const x = m.wx + m.ww - (W * winK() + 90) * m.scale;
  const y = m.wy + m.wh - (WIN_H * winK() + 10) * m.scale;
  await setWinPos(x, y);
  await savePos(x, y, m.key);
}

/* ───────── 拖动 / 点击 / 右键 ───────── */

function bindPointer() {
  const pet = $('#pet', root);
  let down: { x: number; y: number } | null = null;
  let dragged = false;
  // 番茄角标上的 ⏸/⏹：按下去不算拖桌宠、不算点桌宠
  $('#badge', root).addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button')) e.stopPropagation(); });
  pet.addEventListener('pointerdown', () => { pressing = true; lastMask = ''; sendMask(); });
  const unpress = () => { if (pressing) { pressing = false; lastMask = ''; } };
  window.addEventListener('pointerup', unpress);
  window.addEventListener('pointercancel', unpress);
  window.addEventListener('blur', unpress);
  pet.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    down = { x: e.screenX, y: e.screenY };
    dragged = false;
  });
  pet.addEventListener('pointermove', (e) => {
    if (!down || dragged || !(e.buttons & 1) || play?.busy()) return;
    if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 5) {
      dragged = true;
      dragging = true;
      userDragAt = nowMs();
      dragDirUntil = nowMs() + 700;
      if (peek) setPeek('');
      startDrag();
    }
  });
  pet.addEventListener('pointerup', () => {
    dragging = false;
    if (down && !dragged) onPetClick();
    down = null;
  });
  pet.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    toggleMenu(!menuOpen);
  });
  root.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const act = b.dataset.act;
    // 光球角色不支持的：🎬 动作、手模式、分身、叫伙伴 → 说一句就算了，不报错
    if (isOrb() && (act === 'bar-fun' || act === 'bar-hand' || act === 'acts' || act === 'clone' || act === 'buddy' || act?.startsWith('fx-') || act === 'fxt-hand')) {
      if (b.closest('#menu')) toggleMenu(false);
      showSay('光球没有这些动作，单击我就能说话～', 3000);
      return render();
    }
    if (act === 'bar-fun') {
      if (menuOpen && funMenu) toggleMenu(false);
      else await openFunMenu();
      return render();
    }
    if (act === 'bar-hand') { toggleHand(); paintExtras(); return render(); }
    if (act?.startsWith('fxt-')) {
      await funToggle(act.slice(4));
      await openFunMenu();
      paintExtras();
      return render();
    }
    if (act === 'ack') remind = null;
    if (act === 'brief-ok') brief = null;
    if (act?.startsWith('aw-')) { await onAwAct(act); return render(); }
    if (act === 'vitals') { toggleMenu(false); openWindow('settings', { tab: 'vitals' }); return; }
    if (act?.startsWith('rh-')) {
      if (act === 'rh-pick' || act === 'rh-review') brief = null;
      if (b.closest('#menu')) toggleMenu(false);
      await onPetAct(act, b);
      return render();
    }
    if (act === 'brief-week') { brief = null; inputOpen = false; void openWindow('settings', { tab: 'tasks' }); }
    if (act === 'brief-move' && brief) {
      const ids = brief.left; brief = null;
      const tm = new Date(nowMs() + 86400000);
      for (const id of ids) await postponeTodo(id, tm);
      showSay(`顺延了 ${ids.length} 件到明天`, 3000);
    }
    if (act === 'done' && remind?.todoId) {
      const id = remind.todoId;
      remind = null;
      await completeTodo(id);
    }
    if (act === 'chat') openWindow('chat');
    if (act === 'agent') openWindow('agent');
    if (act === 'orb') openWindow('orb');
    // 光球角色右键直接换光球样式（2026-12-15）：和设置 → 语音对话 → 光球外观是同一个设置，语音小窗也跟着换
    if (act === 'orb-look' && b.dataset.look) {
      await setOrb({ look: normLook(b.dataset.look) });
      petOrb.restyle();
      toggleMenu(true);
      return;
    }
    if (act === 'wall') {
      toggleMenu(false);
      try { showSay(await toggleWall(), 2800); } catch (e) { showSay(String((e as Error)?.message || e).replace(/^Error:\s*/, ''), 4000); }
    }
    if (act === 'agent-open') { if (remind?.agent) remind = null; openWindow('agent', { tab: b.dataset.id || undefined }); }
    if (act === 'ag-row') openWindow('agent', { tab: b.dataset.id || undefined });
    if (act === 'ag-x' && b.dataset.id) { await invoke('agent_clear', { id: b.dataset.id }).catch(() => {}); }
    if (act === 'ag-xall') { await invoke('agent_clear', { id: null }).catch(() => {}); }
    if (act === 'voice') openWindow('chat', { tab: 'voice' });
    if (act === 'pomo') await togglePomo();
    if (act === 'pomo-pause') askPomo('pause');
    if (act === 'pomo-resume') { await pausePomo(false); showSay('继续专注～', 2000); }
    if (act === 'pomo-end') askPomo('end');
    if (act === 'pomo-yes') await doPomoAsk();
    if (act === 'pomo-no') { pomoAsk = null; paintPomoAsk(); }
    if (act === 'timer') await openTimerScreen();
    if (act === 'look') openWindow('settings', { tab: 'look' });
    if (act === 'settings') openWindow('settings', { tab: 'settings' });
    // 乐乐面板：不带页 = 回到上次那页（已经开着就只是调到前面）
    if (act === 'panel') openWindow('settings');
    if (act === 'timeline') openWindow('settings', { tab: 'timeline' });
    if (act === 'hide') {
      if (play) void play.hideWithHole(() => invoke('pet_show', { show: false }));
      else invoke('pet_show', { show: false });
    }
    if (act === 'acts' && play) {
      $('#menu', root).innerHTML = await play.menuHtml();
      fitMenuSoon();
      return;
    }
    // 趴在窗口上/正在掉落时不起飞（两边都在挪窗口）
    if (act?.startsWith('fx-') && play && !perchActive()) {
      if (peek) setPeek('');
      play.act(act.slice(3));
    }
    if (act === 'clone') { const n = await invoke<number>('spawn_clone').catch(() => 0); showSay(n ? `又多了一只，现在桌面上有 ${n + 1} 只` : '分身没生出来', 2500); }
    if (act === 'clone-clear') { await invoke('close_clones').catch(() => {}); showSay(char.voice.bye || '分身都回去了，我还在', 2500); }
    if (act === 'buddy') {
      if (baseFree()) openBuddies();
      else showSay('切到自由模式再叫伙伴来哦～（设置 → 模式 → 自由）', 3500);
    }
    if (act?.startsWith('bd-')) {
      const t = await onBuddyAct(b);
      if (t) showSay(t, 2500);
      if (noticeOpen && panelKind === 'buddy') { paintBuddies(); setTimeout(() => { if (noticeOpen && panelKind === 'buddy') paintBuddies(); }, 1200); }
    }
    if (b.closest('#menu')) toggleMenu(false);
    render();
  });
}

/** 手模式「往上提」：和平常按住拖动一样拎起来换地方 */
function liftPet() {
  dragging = true;
  userDragAt = nowMs();
  dragDirUntil = nowMs() + 700;
  if (peek) setPeek('');
  startDrag();
}

/** 互动时主桌宠演的动作：全套图的行（站立/自由模式才看得到；桌前、手打键盘只冒气泡） */
function duoPose(p: Pose | null) {
  // leap：无限张手接住/抱着用额外横图（drawCodexFrame 里画）；p 为空 = 演完了
  duoArt = p?.art ? { ...p.art, until: performance.now() + Math.max(120, p.until - performance.now()) } : null;
  if (!p || !p.row) return;
  const rows: Record<string, number> = { wave: 3, jump: 4, sit: 6, think: 8, walkR: 1, walkL: 2, held: 4, idle: 0 };
  let row = rows[p.row] ?? 0;
  if (isFree && FREE_SHEETS.has(char.id) && (p.row === 'sit' || p.row === 'held')) row = freeRow(p.row, nowMs(), char.id);
  oneShot = { row, pose: '', until: Math.max(nowMs() + 300, nowMs() + (p.until - performance.now())), t0: performance.now() };
}

function paintBuddies() {
  $('#noticePanel', root).innerHTML = buddyPanelHtml(getStore().settings.character);
}

function openBuddies() {
  inputOpen = false;
  $('#petInput', root).hidden = true;
  noticeOpen = !(noticeOpen && panelKind === 'buddy');
  panelKind = 'buddy';
  paintBuddies();
  $('#noticePanel', root).hidden = !noticeOpen;
}

function onPetClick() {
  if (play?.click()) return;
  if (menuOpen) return toggleMenu(false);
  if (peek) return unpeek();
  // 光球角色：单击直接打开语音对话小窗（拖动超过 5 像素算拖，不会误开）
  if (char.orbChar) {
    playClick();
    if (remind) { remind = null; render(); }
    pokeAt = nowMs();
    void openWindow('orb');
    return;
  }
  // 「睡着后点他才醒」：点一下伸懒腰醒来
  if (playClick()) return;
  if (remind) {
    remind = null;
    return render();
  }
  // 单击：放一遍状态动画再回到平时；聊天在菜单「💬 打字说」里（她 2026-11-30）
  pokeAt = nowMs();
  void vitalsPet();
  if (state === 'idle' && (codex || isDesk) && !isKbd) {
    playOneShot('click');
    render();
  } else if (!codex && !isDesk) openWindow('chat');
  const v = char.voice;
  // 戳一下：平时的 voice.pokes + 手模式定稿里的「单击戳一下」，随机抽、不连着重复（src/handlines.ts，她 2026-12-17）
  showSay(pickHand(char.id, 'poke', '', v.pokes), 2500);
}

/** 底栏 🎮：这个角色的动作（同右键 🎬 动作那份）+ 几个玩法开关 */
let funMenu = false;
async function openFunMenu() {
  toggleMenu(true);
  funMenu = true;
  const fx = fxCfg();
  const pc = playCfg(getStore().settings);
  const onoff = (v: boolean) => (v ? '开' : '关');
  const acts = play ? (await play.menuHtml()).replace(/<button data-act="menu-close" class="m-close"[^>]*>[^<]*<\/button>$/, '') : '';
  if (!menuOpen || !funMenu) return;
  $('#menu', root).innerHTML = `${acts}`
    + `<button data-act="fxt-hand" class="m-5">✋ 手模式：${onoff(handActive())}</button>`
    + `<button data-act="fxt-typeAlong" class="m-5">⌨ 陪敲键盘：${onoff(fx.typeAlong)}</button>`
    + `<button data-act="fxt-prank" class="m-5">😈 小跟班捣乱：${onoff(fx.prankMin > 0)}</button>`
    + `<button data-act="fxt-helpers" class="m-5">🐣 小跟班：${onoff(pc.helperCount > 0)}</button>`
    + `<button data-act="fxt-perch" class="m-5">🪟 跳上窗口：${onoff(pc.perchOn)}</button>`
    + `<button data-act="menu-close" class="m-close" title="关闭">✕ 关闭</button>`;
  fitMenuSoon();
}
async function funToggle(k: string) {
  if (k === 'hand') { toggleHand(); return; }
  await mutate((d) => {
    const fx = fxCfg();
    const s = d.settings as unknown as { play?: Record<string, unknown> };
    const pc = playCfg(d.settings);
    if (k === 'typeAlong') setFx(d, { typeAlong: !fx.typeAlong });
    if (k === 'prank') setFx(d, { prankMin: fx.prankMin > 0 ? 0 : 5 });
    if (k === 'helpers') s.play = { ...(s.play || {}), helperCount: pc.helperCount > 0 ? 0 : 2 };
    if (k === 'perch') s.play = { ...(s.play || {}), perchOn: !pc.perchOn };
  });
}

/** 右键菜单里「光球样式」一行：流光丝 / 光环 / 虹彩液态 / 原来的 / 网格，当前的高亮 */
function orbLookRow(): string {
  const cur = orbCfg().look;
  const short: Record<string, string> = { strands: '✨ 流光丝', halo: '⭕ 光环', iris: '🫧 虹彩', classic: '🔵 原来的', mesh: '🕸 网格' };
  return `<div class="m-orbrow"><span>光球样式</span>${ORB_LOOKS.map(([v, n]) => `<button data-act="orb-look" data-look="${v}" class="${cur === v ? 'on' : ''}" title="${n}">${short[v] || n}</button>`).join('')}</div>`;
}

/** 右键菜单「🖼 桌面壁纸」快捷开关（设置里能关掉这一项，2026-12-15） */
function wallMenuBtn(): string {
  const c = wallCfg();
  if (!c.menu) return '';
  return `<button data-act="wall" class="m-4">🖼 ${c.mode === 'off' ? '打开桌面壁纸' : '关掉桌面壁纸'}</button>`;
}

function toggleMenu(open: boolean) {
  menuOpen = open;
  funMenu = false;
  const m = $('#menu', root);
  m.hidden = !open;
  const p = getStore().pomo.phase === 'focus'; // 休息中显示「开始番茄」：点了结束休息、出准备画面
  m.innerHTML = open
    ? `${vitalsMenuLine() ? `<button data-act="vitals" class="m-1 m-vit" title="状态数值（设置 → 玩法 → 状态数值）">📊 ${esc(vitalsMenuLine())}</button>` : ''}<button data-act="panel" class="m-1">📋 打开面板</button><button data-act="timeline" class="m-1">🕒 时间轴</button><i class="m-sep"></i>`
      + `<button data-act="pomo" class="m-2">🍅 ${p ? '停止番茄' : '开始番茄'}</button><button data-act="rb-now" class="m-2">▶ 现在做这件</button>${rhMenuBtn()}<button data-act="timer" class="m-2">⏱ 计时屏</button><i class="m-sep"></i>`
      + `<button data-act="chat" class="m-3">💬 聊天</button><button data-act="agent" class="m-3">🤖 派活</button><button data-act="orb" class="m-3">🔮 语音对话</button>${isOrb() ? orbLookRow() : ''}<button data-act="voice" class="m-3">🎤 开口说</button><button data-act="rb-mood" class="m-3">😊 记心情</button><button data-act="week" class="m-3">📅 本周安排</button>${SYS_NOTIFY_OK ? '<button data-act="sysnotes" class="m-3">📨 电脑通知</button>' : ''}<i class="m-sep"></i>`
      + `<button data-act="acts" class="m-4">🎬 动作</button><button data-act="look" class="m-4">👗 角色与装扮</button><button data-act="capsule" class="m-4">⬆ 缩成胶囊</button><button data-act="hide" class="m-4">🙈 先藏起来</button>${wallMenuBtn()}${baseFree() ? '<button data-act="buddy" class="m-4">🤝 叫伙伴来</button>' : '<button data-act="buddy" class="m-4 m-off" title="切到自由模式再叫">🤝 叫伙伴来<small>自由模式可用</small></button>'}${isFree ? '<button data-act="clone" class="m-4">🐣 增殖一只</button><button data-act="clone-clear" class="m-4">🧹 清掉分身</button>' : ''}<i class="m-sep"></i>`
      + `<button data-act="settings" class="m-5">⚙️ 设置</button><button data-act="menu-close" class="m-close" title="关闭">✕ 关闭</button>`
    : '';
  render();
  if (open) fitMenuSoon();
}

/* ───────── 右键菜单放得下（她 2026-12-03：按钮变多后顶上被窗口切掉） ─────────
 * 菜单从角色头顶往上长，按钮一多就超出窗口上沿；窗口贴着屏幕上沿时还会伸到屏幕外。
 * 打开/换内容后量一下：可见范围 = 窗口 ∩ 所在屏工作区；超出就整体往下挪，还放不下就限高、菜单里面滚动。 */
let fitSeq = 0;
function fitMenuSoon() {
  // 不用 requestAnimationFrame：窗口被挡住/没在前台时 WebView2 会停掉它（CI 里就没跑）
  const n = ++fitSeq;
  setTimeout(() => { if (n === fitSeq) void fitMenu(); }, 0);
  setTimeout(() => { if (n === fitSeq) void fitMenu(); }, 350); // 字体/表情晚到、--bh 变了再量一次
}
async function fitMenu() {
  const m = $('#menu', root);
  if (m.hidden || !menuOpen) return;
  m.style.bottom = '';
  m.style.maxHeight = '';
  let top = 4;
  let bot = window.innerHeight - 4;
  if (IS_TAURI && !DEMO) {
    try {
      const wp = await winPos();
      try { mons = await monitors(); } catch { /* 用旧的 */ }
      const mon = bestMon(mons, wp);
      if (mon) {
        top = Math.max(top, (mon.wy - wp.y) / wp.sf + 4);
        bot = Math.min(bot, (mon.wy + mon.wh - wp.y) / wp.sf - 4);
        // 窗口大半在屏幕外（贴着上沿往上探）：可见那截连半个菜单都放不下，就把窗口往下挪进来
        if (bot - top < 220 && wp.y < mon.wy) {
          autoMoveAt = nowMs();
          await setWinPos(wp.x, mon.wy);
          top = 4;
          bot = Math.min(window.innerHeight - 4, (mon.wy + mon.wh - mon.wy) / wp.sf - 4);
        }
      }
    } catch { /* 量不到就按窗口算 */ }
    if (m.hidden || !menuOpen) return;
  }
  m.style.bottom = '';
  m.style.maxHeight = '';
  const r = m.getBoundingClientRect();
  if (r.height < 4) return;
  const room = Math.max(120, bot - top);
  let h = r.height;
  if (h > room) { m.style.maxHeight = `${Math.floor(room)}px`; h = room; }
  const want = Math.min(Math.max(r.top, top), bot - h);
  const dy = want - r.top; // >0 往下挪
  if (Math.abs(dy) > 0.5) {
    const b0 = parseFloat(getComputedStyle(m).bottom) || 0;
    m.style.bottom = `${b0 - dy / (scale || 1)}px`;
  }
  const r2 = m.getBoundingClientRect();
  (window as unknown as { __menuFit: unknown }).__menuFit = { top: Math.round(top), bot: Math.round(bot), dy: Math.round(dy), r0: Math.round(r.top), r1: Math.round(r2.top), b1: Math.round(r2.bottom) };
  lastMask = '';
  sendMask();
}

/* ───────── 气泡/卡片放得下（她 2026-12-03：Mac 上收工小结上半截被窗口顶边切掉） ─────────
 * 右键菜单有 fitMenu；其它会冒出来的东西（开工/收工小结、提醒、专注推送、说话气泡、节奏小卡片/记心情、
 * 通知面板、输入框）统一在这里量：可见范围 = 窗口 ∩ 所在屏工作区。
 * 超出就整体挪进来（CSS translate），还放不下就限高、正文在里面滚（.pop-fit），标题和按钮始终看得见；
 * 窗口顶出屏幕上沿、可见那截太矮时，把窗口临时往下挪进屏幕，东西都关了再挪回去（期间没被拖走/走动过才挪回）。
 * 挪动/限高后的位置由 sendMask 照实际位置算进可点区（rel 用 getBoundingClientRect）。 */
const POP_SEL = '#bubble, #noticePanel, #petInput, .rb-pop';
let popBounds = { top: 4, bot: WIN_H - 4, at: 0 };
let popMoved: { from: { x: number; y: number }; to: { x: number; y: number } } | null = null;
let popSig = '';
let popBusy = false;
let popLaid = ''; // 上次排版时的「范围+内容」：没变就不重排（重排会把正在滚的正文滚回顶上）
function visiblePops(): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(POP_SEL)].filter((e) => !e.hidden && e.getClientRects().length > 0);
}
function popsSoon() {
  setTimeout(() => void fitPops(true), 0);
  setTimeout(() => void fitPops(true), 350); // 弹出动画（0.25s 缩放）结束后再量一次
}
/** sendMask 的 250ms 定时器里顺手查：内容变了、或者有东西出了可见范围，就重新排 */
function checkPops() {
  if (capsule) return;
  clampBadge();
  // 视口和窗口该有的大小连续两次（≥0.5 秒）对不上：重设（resize 事件没来的情况）
  if (IS_TAURI && !DEMO && !gripping) {
    const k = winK();
    const off = Math.abs(window.innerWidth - W * k) > 2 || Math.abs(window.innerHeight - WIN_H * k) > 2;
    winSyncBad = off ? winSyncBad + 1 : 0;
    if (winSyncBad === 2) void syncWinSize();
  }
  const els = visiblePops();
  const sig = els.map((e) => `${e.id || e.className}:${e.innerHTML.length}`).join('|');
  if (sig !== popSig) { popSig = sig; popsSoon(); return; }
  if (!els.length) { if (popMoved && !dragging) void fitPops(); return; }
  const stale = nowMs() - popBounds.at > 1000;
  const out = els.some((e) => { const r = e.getBoundingClientRect(); return r.top < popBounds.top - 1 || r.bottom > popBounds.bot + 1; });
  if (out) void fitPops(true);
  else if (stale && !dragging) void fitPops();
}
/** 排一张卡：量的时候先把弹出动画（.bubble 的 pop：缩放+下移）临时拨到结束状态，量完再拨回，不然量到的是动画中间的位置 */
function layPop(e: HTMLElement, top: number, bot: number, room: number) {
  const an = e.getAnimations();
  const t0 = an.map((a) => a.currentTime);
  an.forEach((a) => { const end = a.effect?.getComputedTiming().endTime; if (typeof end === 'number') a.currentTime = end; });
  try {
    e.style.translate = '';
    e.style.maxHeight = '';
    if (e.id === 'bubble') { e.style.top = ''; e.style.bottom = ''; }
    e.classList.remove('pop-fit');
    let r = e.getBoundingClientRect();
    if (r.height < 4) return;
    // 元素自己的 1px 在屏幕上是多少（舞台缩放 × 反向缩放）
    const k = e.offsetHeight > 0 ? r.height / e.offsetHeight : 1;
    if (r.height > room) {
      e.classList.add('pop-fit');
      e.style.maxHeight = `${Math.floor(room / k)}px`;
      r = e.getBoundingClientRect();
    }
    const want = Math.min(Math.max(r.top, top), bot - r.height);
    const dy = want - r.top;
    if (Math.abs(dy) > 0.5) {
      // translate 用的是父元素坐标（可能被舞台缩放过）：先试挪 100px 量出比例
      e.style.translate = '0 100px';
      const d100 = e.getBoundingClientRect().top - r.top;
      const ty = d100 > 1 ? (dy * 100) / d100 : dy;
      e.style.translate = `0 ${ty}px`;
      // 说话气泡是贴着头顶（bottom = 身高 --bh）往上长的，角色换动作身高一变它就跟着跳；挪过的气泡改成按 top 钉住
      if (e.id === 'bubble') {
        e.style.translate = '';
        e.style.top = `${e.offsetTop + ty}px`;
        e.style.bottom = 'auto';
      }
    }
  } finally {
    an.forEach((a, i) => { if (t0[i] != null) a.currentTime = t0[i]; });
  }
}

async function fitPops(force = false) {
  if (popBusy || capsule) return;
  popBusy = true;
  try {
    let els = visiblePops();
    if (IS_TAURI && !DEMO) {
      try {
        const wp = await winPos();
        // 都关了：之前为放下气泡把窗口往下挪过，挪回去（被拖走/走动过就不管了）
        if (!els.length) {
          if (popMoved && !dragging && Math.abs(wp.x - popMoved.to.x) < 2 && Math.abs(wp.y - popMoved.to.y) < 2) {
            autoMoveAt = nowMs();
            await setWinPos(popMoved.from.x, popMoved.from.y);
          }
          popMoved = null;
          return;
        }
        try { mons = await monitors(); } catch { /* 用旧的 */ }
        const mon = bestMon(mons, wp);
        let top = 4;
        let bot = window.innerHeight - 4;
        if (mon) {
          top = Math.max(top, (mon.wy - wp.y) / wp.sf + 4);
          bot = Math.min(bot, (mon.wy + mon.wh - wp.y) / wp.sf - 4);
          // 窗口顶出屏幕上沿，露出来的那截放不下最高的那张卡：窗口往下挪进屏幕
          const need = Math.max(...els.map((e) => e.scrollHeight + 8));
          if (wp.y < mon.wy && bot - top < Math.min(need, window.innerHeight - 8) && !dragging) {
            if (!popMoved) popMoved = { from: { x: wp.x, y: wp.y }, to: { x: wp.x, y: mon.wy } };
            else popMoved.to = { x: wp.x, y: mon.wy };
            autoMoveAt = nowMs();
            await setWinPos(wp.x, mon.wy);
            top = 4;
            bot = Math.min(window.innerHeight - 4, mon.wh / wp.sf - 4);
          }
        }
        popBounds = { top, bot, at: nowMs() };
      } catch { popBounds = { top: 4, bot: window.innerHeight - 4, at: nowMs() }; }
      els = visiblePops();
    } else popBounds = { top: 4, bot: window.innerHeight - 4, at: nowMs() };
    const { top, bot } = popBounds;
    const key = `${Math.round(top)}|${Math.round(bot)}|${els.map((e) => `${e.id || e.className}:${e.innerHTML.length}`).join('|')}`;
    if (!force && key === popLaid) return;
    popLaid = key;
    const room = Math.max(80, bot - top);
    for (const e of els) layPop(e, top, bot, room);
    (window as unknown as { __popFit: unknown }).__popFit = { top: Math.round(top), bot: Math.round(bot), n: els.length, moved: !!popMoved, r: els.map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className, Math.round(r.top), Math.round(r.bottom)]; }) };
    lastMask = '';
    sendMask();
  } finally {
    popBusy = false;
  }
}

async function togglePomo() {
  const d = getStore();
  // 2026-12-03：所有角色点🍅先出「准备」画面；2026-12-09：准备画面先选这轮做什么（勾了「记住上次」只出任务选择）。胶囊里放不下，直接按上次的开始
  if (d.pomo.phase === 'break') {
    // 休息中点🍅 = 结束休息、出准备画面（2026-12-09：不再按「记住上次」直接开下一轮——她点「停止」后自己又开始走了 25 分钟）
    await stopPomo();
    if (capsule) return;
    return openPrep();
  }
  if (d.pomo.phase === 'idle') {
    if (prepOpen) return closePrep();
    if (capsule) {
      await beginPomo(d.settings.pomoFocus, d.settings.pomoBreak);
      return afterBegin();
    }
    return openPrep();
  }
  // 专注中：停止也先确认（和角标 ⏹ 同一条路）
  askPomo('end');
}

/* ───────── 番茄 暂停 / 终止 的确认（2026-12-09）：桌宠旁一张小卡片，胶囊里是一行 ───────── */
let pomoAsk: { kind: 'pause' | 'end'; round: string } | null = null;
let askBox: HTMLDivElement | null = null;
function pomoAskText(): string {
  const p = getStore().pomo;
  if (!pomoAsk) return '';
  if (pomoAsk.kind === 'pause') return '要暂停这轮番茄吗？';
  return p.phase === 'break' ? '要结束这次休息吗？' : `要终止这轮番茄吗？已专注 ${pomoElapsedMin()} 分钟`;
}
function askPomo(kind: 'pause' | 'end') {
  const p = getStore().pomo;
  if (p.phase === 'idle' || (kind === 'pause' && p.phase !== 'focus')) return;
  pomoAsk = { kind, round: `${p.phase}|${p.round || p.startedAt}` };
  if (menuOpen) toggleMenu(false);
  if (capsule) { void setCapOpen('panel'); paintCapsule(); return; }
  paintPomoAsk();
}
function paintPomoAsk() {
  const p = getStore().pomo;
  // 这一轮已经结束/换了：确认卡自动收起
  if (pomoAsk && (p.phase === 'idle' || pomoAsk.round !== `${p.phase}|${p.round || p.startedAt}`)) pomoAsk = null;
  if (capsule) { if (askBox && !askBox.hidden) { askBox.hidden = true; lastMask = ''; } return; }
  if (!pomoAsk) {
    if (askBox && !askBox.hidden) { askBox.hidden = true; lastMask = ''; sendMask(); }
    return;
  }
  if (!askBox) {
    askBox = document.createElement('div');
    askBox.className = 'rb-pop pc-ask';
    askBox.hidden = true;
    $('#petRoot', root).appendChild(askBox);
  }
  const html = `<div class="pc-q">${esc(pomoAskText())}</div><div class="b-btns"><button data-act="pomo-yes" class="primary">确定</button><button data-act="pomo-no">取消</button></div>`;
  if (askBox.dataset.h !== html) { askBox.innerHTML = html; askBox.dataset.h = html; }
  if (askBox.hidden) { askBox.hidden = false; popsSoon(); lastMask = ''; sendMask(); }
}
async function doPomoAsk() {
  const a = pomoAsk;
  pomoAsk = null;
  paintPomoAsk();
  if (capsule) paintCapsule();
  if (!a) return;
  const p = getStore().pomo;
  if (a.kind === 'pause') {
    if (p.phase === 'focus') { await pausePomo(true); showSay('先暂停一下，好了点 ▶ 继续', 3000); }
    return;
  }
  if (p.phase === 'break') { await stopPomo(); showSay('休息结束啦', 2500); return; }
  if (p.phase !== 'focus') return;
  const min = pomoElapsedMin();
  const r = await stopPomo();
  showSay(r === 'counted' ? `这轮停下了，记了 ${min} 分钟` : `这轮先停下了（专注了 ${min} 分钟，没走到 80% 不算一轮）`, 3500);
}

/* ───────── 番茄钟「准备」小卡片（src/pomoPrep.ts；挂在 #petRoot，用 .rb-pop 的位置/可点区/放得下逻辑） ───────── */
let prepOpen = false;
let prepBox: HTMLDivElement | null = null;
let catPeekAt = 0;
function openPrep(task = '') {
  if (!prepBox) {
    prepBox = document.createElement('div');
    prepBox.className = 'rb-pop pp-pop';
    prepBox.hidden = true;
    $('#petRoot', root).appendChild(prepBox);
    bindPrep(prepBox, () => { closePrep(); void afterBegin(); }, () => closePrep());
  }
  if (menuOpen) toggleMenu(false);
  // 先选这轮做什么：有任务上下文（主动问的「最重要的一件」）就默认选它；勾了「记住上次」只出任务选择 + 开始
  prepBox.innerHTML = prepHTML('', skipPrep() ? '🍅 这一轮做什么' : '🍅 准备开始番茄钟', { pick: true, compact: skipPrep(), task });
  prepBox.hidden = false;
  prepOpen = true;
  popsSoon();
  lastMask = '';
  sendMask();
}
function closePrep() {
  prepOpen = false;
  if (prepBox) prepBox.hidden = true;
  lastMask = '';
  sendMask();
}
/** 开始以后：说一句；有主题番茄钟页面的角色打开计时屏（那页按桌宠这边的时长自动开始，见 timer.ts bridgeClock） */
async function afterBegin() {
  const d = getStore();
  showSay(char.voice.pomoStart(d.pomo.phase === 'focus' && d.pomo.totalSec ? Math.round(d.pomo.totalSec / 60) : d.settings.pomoFocus, d.pomo.task || ''), 4000);
  const cl = clockFor(d.settings.character, d.settings.clockStyle?.[d.settings.character]);
  if (!cl) return;
  if (cl.page === 'cat') {
    // 猫猫页面：有设成「计时屏」的屏幕或有第二块屏才自动打开；只有一块屏时只看身边的小版本（她说常只看小角色），右键「计时屏」可以手动开
    const list = mons.length ? mons : await monitors();
    const roles = d.settings.screens;
    if (!(list.some((x) => roleOf(roles, x, () => 'none') === 'timer') || list.length > 1)) return;
  }
  await openTimerScreen();
}

/** 猫猫番茄钟的小版本：猫本身可以拖、单击（专注时耳朵动/咕噜，点多了睁一只眼；休息时摸摸冒爱心），右键出菜单 */
function bindCatPomo() {
  if (!catPomo) return;
  const el = catPomo.catEl;
  let down: { x: number; y: number } | null = null;
  let moved = false;
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; down = { x: e.screenX, y: e.screenY }; moved = false; pressing = true; lastMask = ''; sendMask(); e.stopPropagation(); });
  el.addEventListener('pointermove', (e) => {
    if (!down || moved || !(e.buttons & 1)) return;
    if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 5) { moved = true; dragging = true; userDragAt = nowMs(); startDrag(); }
  });
  el.addEventListener('pointerup', () => { dragging = false; if (down && !moved) { if (menuOpen) toggleMenu(false); else catPomo?.tap(); } down = null; });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); toggleMenu(!menuOpen); });
}

async function openTimerScreen() {
  const list = mons.length ? mons : await monitors();
  const roles = getStore().settings.screens;
  const m = list.find((x) => roleOf(roles, x, () => 'none') === 'timer') || list.find((x) => !x.primary) || list[0];
  if (m) await openWindow('timer', { rect: { x: m.x, y: m.y, w: m.w, h: m.h } });
}

function onTray(id: string) {
  if (id.startsWith('char:')) {
    const c = id.slice(5) as CharId;
    mutate((d) => {
      d.settings.character = c;
    }).then(() => showSay(CHARS[c].voice.hello, 3000));
  }
  if (id === 'pomo') togglePomo();
  if (id === 'recall') void recallPet();
}

/* ───────── 贴边探头 ───────── */

function setPeek(p: '' | 'left' | 'right') {
  peek = p;
  render();
}

let dragging = false;
let userDragAt = 0;
let autoMoveAt = 0;
async function afterMove() {
  dragging = false;
  if (capsule) return capAfterMove();
  // 正在跳上窗口 / 趴在窗口上 / 掉下来 / 飞行中：不吸边、不记位置（落地后再记）
  if (!IS_TAURI || isFree || perchActive() || play?.busy()) return;
  const wp = await winPos();
  // 每次都重新读屏幕：接扩展屏、改排列后旧列表会把桌宠拽回原来那块屏
  try { mons = await monitors(); } catch { /* 用旧的 */ }
  const cx = wp.x + wp.w / 2;
  const cy = wp.y + wp.h / 2;
  const m = monAt(mons, cx, cy);
  if (!m) return;
  const prev = getStore().petPos?.monitor;
  if (nowMs() - userDragAt < 30000 && nowMs() - autoMoveAt > 1500 && prev && sameMon(mons, prev) !== m) pinned = true;
  const edge = 36 * wp.sf;
  let x = Math.min(Math.max(wp.x, m.x - wp.w / 2), m.x + m.w - wp.w / 2);
  let y = Math.min(Math.max(wp.y, m.y), m.y + m.h - wp.h);
  let p: '' | 'left' | 'right' = '';
  if (x <= m.x + edge) {
    x = m.x;
    p = 'left';
  } else if (x + wp.w >= m.x + m.w - edge) {
    x = m.x + m.w - wp.w;
    p = 'right';
  }
  if (x !== wp.x || y !== wp.y) await setWinPos(x, y);
  setPeek(p);
  await savePos(x, y, m.key);
}

async function unpeek() {
  const side = peek;
  setPeek('');
  if (!IS_TAURI) return;
  const wp = await winPos();
  const dx = 90 * wp.sf * (side === 'left' ? 1 : -1);
  await setWinPos(wp.x + dx, wp.y);
}

async function savePos(x: number, y: number, monitor: string) {
  await mutate((d) => {
    d.petPos = { x, y, monitor };
  });
}

async function placeOnStartup() {
  try {
    await placeOnStartup0();
  } catch (e) {
    // 定位出错也一定要把桌宠显示出来（以前这里抛错，开机自启后桌宠就一直藏着）
    console.warn('placeOnStartup', e);
    await showSelf().catch(() => {});
  }
  // 启动时窗口大小是在挪到存的那块屏之前定的：两块屏缩放不一样（100% → 150%）时窗口只剩 2/3 宽，
  // 底栏和番茄角标左右被切掉，换个角色才好（她 2026-12-04）。挪好、显示后按现在这块屏重设一次，再补查几次
  void syncWinSize(true);
  [400, 1500, 4000].forEach((ms) => setTimeout(() => void syncWinSize(), ms));
  if (bootByAutostart) [6000, 12000, 20000].forEach((ms) => setTimeout(() => { void syncWinSize(); void ensureVisible(); }, ms));
}

async function placeOnStartup0() {
  mons = await monitors();
  const d = getStore();
  const saved = d.petPos && sameMon(mons, d.petPos.monitor);
  // 存的位置还在那块屏里才用；屏幕挪了/改分辨率了就放到那块屏右下角
  const inside = saved && d.petPos && monAt(mons, d.petPos.x + 10, d.petPos.y + 10) === saved
    && d.petPos.x >= saved.x - 200 && d.petPos.x < saved.x + saved.w && d.petPos.y >= saved.y - 200 && d.petPos.y < saved.y + saved.h;
  if (inside && d.petPos) {
    await setWinPos(d.petPos.x, d.petPos.y);
  } else if (saved) {
    await moveToMonitor(saved);
  } else {
    const roles = d.settings.screens;
    const m = mons.find((x) => roleOf(roles, x, () => 'none') === 'work') || mons.find((x) => x.primary) || mons[0];
    if (m) {
      const x = m.wx + m.ww - (W * winK() + 90) * m.scale;
      const y = m.wy + m.wh - (WIN_H * winK() + 10) * m.scale;
      await setWinPos(x, y);
    }
  }
  await showSelf();
  setTimeout(afterMove, 300);
  // 存的位置可能已经在屏幕外 / 任务栏下面（以前自由模式切胶囊的 bug 留下的）：再查一次
  setTimeout(() => void ensureVisible(), 1200);
}

/* ───────── 派活 / Agent 状态（2026-12-12，src/agent.ts + src-tauri/src/agent.rs） ───────── */
let agentTasks: AgentTask[] = [];
let agThinkAt = 0;
/** 放一遍套图的某一行（桌前/手打键盘时临时站起来演）；没有套图就用 CSS 的小动作 */
function agentAct(row: number, ms: number, css: 'think' | 'wave') {
  if (codex && !isDesk && !isKbd && (codex.frames[row] || 0) > 1) forceRow(row, ms);
  else if (css === 'wave' || row === 5 ? codex && (codex.frames[row] || 0) > 1 && !capsule : false) forceRow(row, ms);   // 审批/出错：桌前也站起来演一下
  else { idleAct = { name: css, until: nowMs() + ms }; render(); }
}
const agClip = (s: string | undefined, n: number) => (!s ? '' : s.length > n ? s.slice(0, n) + '…' : s);
async function onAgent(p: AgentTask & { cleared?: boolean }) {
  agentTasks = await invoke<AgentTask[]>('agent_tasks').catch(() => agentTasks);
  paintAgentMini();
  if (!p || p.cleared || !p.event) return;
  const who = srcName(p);
  const tt = p.title ? `：${agClip(p.title, 28)}` : '';
  if (p.event === 'start') { showSay(`${who} 开工了${tt}`, 3000); agentAct(8, 3000, 'think'); agThinkAt = nowMs(); return; }
  if (p.event === 'thinking') { if (nowMs() - agThinkAt > 8000) { agThinkAt = nowMs(); agentAct(8, 3000, 'think'); } return; }
  if (p.event === 'approval') {
    remind = { text: `${who} 等你审批${p.message ? '：' + agClip(p.message, 60) : tt}`, until: nowMs() + 10 * 60_000, agent: p.id };
    agentAct(4, 2400, 'wave');
    void addNotice(remind.text);
    return render();
  }
  if (remind?.agent === p.id) remind = null;
  if (p.event === 'done') {
    if ((p.source === 'trae' || p.gui) && p.ours && !p.reported) return;   // 派给 TRAE 宝 / WorkBuddy 桌面版、没回报：前面已经说过「已派给 …」；回报回来的照常庆祝（2026-12-13）
    if (p.reported && p.message) { celebrate(`${who} 做完了：${agClip(p.message, 40)}`); return; }
    celebrate(`${who} 做完了${tt}，点我旁边的小列表看结果`);
    return;
  }
  if (p.event === 'error') {
    agentAct(5, 3200, 'think');
    showSay(`😣 ${who} 出错了${p.message ? '：' + agClip(p.message, 50) : tt}`, 8000);
  }
}
/** 桌宠旁的小列表：最近的任务（名字、状态、时间），点一行打开派活窗口看结果，✕ 清掉 */
function paintAgentMini() {
  const el = root?.querySelector<HTMLElement>('#agentMini');
  if (!el) return;
  const list = agentTasks.filter((t) => !((t.source === 'trae' || t.gui) && t.ours && t.event === 'done' && !t.reported && nowMs() - t.at > 10 * 60_000)).slice(0, 4);
  el.hidden = !list.length || capsule;
  el.innerHTML = list.map((t) => `<div class="am-row ev-${t.event}"><button class="am-main" data-act="ag-row" data-id="${esc(t.id)}" title="${esc(t.title || '')}">${EV_ICO[t.event] || '•'} <b>${esc(srcName(t))}</b> ${EV_TEXT[t.event] || ''} <small>${agHm(t.at)}</small></button><button class="am-x" data-act="ag-x" data-id="${esc(t.id)}" title="清掉">✕</button></div>`).join('')
    + (list.length > 1 ? '<button class="am-all" data-act="ag-xall">清掉已结束的</button>' : '');
  lastMask = '';
  sendMask();
}

/* ───────── 气泡 / 撒花 ───────── */

/* ───────── 摄像头识别到了（src/camwatch.ts）：用现有动作 + 一句话回应 ───────── */
let camAct: { pose: string; until: number } = { pose: '', until: 0 };
/** 侧身工位放一个姿势；站立 / 自由用套图的一行（桌前、手打键盘不站起来） */
function camPose(pose: string, row: number, ms: number) {
  if (isDesk && SIDE_DESK.has(char.id)) { camAct = { pose, until: nowMs() + ms }; render(); return; }
  if (codex && !isDesk && !isKbd && (codex.frames[row] || 0) > 1) forceRow(row, ms);
}
function camReact(ev: CamEvent) {
  const m = (getStore().settings as unknown as { monitor?: { nudge?: boolean } }).monitor;
  if (ev.kind === 'away') return; // 人不在，回来再说
  if (ev.kind === 'back') {
    // 离座回来：问候一句（不算催，不占提醒间隔）
    if (capsule || getStore().pomo.phase !== 'focus') return;
    const min = Math.round(ev.awayMs / 60000);
    camPose('idle', 3, 2500);
    showSay(min >= 2 ? `回来啦～离开了 ${min} 分钟，番茄还在走，接着来？` : '回来啦～番茄还在走哦', 5000);
    return;
  }
  // 看手机 / 打瞌睡：和分心提醒共用一道闸（任意两个提醒至少隔 5 分钟）；关了「专注时分心提醒」就只记不说
  if (m?.nudge === false || capsule || !gateOpen('cam')) return;
  gateMark();
  if (ev.kind === 'phone') {
    if (CAT_DEFS[char.id]) {
      // 猫系：和切去娱乐软件一样，睁一只眼瞥你
      catPeekAt = nowMs();
      catPomo?.peek();
      void emit('cat-peek', { why: 'distract' });
      showSay('喵…（睁一只眼）低头好久了，在看手机吗？', 5000);
    } else {
      camPose('idle', 8, 3000);
      showSay('低头好一会儿啦，是在看手机吗？番茄还在走哦～', 5500);
    }
  } else if (ev.kind === 'doze') {
    camPose('stretch', 4, 4000);
    showSay('困了吧？起来伸个懒腰、喝口水，实在撑不住就先休息 5 分钟～', 7000);
  }
}

function showSay(text: string, ms = 4500) {
  say = { text, until: nowMs() + ms };
  if (kbmap) kbmap.talkUntil = performance.now() + Math.min(ms, 400 + text.length * 160);
  render();
}

function celebrate(text: string) {
  celebrateUntil = nowMs() + 3200;
  showSay(text, 4200);
  confetti();
}

function confetti() {
  const cv = $<HTMLCanvasElement>('#confetti', root);
  const g = cv.getContext('2d')!;
  const colors = ['#ff6b9a', '#ffd34d', '#5ac26b', '#56a8f5', '#b07cff', '#ff9e4a'];
  // 从窗口上方撒下来，散在整个窗口里
  const parts = Array.from({ length: 80 }, () => ({
    x: Math.random() * W,
    y: -Math.random() * H * 0.9,
    vx: (Math.random() - 0.5) * 2.5,
    vy: 3 + Math.random() * 3,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    c: colors[Math.floor(Math.random() * colors.length)],
    w: 5 + Math.random() * 5,
    h: 3 + Math.random() * 3,
  }));
  const t0 = performance.now();
  const step = (t: number) => {
    const dt = t - t0;
    g.clearRect(0, 0, W, H);
    parts.forEach((p) => {
      p.vy += 0.05;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.fillStyle = p.c;
      g.globalAlpha = Math.max(0, 1 - dt / 3000);
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      g.restore();
    });
    if (dt < 3000 || DEMO === 'celebrate') requestAnimationFrame(step);
    else g.clearRect(0, 0, W, H);
  };
  requestAnimationFrame(step);
  if (DEMO === 'celebrate') {
    // 截图用：停在撒花最热闹的那一刻
    setTimeout(() => parts.forEach((p) => ((p.vx = 0), (p.vy = 0), (p.vr = 0))), 1300);
  }
}

/* ───────── 引擎：番茄钟 / 提醒 / 打字 ───────── */

async function engineTick() {
  if (DEMO) return render();
  const d = getStore();
  const r = await tickPomo();
  if (r === 'focus-done') celebrate(char.voice.pomoEnd);
  if (r === 'break-done') showSay(char.voice.breakEnd, 8000);
  const phase = getStore().pomo.phase;
  if (phase === 'focus' && lastPhase === 'idle' && d.settings.autoTimerScreen && Object.values(d.settings.screens).includes('timer')) {
    openTimerScreen();
  }
  lastPhase = phase;
  // 深夜：每晚提醒一次
  if (state === 'sleepy') {
    const key = now().toDateString();
    if (sleepyShownFor !== key) {
      sleepyShownFor = key;
      showSay(char.voice.sleepy, 8000);
    }
  }
  render();
}

function onKeys(p: { total: number; delta: number; clicks?: number; clickDelta?: number; names?: string[] }) {
  if (!getStore().settings.typingLink) return;
  if (p.delta) play?.keys(p.names || [], p.delta);
  if (isKbd && kbmap && p.names?.length && !playAsleep()) {
    const km = kbmap;
    p.names.forEach((n, i) => setTimeout(() => km.press(n), i * 60));
  }
  if (p.clickDelta && isKbd && kbmap) kbmap.click();
  if (p.clickDelta) {
    pendingClicks += p.clickDelta;
    desk?.clicks(p.clickDelta);
    lastActivity = nowMs();
  }
  if (!p.delta) return render();
  if (!playAsleep()) desk?.keyPresses(p.delta);
  pendingKeys += p.delta;
  sessionKeys += p.delta;
  typingUntil = nowMs() + 1200;
  render();
}

async function flushKeys() {
  if (!pendingKeys && !pendingClicks) return;
  const n = pendingKeys;
  const c = pendingClicks;
  pendingKeys = 0;
  pendingClicks = 0;
  await mutate((d) => {
    const st = todayStats(d);
    st.keys += n;
    st.clicks = (st.clicks || 0) + c;
    d.keyTotal += n;
  });
}

/** 开工小结：每天 6 点后第一次有动静时；收工小结：到设置里的收工时间 */
async function checkBrief() {
  const d = getStore();
  const st = d.settings;
  if (st.briefOn === false || capsule || remind || brief) return;
  // 节奏提醒共用一道闸：周/月复盘提醒、专注推送刚弹过或还挂着就等下一轮（30 秒后再看）
  if (!gateOpen('brief')) return;
  const n = now();
  const day = isoDay(n);
  const h = n.getHours();
  const off = st.offHour ?? 22;
  const log = st.briefLog || {};
  const active = nowMs() - lastActivity < 120_000 || nowMs() - lastCursorMove < 60_000;
  const w = weekData(d, nowMs());
  const today = w.days.find((x) => x.today)?.items || [];
  const fmt = (t: { title: string; hasTime: boolean; due: number | null; planStart: number | null }) => {
    const v = t.planStart ?? t.due;
    return t.hasTime && v ? `${new Date(v).getHours()}:${String(new Date(v).getMinutes()).padStart(2, '0')} ${t.title}` : t.title;
  };
  const names = (xs: typeof today) => xs.slice(0, 3).map(fmt).join('、') + (xs.length > 3 ? ` 等` : '');
  if (log.start !== day && h >= 6 && h < off && active) {
    const text = today.length
      ? `开工啦！今天 ${today.length} 件：${names(today)}${w.overdue.length ? `；之前还有 ${w.overdue.length} 件没做完` : ''}${w.loose.length ? `；未排期 ${w.loose.length} 件` : ''}。`
      : `开工啦！今天没有定了时间的事${w.loose.length ? `，未排期还有 ${w.loose.length} 件，挑一件做？` : '，自由安排～'}`;
    // 早上挑一件（手机上挑过就不催）
    const mh = await morningHint().catch(() => ({ text: '', pick: false }));
    const jw = await jiaowuBriefLine().catch(() => '');
    if (!gateOpen('brief')) return;
    gateMark();
    brief = { kind: 'start', text: (mh.text ? `${text}${mh.text}` : text) + jw, left: [], until: nowMs() + 5 * 60_000, rh: mh.pick ? 'pick' : undefined };
    void addNotice(brief.text);
    await mutate((x) => { x.settings.briefLog = { ...(x.settings.briefLog || {}), start: day }; });
    render();
    return;
  }
  if (log.end !== day && h >= off) {
    const s = todayStats(d);
    const done = d.todos.filter((t) => t.status === '已完成' && t.doneAt && isoDay(new Date(t.doneAt)) === day).length;
    const left = today;
    // 收工小结 → 三句日复盘（她 2026-12-03）；飞书里今天已经写过（手机或电脑）就不催
    const eb = await eveningBrief().catch(() => null);
    const text0 = eb ? `${eb.text}${left.length ? `还剩：${names(left)}` : ''}` : `收工小结：今天完成 ${done} 件，番茄 ${s.rounds} 轮（专注 ${Math.round(s.focusMin)} 分钟）。${left.length ? `还剩 ${left.length} 件：${names(left)}` : '今天的都做完了，辛苦啦！'}`;
    // 估时对照 + 总在往后推（2026-12-04 照手机晚报搬）
    const tp = todayPlan().plans;
    const est = planEstimate(tp);
    const st3 = planStuck(tp);
    const text = `${text0}${est ? `${est.text}。` : ''}${st3.length ? `总在往后推：${st3.slice(0, 3).map((x) => `${x.title}（${x.pushed} 次）`).join('、')}，拆小一点还是干脆不做了？` : ''}`;
    if (!gateOpen('brief')) return;
    gateMark();
    brief = { kind: 'end', text, left: left.map((t) => t.id), until: nowMs() + 10 * 60_000, rh: eb?.review ? 'review' : undefined };
    void addNotice(text);
    await mutate((x) => { x.settings.briefLog = { ...(x.settings.briefLog || {}), end: day }; });
    render();
  }
}

async function checkReminders() {
  const d: StoreData = getStore();
  const t = nowMs();
  // 固定日程开始前 N 分钟（设置 → 任务与节奏 → 日历；0 = 不说）
  const fx = fixedDue(d, t);
  if (fx && !remind) {
    const mins = Math.max(1, Math.round((fx.s! - t) / 60_000));
    const text = `${mins} 分钟后 ${calHm(fx.s!)}：${fx.t.title}`;
    remind = { text, until: t + 60_000 };
    void addNotice(text);
    await mutate((x) => { x.calReminded = [...(x.calReminded || []), fx.key].slice(-60); });
    if (capsule) paintCapsule(); else render();
    return;
  }
  const before = (d.settings.remindBefore || 10) * 60_000;
  for (const td of d.todos) {
    if (td.status !== '待办' || td.due == null) continue;
    const done = td.reminded || [];
    let stage = '';
    let text = '';
    if (td.hasTime) {
      if (t >= td.due && t < td.due + 30 * 60_000 && !done.includes('due')) {
        stage = 'due';
        text = char.voice.remindDue(td.title);
      } else if (t >= td.due - before && t < td.due && !done.includes('pre')) {
        stage = 'pre';
        text = char.voice.remindPre(td.title, Math.max(1, Math.round((td.due - t) / 60_000)));
      }
    } else if (td.isDeadline) {
      // 2026-12-12：只定日期的不按点提醒（收工小结里问要不要顺延），截止的当天 9 点后说一次
      const dd = new Date(td.due);
      const n = now();
      if (dd.toDateString() === n.toDateString() && n.getHours() >= 9 && !done.includes('day')) {
        stage = 'day';
        text = `今天截止：${td.title}`;
      }
    }
    if (stage) {
      remind = { text, todoId: td.id, until: t + 60_000 };
      void addNotice(text, td.id);
      await mutate((x) => {
        const it = x.todos.find((y) => y.id === td.id);
        if (it) it.reminded = [...(it.reminded || []), stage];
      });
      render();
      break;
    }
  }
}

/* ───────── 点击遮罩：只有角色和气泡能点，其余透明处穿透 ───────── */

let lastMask = '';
function sendMask() {
  const CELL = 5;
  const cols = W / CELL;
  const rows = WIN_H / CELL;
  const bits = new Uint8Array(cols * rows);
  const mark = (r: DOMRect, pad = 0) => {
    const x0 = Math.max(0, Math.floor((r.left - pad) / CELL));
    const x1 = Math.min(cols - 1, Math.floor((r.right + pad) / CELL));
    const y0 = Math.max(0, Math.floor((r.top - pad) / CELL));
    const y1 = Math.min(rows - 1, Math.floor((r.bottom + pad) / CELL));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) bits[y * cols + x] = 1;
  };
  if (catPomo && !catPomo.el.hidden) mark(rel(catPomo.el), 0);
  for (const [e, pad] of playHitEls()) mark(rel(e), pad);
  ['#bubble', '#menu', '#badge', '#agentMini'].forEach((s) => {
    const e = $(s, root);
    if (e && !e.hidden) mark(rel(e), 2);
  });
  // 「我的节奏」的小卡片（节奏提醒 / 记心情 / 跑流程步骤条，src/rhythm/pethook.ts 挂在 #petRoot 里）：
  // 以前没算进可点区域，鼠标直接穿过去点到桌面上，按钮全都没反应（她 2026-12-03）
  root.querySelectorAll<HTMLElement>('.rb-pop').forEach((e) => { if (!e.hidden && !capsule) mark(rel(e), 3); });
  if (capsule) {
    bits.fill(1);
  } else {
    if (inputOpen) mark(rel($('#petInput', root)), 3);
    if (noticeOpen) mark(rel($('#noticePanel', root)), 3);
    const bar = $('#petBar', root);
    if (bar.classList.contains('on')) mark(rel(bar), 2);
    if (nowMs() < hoverUntil) mark(rel($('#grip', root)), 4);
  }
  const pr = rel($('#body', root));
  const al = char.procedural ? undefined : alphaCache.get(curSprite);
  // 角色身上单独算一张（body），再做「填缝 + 外扩 + 跟上一帧取并集」，最后并进总遮罩：
  // 猫毛边半透明、毛之间有透明缝、帧在动，逐像素判断会让穿透来回切，光标在手型和箭头间乱闪、点不中（她 2026-12-03）
  const body = new Uint8Array(cols * rows);
  if (char.procedural) {
    /* 上面单独处理 */
  } else if (al && pr.width > 0) {
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const cx = (x + 0.5) * CELL;
        const cy = (y + 0.5) * CELL;
        if (cx < pr.left || cx >= pr.right || cy < pr.top || cy >= pr.bottom) continue;
        const ax = Math.floor(((cx - pr.left) / pr.width) * al.cols);
        const ay = Math.floor(((cy - pr.top) / pr.height) * al.rows);
        if (al.a[ay * al.cols + ax]) body[y * cols + x] = 1;
      }
  } else if (pr.width > 0) {
    const x0 = Math.max(0, Math.floor((pr.left - 6) / CELL)), x1 = Math.min(cols - 1, Math.floor((pr.right + 6) / CELL));
    const y0 = Math.max(0, Math.floor((pr.top - 6) / CELL)), y1 = Math.min(rows - 1, Math.floor((pr.bottom + 6) / CELL));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) body[y * cols + x] = 1;
  }
  bodyFill(body, cols, rows);
  const t = nowMs();
  if (prevBody && prevBody.length === body.length && t - prevBodyAt < 400) for (let i = 0; i < body.length; i++) bits[i] |= body[i] | prevBody[i];
  else for (let i = 0; i < body.length; i++) bits[i] |= body[i];
  if (!prevBody || t - prevBodyAt >= 200) { prevBody = body; prevBodyAt = t; }
  if (isDesk && !peek) mark(new DOMRect(8, DESK_TOP - 4, 284, 84));
  if (char.procedural) {
    // 小青蛇：直接看两层 canvas 哪里有颜色
    ['#snakeBack', '#snakeFront'].forEach((sel) => {
      const cv = $<HTMLCanvasElement>(sel, root);
      const g = cv.getContext('2d', { willReadFrequently: true });
      if (!g || !cv.width) return;
      const k = cv.width / W;
      const data = g.getImageData(0, 0, cv.width, cv.height).data;
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const px = Math.floor((x + 0.5) * CELL * k);
          const py = Math.floor((y + 0.5) * CELL * k);
          if (data[(py * cv.width + px) * 4 + 3] > 40) bits[y * cols + x] = 1;
        }
    });
  }
  // 锁定可点：菜单开着、拖动中、按住、输入框/通知面板开着、有带按钮的卡片时，已经可点就不再切回穿透（Rust 那边看 lock）
  const lock = !!(menuOpen || inputOpen || noticeOpen || pressing || (dragging && t - userDragAt < 10_000) || (brief && t < brief.until) || remind || root.querySelector('.rb-pop:not([hidden])'));
  const key = bits.join('') + (lock ? 'L' : '');
  if (key === lastMask) return;
  lastMask = key;
  (window as unknown as { __mask: unknown }).__mask = { cols, rows, bits, lock };
  invoke('set_hit_mask', { mask: { cols, rows, bits: Array.from(bits), lock } }).catch(() => {});
}

let prevBody: Uint8Array | null = null;
let prevBodyAt = 0;
let pressing = false;
/** 角色遮罩：每行最左到最右之间填满（毛之间的透明缝），每列同样填一遍，再往外扩 2 格（10px） */
function bodyFill(b: Uint8Array, cols: number, rows: number) {
  for (let y = 0; y < rows; y++) {
    let l = -1, r = -1;
    for (let x = 0; x < cols; x++) if (b[y * cols + x]) { if (l < 0) l = x; r = x; }
    if (l >= 0) for (let x = l; x <= r; x++) b[y * cols + x] = 1;
  }
  for (let x = 0; x < cols; x++) {
    let u = -1, d = -1;
    for (let y = 0; y < rows; y++) if (b[y * cols + x]) { if (u < 0) u = y; d = y; }
    if (u >= 0) for (let y = u; y <= d; y++) b[y * cols + x] = 1;
  }
  const src = b.slice();
  const R = 2;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (!src[y * cols + x]) continue;
      for (let yy = Math.max(0, y - R); yy <= Math.min(rows - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(cols - 1, x + R); xx++) b[yy * cols + xx] = 1;
    }
}

/* ───────── 截图演示（浏览器预览） ───────── */

function applyDemo() {
  if (!DEMO) return;
  const d = getStore();
  if (QS.get('char')) d.settings.character = QS.get('char') as CharId;
  if (QS.get('outfit')) {
    const o: Record<string, string> = {};
    QS.get('outfit')!.split(',').forEach((kv) => {
      const [k, v] = kv.split(':');
      if (k && v) o[k] = v;
    });
    d.settings.outfits[d.settings.character] = o;
  }
  applyChar();
  const far = nowMs() + 3600_000;
  switch (DEMO) {
    case 'follow':
      lastCursorMove = far;
      tiltTarget = { a: -13, x: -7, y: -3 };
      tilt = { ...tiltTarget };
      break;
    case 'typing':
      typingUntil = far;
      pendingKeys = 3862;
      // 截图用：模拟不停地打字，偶尔动一下鼠标
      setInterval(() => desk.keyPresses(2), 160);
      if (QS.get('mouse')) setInterval(() => desk.mouseMoved(60, 20), 300);
      break;
    case 'focus':
      d.pomo = { phase: 'focus', startedAt: nowMs() - 8 * 60_000, endsAt: nowMs() + 17 * 60_000 + 12_000, totalSec: 1500, task: '写基金申报书' };
      break;
    case 'remind':
      remind = { text: char.voice.remindPre('交督导材料', 10), todoId: 'x', until: far };
      break;
    case 'celebrate':
      celebrateUntil = far;
      say = { text: char.voice.done('改完毕设开题报告'), until: far };
      confetti();
      break;
    case 'peek':
      peek = (QS.get('side') as 'left' | 'right') || 'right';
      break;
    case 'menu':
      toggleMenu(true);
      break;
    case 'say':
      say = { text: char.voice.hello, until: far };
      break;
  }
  render();
}

/* ───────── 小东西 ───────── */

function kbdSVG() {
  const keys = Array.from({ length: 3 })
    .map((_, r) =>
      Array.from({ length: 9 - r })
        .map((__, c) => `<rect class="k k${(r * 7 + c) % 5}" x="${6 + r * 4 + c * 11}" y="${6 + r * 10}" width="9" height="8" rx="2"/>`)
        .join(''),
    )
    .join('');
  return `<svg viewBox="0 0 110 40"><rect x="1" y="1" width="108" height="38" rx="7" fill="#fdfaf3" stroke="#6b5b4b" stroke-width="2"/>${keys}</svg>`;
}

function debounce(fn: () => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
}


/* ───────── 大小 / 下面一排按钮 / 通知 / 顶部胶囊 ───────── */

let gripping = false;

function sizeKey(d: StoreData = getStore()) {
  return `${d.petPos?.monitor || 'default'}|${d.settings.character}`;
}
function sizeFor(d: StoreData = getStore()) {
  const v = d.settings.petSizes?.[sizeKey(d)] ?? d.settings.petSizeDefault ?? 0.8;
  return Math.min(1.5, Math.max(0.5, v));
}

/** 元素在舞台坐标里的位置（舞台缩放前的 300×440） */
function rel(e: Element): DOMRect {
  // 遮罩网格按 300×440 划分，窗口是它的 winK() 倍
  const k = winK();
  const r = e.getBoundingClientRect();
  return new DOMRect(r.left / k, r.top / k, r.width / k, r.height / k);
}
/** 窗口放大倍数：桌宠缩小时窗口仍保持 300×440（透明、点得穿），这样菜单和气泡不会跟着变小 */
function winK() {
  return capsule ? 1 : Math.max(1, scale);
}
/** 元素在舞台自身坐标（缩放前）里的位置：桌面模式的肩膀要用 */
function local(e: Element): DOMRect {
  const sr = $('#stage', root).getBoundingClientRect();
  const r = e.getBoundingClientRect();
  return new DOMRect((r.left - sr.left) / scale, (r.top - sr.top) / scale, r.width / scale, r.height / scale);
}

let bootByAutostart = false;
let winSyncBad = 0;
/** 窗口的实际视口和该有的 300×440×k 对不上就重设（逻辑像素，按窗口现在所在那块屏的缩放），保持脚下中点不动 */
async function syncWinSize(force = false): Promise<boolean> {
  if (!IS_TAURI || DEMO || capsule || gripping) return false;
  const k = winK();
  const w = Math.round(W * k);
  const h = Math.round(WIN_H * k);
  const off = () => Math.abs(window.innerWidth - w) > 1 || Math.abs(window.innerHeight - h) > 1;
  const bad = off();
  if (!bad && !force) return false;
  try {
    const wp = await winPos();
    await setWinSize(w, h);
    await new Promise((r) => setTimeout(r, 80));
    if (off()) {
      // 同尺寸 setSize 有时不让 WebView2 重排：差 1px 再拨回来
      await setWinSize(w + 1, h);
      await setWinSize(w, h);
      await new Promise((r) => setTimeout(r, 80));
    }
    const np = await winPos();
    if (Math.abs(np.w - wp.w) > 1 || Math.abs(np.h - wp.h) > 1) {
      autoMoveAt = nowMs();
      await setWinPos(wp.x + (wp.w - np.w) / 2, wp.y + (wp.h - np.h));
    }
  } catch { /* 下次再试 */ }
  lastMask = '';
  fitBar();
  (window as unknown as { __winSync: unknown }).__winSync = { at: Date.now(), was: bad, vw: window.innerWidth, vh: window.innerHeight, w, h };
  return bad;
}

/** 底栏按钮总宽超过窗口（按钮多、桌宠缩小时底栏又反向放大）就整体缩小，不让两头被窗口边切掉 */
function fitBar() {
  if (!root) return;
  const st = $('#stage', root);
  const bar = $('#petBar', root);
  const base = scale < 0.8 ? 0.8 / scale : 1;
  const btns = [...bar.querySelectorAll<HTMLElement>('[data-bar]')].filter((b) => !b.hidden);
  let fit = 1;
  if (btns.length && !bar.hidden) {
    const cs = getComputedStyle(bar);
    const gap = parseFloat(cs.columnGap) || 8;
    const natural = btns.reduce((a, b) => a + b.offsetWidth, 0) + gap * (btns.length - 1) + 6;
    const room = Math.max(60, window.innerWidth - 8);
    const vis = natural * scale * base;
    if (vis > room) fit = room / vis;
  }
  // 下沿：桌宠缩小时底栏反向放大，按钮底边会伸出窗口下沿几像素 → 整排往上提（提的是舞台坐标，要除以舞台缩放）
  bar.style.translate = '';
  if (btns.length && !bar.hidden) {
    const top = bar.getBoundingClientRect().top;
    const needH = 38 * scale * base * fit; // 按钮底边离底栏上沿 4 + 32 + 阴影
    const over = top + needH - (window.innerHeight - 2);
    if (over > 0) bar.style.translate = `0 ${-over / scale}px`;
  }
  const v = String(Math.round(base * fit * 1000) / 1000);
  if (st.style.getPropertyValue('--bar') !== v) st.style.setProperty('--bar', v);
}

/** 番茄角标（右上角 🍅 04:59）伸出窗口右边/上边就往里挪 */
function clampBadge() {
  const b = $('#badge', root);
  if (b.hidden) return;
  b.style.translate = '';
  const r = b.getBoundingClientRect();
  if (r.width < 2) return;
  const k = b.offsetWidth ? r.width / b.offsetWidth : 1;
  let dx = 0;
  let dy = 0;
  if (r.right > window.innerWidth - 3) dx = window.innerWidth - 3 - r.right;
  if (r.left + dx < 3) dx = 3 - r.left;
  if (r.top < 3) dy = 3 - r.top;
  if (dx || dy) b.style.translate = `${dx / k}px ${dy / k}px`;
}

/** 开机自启：她打开过就每次启动重新登记一次（exe 换了位置、免安装版和安装版路径不同、更新后登记的路径会过期） */
async function healAutostart() {
  try {
    const want = getStore().settings.autostart;
    if (want === true) {
      await autostart(true);
    } else if (want === undefined) {
      // 旧存档没记过：系统里登记着就当她想开，顺手按现在的路径重登一次
      if (await autostart()) {
        await autostart(true);
        await mutate((d) => { d.settings.autostart = true; });
      }
    }
  } catch (e) {
    console.warn('autostart heal', e);
  }
}

/** 换缩放：舞台按比例缩，窗口跟着变；anchor = 保持脚下中点不动 */
async function applyScale(s: number, anchor: boolean) {
  const oldK = winK();
  scale = s;
  const st = $('#stage', root);
  st.style.setProperty('--s', String(s));
  st.style.setProperty('--inv', String(1 / s));
  fitBar();
  if (!IS_TAURI) return;
  const k = winK();
  if (k === oldK && !capsule) {
    lastMask = '';
    return;
  }
  const wp = await winPos();
  const w = Math.round(W * k);
  const h = Math.round(WIN_H * k);
  await setWinSize(w, h);
  if (anchor) {
    const nw = w * wp.sf;
    const nh = h * wp.sf;
    await setWinPos(wp.x + (wp.w - nw) / 2, wp.y + (wp.h - nh));
  }
  lastMask = '';
  if (!capsule) setTimeout(() => void ensureVisible(), 250);
}

async function saveSize(s: number) {
  const k = sizeKey();
  await mutate((d) => {
    d.settings.petSizes = { ...(d.settings.petSizes || {}), [k]: Math.round(s * 100) / 100 };
  });
}

async function addNotice(text: string, todoId?: string) {
  await mutate((d) => {
    d.notices = [{ id: `n_${Date.now().toString(36)}`, text, ts: Date.now(), read: false, todoId }, ...(d.notices || [])].slice(0, 50);
  });
}

function hhmmOf(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  const today = new Date().toDateString() === d.toDateString();
  return `${today ? '' : `${d.getMonth() + 1}/${d.getDate()} `}${p(d.getHours())}:${p(d.getMinutes())}`;
}

function paintWeek() {
  $('#noticePanel', root).innerHTML = `<div class="np-head"><b>本周安排</b><button data-act="np-close">✕</button></div>${weekHtml(getStore(), nowMs(), 'data-act="wk-done"')}`;
}

/** 电脑通知列表（最近 50 条，本机存） */
function sysListHtml(max = 50, cls = '') {
  const list = (getStore().sysNotes || []).slice(0, max);
  return list.length
    ? `<ul class="sys-list ${cls}">${list.map((n) => `<li><small>${hhmmOf(n.ts)}</small><span><b>${esc(n.app)}</b> · ${esc(n.title)}${n.body ? `<br/><em>${esc(n.body)}</em>` : ''}</span></li>`).join('')}</ul>`
    : `<p class="np-empty">${getStore().settings.notifyOn === false ? '电脑通知已关（右键 → 👗 换装 → 电脑通知 里打开）' : '还没有收到电脑通知'}</p>`;
}
function paintSysNotes() {
  $('#noticePanel', root).innerHTML = `<div class="np-head"><b>电脑通知</b><button data-act="sn-clear">清空</button><button data-act="np-close">✕</button></div>${sysListHtml()}`;
}

/** 🔔 面板最上面的更新块：有新版本时「立即更新」，下载时进度条 + 百分比，失败时原因 + 重试 */
function npUpdHtml(): string {
  const prog = updProgressHtml();
  if (!petUpd && !prog) return '';
  return `<div class="np-upd" id="npUpd">${prog || `<div class="upd-row"><span><b>有新版本</b>${petUpd?.notes ? '：' + esc(petUpd.notes) : ''}</span><button data-act="upd-go" class="primary">立即更新</button></div>`}</div>`;
}
/** 下载进度变了：面板开着就换那一块，桌宠嘴上报一下百分比（最多一秒一次） */
function onUpd(st: UpdState) {
  const box = root?.querySelector('#npUpd');
  if (box) box.outerHTML = npUpdHtml();
  else if (noticeOpen && panelKind === 'notice') paintNotices();
  const t = nowMs();
  if (st.phase === 'downloading' && t - updSayAt > 1000) {
    updSayAt = t;
    const p = updPct(st);
    showSay(p >= 0 ? `正在下载新版本 ${p}%` : '正在下载新版本…', 2500);
  } else if (st.phase === 'error') showSay('更新没下好，点🔔里的「重试」', 6000);
  else if (st.phase === 'done') showSay('下载好了，马上打开安装程序～', 6000);
}

function paintNotices() {
  if (panelKind === 'week') return paintWeek();
  if (panelKind === 'buddy') return paintBuddies();
  if (panelKind === 'sys') return paintSysNotes();
  const d = getStore();
  const list = d.notices || [];
  const box = $('#noticePanel', root);
  box.innerHTML = `<div class="np-head"><b>提醒和通知</b><button data-act="np-clear">清空</button><button data-act="np-close">✕</button></div>${npUpdHtml()}${
    list.length
      ? `<ul>${list.map((n) => `<li class="${n.read ? '' : 'unread'}"><small>${hhmmOf(n.ts)}</small><span>${esc(n.text)}</span></li>`).join('')}</ul>`
      : '<p class="np-empty">还没有提醒</p>'
  }`;
}

/** 每秒刷一下：按钮显隐、红点、胶囊里的倒计时 */
function paintExtras() {
  if (!root || !char) return;
  const d = getStore();
  const mode = d.settings.petBar || 'show';
  const bar = $('#petBar', root);
  const on = !capsule && mode !== 'off' && (mode === 'show' || nowMs() < hoverUntil || inputOpen || noticeOpen || recording());
  bar.classList.toggle('on', on);
  bar.hidden = !on;
  const pick = d.settings.petBarBtns || BAR_DEFAULT;
  bar.querySelectorAll<HTMLElement>('[data-bar]').forEach((b) => { b.hidden = !pick.includes(b.dataset.bar!); });
  // 按设置里排的顺序摆（她 2026-12-04）；正拖着换位时别动
  if (!reordering()) {
    const cur = [...bar.querySelectorAll<HTMLElement>('[data-bar]')].filter((b) => !b.hidden).map((b) => b.dataset.bar!);
    const want = pick.filter((x) => cur.includes(x));
    if (cur.join() !== want.join()) want.forEach((id) => { const b = bar.querySelector(`[data-bar="${id}"]`); if (b) bar.appendChild(b); });
  }
  bar.classList.toggle('many', pick.length > 6);
  bar.classList.toggle('lots', pick.length > 9);
  fitBar();
  bar.querySelector('[data-bar="hand"]')?.classList.toggle('active', handActive());
  bar.querySelector('[data-bar="fun"]')?.classList.toggle('active', menuOpen && funMenu);
  const unread = (d.notices || []).some((n) => !n.read);
  $('#noticeDot', root).hidden = !unread;
  $('#stage', root).classList.toggle('hovering', nowMs() < hoverUntil || gripping);
  if (capsule) paintCapsule();
}

function nextTodo() {
  return getStore()
    .todos.filter((t) => isOpenTodo(t) && !t.trial)
    .sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15))[0];
}

function paintCapsule() {
  const d = getStore();
  const p = d.pomo;
  const left = p.phase !== 'idle' ? Math.max(0, Math.round((p.endsAt - nowMs()) / 1000)) : 0;
  const nt = nextTodo();
  const rm = remind && nowMs() < remind.until ? remind.text : capFlash && nowMs() < capFlash.until ? capFlash.text : '';
  const unread = (d.notices || []).filter((n) => !n.read)[0];
  // 2026-12-15（学 Patina 迷你窗）：番茄没在走时左边是秒表；文字下面一小行是现在在做什么；底边一条细线是过去一小时
  const act = capActHtml();
  const html = `<span class="cap-ava ${char.pixel ? 'pixel' : ''}" style="background-image:url(${spriteUrl(char.sprites.idle)})"></span>
    ${p.phase !== 'idle' ? `<b class="cap-time">${p.paused ? '⏸' : p.phase === 'focus' ? '🍅' : '☕'} ${fmtMMSS(left)}</b>` : swHtml()}
    <span class="cap-mid ${act.now ? 'two' : ''}"><span class="cap-text ${rm ? 'alert' : ''}">${esc(rm || (unread ? unread.text : capLine(d, nt)))}</span>${act.now}</span>${act.strip}`;
  const todos = d.todos.filter((t) => isOpenTodo(t) && !t.trial).sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15)).slice(0, 5);
  const fmtDue = (ms?: number | null) => { if (!ms) return ''; const t = new Date(ms); return `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };
  const panel = capOpen === 'panel'
    ? `<div class="cap-panel">
      ${pomoAsk ? `<div class="cap-row cap-ask"><span>${esc(pomoAskText())}</span><button class="cap-btn primary" data-cap="pc-yes">确定</button><button class="cap-btn" data-cap="pc-no">取消</button></div>` : p.phase !== 'idle' ? `<div class="cap-row">${p.phase === 'focus' ? `<button class="cap-btn" data-cap="pc-pause">${p.paused ? '▶ 继续' : '⏸ 暂停'}</button>` : ''}<button class="cap-btn" data-cap="pc-end">⏹ ${p.phase === 'focus' ? '终止' : '结束休息'}</button><button class="cap-btn" data-cap="back">↩ 还原</button></div>` : `<div class="cap-row"><button class="cap-btn" data-cap="pomo">🍅 开始番茄</button><button class="cap-btn" data-cap="week">📅 本周</button><button class="cap-btn" data-cap="back">↩ 还原</button></div>`}
      <ul class="cap-todos">${todos.length ? todos.map((t) => `<li><button class="cap-check" data-cap="done" data-id="${esc(t.id)}" title="完成">○</button><button class="cap-t" data-cap="edit" data-id="${esc(t.id)}" title="点开改：内容、日期、状态、拆分">${esc(t.title)}</button><small>${esc(fmtDue(t.due))}</small></li>`).join('') : '<li class="cap-empty">今天没有待办，记一条吧</li>'}</ul>
      <form class="cap-form" data-cap="form"><input class="cap-in" placeholder="记一条待办 / 随手记 / 说点什么，回车" /></form>
    </div>`
    : capOpen === 'week'
      ? `<div class="cap-panel cap-week">
      <div class="cap-row"><button class="cap-btn" data-cap="panel">☑ 今天待办</button><button class="cap-btn" data-cap="chat">💬 聊天</button><button class="cap-btn" data-cap="back">↩ 还原</button></div>
      ${weekHtml(d, nowMs(), 'data-cap="done"')}
    </div>`
    : capOpen === 'sys'
      ? `<div class="cap-panel cap-week">
      <div class="cap-row"><button class="cap-btn" data-cap="panel">☑ 今天待办</button><button class="cap-btn" data-cap="sn-clear">清空</button><button class="cap-btn" data-cap="back">↩ 还原</button></div>
      ${sysListHtml(50, 'cap-sys')}
    </div>`
    : capOpen === 'menu'
      ? `<div class="cap-menu"><div class="cap-row"><button data-cap="pv-open">📋 打开面板</button><button data-cap="pv-time">🕒 时间轴</button></div><div class="cap-row"><button data-cap="panel">☑ 今天待办</button><button data-cap="week">📅 本周安排</button></div>${SYS_NOTIFY_OK ? '<button data-cap="sys">📨 电脑通知</button>' : ''}<div class="cap-row"><button data-cap="type">✏️ 记一条</button><button data-cap="rb-now">▶ 现在做这件</button></div>${swUsed() ? '<div class="cap-row"><button data-cap="pomo">' + (p.phase === 'focus' ? '⏹ 终止番茄' : '🍅 开始番茄') + '</button><button data-cap="sw-reset">⏱ 秒表清零</button></div>' : `<button data-cap="pomo">${p.phase === 'focus' ? '⏹ 终止番茄' : '🍅 开始番茄'}</button>`}<div class="cap-row"><button data-cap="settings">⚙️ 设置</button><button data-cap="back">↩ 还原桌宠</button></div></div>`
      : '';
  const cap = $('#capsule', root);
  cap.classList.toggle('open', !!capOpen);
  if (capOpen === 'week') {
    // 日历那块单独画（拖动、输入、滚动位置不被每秒的倒计时冲掉）
    let host = cap.querySelector('.cap-cal-host') as HTMLElement | null;
    if (!host) { cap.innerHTML = '<div class="cap-bar"></div><div class="cap-panel cap-cal-host"></div>'; cap.dataset.h = ''; host = cap.querySelector('.cap-cal-host') as HTMLElement; }
    const bar = cap.querySelector('.cap-bar') as HTMLElement;
    if (bar.dataset.h !== html) { bar.innerHTML = html; bar.dataset.h = html; }
    paintCapCal();
    return;
  }
  const full = `<div class="cap-bar">${html}</div>${panel}`;
  if (cap.dataset.h !== full) {
    const keep = (cap.querySelector('.cap-in') as HTMLInputElement | null)?.value || '';
    const focused = document.activeElement?.classList.contains('cap-in');
    cap.innerHTML = full;
    cap.dataset.h = full;
    const inp = cap.querySelector('.cap-in') as HTMLInputElement | null;
    if (inp) { inp.value = keep; if (focused) inp.focus(); }
  }
}

async function setCapOpen(v: '' | 'panel' | 'menu' | 'week' | 'sys') {
  capOpen = v;
  if (v === 'week') capCalAt = 0;
  paintCapsule();
  if (IS_TAURI) {
    const hh = v === 'panel' ? CAP_PANEL_H : v === 'week' ? CAP_CAL_H : v === 'sys' ? CAP_WEEK_H : v === 'menu' ? CAP_MENU_H : CAP_H;
    const ww = v === 'week' ? CAP_CAL_W : CAP_W;
    await setWinSize(ww, hh);
    await placeCapsule(hh, ww);
  }
  lastMask = '';
  if (v === 'panel') setTimeout(() => (root.querySelector('.cap-in') as HTMLInputElement | null)?.focus(), 60);
}

/** 胶囊收起时那一行：下一个几点什么 · 今天还剩 N 件（2026-12-12） */
function capLine(d: StoreData, nt: TodoItem | undefined): string {
  const s = capSummary(d);
  const parts = [s.next ? `下一个：${s.next}` : nt ? `下一条：${nt.title}` : '', s.left ? `今天还剩 ${s.left} 件` : ''].filter(Boolean);
  return parts.join(' · ') || '今天没有待办';
}

let capCalAt = 0;
/** 胶囊里的日历：内容变了才重画（输入框里正在打字、正在拖就先不画） */
function paintCapCal(force = false) {
  const host = $('#capsule', root).querySelector('.cap-cal-host') as HTMLElement | null;
  if (!host || calDragging()) return;
  const ae = document.activeElement as HTMLElement | null;
  if (!force && ae && host.contains(ae) && ae.matches('input,select,textarea')) return;
  const h = calHtml('cap');
  if (host.dataset.h === h && !force) return;
  host.innerHTML = h;
  host.dataset.h = h;
  capCalAt = nowMs();
}

function bindCapsule() {
  const cap = $('#capsule', root);
  bindCal(cap, {
    key: 'cap',
    repaint: () => { if (capsule && capOpen === 'week') paintCapCal(true); },
    close: () => void setCapOpen(''),
    startHead: (title) => void toAssistant({ text: `开个头：${title}` }),
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !capsule || !capOpen) return;
    if (capOpen === 'week' && calEsc('cap')) { paintCapCal(true); return; }
    void setCapOpen('');
  });
  cap.addEventListener('contextmenu', (e) => { e.preventDefault(); void setCapOpen(capOpen === 'menu' ? '' : 'menu'); });
  cap.addEventListener('dblclick', (e) => { if ((e.target as HTMLElement).closest('.cap-bar') && !(e.target as HTMLElement).closest('[data-cap]')) { capOpen = ''; void leaveCapsule(); } });
  cap.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = cap.querySelector('.cap-in') as HTMLInputElement | null;
    const v = inp?.value.trim();
    if (!v) return;
    if (inp) inp.value = '';
    await toAssistant({ text: v });   // 走确认卡，保存前可改
  });
  cap.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    const b = t.closest('[data-cap]') as HTMLElement | null;
    if (!b) { if (t.closest('.cap-bar')) await setCapOpen(capOpen ? '' : 'week'); return; }
    const a = b.dataset.cap;
    if (a === 'form') return;
    if (a === 'panel' || a === 'type') return setCapOpen('panel');
    if (a === 'week') return setCapOpen('week');
    if (a === 'sys') { await mutate((d) => { for (const n of d.sysNotes || []) n.read = true; }); return setCapOpen('sys'); }
    if (a === 'sn-clear') { await mutate((d) => { d.sysNotes = []; }); paintCapsule(); return; }
    if (a === 'back') { capOpen = ''; return leaveCapsule(); }
    if (a === 'chat') { await openWindow('chat'); return; }
    if (a === 'settings') { capOpen = ''; paintCapsule(); await openWindow('settings', { tab: 'settings' }); return setCapOpen(''); }
    if (a === 'pv-open' || a === 'pv-time') { capOpen = ''; paintCapsule(); await openWindow('settings', a === 'pv-time' ? { tab: 'timeline' } : {}); return setCapOpen(''); }
    if (a === 'pomo') { await togglePomo(); paintCapsule(); return; }
    if (a === 'sw') { swToggle(); paintCapsule(); return; }
    if (a === 'sw-reset') { swReset(); return setCapOpen(''); }
    if (a === 'pc-pause') { if (getStore().pomo.paused) { await pausePomo(false); } else askPomo('pause'); paintCapsule(); return; }
    if (a === 'pc-end') { askPomo('end'); paintCapsule(); return; }
    if (a === 'pc-yes') { await doPomoAsk(); paintCapsule(); return; }
    if (a === 'pc-no') { pomoAsk = null; paintCapsule(); return; }
    if (a === 'done' && b.dataset.id) { await completeTodo(b.dataset.id); paintCapsule(); }
    if (a === 'edit' && b.dataset.id) await requestEdit(b.dataset.id);
  });
}

async function enterCapsule() {
  if (capsule) return;
  closeExtras();
  const wp = await winPos();
  capsule = true;
  // 自由模式的走路循环先停（不然它照旧按桌宠的脚底去「落地」，把胶囊拽到屏幕底下）
  if (roamer) { roamer.stop(); roamer = null; }
  cancelPerch();
  capsuleBack = { x: wp.x, y: wp.y };
  try { mons = await monitors(); } catch { /* 用旧的 */ }
  // 角色在哪块屏：按脚底那一截算（窗口中心可能已经在屏幕外）
  const fp = footPadCss() * wp.sf;
  const m = bestMon(mons, { x: wp.x, y: wp.y + wp.h * 0.4, w: wp.w, h: Math.max(1, wp.h * 0.6 - fp) }) || mons.find((x) => x.primary) || mons[0];
  capMon = m?.key || '';
  $('#stage', root).hidden = true;
  $('#capsule', root).hidden = false;
  paintCapsule();
  if (IS_TAURI && m) {
    capOpen = '';
    await setWinSize(CAP_W, CAP_H);
    const saved = getStore().capPos;
    const sm = saved && sameMon(mons, saved.monitor);
    if (saved && sm === m) capAnchor = clampInto(m, saved.x, saved.y, CAP_W * m.scale, CAP_H * m.scale);
    else capAnchor = clampInto(m, m.wx + m.ww - (CAP_W + 24) * m.scale, m.wy + m.wh - (CAP_H + 16) * m.scale, CAP_W * m.scale, CAP_H * m.scale);
    autoMoveAt = nowMs();
    await setWinPos(capAnchor.x, capAnchor.y);
  }
  lastMask = '';
}

/** 胶囊这一条（收起时）的左上角；展开时窗口往下长，底下不够就整体往上挪，收起再回来 */
let capAnchor: { x: number; y: number } | null = null;
let capMon = '';
let capPlacing = 0;
async function placeCapsule(hh: number, ww = CAP_W) {
  if (!capsule || !capAnchor) return;
  try { mons = await monitors(); } catch { /* 用旧的 */ }
  const m = sameMon(mons, capMon) || bestMon(mons, { x: capAnchor.x, y: capAnchor.y, w: CAP_W, h: CAP_H });
  if (!m) return;
  const p = clampInto(m, capAnchor.x, capAnchor.y, ww * m.scale, hh * m.scale);
  capPlacing = nowMs();
  await setWinPos(p.x, p.y);
}

/** 胶囊被拖完：夹进工作区，收起状态时记成胶囊的位置 */
async function capAfterMove() {
  if (!IS_TAURI || nowMs() - capPlacing < 1500) return;
  const wp = await winPos();
  try { mons = await monitors(); } catch { /* 用旧的 */ }
  const m = bestMon(mons, wp);
  if (!m) return;
  const p = clampInto(m, wp.x, wp.y, wp.w, wp.h);
  if (p.x !== wp.x || p.y !== wp.y) { capPlacing = nowMs(); await setWinPos(p.x, p.y); }
  capMon = m.key;
  if (!capOpen) {
    capAnchor = p;
    await mutate((d) => { d.capPos = { x: p.x, y: p.y, monitor: m.key }; });
  } else if (capAnchor) {
    // 展开时被拖：收起后回到拖到的地方（上沿对齐）
    capAnchor = clampInto(m, p.x, p.y, wp.w, CAP_H * m.scale);
  }
}

async function leaveCapsule() {
  if (!capsule) return;
  capsule = false;
  $('#capsule', root).hidden = true;
  $('#stage', root).hidden = false;
  const k = Math.max(1, sizeFor());
  await setWinSize(Math.round(W * k), Math.round(WIN_H * k));
  await applyScale(sizeFor(), false);
  if (capsuleBack) { autoMoveAt = nowMs(); await setWinPos(capsuleBack.x, capsuleBack.y); }
  capsuleBack = null;
  capAnchor = null;
  lastMask = '';
  // 自由模式：重新开始走路（它会重读窗口位置，掉回工作区底边）
  applyChar();
  render();
  setTimeout(() => void ensureVisible(), 400);
}

/**
 * 窗口还看得见吗：桌宠看身体那一块，胶囊看整条；看不见（或胶囊被任务栏挡住）就拉回最近那块屏的工作区。
 * 启动、改大小、退出胶囊后、以及每 5 秒查一次。正在拖/上窗/飞/掉落时不管。
 */
async function ensureVisible(force = false): Promise<boolean> {
  if (!IS_TAURI || DEMO) return false;
  if (!force && (dragging || perchActive() || play?.busy() || roamer?.mode === 'held' || roamer?.mode === 'fall')) return false;
  const wp = await winPos();
  let list: MonitorInfo[];
  try { list = await monitors(); } catch { return false; }
  if (!list.length) return false;
  mons = list;
  if (capsule) {
    if (!force && visibleFrac(list, wp, true) > 0.98) return false;
    const m = bestMon(list, wp)!;
    const p = clampInto(m, wp.x, wp.y, wp.w, wp.h);
    if (p.x === wp.x && p.y === wp.y) return false;
    capPlacing = nowMs();
    await setWinPos(p.x, p.y);
    if (!capOpen) capAnchor = p;
    return true;
  }
  // 桌宠窗口是透明的大框：只看身体（#pet）那一块露出来多少
  const r = $('#pet', root).getBoundingClientRect();
  const body = r.height > 4
    ? { x: wp.x + r.left * wp.sf, y: wp.y + r.top * wp.sf, w: r.width * wp.sf, h: r.height * wp.sf }
    : { x: wp.x, y: wp.y + wp.h * 0.4, w: wp.w, h: wp.h * 0.6 };
  // 贴边探头时本来就只露一半
  if (!force && (visibleFrac(list, body, false) > (peek ? 0.2 : 0.55) && visibleFrac(list, body, true) > 0.25)) return false;
  const m = bestMon(list, body) || list.find((x) => x.primary) || list[0];
  const foot = Math.max(0, wp.y + wp.h - (body.y + body.h));
  let p = clampInto(m, wp.x, wp.y, wp.w, wp.h, foot);
  if (force) p = clampInto(m, m.wx + (m.ww - wp.w) / 2, m.wy + (m.wh - wp.h) / 2, wp.w, wp.h, foot);
  if (p.x === wp.x && p.y === wp.y) return false;
  setPeek('');
  autoMoveAt = nowMs();
  await setWinPos(p.x, p.y);
  if (!isFree) await savePos(p.x, p.y, m.key);
  return true;
}

/** 托盘「找回桌宠」：显示出来，放到鼠标所在屏（没有就主屏）的正中，自由模式会自己落到底边 */
async function recallPet() {
  if (!IS_TAURI) return;
  await showSelf();
  let list: MonitorInfo[];
  try { list = await monitors(); } catch { return; }
  mons = list;
  let m = list.find((x) => x.primary) || list[0];
  try {
    const wm = await import('@tauri-apps/api/window');
    const c = await wm.cursorPosition();
    m = list.find((x) => c.x >= x.x && c.x < x.x + x.w && c.y >= x.y && c.y < x.y + x.h) || m;
  } catch { /* 用主屏 */ }
  if (!m) return;
  pinned = false;
  setPeek('');
  const wp = await winPos();
  autoMoveAt = nowMs();
  if (capsule) {
    capOpen = '';
    paintCapsule();
    await setWinSize(CAP_W, CAP_H);
    capMon = m.key;
    capAnchor = clampInto(m, m.wx + (m.ww - CAP_W * m.scale) / 2, m.wy + (m.wh - CAP_H * m.scale) / 2, CAP_W * m.scale, CAP_H * m.scale);
    capPlacing = nowMs();
    await setWinPos(capAnchor.x, capAnchor.y);
    await mutate((d) => { d.capPos = { x: capAnchor!.x, y: capAnchor!.y, monitor: m.key }; });
  } else {
    const p = clampInto(m, m.wx + (m.ww - wp.w) / 2, m.wy + (m.wh - wp.h) / 2, wp.w, wp.h);
    await setWinPos(p.x, p.y);
    if (!isFree) await savePos(p.x, p.y, m.key);
  }
  showSay('我在这儿～', 2500);
}

function closeExtras() {
  inputOpen = false;
  noticeOpen = false;
  $('#petInput', root).hidden = true;
  $('#noticePanel', root).hidden = true;
}

/** 一句话或一张图交给小助手（打开对话框处理，照样先出确认卡） */
async function toAssistant(o: { text?: string; pic?: string }) {
  await mutate((d) => {
    d.inbox = { ...o, ts: Date.now() };
  });
  await openWindow('chat');
}

/** 拖到桌宠身上的东西（她 2026-12-01）：图片 → 识图记录；链接 → 放进暂存文档；文字 / 文本文件 → 记成灵感或待办（都先出确认卡） */
async function takeDrop(dt: DataTransfer | null) {
  if (!dt) return;
  const files = [...(dt.files || [])];
  const img = files.find((f) => f.type.startsWith('image/'));
  if (img) return takeImage(img);
  const txtFile = files.find((f) => /^text\//.test(f.type) || /\.(txt|md|csv|json)$/i.test(f.name));
  if (txtFile) {
    const body = (await txtFile.text().catch(() => '')).trim().slice(0, 1500);
    if (body) return toAssistant({ text: `记一下 ${txtFile.name.replace(/\.[^.]+$/, '')}：${body}` });
  }
  if (files.length) {
    const names = files.map((f) => f.name).join('、');
    return toAssistant({ text: `记一下 文件：${names}` });
  }
  const uri = (dt.getData('text/uri-list') || '').split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#'));
  const txt = (dt.getData('text/plain') || '').trim();
  if (uri.length) return toAssistant({ text: `暂存 ${txt && !uri.includes(txt) ? `${txt} ${uri.join(' ')}` : uri.join(' ')}` });
  if (txt) return toAssistant({ text: /^https?:\/\//.test(txt) ? `暂存 ${txt}` : `记一下 ${txt}` });
}

async function takeImage(f: File | Blob | null | undefined) {
  if (!f || !f.type.startsWith('image/')) return;
  try {
    await toAssistant({ pic: await shrinkImage(f, 1600, 0.85) });
  } catch {
    showSay('这张图打不开，换一张试试？');
  }
}

function bindExtras() {
  bindCapsule();
  const stage = $('#stage', root);
  const pet = $('#pet', root);
  const bump = () => {
    hoverUntil = nowMs() + 2500;
    paintExtras();
  };
  ['pointerenter', 'pointermove'].forEach((ev) => {
    pet.addEventListener(ev, bump);
    $('#petBar', root).addEventListener(ev, bump);
    $('#grip', root).addEventListener(ev, bump);
  });

  // 底栏按住左右拖动换位置（松手保存；🎤 是按住说话，不参与拖）
  bindReorder($('#petBar', root), {
    item: '[data-bar]',
    axis: 'x',
    skip: (el) => el.dataset.bar === 'voice',
    key: (el) => el.dataset.bar!,
    onStart: () => { pressing = true; hoverUntil = nowMs() + 5000; lastMask = ''; sendMask(); },
    onDone: (ids) => {
      void mutate((d) => {
        const pick = d.settings.petBarBtns || [...BAR_DEFAULT];
        d.settings.petBarBtns = [...ids.filter((x) => pick.includes(x)), ...pick.filter((x) => !ids.includes(x))];
      });
    },
  });

  // 右上角把手：按住拖动缩放（往右上变大，往左下变小），保持比例
  const grip = $('#grip', root);
  let g0: { x: number; y: number; s: number } | null = null;
  let raf = 0;
  grip.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    g0 = { x: e.screenX, y: e.screenY, s: scale };
    gripping = true;
  });
  grip.addEventListener('pointermove', (e) => {
    if (!g0) return;
    e.stopPropagation();
    const dpx = e.screenX - g0.x - (e.screenY - g0.y);
    const ns = Math.min(1.5, Math.max(0.5, g0.s * (1 + dpx / 400)));
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      void applyScale(ns, true);
    });
    bump();
  });
  const end = async (e: PointerEvent) => {
    if (!g0) return;
    e.stopPropagation();
    g0 = null;
    gripping = false;
    await saveSize(scale);
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);

  // 按住说话
  const mic = $('#barVoice', root);
  mic.addEventListener('pointerdown', async (e) => {
    e.preventDefault();
    mic.setPointerCapture(e.pointerId);
    try {
      await startRecording();
      mic.classList.add('rec');
      showSay(char.voice.listen || '在听，说完松开～', 60000);
    } catch (err) {
      showSay(`麦克风打不开：${(err as Error).message || '没有权限'}`);
    }
  });
  const micUp = async () => {
    if (!recording()) return;
    mic.classList.remove('rec');
    showSay('转成文字…', 20000);
    try {
      const text = await transcribe(await stopRecording());
      if (!text) throw new Error('没听清，再说一次？');
      say = null;
      render();
      await toAssistant({ text });
    } catch (err) {
      showSay((err as Error).message);
    }
  };
  mic.addEventListener('pointerup', micUp);
  mic.addEventListener('pointercancel', micUp);

  // 小输入框
  $('#petInput', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $<HTMLInputElement>('#petInputText', root);
    const v = inp.value.trim();
    if (!v) return;
    inp.value = '';
    closeExtras();
    await toAssistant({ text: v });
  });

  root.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (capsule && (e.target as HTMLElement).closest('#capsule')) return;   // 胶囊自己的点击在 bindCapsule 里
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'bar-input') {
      noticeOpen = false;
      $('#noticePanel', root).hidden = true;
      inputOpen = !inputOpen;
      $('#petInput', root).hidden = !inputOpen;
      if (inputOpen) {
        await currentWindow()?.setFocus().catch(() => {});
        setTimeout(() => $<HTMLInputElement>('#petInputText', root).focus(), 50);
      }
    }
    if (act === 'bar-week' || act === 'week') {
      // 2026-12-12：本周安排换成周/月日历，桌宠窗口放不下 → 打开面板「任务」页的日历（大一点）
      if (menuOpen) toggleMenu(false);
      await openWindow('settings', { tab: 'tasks' });
    }
    if (act === 'wk-done' && b.dataset.id) { await completeTodo(b.dataset.id); paintWeek(); }
    if (act === 'wk-edit' && b.dataset.id) await requestEdit(b.dataset.id);
    if (act === 'sysnotes') {
      if (menuOpen) toggleMenu(false);
      inputOpen = false;
      $('#petInput', root).hidden = true;
      noticeOpen = !(noticeOpen && panelKind === 'sys');
      panelKind = 'sys';
      paintSysNotes();
      $('#noticePanel', root).hidden = !noticeOpen;
      if (noticeOpen) await mutate((d) => { for (const n of d.sysNotes || []) n.read = true; });
    }
    if (act === 'sn-clear') {
      await mutate((d) => { d.sysNotes = []; });
      paintSysNotes();
    }
    if (act === 'bar-notice') {
      inputOpen = false;
      $('#petInput', root).hidden = true;
      noticeOpen = !(noticeOpen && panelKind === 'notice');
      panelKind = 'notice';
      paintNotices();
      $('#noticePanel', root).hidden = !noticeOpen;
      if (noticeOpen)
        await mutate((d) => {
          for (const n of d.notices || []) n.read = true;
        });
    }
    if (act === 'np-close') closeExtras();
    if (act === 'upd-go') {
      if (!petUpd) petUpd = await checkUpdate().catch(() => null);
      if (!petUpd) showSay('暂时连不上更新地址，过一会儿再试', 4000);
      else void installUpdate(petUpd).catch(() => {}); // 进度和失败都走 onUpd
    }
    if (act === 'np-clear') {
      await mutate((d) => {
        d.notices = [];
      });
      paintNotices();
    }
    if (act === 'bar-capsule' || act === 'capsule') await enterCapsule();
    lastMask = '';
    paintExtras();
  });

  // 把图片拖到桌宠身上 / 直接粘贴
  stage.addEventListener('dragover', (e) => {
    e.preventDefault();
    hoverUntil = nowMs() + 2500;
  });
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    void takeDrop(e.dataTransfer);
  });
  const capEl = $('#capsule', root);
  capEl.addEventListener('dragover', (e) => e.preventDefault());
  capEl.addEventListener('drop', (e) => { e.preventDefault(); void takeDrop(e.dataTransfer); });
  window.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f && !(e.target as HTMLElement)?.closest?.('input')) {
      e.preventDefault();
      void takeImage(f);
    }
  });
  // 2026-12-12 胶囊日历自检（CI smoke 用）
  const calInfo = () => {
    const h = $('#capsule', root).querySelector('.cap-cal-host');
    const tx = (sel: string) => [...(h?.querySelectorAll(sel) || [])].map((x) => (x as HTMLElement).innerText.trim());
    return { open: capOpen, view: h?.querySelector('.cal-v-month') ? 'month' : h?.querySelector('.cal-v-week') ? 'week' : '', bar: tx('.cal-bar .cal-chip'), blocks: tx('.cal-blk'), month: tx('.cal-mc .cal-chip'), side: tx('.cal-side .cal-chip'), toast: tx('.cal-toast span')[0] || '', capText: ($('#capsule', root).querySelector('.cap-text') as HTMLElement | null)?.innerText || '' };
  };
  (window as unknown as { __cal: unknown }).__cal = {
    open: async (view?: 'week' | 'month') => { if (!capsule) await enterCapsule(); if (view) await mutate((d) => { d.settings.calView = view; }); await setCapOpen('week'); paintCapCal(true); return calInfo(); },
    close: async () => { await setCapOpen(''); return calInfo(); },
    info: calInfo,
    add: async (f: Parameters<typeof calTest.addFromForm>[0]) => { const r = await calTest.addFromForm(f); paintCapCal(true); return r; },
    summary: () => capSummary(getStore()),
    item: (title: string) => { const d = getStore(); const t = [...d.todos, ...(d.fixed || [])].find((x) => x.title === title); return t ? { id: t.id, due: t.due, hasTime: t.hasTime, planStart: t.planStart, sched: t.sched || '', repeat: t.repeat || null } : null; },
    occ: (title: string, weeks: number) => { const d = getStore(); const a = new Date(); a.setHours(0, 0, 0, 0); const b = a.getTime() + weeks * 7 * 86400000; return calTest.occ(d, a.getTime(), b).filter((o) => o.t.title === title).map((o) => new Date(o.s ?? o.day).toISOString()); },
    clean: async (prefix: string) => { await mutate((d) => { d.todos = d.todos.filter((t) => !t.title.startsWith(prefix)); d.fixed = (d.fixed || []).filter((t) => !t.title.startsWith(prefix)); }); paintCapCal(true); },
  };
  (window as unknown as { __petExtras: unknown }).__petExtras = {
    // 2026-12-11 动画升级自检：时长表、单击反应、闲置分级
    // 视线自检（2026-12-16）：模拟鼠标在头的 (dx, dy) 处，返回当前画的格子
    gazeAt: (dx: number, dy: number) => { oneShot.until = 0; lastActivity = nowMs(); const r = $('#pet', root).getBoundingClientRect(); handleCursor({ x: r.left + r.width / 2 + dx, y: r.top + r.height * 0.25 + dy, wx: 0, wy: 0, ww: innerWidth, wh: innerHeight, sf: 1 }); drawCodexFrame(); const b = $('#body', root).style; return { gaze, cell: gazeCell(dx, dy), bg: b.backgroundPosition }; },
    clipInfo: () => ({ smooth: smoothOn(), kind: sheetKind(), frames: codex?.frames || null, wave: codex ? onceMs(3, codex.frames[3] || 1, char.id, sheetKind()) : 0, jump: codex ? onceMs(4, codex.frames[4] || 1, char.id, sheetKind()) : 0, tiers: IDLE_TIER_MS, walk: codex && (codex.frames[1] || 0) >= 2 ? walkPlan(codex.frames[1], 46, char.id).loop.map((x) => [x[1], +x[2].toFixed(1)]) : null }),
    shotRow: (row: number) => { const t0 = performance.now(); const dur = codex ? onceMs(row, codex.frames[row] || 1, char.id, sheetKind()) : 2400; oneShot = { row, pose: '', until: nowMs() + dur, t0 }; lastActivity = 0; typingUntil = 0; render(); return dur; },
    buddies: () => { if (!(noticeOpen && panelKind === 'buddy')) openBuddies(); return noticeOpen; },   // 奇美拉自检（2026-12-16）：打开「叫个伙伴来」
    clickTwice: () => { const out: string[] = []; for (let i = 0; i < 6; i++) { playOneShot('click'); out.push(lastShot); } oneShot.until = 0; return out; },
    idleTier: async (n: number | null) => { tierForce = n; render(); await new Promise((r) => setTimeout(r, 400)); return { tier: curIdleTier(), state, row: player.row, key: player.key }; },
    setSleepy: async (on: boolean) => { await mutate((d) => { d.settings.sleepyOn = on; }); render(); return computeState(); },
    act: (n: 'think' | 'wave' | 'stretch' | 'look') => { idleAct = { name: n, until: nowMs() + 3600 }; lastActivity = 0; typingUntil = 0; render(); return { sprite: curSprite, cls: $('#petRoot', root).className }; }, menu: (o: boolean) => toggleMenu(o), setSize: async (s: number) => { await applyScale(s, true); await saveSize(s); }, moveTo: (x: number, y: number) => setWinPos(x, y), enterCapsule, leaveCapsule, applyScale, kbPress: (n: string, hold = 300) => kbmap?.press(n, hold), kbClick: () => kbmap?.click(), sidePose: (f: string | null) => { sideForce = f; render(); return curSprite; }, kbTest: async (c: string, names: string[], view = 'kbd') => { await mutate((d) => { d.settings.character = c as CharId; d.settings.view = view as 'kbd'; }); applyChar(); render(); await new Promise((r) => setTimeout(r, 900)); names.forEach((n) => kbmap?.press(n, 4000)); return { kbd: isKbd, on: !!kbmap?.el.isConnected, codex: char.codexId || '' }; }, dragFor: (ms: number) => { dragDirUntil = nowMs() + ms; }, pomoScene: async (c: string, phase: 'focus' | 'end' | 'break' | null, prog = 0.5) => { if (c && getStore().settings.character !== c) { await mutate((d) => { d.settings.character = c as CharId; d.settings.view = 'stand' as 'kbd'; }); applyChar(); } if (catPomo) catPomo.force = phase ? { phase, prog } : null; if (catPomo && phase === 'end') (catPomo as unknown as { endUntil: number }).endUntil = nowMs() + 6000; render(); return !!catPomo && !catPomo.el.hidden; }, roam: () => (roamer ? { mode: roamer.mode, dir: roamer.dir } : null), catTap: () => catPomo?.tap(), catPeek: () => { catPomo?.peek(); return catPomo?.fun.peeking(); }, prep: (o: boolean, task?: string) => { if (o) openPrep(task || ''); else closePrep(); return !!prepBox && !prepBox.hidden; }, pomoAsk: (k: 'pause' | 'end' | null) => { if (k) askPomo(k); else { pomoAsk = null; paintPomoAsk(); } return pomoAsk ? pomoAskText() : ''; }, pomoAskYes: () => doPomoAsk(), say: (t: string) => showSay(t, 3000), agent: () => ({ cls: $('#petRoot', root).className, state, bubble: ($('#bubble', root).hidden ? '' : $('#bubble', root).innerText), remind: remind?.text || '', mini: [...root.querySelectorAll('#agentMini .am-main')].map((x) => (x as HTMLElement).innerText), forced: nowMs() < forced.until ? forced.row : -1 }), orbChar: () => ({ on: isOrb(), cls: $('#petRoot', root).className, view: isDesk ? 'desk' : isKbd ? 'kbd' : isFree ? 'free' : 'stand', roam: !!roamer, state: petOrb.state(), look: petOrb.orb?.constructor.name || '', drawn: orbDrawn, box: (() => { const r = $('#pet', root).getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })(), sprite: curSprite, body: $('#body', root).style.backgroundImage, kbd: !$('#kbd', root).hidden, desk: desk.desk.style.display !== 'none' }), petClick: () => onPetClick(), orbRemote: (st: 'idle' | 'listen' | 'think' | 'speak', lv = 0.5) => { petOrb.remote = st; petOrb.remoteLv = lv; petOrb.remoteAt = Date.now(); return petOrb.state(); }, get scale() { return scale; }, get capsule() { return capsule; } };
}
