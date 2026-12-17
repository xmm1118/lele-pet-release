/**
 * 第一次打开的「试玩」：点一点就能看到效果；「跳过」一直在右上角；
 * 正式开始时，试玩里产生的待办、灵感、星琼、番茄钟全部清空。
 */
import { CHARS, charOf, CHAR_ORDER, spriteUrl, type CharId } from '../chars';
import { parseRules } from '../assistant/parser';
import { clearTrialData, fmtDue, fmtMMSS, petSay, saveTodo, startPomo } from '../actions';
import { getStore, jadeBalance, mutate, now, nowMs, subscribe } from '../store';
import { closeSelf, emit, QS } from '../platform';
import type { DraftTodo } from '../assistant/types';
import { $, esc, preserveInputs } from '../util';

let root: HTMLElement;
let step = Number(QS.get('step') || 0);
let draft: DraftTodo | null = null;
let saved = false;
let pomoStarted = false;

const STEPS = ['认识一下', '记一条待办', '迷你番茄钟', '换个角色', '正式开始'];

export function mountGuide(el: HTMLElement) {
  root = el;
  el.addEventListener('click', onClick);
  el.addEventListener('submit', (e) => e.preventDefault());
  subscribe(() => render());
  setInterval(() => step === 2 && render(), 500);
  if (QS.get('demo') === 'card') {
    draft = (parseRules('明天下午3点交督导材料', { now: now(), mode: 'office' }) as { todo: DraftTodo }).todo;
  }
  render();
}

function render() {
  const d = getStore();
  const c = charOf(d.settings.character);
  document.documentElement.style.setProperty('--accent', c.color);
  preserveInputs(root, () => paint(c));
}

function paint(c: (typeof CHARS)[CharId]) {
  root.innerHTML = `<div class="guide">
    <header class="g-top"><div class="g-steps">${STEPS.map((s, i) => `<span class="${i === step ? 'on' : i < step ? 'past' : ''}">${i + 1}. ${s}</span>`).join('')}</div>
      <button class="skip" data-act="skip">跳过 ›</button></header>
    <main class="g-body">${stepHTML(step)}</main>
  </div>`;
}

function stepHTML(s: number): string {
  const d = getStore();
  const c = charOf(d.settings.character);
  const img = (name: string, cls = '') => `<img class="g-char ${c.pixel ? 'pixel' : ''} ${cls}" src="${spriteUrl(name)}" alt=""/>`;
  switch (s) {
    case 0:
      return `<div class="g-hero">${img(c.sprites.idle, 'wave')}<div>
        <h1>你好，我是${esc(c.name)}！</h1>
        <p class="big-p">我会待在桌面角落陪你：记待办、到点提醒、陪你专注，打字时我也跟着忙。</p>
        <p class="big-p">花一分钟试玩一下？试玩里的东西，正式开始时都会清空。</p>
        <div class="btns"><button class="primary big" data-act="start">开始试玩</button></div></div></div>`;
    case 1: {
      const card = draft
        ? saved
          ? `<div class="card done-card">✓ 记好啦：<b>${esc(draft.title)}</b><small>${esc(fmtDue(draft.due, draft.hasTime))}</small></div>`
          : `<div class="card"><div class="card-title">待办（确认卡）</div>
            <label>要做什么<input name="title" value="${esc(draft.title)}"/></label>
            <div class="row2"><label>什么时候<input name="when" value="${esc(fmtDue(draft.due, draft.hasTime))}" readonly/></label><label>优先级<input value="${esc(draft.priority)}" readonly/></label></div>
            <p class="small">乐乐每次都先给你看这样一张卡，改好了再点「保存」。</p>
            <div class="btns"><button class="primary" data-act="save">保存</button></div></div>`
        : '';
      return `<h1>试着记一条待办</h1>
        <p class="big-p">平时点一下桌面上的${esc(c.name)}，就能跟她说一句话。先试试这句（也可以改）：</p>
        <form class="composer" data-form="try"><input id="tryInput" value="明天下午3点交督导材料"/><button class="primary" type="submit">让${esc(c.name)}看看</button></form>
        ${card}
        <div class="btns g-next"><button class="${saved ? 'primary' : ''} big" data-act="next">${saved ? '下一步 ›' : '先跳过这步 ›'}</button></div>`;
    }
    case 2: {
      const p = d.pomo;
      const running = p.phase !== 'idle';
      const left = running ? fmtMMSS((p.endsAt - nowMs()) / 1000) : '00:10';
      return `<h1>试一个 10 秒的迷你番茄钟</h1>
        <p class="big-p">正式的番茄钟是专注 25 分钟、休息 5 分钟。走完一轮 <b>+5 星琼</b>，完成一项待办 <b>+10 星琼</b>，和工作台一样。</p>
        <div class="g-pomo"><div class="g-ring ${running ? p.phase : ''}" style="--p:${running ? Math.min(1, 1 - (p.endsAt - nowMs()) / 1000 / p.totalSec) * 360 : 0}deg"><b class="mono">${left}</b><span>${p.phase === 'focus' ? '专注中…看看桌面上的' + esc(c.name) : p.phase === 'break' ? '完成！撒花 🎉' : '准备好了'}</span></div>
        <div><p class="big-p">试玩星琼：<b>${jadeBalance(d)}</b></p>
        ${pomoStarted ? '' : '<button class="primary big" data-act="pomo">🍅 开始迷你番茄</button>'}</div></div>
        <div class="btns g-next"><button class="big ${pomoStarted ? 'primary' : ''}" data-act="next">下一步 ›</button></div>`;
    }
    case 3:
      return `<h1>换个角色</h1><p class="big-p">点一下，桌面上的伙伴马上换。以后在托盘图标右键菜单里也能换。</p>
        <div class="char-grid small-grid">${CHAR_ORDER.map((id) => {
          const cc = CHARS[id];
          return `<button class="char-card ${id === d.settings.character ? 'on' : ''}" data-char="${id}" style="--accent:${cc.color}"><div class="char-img"><img class="${cc.pixel ? 'pixel' : ''}" src="${spriteUrl(cc.sprites.idle)}" alt=""/></div><b>${esc(cc.name)}</b><span>${esc(cc.sub)}</span></button>`;
        }).join('')}</div>
        <div class="btns g-next"><button class="primary big" data-act="next">下一步 ›</button></div>`;
    default:
      return `<div class="g-hero">${img(c.sprites.cheer)}<div><h1>准备好啦！</h1>
        <p class="big-p">点「正式开始」后，刚才试玩记的待办、星琼和番茄钟都会清空，角色保留你选的这个。</p>
        <ul class="tips"><li>点${esc(c.name)}：说一句话</li><li>右键${esc(c.name)}：番茄钟、计时屏、换装</li><li>拖到屏幕边上：缩小探头</li><li>右下角托盘图标：显示/隐藏、换角色、屏幕设置</li></ul>
        <div class="btns"><button class="primary big" data-act="finish">正式开始</button></div></div></div>`;
  }
}

async function onClick(e: Event) {
  const t = e.target as HTMLElement;
  const b = t.closest('button') as HTMLButtonElement | null;
  if (!b) return;
  // 注意：<button> 不写 type 时 b.type 默认就是 'submit'，所以只认明确写了 type="submit" 的
  if (b.getAttribute('type') === 'submit') {
    e.preventDefault();
    const v = ($('#tryInput', root) as HTMLInputElement).value.trim();
    const r = parseRules(v || '明天下午3点交督导材料', { now: now(), mode: getStore().settings.mode });
    draft = r.kind === 'todo' ? r.todo : (parseRules('明天下午3点交督导材料', { now: now(), mode: 'office' }) as { todo: DraftTodo }).todo;
    saved = false;
    return render();
  }
  if (b.dataset.char) {
    const id = b.dataset.char as CharId;
    await mutate((d) => {
      d.settings.character = id;
    });
    emit('pet-say', { text: CHARS[id].voice.hello, kind: 'say' });
    return;
  }
  switch (b.dataset.act) {
    case 'start':
      await mutate((d) => {
        d.trial = { done: false, active: true, step: 1 };
      });
      step = 1;
      return render();
    case 'save':
      if (!draft) return;
      draft.title = (root.querySelector('[name="title"]') as HTMLInputElement)?.value.trim() || draft.title;
      if (!getStore().trial.active) await mutate((d) => void (d.trial.active = true));
      await saveTodo(draft);
      saved = true;
      petSay(charOf(getStore().settings.character).voice.saved);
      return render();
    case 'pomo':
      if (!getStore().trial.active) await mutate((d) => void (d.trial.active = true));
      pomoStarted = true;
      await startPomo(1, '试玩', { seconds: 10 });
      return render();
    case 'next':
      step = Math.min(4, step + 1);
      return render();
    case 'skip':
    case 'finish':
      await clearTrialData();
      emit('pet-say', { text: charOf(getStore().settings.character).voice.hello, kind: 'say' });
      return closeSelf();
  }
}

export function guideSubmitBinder() {
  root?.addEventListener('submit', (e) => e.preventDefault());
}
