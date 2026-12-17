/**
 * 对话小窗：一句话 → 规则解析 → 一定先出「可编辑的确认卡」，点保存才写入。
 */
import { CHARS, charOf, spriteUrl } from '../chars';
import { getAssistantParser, todoHead } from '../assistant/parser';
import { planToday } from '../assistant/planner';
import { isTimedToday, planBusy } from '../rhythm/freetime';
import { rhythmChat } from '../rhythm/hooks';
import type { AssistantIntent, DraftIdea, DraftTodo, QueryRange } from '../assistant/types';
import { MODE_CN, PLAN_CATS, guessCat, catToMode, type WorkMode } from '../assistant/modes';
import { applyPlan, cancelTodo, deleteTodo, postponeTodo, completeTodo, fmtDue, fmtMMSS, saveIdea, saveTodo, startPomo, stopPomo, petSay } from '../actions';
import { getStore, isOpenTodo, jadeBalance, now, nowMs, subscribe, todayStats, type StoreData, type TodoItem } from '../store';
import { $, esc, hhmm, preserveInputs } from '../util';
import { currentWindow, IS_TAURI, listen, monitors, onMoved, openWindow, QS, setWinPos, setWinSize, visibleFrac, winPos } from '../platform';
import { saveMeal, fillMealImage, patchMeal, deleteMeal, shrinkImage, mealGenReady, mealsOn, MEAL_ORDER, dataUrlToBlob } from '../meals';
import { MEAL_EMOJI, MEAL_TYPES, dishText, extractDishes, mealTypeByHour, parseMealRules, photoIsMeal, splitMeals, ymd, type DraftMeal, type MealType } from '../assistant/meal-parser';
import { mutate, type MealItem } from '../store';
import { selfTest, aiCfg, b64Url, b64ToBlob, genImage, recording, saveImage, speak, startRecording, stopRecording, stopSpeaking, transcribe } from '../ai';
import { galleryCats, galleryCatsCached, savePhoto, stashLinks } from '../sync/feishu';
import { CURRENCY_CN, EXPENSE_CATS, maybeExpense, parseExpense, type DraftExpense, type DraftHabit } from '../assistant/life-parser';
import { saveExpense, saveHabit } from '../sync/life';
import { guessBill, guessMeal, judgeBill, snapReady } from '../snap';
import { llmReady } from '../rhythm/llm';
import { bindStartPrep, initRhythmChat, stuckGoesToStart, pomoStuckBtn, rhCardHtml, rhClick, rhythmText, RHYTHM_HELP, startTodoBtn } from '../rhythm/chatcards';

type Card =
  | { t: 'todo'; draft: DraftTodo; state: 'edit' | 'saved' | 'dropped'; savedId?: string; toExp?: boolean }
  | { t: 'idea'; draft: DraftIdea; state: 'edit' | 'saved' | 'dropped' }
  | { t: 'list'; title: string; ids: string[] }
  | { t: 'plan'; slots: Array<{ id: string; title: string; start: number; end: number; late: boolean }>; unplaced: string[]; state: 'edit' | 'saved' }
  | { t: 'done'; ids: string[]; state: 'edit' | 'saved' | 'dropped' }
  | { t: 'help' }
  | { t: 'img'; b64: string; prompt: string; saved?: string }
  | { t: 'busy'; text: string }
  | { t: 'meal'; id: string; note?: string }
  | { t: 'meals-today' }
  | { t: 'expense'; draft: DraftExpense; state: 'edit' | 'busy' | 'saved' | 'dropped'; msg?: string; photo?: Blob; url?: string; reading?: boolean }
  | { t: 'habit'; draft: DraftHabit; state: 'edit' | 'busy' | 'saved' | 'dropped'; msg?: string }
  | { t: 'pic'; blob: Blob; url: string; state: 'ask' | 'done'; note?: string }
  | { t: 'stash'; urls: string[]; note: string; state: 'edit' | 'busy' | 'saved' | 'dropped'; err?: string }
  | { t: 'rh'; id: string };

interface Msg {
  who: 'pet' | 'me';
  text?: string;
  /** 我发的图（缩略图地址） */
  pic?: string;
  card?: Card;
}

const msgs: Msg[] = [];
let root: HTMLElement;

const HELP_ROWS: Array<[string, string]> = [
  ['明天下午3点交督导材料', '记一条待办（认出日期、时间、截止、优先级）'],
  ['灵感：剖面图可以做成翻翻书', '记进灵感箱（也可以写 #灵感 #选题）'],
  ['帮我安排今天', '把待办排进今天的空档，点「采用」才写入'],
  ['今天有什么 / 这周截止', '列出待办，点圆圈勾掉'],
  ['午饭吃了番茄炒蛋和米饭', '记一餐（有照片用照片，没照片自动配一张菜图）'],
  ['今天吃了什么', '看今日三餐'],
  ['督导材料做完了', '找到那件待办，确认后勾选完成（+10 星琼）'],
  ['开始番茄钟 / 专注40分钟 写论文', '开始专注；「停止番茄」结束'],
  ['画一只戴耳机的小猫', '生成一张图（开头说「画一只…」「画一张…」）'],
  ...RHYTHM_HELP,
  ['面板 / 时间轴 / 待安排 / 复盘', '打开乐乐面板对应的页；也可以说「打开任务」「打开记录」「工具箱」「周复盘」「月复盘」「季度目标」「流程库」「锦囊库」「空闲时间」'],
];
/** 输入框旁边的操作说明（放进「我会什么」，不塞在输入框里） */
const HELP_TIPS = ['回车发送，Shift+回车换行', '🎤 点一下开始说话，再点一下结束', '🖼 发一张图片'];

export async function mountChat(el: HTMLElement) {
  root = el;
  const d = getStore();
  const c = charOf(d.settings.character);
  document.documentElement.style.setProperty('--accent', c.color);
  el.innerHTML = `
  <div class="chat">
    <header class="chat-head">
      <div class="ava ${c.pixel ? 'pixel' : ''} ${c.orbChar ? 'orb-ava' : ''}" id="headAva" style="background-image:url(${spriteUrl(c.sprites.idle)})"></div>
      <div class="who"><b id="headName" title="${esc(c.name)}小助手">${esc(c.name)}小助手</b><span id="chatSub"></span></div>
      <div class="head-btns">
        <button class="ghost hb hb-fold" id="ttsBtn" type="button" title="回复要不要读出来"></button>
        <button class="ghost hb" data-act="orb" title="语音对话：一颗光球，点一下说话">🔮</button>
        <button class="ghost hb hb-fold" data-act="panel" title="打开乐乐面板（今天 / 时间轴 / 任务 / 记录 / 复盘）"><i>📋</i><span class="hb-t"> 面板</span></button>
        <button class="ghost hb hb-fold" data-act="settings" title="设置"><i>⚙</i><span class="hb-t"> 设置</span></button>
        <button class="ghost hb hb-more" id="headMore" type="button" title="更多" aria-haspopup="true">⋯</button>
      </div>
      <div class="head-menu" id="headMenu" hidden>
        <button type="button" id="ttsBtn2"></button>
        <button type="button" data-act="panel">📋 打开面板</button>
        <button type="button" data-act="settings">⚙ 设置</button>
      </div>
    </header>
    <div class="pomo-bar" id="pomoBar"></div>
    <main class="msgs" id="msgs"></main>
    <div class="chips">
      <button data-say="帮我安排今天">帮我安排今天</button>
      <button data-say="今天有什么">今天有什么</button>
      <button data-say="这周截止">这周截止</button>
      <button data-say="开始番茄钟">🍅 开始番茄钟</button>
      <button data-say="今天吃了什么">🍚 今日三餐</button>
      <button data-say="开个头">🧱 开个头</button>
      <button data-say="复盘今天">🌙 复盘今天</button>
      <button data-say="帮助">我会什么</button>
    </div>
    <div class="attach" id="attach" hidden></div>
    <form class="composer" id="composer">
      <button type="button" class="mic" id="mic" title="按一下开始说话，再按一下结束">🎤</button>
      <label class="pic-btn" title="发一张图：配一句话就按这张图改；不配话就记进灵感">🖼<input type="file" id="pic" accept="image/*" hidden /></label>
      <textarea id="say" rows="1" autocomplete="off" placeholder="${esc(c.voice.placeholder)}"></textarea>
      <button class="primary" type="submit">发送</button>
    </form>
  </div>`;

  pullChatLog(true); // 聊天模式里最近的问答（2026-12-15）接在最前面
  msgs.push({ who: 'pet', text: c.voice.greet(MODE_CN[d.settings.mode]) });
  initRhythmChat({ push: (text, id) => { msgs.push({ who: 'pet', text, card: id ? { t: 'rh', id } : undefined }); newMsg = true; }, render: () => render() });
  const pre = QS.get('say');
  render();
  if (pre) await handle(pre);

  $('#composer', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $<HTMLInputElement>('#say', el);
    const v = inp.value.trim();
    if (!v && !attached) return;
    inp.value = '';
    handle(v);
  });
  $('#mic', el).addEventListener('click', toggleMic);
  $<HTMLInputElement>('#pic', el).addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) setAttach(f);
    (e.target as HTMLInputElement).value = '';
  });
  // 截图直接粘贴
  el.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) {
      e.preventDefault();
      setAttach(f);
    }
  });
  const toggleTts = async () => {
    const { mutate } = await import('../store');
    const on = !aiCfg().tts.on;
    await mutate((d) => {
      d.settings.ai = { ...(d.settings.ai || {}), tts: { ...(d.settings.ai?.tts || {}), on } };
    });
    if (!on) stopSpeaking();
    paintTts();
  };
  $('#ttsBtn', el).addEventListener('click', toggleTts);
  $('#ttsBtn2', el).addEventListener('click', toggleTts);
  // 窄窗：朗读/面板/设置收进「⋯」（2026-12-15）
  const menu = $('#headMenu', el);
  $('#headMore', el).addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', (e) => { if (!menu.hidden && !(e.target as HTMLElement).closest('#headMore')) menu.hidden = true; });
  window.addEventListener('resize', () => { menu.hidden = true; });
  paintTts();
  void keepChatRect();
  (window as unknown as { __leleSelfTest: typeof selfTest }).__leleSelfTest = selfTest;
  if (QS.get('tab') === 'voice') setTimeout(toggleMic, 300);
  listen<string>('open-tab', (t) => t === 'voice' && !recording() && toggleMic());
  el.addEventListener('click', onClick);
  bindStartPrep(el); // 开个头的番茄钟准备画面（src/pomoPrep.ts）
  el.addEventListener('change', async (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.meal) {
      const v = t.value.trim();
      if (t.dataset.f === 'dishes') await patchMeal(t.dataset.meal, { dishes: v.split(/[、,，\s]+/).filter(Boolean) });
      else if (t.dataset.f === 'portion') await patchMeal(t.dataset.meal, { portion: v });
      else if (t.dataset.f === 'kcal') await patchMeal(t.dataset.meal, { kcal: Math.max(0, Math.round(+v || 0)) });
      else if (t.dataset.f === 'nutri') await patchMeal(t.dataset.meal, { nutri: v });
      else await patchMeal(t.dataset.meal, { mealType: v as MealType });
      return;
    }
    if (t.dataset.mealPhoto) {
      const f = t.files?.[0];
      if (f) await patchMeal(t.dataset.mealPhoto, { img: await shrinkImage(f, 512), source: '实拍' });
      return;
    }
    if (!t.classList?.contains('pp-date') || !t.value) return;
    await postponeTodo(t.dataset.id!, new Date(`${t.value}T00:00`));
    ppOpen = '';
    const td = getStore().todos.find((x) => x.id === t.dataset.id);
    msgs.push({ who: 'pet', text: `好，「${td?.title || ''}」推到 ${fmtDue(td?.due ?? null, !!td?.hasTime)}。` });
    render();
  });
  void takeInbox();
  subscribe(() => {
    void takeInbox();
    if (pullChatLog(false)) newMsg = true;
    renderHead();
    renderPomo();
    render();
  });
  renderPomo();
  setInterval(renderPomo, 1000);
  $<HTMLInputElement>('#say', el).focus();
}

/** 换角色后，顶上的头像、名字、主题色也跟着换 */
function renderHead() {
  const c = charOf(getStore().settings.character);
  const ava = document.getElementById('headAva');
  const name = document.getElementById('headName');
  if (!ava || !name) return;
  if (name.textContent !== `${c.name}小助手`) {
    name.textContent = `${c.name}小助手`;
    name.title = `${c.name}小助手`;
    ava.classList.toggle('pixel', !!c.pixel);
    ava.classList.toggle('orb-ava', !!c.orbChar);
    document.documentElement.style.setProperty('--accent', c.color);
  }
  // 光球的头像跟着光球外观重画（换外观后 spriteUrl 给的是新图）
  const url = `url("${spriteUrl(c.sprites.idle)}")`;
  if (ava.dataset.url !== url) { ava.dataset.url = url; ava.style.backgroundImage = url; }
}

function renderPomo() {
  const d = getStore();
  const p = d.pomo;
  const st = todayStats(structuredClone(d));
  const bar = $('#pomoBar', root);
  const sub = $('#chatSub', root);
  if (sub) sub.textContent = `今天专注 ${st.focusMin} 分钟 · 星琼 ${jadeBalance(d)}`;
  if (!bar) return;
  if (p.phase === 'idle') {
    bar.innerHTML = '';
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const left = (p.endsAt - nowMs()) / 1000;
  bar.innerHTML = `<span class="tag ${p.phase}">${p.phase === 'focus' ? '专注中' : '休息中'}</span><b class="mono">${fmtMMSS(left)}</b><span class="task">${esc(p.task || '')}</span><button data-act="stop-pomo">停止</button>${pomoStuckBtn()}<button data-act="timer">计时屏</button>`;
}

const DRAW = /^(画|生成|生图|做一张|来一张|帮我画|画一[张只个幅])/;
const EDIT = /改|换成|变成|P一下|p一下|修图|画成|风格|去掉|加上|抠/;

const STASH = /暂存|存一下|存个链接|先存着|帮我存/;
const URLS = /https?:\/\/[^\s，。、）)】」"']+/;

/** 聊天模式（桌宠弹的小问题卡）的问答记录：first = 打开对话窗时带上最近 24 小时的最多 8 条；之后有新的就接上 */
let chatLogSeen = 0;
function pullChatLog(first: boolean): boolean {
  const log = getStore().chatLog || [];
  const fresh = first ? log.filter((x) => nowMs() - x.ts < 86400_000).slice(-8) : log.filter((x) => x.ts > chatLogSeen);
  if (log.length) chatLogSeen = Math.max(chatLogSeen, log[log.length - 1].ts);
  for (const x of fresh) msgs.push({ who: x.who, text: x.who === 'me' ? `💬 ${x.text}` : x.text });
  return fresh.length > 0;
}

async function handle(text: string) {
  newMsg = true;
  void mutate((d) => { d.chatAt = nowMs(); }); // 刚聊过：聊天模式 10 分钟内不主动弹问题
  const pic = attached;
  if (pic) clearAttach();
  msgs.push({ who: 'me', text: text || undefined, pic: pic ? URL.createObjectURL(pic) : undefined });
  const before = msgs.length;
  // 明写「待办：/todo/提醒我/要做」开头的：直接记待办，不进节奏/暂存/记账判断（2026-12-09）
  const forceTodo = !pic && !!text && !!todoHead(text);
  if (!pic && text && !forceTodo && !stuckGoesToStart(text)) {
    // 「卡住了」：番茄中/开个头进行中 → 交给下面的开个头（rhythmText）；否则这里递锦囊
    // 我的节奏：记心情、递锦囊、打开周复盘/月复盘…（src/rhythm/hooks.ts）
    const r = await rhythmChat(text).catch((e) => `没弄成：${(e as Error).message}`);
    if (r) { msgs.push({ who: 'pet', text: r }); render(); sayNew(before); return; }
  }
  if (pic && text && photoIsMeal({ text })) {
    // 配了一句像在记一餐的话：这张就是她的饭照
    await recordMeal(text, pic);
    return;
  }
  if (pic && text && /存|保存|收藏|留着/.test(text) && !EDIT.test(text)) {
    // 她 2026-12-01：配一句「存一下」= 存进飞书照片库（不是存电脑、不改图）
    const card: Card = { t: 'pic', blob: pic, url: URL.createObjectURL(pic), state: 'done' };
    msgs.push({ who: 'pet', text: '放进照片库啦', card });
    const desc = text.replace(/帮我|存一下|存起来|保存|存到|存进|照片库|收藏|留着|存|一下|吧|[，,。！!]/g, ' ').replace(/\s+/g, ' ').trim();
    const cats = await galleryCats();
    try {
      await savePhoto(pic, cats.find((x) => text.includes(x.replace(/^\S+\s/, ''))) || cats.find((x) => /日常|随手|生活/.test(x)) || '', desc);
      card.note = `已放进照片库${desc ? '：' + desc : ''}`;
    } catch (err) {
      card.note = '没存上：' + (err as Error).message;
    }
  } else if (pic && !EDIT.test(text) && !DRAW.test(text)) {
    // 带图但没说要改/画：一律先问（记三餐 / 只存图片 / 照它改图），不默认改图
    msgs.push({ who: 'pet', text: text ? '图收到啦，要怎么处理？（要改图就说「改成…」）' : '图收到啦，要怎么处理？', card: { t: 'pic', blob: pic, url: URL.createObjectURL(pic), state: 'ask' } });
    if (!galleryCatsCached().length) void galleryCats().then((x) => x.length && render());
  } else if (pic || DRAW.test(text)) {
    if (pic && !text) {
      // 只发了图：问她要记成三餐、只存图，还是照它改图
      msgs.push({ who: 'pet', text: '图收到啦，要怎么处理？', card: { t: 'pic', blob: pic, url: URL.createObjectURL(pic), state: 'ask' } });
    } else {
      await drawImage(text.replace(DRAW, '').trim() || text, pic);
      return;
    }
  } else if (!forceTodo && STASH.test(text) && URLS.test(text)) {
    // 「暂存 + 链接」：放进飞书暂存文档
    const urls = text.match(new RegExp(URLS.source, 'g')) || [];
    const note = text.replace(new RegExp(URLS.source, 'g'), ' ').replace(STASH, ' ').replace(/[，,。:：\s]+/g, ' ').trim();
    msgs.push({ who: 'pet', text: '放进暂存文档？', card: { t: 'stash', urls, note, state: 'edit' } });
  } else if (!forceTodo && await rhythmText(text)) {
    // 复盘今天 / 挑一件 / 开个头 / 卡住了（src/rhythm/chatcards.ts）
  } else {
    const d = getStore();
    let intent = await getAssistantParser(d.settings.provider).parse(text, { now: now(), mode: d.settings.mode, defaultCat: d.settings.defaultCat });
    if (intent.kind === 'todo' && !forceTodo && maybeExpense(text) && llmReady()) {
      // 规则判不了但像在说钱（「今天打车好贵」）：问一下大模型是不是一笔账，最多等 12 秒；不是照旧记待办
      const busy: Msg = { who: 'pet', card: { t: 'busy', text: '我想想这是不是一笔账…' } };
      msgs.push(busy);
      render();
      const g = await Promise.race([judgeBill(text), new Promise<null>((r) => setTimeout(() => r(null), 12000))]).catch(() => null);
      msgs.splice(msgs.indexOf(busy), 1);
      if (g) intent = { kind: 'expense', expense: { amount: g.amount, goods: g.goods, merchant: g.merchant, category: g.category, pay: g.pay, date: nowMs(), raw: text, ...(g.currency !== 'CNY' ? { currency: g.currency } : {}) } };
    }
    respond(intent, d);
  }
  render();
  sayNew(before);
}

/** 新出现的桌宠回复读出来 */
function sayNew(from: number) {
  const t = msgs.slice(from).filter((m) => m.who === 'pet' && m.text).map((m) => m.text).join('。');
  if (t) void speak(t);
}

async function drawImage(prompt: string, ref: Blob | null) {
  const busy: Msg = { who: 'pet', card: { t: 'busy', text: ref ? '正在照这张图改，大概要半分钟到一分钟…' : '正在画，大概要半分钟到一分钟…' } };
  msgs.push(busy);
  render();
  try {
    const b64 = await genImage(prompt, ref);
    busy.card = { t: 'img', b64, prompt };
    busy.text = '画好了：';
    void speak('画好了');
  } catch (e) {
    busy.card = undefined;
    busy.text = `没画成：${(e as Error).message}`;
  }
  newMsg = true;
  render();
}

/* ───────── 三餐 ───────── */

const mealBusy = new Set<string>();

/** 记一餐：pic = 她的照片（用照片，不生成）；没照片就配一张 AI 菜图，失败留插画卡 */
async function recordMeal(text: string, pic: Blob | null, draft0?: DraftMeal, mealType?: MealType) {
  const n = now();
  if (!draft0 && !pic && !mealType) {
    const many = splitMeals(text, n);
    if (many.length > 1) {
      for (const d of many) await recordMeal(d.raw, null, d);
      return;
    }
  }
  let draft = draft0 || parseMealRules(text, n);
  if (!draft) {
    const mt = mealType || mealTypeByHour(n.getHours());
    draft = { mealType: mt, dishes: text ? extractDishes(text) : [], at: n.getTime(), raw: text, typeFromWords: !!mealType };
  } else if (mealType) draft = { ...draft, mealType };
  let photo: string | undefined;
  if (pic) {
    try {
      photo = await shrinkImage(pic, 512);
    } catch {
      photo = undefined;
    }
  }
  const id = await saveMeal(draft, photo);
  void estimateMeal(id, text, photo, draft.mealType);
  const msg: Msg = { who: 'pet', text: `记下${draft.mealType}${draft.dishes.length ? '：' + dishText(draft.dishes) : ''}。`, card: { t: 'meal', id } };
  msgs.push(msg);
  newMsg = true;
  render();
  void speak(msg.text!);
  if (!photo) await regenMeal(id, msg);
}

/** 小乐估份量/热量/营养（同手机 LeleSnap.guessMeal）；估不出就空着让她填，不报错 */
const mealEst = new Set<string>();
async function estimateMeal(id: string, text: string, photo: string | undefined, mealType: string) {
  if (!snapReady()) return;
  mealEst.add(id); render();
  try {
    const g = await guessMeal(text, photo, mealType);
    const m = getStore().meals.find((x) => x.id === id);
    if (g && m) {
      const p: Partial<MealItem> = {};
      if (g.food) p.food = g.food;
      if (!m.dishes.length && g.food) p.dishes = g.food.split(/[、,，\s]+/).filter(Boolean);
      if (g.portion && !m.portion) p.portion = g.portion;
      if (g.kcal > 0 && !m.kcal) p.kcal = g.kcal;
      if (g.nutri && !m.nutri) p.nutri = g.nutri;
      if (Object.keys(p).length) await patchMeal(id, p);
    }
  } finally { mealEst.delete(id); render(); }
}

async function regenMeal(id: string, msg?: Msg) {
  if (!mealGenReady()) {
    if (msg?.card?.t === 'meal') msg.card.note = '在「设置 → 语音和生图」填上硅基流动的 Key，就能自动配菜图（Kolors 免费）。';
    render();
    return;
  }
  mealBusy.add(id);
  render();
  const r = await fillMealImage(id);
  mealBusy.delete(id);
  if (msg?.card?.t === 'meal') msg.card.note = r === 'fail' ? '这次没配上图，先用插画卡，可以点「重新生成」。' : '';
  render();
}

function mealCardHTML(c: { id: string; note?: string }, i: number): string {
  const m = getStore().meals.find((x) => x.id === c.id);
  if (!m || m.deleted) return '<div class="card done-card">已删掉这一餐</div>';
  const busy = mealBusy.has(m.id);
  const pic = m.img
    ? `<img src="${m.img}" alt=""/>`
    : `<div class="meal-ph"><span>${MEAL_EMOJI[m.mealType]}</span><b>${esc(dishText(m.dishes, m.mealType))}</b></div>`;
  return `<div class="card meal-card" data-i="${i}">
    <div class="meal-img">${busy ? '<div class="meal-ph"><span class="spin"></span><b>正在配菜图…</b></div>' : pic}${m.source && !busy ? `<em class="meal-tag">${m.source}</em>` : ''}</div>
    <div class="row2"><label>菜名<input value="${esc(m.dishes.join('、'))}" data-meal="${m.id}" data-f="dishes"/></label><label>餐别<select data-meal="${m.id}" data-f="mealType">${MEAL_TYPES.map((t) => `<option ${t === m.mealType ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="row2"><label>份量<input value="${esc(m.portion || '')}" data-meal="${m.id}" data-f="portion" placeholder="${mealEst.has(m.id) ? '小乐在估…' : '一碗 / 100g'}"/></label><label>热量（千卡）<input type="number" min="0" value="${m.kcal || ''}" data-meal="${m.id}" data-f="kcal"/></label></div>
    <label>营养备注<input value="${esc(m.nutri || '')}" data-meal="${m.id}" data-f="nutri" placeholder="${mealEst.has(m.id) ? '小乐在估…' : '蛋白质 / 蔬菜 / 油糖'}"/></label>
    ${c.note ? `<div class="hint">${esc(c.note)}</div>` : ''}
    <div class="btns"><label class="file-btn">换图<input type="file" accept="image/*" hidden data-meal-photo="${m.id}"/></label><button data-act="meal-regen" data-id="${m.id}" data-i="${i}" ${busy ? 'disabled' : ''}>重新生成</button><button data-act="meal-del" data-id="${m.id}">删除</button></div>
  </div>`;
}

function mealsTodayHTML(): string {
  const list = mealsOn(ymd(nowMs()));
  return `<div class="card"><div class="card-title">今日三餐</div><div class="meal-grid">${MEAL_ORDER.map((t) => {
    const ms = list.filter((m) => m.mealType === t);
    return `<div class="mg-cell"><b>${MEAL_EMOJI[t]} ${t}</b>${
      ms.length
        ? ms.map((m) => `${m.img ? `<img src="${m.img}" alt=""/>` : ''}<small>${esc(dishText(m.dishes, '一餐'))}${m.source === 'AI 配图' ? ' · AI 配图' : ''}</small>`).join('')
        : '<small class="muted">还没记</small>'
    }</div>`;
  }).join('')}</div></div>`;
}

function picCardHTML(c: { url: string; state: string; note?: string }, i: number): string {
  if (c.state !== 'ask') return `<div class="card done-card">${esc(c.note || '好')}</div>`;
  const mt = mealTypeByHour(now().getHours());
  return `<div class="card pic-card" data-i="${i}"><img src="${c.url}" alt=""/>
    <div class="row2"><label>是饭的话，吃的什么（可空）<input name="dishes" placeholder="番茄炒蛋、米饭"/></label><label>餐别<select name="mealType">${MEAL_TYPES.map((t) => `<option ${t === mt ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="row2"><label>不是饭：存进照片库，写一句（可空）<input name="pdesc" placeholder="今天的晚霞"/></label><label>分类<select name="pcat"><option value="">（不分类）</option>${galleryCatsCached().map((t) => `<option ${/日常|随手|生活/.test(t) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label></div>
    <div class="btns"><button class="primary" data-act="pic-meal" data-i="${i}">记成三餐</button><button class="primary" data-act="pic-photo" data-i="${i}">存进照片库</button><button data-act="pic-bill" data-i="${i}">记一笔账（小票）</button><button data-act="pic-save" data-i="${i}">存到电脑</button><button data-act="pic-edit" data-i="${i}">照它改图</button></div></div>`;
}

/** 小票照片 → 长边 1280 的 dataURL 给看图模型 */
async function blobB64Url(b: Blob): Promise<string> {
  const { shrinkImage } = await import('../meals');
  return shrinkImage(b, 1280, 0.85);
}

function blobB64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(new Error('读不了这张图'));
    r.readAsDataURL(b);
  });
}

/** 桌宠窗口交过来的话或图（底下输入框、按住说话、拖图/粘贴到桌宠身上） */
let lastInbox = 0;
async function takeInbox() {
  const ib = getStore().inbox;
  if (!ib || ib.ts <= lastInbox) return;
  lastInbox = ib.ts;
  await mutate((d) => {
    d.inbox = null;
  });
  if (ib.pic) setAttach(dataUrlToBlob(ib.pic));
  if (ib.text || ib.pic) await handle(ib.text || '');
}

/* ───────── 附图 / 语音 ───────── */

let attached: Blob | null = null;
function setAttach(f: Blob) {
  attached = f;
  const box = $('#attach', root);
  box.hidden = false;
  box.innerHTML = `<img src="${URL.createObjectURL(f)}" alt=""/><span>已附图：说一句要怎么改，比如「换成水彩风」「加一顶草帽」</span><button type="button" data-act="unattach">✕</button>`;
  $<HTMLInputElement>('#say', root).focus();
}
function clearAttach() {
  attached = null;
  const box = $('#attach', root);
  box.hidden = true;
  box.innerHTML = '';
}

function paintTts() {
  const on = aiCfg().tts.on;
  const b = $('#ttsBtn', root);
  if (b) b.innerHTML = `<i>${on ? '🔊' : '🔇'}</i><span class="hb-t"> ${on ? '朗读开' : '朗读关'}</span>`;
  const b2 = document.getElementById('ttsBtn2');
  if (b2) b2.textContent = on ? '🔊 朗读：开（点一下关）' : '🔇 朗读：关（点一下开）';
}

/* 聊天窗记住上次的位置和大小（2026-12-15）：存 settings.chatRect（位置物理像素、大小逻辑像素）；
 * 最小 400×520 由 Rust 建窗口时定（min_inner_size），这里恢复时也不小于它；大半跑出屏幕就不恢复 */
async function keepChatRect() {
  if (!IS_TAURI) return;
  type R = { x: number; y: number; w: number; h: number };
  const get = () => (getStore().settings as unknown as { chatRect?: R }).chatRect;
  const r = get();
  if (r && r.w > 0 && r.h > 0) {
    try {
      const mons = await monitors();
      const sf = (await currentWindow()?.scaleFactor()) || 1;
      if (visibleFrac(mons, { x: r.x, y: r.y, w: r.w * sf, h: r.h * sf }, true) >= 0.5) {
        await setWinSize(Math.max(CHAT_MIN_W, r.w), Math.max(CHAT_MIN_H, r.h));
        await setWinPos(r.x, r.y);
      }
    } catch { /* 恢复不了就用默认大小 */ }
  }
  let t = 0;
  const save = () => {
    clearTimeout(t);
    t = window.setTimeout(async () => {
      const p = await winPos();
      const nr: R = { x: p.x, y: p.y, w: window.innerWidth, h: window.innerHeight };
      const o = get();
      if (o && o.x === nr.x && o.y === nr.y && o.w === nr.w && o.h === nr.h) return;
      await mutate((d) => { (d.settings as unknown as { chatRect?: R }).chatRect = nr; });
    }, 800);
  };
  window.addEventListener('resize', save);
  await onMoved(save);
}
const CHAT_MIN_W = 400;
const CHAT_MIN_H = 520;

async function toggleMic() {
  const btn = $('#mic', root);
  if (!recording()) {
    stopSpeaking();
    try {
      await startRecording();
      btn.classList.add('on');
      btn.textContent = '■';
      $<HTMLInputElement>('#say', root).placeholder = '正在听…说完再按一下 ■';
    } catch (e) {
      msgs.push({ who: 'pet', text: `麦克风打不开：${(e as Error).message || '没有权限'}。在 Windows「设置 → 隐私和安全性 → 麦克风」里允许桌面应用使用麦克风。` });
      newMsg = true;
      render();
    }
    return;
  }
  btn.classList.remove('on');
  btn.textContent = '…';
  const inp = $<HTMLInputElement>('#say', root);
  inp.placeholder = '正在转成文字…';
  try {
    const blob = await stopRecording();
    const text = await transcribe(blob);
    if (!text) throw new Error('没听清，再说一次？');
    await handle(text);
  } catch (e) {
    msgs.push({ who: 'pet', text: (e as Error).message });
    newMsg = true;
    render();
  } finally {
    btn.textContent = '🎤';
    inp.placeholder = charOf(getStore().settings.character).voice.placeholder;
  }
}

function respond(intent: AssistantIntent, d: StoreData) {
  const v = charOf(d.settings.character).voice;
  switch (intent.kind) {
    case 'todo':
      msgs.push({ who: 'pet', text: '这样记对吗？改好再点「保存」。', card: { t: 'todo', draft: intent.todo, state: 'edit' } });
      break;
    case 'idea':
      msgs.push({ who: 'pet', text: '记进灵感箱？', card: { t: 'idea', draft: intent.idea, state: 'edit' } });
      break;
    case 'plan_today': {
      const open = d.todos.filter((t) => isOpenTodo(t));
      const r = planToday(
        open.filter((t) => !isTimedToday(t, now())).map((t) => ({ id: t.id, title: t.title, due: t.due, priority: t.priority, estMinutes: t.estMinutes })),
        planBusy(d, now()), // 固定时间（飞书）+ 今天有具体时间的日程/会议
        now(),
      );
      if (!r.slots.length) {
        msgs.push({ who: 'pet', text: open.length ? '今天剩下的时间排不下了，明天早点开始吧～' : '还没有待办呢，先跟我说一件要做的事吧。' });
        break;
      }
      msgs.push({
        who: 'pet',
        text: '按截止先后给你排了一个草案（每件默认 45 分钟），点「采用」才会写进去：',
        card: { t: 'plan', slots: r.slots.map((s) => ({ id: s.todoId, title: s.title, start: s.start, end: s.end, late: s.late })), unplaced: r.unplaced.map((u) => u.title), state: 'edit' },
      });
      break;
    }
    case 'query': {
      const ids = queryTodos(d.todos, intent.range, intent.deadlinesOnly).map((t) => t.id);
      const label = intent.range === 'overdue' ? '过了时间还没做完的' : { today: '今天', tomorrow: '明天', week: '这周', month: '这个月' }[intent.range] + (intent.deadlinesOnly ? '截止的' : '的待办');
      msgs.push({ who: 'pet', text: ids.length ? `${label}有 ${ids.length} 件：` : `${label}：没有，轻松一点 ✨`, card: ids.length ? { t: 'list', title: label, ids } : undefined });
      break;
    }
    case 'meal':
      // 一句话里说了好几顿 → 拆开各记一条
      void recordMeal(intent.meal.raw, null);
      break;
    case 'expense':
      msgs.push({ who: 'pet', text: '记一笔账？改好再点「保存」。', card: { t: 'expense', draft: intent.expense, state: 'edit' } });
      break;
    case 'habit':
      msgs.push({ who: 'pet', text: `${intent.habit.name}打卡，对吗？`, card: { t: 'habit', draft: intent.habit, state: 'edit' } });
      break;
    case 'meals_today':
      msgs.push({ who: 'pet', text: '今天吃的：', card: { t: 'meals-today' } });
      break;
    case 'done': {
      const cands = matchTodos(intent.keyword, d.todos);
      if (!cands.length) msgs.push({ who: 'pet', text: `没找到和「${intent.keyword}」对得上的待办，说得再具体一点？` });
      else msgs.push({ who: 'pet', text: '是这件吗？确认后勾掉：', card: { t: 'done', ids: cands.map((c) => c.id), state: 'edit' } });
      break;
    }
    case 'pomo':
      if (intent.action === 'stop') {
        stopPomo().then((r) => {
          msgs.push({ who: 'pet', text: r === 'counted' ? '停下啦，这一轮走完了 80% 以上，算一轮 ✨' : r === 'not-counted' ? '停下啦。不到 80%，这一轮不计星琼。' : '现在没有在计时哦。' });
          render();
        });
      } else {
        const m = intent.minutes || d.settings.pomoFocus;
        startPomo(m, intent.task).then(() => {
          msgs.push({ who: 'pet', text: v.pomoStart(m, intent.task) });
          petSay(v.pomoStart(m, intent.task));
          render();
        });
      }
      break;
    case 'help':
      msgs.push({ who: 'pet', text: '说一句话就行，下面这些我都听得懂：', card: { t: 'help' } });
      break;
    default:
      msgs.push({ who: 'pet', text: '这句我还没听懂…试试「明天下午3点交督导材料」，或者输入「帮助」。' });
  }
}

/* ───────── 查询 / 匹配 ───────── */

function queryTodos(todos: TodoItem[], range: QueryRange, deadlinesOnly: boolean): TodoItem[] {
  const t0 = new Date(now());
  t0.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const s0 = t0.getTime();
  let lo = -Infinity;
  let hi = s0 + day;
  if (range === 'tomorrow') {
    lo = s0 + day;
    hi = s0 + 2 * day;
  } else if (range === 'week') {
    const mon = (t0.getDay() + 6) % 7;
    hi = s0 + (7 - mon) * day;
  } else if (range === 'month') {
    hi = new Date(t0.getFullYear(), t0.getMonth() + 1, 1).getTime();
  } else if (range === 'overdue') {
    // 该做没做：截止/计划时间已经过了还没完成的（今天之前）
    return todos
      .filter((t) => isOpenTodo(t) && t.due != null && t.due < s0)
      .sort((a, b) => (a.due ?? 0) - (b.due ?? 0));
  }
  return todos
    .filter((t) => isOpenTodo(t))
    .filter((t) => (t.due == null ? range === 'today' && !deadlinesOnly : t.due >= lo && t.due < hi))
    .filter((t) => !deadlinesOnly || t.isDeadline || t.due != null)
    .sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15));
}

/** 「XX做完了」：在未完成待办里找最像的（与工作台同算法） */
export function matchTodos(keyword: string, todos: TodoItem[]): TodoItem[] {
  const k = keyword.replace(/\s+/g, '');
  const open = todos.filter((t) => isOpenTodo(t));
  const exact = open.filter((t) => t.title.includes(k) || k.includes(t.title));
  if (exact.length) return exact;
  const chars = new Set(k.split(''));
  return open
    .map((t) => ({ t, score: t.title.split('').filter((c) => chars.has(c)).length / Math.max(k.length, 1) }))
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.t);
}

/* ───────── 渲染 ───────── */

const modeOptions = (m: WorkMode | null) =>
  (Object.keys(MODE_CN) as WorkMode[]).map((k) => `<option value="${k}" ${k === m ? 'selected' : ''}>${MODE_CN[k]}</option>`).join('');
const catOptions = (c: string | undefined, m: WorkMode | null) => {
  const cur = c || guessCat('', m);
  return PLAN_CATS.map((k) => `<option ${k === cur ? 'selected' : ''}>${k}</option>`).join('');
};
let ppOpen = '';
const priOptions = (p: string) => ['高', '中', '低'].map((k) => `<option ${k === p ? 'selected' : ''}>${k}</option>`).join('');

function dateParts(ms: number | null, hasTime: boolean) {
  if (ms == null) return { date: '', time: '' };
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: hasTime ? `${p(d.getHours())}:${p(d.getMinutes())}` : '' };
}

function cardHTML(c: Card, i: number): string {
  const d = getStore();
  if (c.t === 'rh') return rhCardHtml(c.id, i);
  if (c.t === 'stash') {
    if (c.state === 'saved') return `<div class="card done-card">✓ 已放进暂存文档：<b>${esc(c.note || c.urls[0])}</b></div>`;
    if (c.state === 'dropped') return `<div class="card done-card">已放弃</div>`;
    return `<div class="card" data-i="${i}">
      <div class="card-title">暂存到飞书文档</div>
      <label>备注<input name="note" value="${esc(c.note)}" placeholder="比如：买的教程、下载码"/></label>
      <div class="hint">${c.urls.map((u) => esc(u)).join('<br/>')}</div>
      ${c.err ? `<div class="hint">没存上：${esc(c.err)}</div>` : ''}
      <div class="btns"><button class="primary" data-act="stash-save" data-i="${i}" ${c.state === 'busy' ? 'disabled' : ''}>${c.state === 'busy' ? '正在存…' : c.err ? '再试一次' : '存进去'}</button><button data-act="drop" data-i="${i}">不要了</button></div>
    </div>`;
  }
  if (c.t === 'todo') {
    const t = c.draft;
    if (c.toExp) return `<div class="card done-card">改成记账了${c.savedId ? '（这条待办已删掉）' : ''}：<b>${esc(t.title)}</b></div>`;
    if (c.state !== 'edit') return `<div class="card done-card">${c.state === 'saved' ? '✓ 已记进待办：' : '已放弃：'}<b>${esc(t.title)}</b>${c.state === 'saved' ? `<small>${esc(fmtDue(t.due, t.hasTime))}</small><button class="mini" data-act="todo-to-expense" data-i="${i}">其实是一笔账</button>` : ''}</div>`;
    const dp = dateParts(t.due, t.hasTime);
    return `<div class="card" data-i="${i}">
      <div class="card-title">${t.isDeadline ? '待办 · 截止' : '待办'}</div>
      <label>要做什么<input name="title" value="${esc(t.title)}"/></label>
      <div class="row2"><label>日期<input type="date" name="date" value="${dp.date}"/></label><label>时间<input type="time" name="time" value="${dp.time}"/></label></div>
      <div class="row2"><label>优先级<select name="priority">${priOptions(t.priority)}</select></label><label>分类<select name="cat">${catOptions(t.cat, t.mode)}</select></label></div>
      ${t.estMinutes ? `<div class="hint">预计 ${t.estMinutes} 分钟</div>` : ''}
      <div class="btns"><button class="primary" data-act="save-todo" data-i="${i}">保存</button><button data-act="todo-to-expense" data-i="${i}">其实是一笔账</button><button data-act="drop" data-i="${i}">不要了</button></div>
    </div>`;
  }
  if (c.t === 'expense') {
    const e = c.draft;
    if (c.state === 'saved' || c.state === 'dropped') return `<div class="card done-card">${c.state === 'saved' ? `✓ 记账 ${e.currency && e.currency !== 'CNY' ? esc(CURRENCY_CN[e.currency] || e.currency) + ' ' : '¥'}${e.amount} ${esc(e.goods)}${c.msg ? `（${esc(c.msg)}）` : ''}` : '已放弃这笔账'}</div>`;
    return `<div class="card" data-i="${i}">
      <div class="card-title">记账${c.reading ? (c.photo ? ' · 小乐在读小票…' : ' · 小乐在想多少钱…') : ''}</div>
      ${c.url ? `<img class="bill-pic" src="${c.url}" alt=""/>` : ''}
      <div class="row2"><label>金额<input name="amount" type="number" step="0.01" min="0" value="${e.amount || ''}" placeholder="多少钱"/></label><label>币种<select name="currency">${Object.keys(CURRENCY_CN).map((k) => `<option value="${k}" ${k === (e.currency || 'CNY') ? 'selected' : ''}>${CURRENCY_CN[k]}</option>`).join('')}</select></label></div>
      <div class="row2"><label>分类<select name="category">${EXPENSE_CATS.map((k) => `<option ${k === e.category ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>支付方式<input name="pay" value="${esc(e.pay)}" placeholder="微信 / 支付宝…"/></label></div>
      <div class="row2"><label>买了什么<input name="goods" value="${esc(e.goods)}"/></label><label>商家<input name="merchant" value="${esc(e.merchant)}"/></label></div>
      ${e.currency && e.currency !== 'CNY' ? `<div class="hint">外币按原币记，不换算；飞书备注里会写上币种</div>` : ''}
      ${c.msg ? `<p class="err">${esc(c.msg)}</p>` : ''}
      <div class="btns"><button class="primary" data-act="save-expense" data-i="${i}" ${c.state === 'busy' ? 'disabled' : ''}>保存</button><button data-act="drop" data-i="${i}">不要了</button></div>
    </div>`;
  }
  if (c.t === 'habit') {
    const h = c.draft;
    if (c.state === 'saved' || c.state === 'dropped') return `<div class="card done-card">${c.state === 'saved' ? `✓ ${esc(h.name)} ${c.msg ? esc(c.msg) : ''}` : '已放弃这次打卡'}</div>`;
    return `<div class="card" data-i="${i}">
      <div class="card-title">打卡</div>
      <div class="row2"><label>习惯<input name="name" value="${esc(h.name)}"/></label><label>这次<input name="amount" type="number" value="${h.amount}"/></label></div>
      <div class="row2"><label>单位<input name="unit" value="${esc(h.unit)}"/></label><label>种类<input name="sub" value="${esc(h.sub)}" placeholder="白水 / 咖啡 / 有氧…"/></label></div>
      ${c.msg ? `<p class="err">${esc(c.msg)}</p>` : ''}
      <div class="btns"><button class="primary" data-act="save-habit" data-i="${i}" ${c.state === 'busy' ? 'disabled' : ''}>打卡</button><button data-act="drop" data-i="${i}">不要了</button></div>
    </div>`;
  }
  if (c.t === 'idea') {
    const t = c.draft;
    if (c.state !== 'edit') return `<div class="card done-card">${c.state === 'saved' ? '✓ 已放进灵感箱：' : '已放弃：'}<b>${esc(t.content)}</b></div>`;
    return `<div class="card" data-i="${i}">
      <div class="card-title">灵感箱</div>
      <label>内容<textarea name="content" rows="3">${esc(t.content)}</textarea></label>
      <div class="row2"><label>标签（空格分开）<input name="tags" value="${esc(t.tags.join(' '))}"/></label><label>分类<select name="cat">${catOptions(t.cat || guessCat(t.content, t.mode), t.mode)}</select></label></div>
      <div class="btns"><button class="primary" data-act="save-idea" data-i="${i}">保存</button><button data-act="drop" data-i="${i}">不要了</button></div>
    </div>`;
  }
  if (c.t === 'list') {
    const items = (c.ids.map((id) => d.todos.find((t) => t.id === id)).filter(Boolean) as TodoItem[]).filter((t) => t.status !== '已取消');
    return `<div class="card"><ul class="todo-list">${items
      .map(
        (t) => `<li class="${t.status === '已完成' ? 'is-done' : ''}"><button class="tick" data-act="tick" data-id="${t.id}" title="勾掉">${t.status === '已完成' ? '✓' : ''}</button>
        <span class="tt">${esc(t.title)}${t.delayed ? '<em class="delayed">已推迟</em>' : ''}</span><small class="${t.due && t.due < nowMs() && t.status === '待办' ? 'late' : ''}">${esc(fmtDue(t.due, t.hasTime))}${t.priority === '高' ? ' · 高' : ''}</small>
        ${t.status === '待办' ? `<span class="td-acts"><button class="mini" data-act="pp-open" data-id="${t.id}">推迟</button><button class="mini" data-act="td-cancel" data-id="${t.id}">取消</button>${startTodoBtn(t.title)}</span>` : ''}
        ${ppOpen === t.id ? `<div class="pp-row"><button class="mini" data-act="pp" data-id="${t.id}" data-days="1">明天</button><button class="mini" data-act="pp" data-id="${t.id}" data-days="2">后天</button><button class="mini" data-act="pp" data-id="${t.id}" data-days="mon">下周一</button><input type="date" class="pp-date" data-id="${t.id}"/><button class="mini" data-act="pp-close">算了</button></div>` : ''}</li>`,
      )
      .join('')}</ul></div>`;
  }
  if (c.t === 'plan') {
    return `<div class="card"><div class="card-title">今天的时间表（草案）</div><ol class="plan">${c.slots
      .map((s) => `<li><b class="mono">${hhmm(s.start)}–${hhmm(s.end)}</b><span>${esc(s.title)}</span>${s.late ? '<em>晚于截止</em>' : ''}</li>`)
      .join('')}</ol>${c.unplaced.length ? `<div class="hint">排不下：${esc(c.unplaced.join('、'))}</div>` : ''}
      ${c.state === 'edit' ? `<div class="btns"><button class="primary" data-act="apply-plan" data-i="${i}">采用</button></div>` : '<div class="hint ok">✓ 已采用</div>'}</div>`;
  }
  if (c.t === 'done') {
    const items = c.ids.map((id) => d.todos.find((t) => t.id === id)).filter(Boolean) as TodoItem[];
    if (c.state !== 'edit') return `<div class="card done-card">${c.state === 'saved' ? '✓ 已勾掉' : '好，先不勾。'}</div>`;
    return `<div class="card" data-i="${i}"><div class="card-title">勾选完成</div>${items
      .map((t, k) => `<label class="radio"><input type="radio" name="pick" value="${t.id}" ${k === 0 ? 'checked' : ''}/> ${esc(t.title)} <small>${esc(fmtDue(t.due, t.hasTime))}</small></label>`)
      .join('')}<div class="btns"><button class="primary" data-act="confirm-done" data-i="${i}">确认勾掉</button><button data-act="drop" data-i="${i}">不是</button></div></div>`;
  }
  if (c.t === 'meal') return mealCardHTML(c, i);
  if (c.t === 'meals-today') return mealsTodayHTML();
  if (c.t === 'pic') return picCardHTML(c, i);
  if (c.t === 'busy') return `<div class="card busy-card"><span class="spin"></span>${esc(c.text)}</div>`;
  if (c.t === 'img')
    return `<div class="card img-card"><img src="${imgUrl(c.b64)}" alt="${esc(c.prompt)}"/>
      <div class="btns"><button class="primary" data-act="img-save" data-i="${i}">${c.saved ? '✓ 已保存' : '保存到图片文件夹'}</button><button data-act="img-again" data-i="${i}">再画一张</button><button data-act="img-edit" data-i="${i}">接着改这张</button></div>
      ${c.saved ? `<div class="hint ok">${esc(c.saved)}</div>` : ''}</div>`;
  return `<div class="card"><table class="help">${HELP_ROWS.map(([a, b]) => `<tr><td><button class="link" data-say="${esc(a.split(' / ')[0])}">${esc(a)}</button></td><td>${esc(b)}</td></tr>`).join('')}</table><ul class="help-tips">${HELP_TIPS.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
}

function render() {
  const box = $('#msgs', root);
  if (!box) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const prev = box.scrollTop;
  preserveInputs(box, () => paint(box));
  box.scrollTop = atBottom || newMsg ? box.scrollHeight : prev;
  newMsg = false;
}

let newMsg = true;
const urlCache = new Map<string, string>();
function imgUrl(b64: string) {
  const k = b64.slice(0, 64) + b64.length;
  if (!urlCache.has(k)) urlCache.set(k, b64Url(b64));
  return urlCache.get(k)!;
}
function paint(box: HTMLElement) {
  const c = charOf(getStore().settings.character);
  box.innerHTML = msgs
    .map(
      (m, i) => `<div class="msg from-${m.who}">${m.who === 'pet' ? `<div class="mini-ava ${c.pixel ? 'pixel' : ''} ${c.orbChar ? 'orb-ava' : ''}" style="background-image:url(${spriteUrl(c.sprites.idle)})"></div>` : ''}
      <div class="bubble-col">${m.pic ? `<img class="my-pic" src="${m.pic}" alt=""/>` : ''}${m.text ? `<div class="say">${esc(m.text)}</div>` : ''}${m.card ? cardHTML(m.card, i) : ''}</div></div>`,
    )
    .join('');
}

async function onClick(e: Event) {
  const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
  if (!b || b.closest('[data-pp-box]')) return; // 准备画面的按钮交给 bindStartPrep
  if (b.dataset.say) {
    e.preventDefault();
    return handle(b.dataset.say);
  }
  const act = b.dataset.act;
  if (act?.startsWith('rh-')) { newMsg = true; await rhClick(b); return render(); }
  const i = Number(b.dataset.i);
  const m = msgs[i];
  if (act === 'unattach') return clearAttach();
  if (act === 'meal-regen') return regenMeal(b.dataset.id!, m);
  if (act === 'meal-del') {
    await deleteMeal(b.dataset.id!);
    return render();
  }
  if (act?.startsWith('pic-') && m?.card?.t === 'pic') {
    const c = m.card;
    const box = b.closest('.card') as HTMLElement;
    if (act === 'pic-meal') {
      const dishes = ($<HTMLInputElement>('input[name=dishes]', box).value || '').trim();
      const mt = $<HTMLSelectElement>('select[name=mealType]', box).value as MealType;
      c.state = 'done';
      c.note = '记成三餐了';
      await recordMeal(dishes, c.blob, undefined, mt);
      return;
    }
    if (act === 'pic-photo') {
      const desc = ($<HTMLInputElement>('input[name=pdesc]', box).value || '').trim();
      const cat = $<HTMLSelectElement>('select[name=pcat]', box).value;
      c.state = 'done';
      c.note = '正在放进照片库…';
      render();
      try {
        await savePhoto(c.blob, cat, desc);
        c.note = `已放进照片库${cat ? '「' + cat + '」' : ''}`;
      } catch (err) {
        c.note = '没存上：' + (err as Error).message;
      }
      return render();
    }
    if (act === 'pic-bill') {
      // 小票 / 付款截图：小乐读出来出一张可改的记账卡，照片存进消费记录的「照片」附件（同手机 LeleSnap.guessBill/saveBill）
      c.state = 'done';
      c.note = '记成一笔账';
      const card: Card = { t: 'expense', draft: { amount: 0, goods: '', merchant: '', category: '其他', pay: '', date: nowMs(), raw: '小票照片' }, state: 'edit', photo: c.blob, url: c.url, reading: snapReady() };
      msgs.push({ who: 'pet', text: snapReady() ? '我看看这张小票…' : '没填硅基流动的 Key，我读不了图，你填一下金额吧。', card });
      newMsg = true;
      render();
      if (card.reading) {
        try {
          const g = await guessBill('', await blobB64Url(c.blob));
          if (g) Object.assign(card.draft, { amount: g.amount || card.draft.amount, goods: g.goods, merchant: g.merchant, category: g.category, pay: g.pay });
          else card.msg = '没读出来，自己填一下吧';
        } finally { card.reading = false; render(); }
      }
      return;
    }
    if (act === 'pic-save') {
      try {
        c.note = '已存到：' + (await saveImage(await blobB64(c.blob)));
      } catch (err) {
        c.note = '没存上：' + (err as Error).message;
      }
      c.state = 'done';
      return render();
    }
    if (act === 'pic-edit') {
      c.state = 'done';
      c.note = '好，说一句要怎么改';
      setAttach(c.blob);
      return render();
    }
  }
  if (act?.startsWith('img-') && m?.card?.t === 'img') {
    const c = m.card;
    if (act === 'img-save') {
      try {
        c.saved = '已存到：' + (await saveImage(c.b64));
      } catch (err) {
        c.saved = '没存上：' + (err as Error).message;
      }
      return render();
    }
    if (act === 'img-again') return drawImage(c.prompt, null);
    if (act === 'img-edit') return setAttach(b64ToBlob(c.b64));
  }
  const cardEl = b.closest('.card') as HTMLElement | null;
  const val = (n: string) => (cardEl?.querySelector(`[name="${n}"]`) as HTMLInputElement | null)?.value ?? '';
  const v = charOf(getStore().settings.character).voice;
  switch (act) {
    case 'settings':
      return openWindow('settings', { tab: 'settings' });
    case 'panel':
      return openWindow('settings');
    case 'orb':
      return openWindow('orb');
    case 'timer':
      return openTimer();
    case 'stop-pomo':
      await stopPomo();
      return renderPomo();
    case 'stash-save': {
      if (m?.card?.t !== 'stash') return;
      const c = m.card;
      c.note = val('note').trim();
      c.state = 'busy';
      c.err = undefined;
      render();
      try {
        await stashLinks(c.note, c.urls);
        c.state = 'saved';
      } catch (err) {
        c.state = 'edit';
        c.err = (err as Error).message;
      }
      return render();
    }
    case 'drop':
      if (m?.card && 'state' in m.card) (m.card as { state: string }).state = 'dropped';
      return render();
    case 'todo-to-expense': {
      // 被误记成待办的账：一键改成记账卡（已经存了的待办顺手删掉），金额从原话里捞，捞不到留空让她填
      if (m?.card?.t !== 'todo') return;
      const tc = m.card;
      const raw = tc.draft.raw || tc.draft.title;
      if (tc.savedId) await deleteTodo(tc.savedId);
      tc.toExp = true;
      const draft: DraftExpense = parseExpense(raw, nowMs(), { loose: true }) || { amount: 0, goods: '', merchant: '', category: '其他', pay: '', date: nowMs(), raw };
      if (!draft.goods) draft.goods = tc.draft.title;
      const card: Card = { t: 'expense', draft, state: 'edit', reading: !draft.amount && llmReady() };
      msgs.push({ who: 'pet', text: draft.amount ? '好，改成一笔账，看看对不对：' : '好，改成一笔账，金额填一下：', card });
      newMsg = true;
      render();
      if (card.reading) {
        try {
          const g = await judgeBill(raw);
          if (g && g.amount && !draft.amount) Object.assign(draft, { amount: g.amount, merchant: draft.merchant || g.merchant, category: draft.category === '其他' ? g.category : draft.category, pay: draft.pay || g.pay, ...(g.currency !== 'CNY' ? { currency: g.currency } : {}) });
        } finally { card.reading = false; render(); }
      }
      return;
    }
    case 'save-todo': {
      if (m?.card?.t !== 'todo') return;
      const t = m.card.draft;
      t.title = val('title').trim() || t.title;
      const date = val('date');
      const time = val('time');
      t.hasTime = !!(date && time);
      t.due = date ? new Date(`${date}T${time || '23:59'}`).getTime() : null;
      t.priority = (val('priority') as DraftTodo['priority']) || t.priority;
      t.cat = val('cat') || t.cat;
      t.mode = catToMode(t.cat, t.mode) ?? t.mode;
      m.card.savedId = (await saveTodo(t)).id;
      m.card.state = 'saved';
      petSay(v.saved);
      return render();
    }
    case 'save-expense': {
      if (m?.card?.t !== 'expense') return;
      const card = m.card;
      const e = card.draft;
      e.amount = Number(val('amount')) || e.amount;
      if (!(e.amount > 0)) { card.msg = '先填一下金额'; return render(); }
      const cur = val('currency') || e.currency || 'CNY';
      if (cur !== 'CNY') { e.currency = cur; } else delete e.currency;
      e.category = val('category') || e.category;
      e.goods = val('goods').trim() || e.goods;
      e.merchant = val('merchant').trim();
      e.pay = val('pay').trim();
      card.state = 'busy'; render();
      try { card.msg = await saveExpense(e, card.photo); card.state = 'saved'; petSay(v.saved); } catch (err) { card.msg = `没写进飞书：${String(err).slice(0, 80)}`; card.state = 'edit'; }
      return render();
    }
    case 'save-habit': {
      if (m?.card?.t !== 'habit') return;
      const card = m.card;
      const h = card.draft;
      h.name = val('name').trim() || h.name;
      h.amount = Number(val('amount')) || h.amount;
      h.unit = val('unit').trim() || h.unit;
      h.sub = val('sub').trim();
      card.state = 'busy'; render();
      try {
        const r = await saveHabit(h);
        card.msg = `今天累计 ${r.total}${h.unit}${r.target ? ` / 目标 ${r.target}${h.unit}${r.done ? ' ✓ 达成' : ''}` : ''}`;
        card.state = 'saved';
        petSay(r.done && r.target ? `${h.name}今天的目标达成啦！` : v.saved, r.done && r.target ? 'celebrate' : 'say');
      } catch (err) { card.msg = `没写进飞书：${String(err).slice(0, 80)}`; card.state = 'edit'; }
      return render();
    }
    case 'save-idea': {
      if (m?.card?.t !== 'idea') return;
      const t = m.card.draft;
      t.content = val('content').trim() || t.content;
      t.tags = val('tags').split(/[\s,，]+/).filter(Boolean);
      t.cat = val('cat') || t.cat;
      t.mode = catToMode(t.cat, t.mode) ?? t.mode;
      await saveIdea(t);
      m.card.state = 'saved';
      petSay(v.saved);
      return render();
    }
    case 'apply-plan':
      if (m?.card?.t !== 'plan') return;
      await applyPlan(m.card.slots);
      m.card.state = 'saved';
      return render();
    case 'confirm-done': {
      if (m?.card?.t !== 'done') return;
      const id = (cardEl?.querySelector('input[name="pick"]:checked') as HTMLInputElement | null)?.value;
      if (!id) return;
      await completeTodo(id);
      m.card.state = 'saved';
      const t = getStore().todos.find((x) => x.id === id);
      msgs.push({ who: 'pet', text: v.done(t?.title || '') });
      return render();
    }
    case 'tick': {
      const id = b.dataset.id!;
      await completeTodo(id);
      return render();
    }
    case 'pp-open':
      ppOpen = ppOpen === b.dataset.id ? '' : b.dataset.id!;
      return render();
    case 'pp-close':
      ppOpen = '';
      return render();
    case 'pp': {
      const n = new Date(now());
      n.setHours(0, 0, 0, 0);
      if (b.dataset.days === 'mon') n.setDate(n.getDate() + (((8 - n.getDay()) % 7) || 7));
      else n.setDate(n.getDate() + Number(b.dataset.days));
      await postponeTodo(b.dataset.id!, n);
      ppOpen = '';
      const t = getStore().todos.find((x) => x.id === b.dataset.id);
      msgs.push({ who: 'pet', text: `好，「${t?.title || ''}」推到 ${fmtDue(t?.due ?? null, !!t?.hasTime)}。` });
      return render();
    }
    case 'td-cancel': {
      const t = getStore().todos.find((x) => x.id === b.dataset.id);
      if (!t || !confirm(`取消「${t.title}」？飞书里会标成「已取消」。`)) return;
      await cancelTodo(t.id);
      return render();
    }
  }
}

async function openTimer() {
  const { monitors, roleOf } = await import('../platform');
  const list = await monitors();
  const roles = getStore().settings.screens;
  const m = list.find((x) => roleOf(roles, x, () => 'none') === 'timer') || list.find((x) => !x.primary) || list[0];
  await openWindow('timer', { rect: { x: m.x, y: m.y, w: m.w, h: m.h } });
}
