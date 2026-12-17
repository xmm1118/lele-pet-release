/**
 * 乐乐面板的入口：打开窗口、聊天关键词。
 * 窗口：乐乐面板（窗口 label 还是 settings）；tab 用面板路由（home/timeline/tasks/records/review/tools/settings…），旧的 rhythm-xxx 也认（views/panel.ts toRoute）。
 */
import { openWindow } from '../platform';
import { rb, rbMut, rhythmReady, notReadyMsg } from './base';
import { moodFromText } from './mood';
import { checkIn, loadExps, loadTips, pickTip, rateTip, sceneOf, STARS } from './tips';

export type RTab = 'rhythm' | 'rhythm-home' | 'rhythm-tasks' | 'rhythm-records' | 'rhythm-review' | 'rhythm-today' | 'rhythm-week' | 'rhythm-quarter' | 'rhythm-month' | 'rhythm-flows' | 'rhythm-free' | 'rhythm-tips' | 'rhythm-mood' | 'rhythm-set';

export function openRhythm(tab: RTab | string = 'home') {
  return openWindow('settings', { tab });
}

const OPEN: [RegExp, RTab | string, string][] = [
  [/^(打开|看看?|去)?(乐乐)?面板$|^(打开|看看?|去)?(我的)?节奏(面板|窗口)?$/, 'last', '乐乐面板'],
  [/^(打开|看看?|去)?(待安排|延期的?(事|任务)?|没排的?(事|任务)?)$/, 'tasks', '任务 → 待安排'],
  [/^(打开|看看?|去)(任务页?|任务(列表|清单))$|^任务页$/, 'tasks', '任务'],
  [/^(打开|看看?|去)记录页?$|^记录页$|^今天记了什么$/, 'records', '记录'],
  [/^(打开|看看?|去)?(复盘(页|面板)?)$/, 'review', '复盘'],
  [/^(打开|看看?|去)?工具箱$/, 'tools/flows', '工具箱'],
  [/^(打开|去)(今天页?|面板首页)$|^(今天页|面板首页)$/, 'home', '今天'],
  [/^(做|写|开始|来|打开|补)?(个|一下|一个|上周的?)?周复盘(吧|一下)?$/, 'rhythm-week', '周复盘'],
  [/^(做|写|开始|来|打开|补)?(个|一下|一个|上个?月的?)?(月复盘|生命之花)(吧|一下|自评)?$/, 'rhythm-month', '生命之花 + 月复盘'],
  [/^(定|写|做|打开)?(一下|个)?(这一?季的?)?季度目标(吧)?$/, 'rhythm-quarter', '季度目标'],
  [/^(打开|看看?)?(锦囊库|改进实验)$/, 'rhythm-tips', '锦囊和改进实验'],
  [/^(打开|看看?)?流程库$/, 'rhythm-flows', '流程库'],
  [/^(打开|看看?)?(今天的?安排|今日安排|时间轴|今天的?时间轴|实际时间轴|计划和实际|计划和实际对比)$/, 'rhythm-today', '时间轴'],
  [/^(看看?|打开)?(今天的?)?(空闲时间|固定时间|哪里有空)$/, 'rhythm-free', '空闲时间'],
];

const TIP_ASK = /^(我)?(有点|好|又|还是)?(卡住了?|卡壳了?|钻牛角尖了?|想刷手机|想摸鱼|不想干了?|累了|好累|焦虑|好焦虑|无聊|等AI|等ai)(了|啊|呀)?$|^(给我?|来|递)(一?个|条)?锦囊$/;

/** 聊天里一句话：认出来就处理掉并返回回复，认不出返回 null 交给原来的流程 */
export async function rhythmChat(text: string): Promise<string | null> {
  const t = text.trim().replace(/[。！!～~]+$/, '');
  if (!t || t.length > 40) return null;
  for (const [re, tab, name] of OPEN) if (re.test(t)) { await openRhythm(tab); return `打开${name}了（乐乐面板）。`; }

  if (/^(实验打卡|改进实验打卡|打卡实验)$/.test(t)) {
    if (!rhythmReady()) return notReadyMsg();
    const run = (await loadExps()).filter((e) => e.status === '🧪 试验中');
    if (!run.length) return '现在没有试验中的改进实验。';
    const todo = run.filter((e) => !e.checkedToday);
    for (const e of todo) await checkIn(e);
    return todo.length ? `打好卡了：${todo.map((e) => `「${e.name}」第 ${e.days + 1} 天`).join('、')}` : '今天的实验都打过卡啦 ✅';
  }

  const last = rb().tipLast;
  if (last && Date.now() - last.at < 2 * 3600_000 && /^(好用|有用|管用|有效|没用|没啥用|不好用|没效果)$/.test(t)) {
    const good = /^(好用|有用|管用|有效)$/.test(t);
    const tip = (await loadTips().catch(() => [])).find((x) => x.id === last.id);
    const s = await rateTip({ id: last.id, stars: tip?.stars ?? last.stars, uses: tip?.uses ?? 0 }, good ? 1 : -1);
    await rbMut((r) => { r.tipLast = undefined; });
    return good ? `记下了，「${last.name}」升到 ${STARS[s - 1]}` : `好，「${last.name}」降到 ${STARS[s - 1]}，下次少递它。`;
  }

  if (TIP_ASK.test(t)) {
    if (!rhythmReady()) return notReadyMsg();
    const tip = await pickTip(sceneOf(t));
    if (!tip) return '锦囊库里还没有锦囊，去「乐乐面板 → 工具箱 → 锦囊」加一个？';
    return `🎒 试试这个锦囊「${tip.name}」${tip.stars ? ' ' + STARS[tip.stars - 1] : ''}\n${tip.how}${tip.minutes ? `（约 ${tip.minutes} 分钟）` : ''}\n用完跟我说「好用」或「没用」，我给它调星级。`;
  }

  return moodFromText(t);
}
