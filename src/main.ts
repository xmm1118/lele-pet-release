import './styles.css';
import { initPlatform, WINDOW_LABEL } from './platform';
import { loadStore, watchStore } from './store';
import { registerSprite } from './chars';
import { SnakeRenderer } from './snake';
import { registerOrbThumb } from './orb/petOrb';

/** 小青蛇是代码画的：先画一张静态图给头像和设置页用 */
function makeSnakeAvatar() {
  const a = document.createElement('canvas');
  const b = document.createElement('canvas');
  const r = new SnakeRenderer(a, b);
  r.draw({ desk: false, t: 1000, look: { a: 0, x: 0, y: 0 }, mood: 'idle', tail: { x: 0, y: 0 }, tailPress: 0, scale: 1 });
  const k = a.width / 300;
  const out = document.createElement('canvas');
  out.width = Math.round(200 * k);
  out.height = Math.round(250 * k);
  out.getContext('2d')!.drawImage(a, 50 * k, 140 * k, 200 * k, 250 * k, 0, 0, out.width, out.height);
  registerSprite('snake_idle', out.toDataURL('image/png'));
}

async function boot() {
  await initPlatform();
  await loadStore();
  await watchStore();
  // 「光球」角色的缩略图：用光球同一套画法现画一张（角色列表、头像、点击遮罩用）
  registerOrbThumb();
  const el = document.getElementById('app')!;
  document.body.dataset.w = WINDOW_LABEL;
  switch (WINDOW_LABEL) {
    case 'chat':
      return (await import('./views/chat')).mountChat(el);
    case 'settings':
      // 乐乐面板（设置 + 原「我的节奏」合成一个窗口；?tab= 的新旧名字都认）
      return (await import('./views/panel')).mountPanel(el);
    case 'timer':
      return (await import('./views/timer')).mountTimer(el);
    case 'clone':
      return (await import('./views/clone')).mountClone(el);
    case 'agent':
      return (await import('./views/agent')).mountAgent(el);
    case 'orb':
      // 语音对话光球（2026-12-12）
      return (await import('./views/orb')).mountOrb(el);
    case 'wall':
      // 视频壁纸（2026-12-15）：挂在桌面图标后面的播放窗口
      return (await import('./views/wall')).mountWall(el);
    case 'guide':
      return (await import('./views/guide')).mountGuide(el);
    case 'leapdemo':
      // 「奔向师父」预览（浏览器自检用，2026-12-16）
      return (await import('./views/leapdemo')).mountLeapDemo(el);
    default:
      return (await import('./views/pet')).mountPet(el);
  }
}

boot();

/** 输入框：回车发送，Shift+回车换行；输入法选字时的回车不算；行数随内容长高 */
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  if (!(t instanceof HTMLTextAreaElement) || !(t.id === 'say' || t.id === 'petInputText')) return;
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  t.form?.requestSubmit();
});
const grow = (t: HTMLTextAreaElement) => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; };
document.addEventListener('input', (e) => { const t = e.target; if (t instanceof HTMLTextAreaElement && (t.id === 'say' || t.id === 'petInputText')) grow(t); });
document.addEventListener('submit', () => setTimeout(() => document.querySelectorAll<HTMLTextAreaElement>('#say,#petInputText').forEach(grow), 0), true);
