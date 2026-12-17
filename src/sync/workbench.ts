/**
 * 与网页版工作台互相同步（第一期：手动，复制粘贴一段代码）。
 *
 * 工作台把数据放在浏览器 localStorage：
 *   "amphoreus-workbench-v1" → { __shop: { jade 星琼, tickets, rx: {奖励键: 日期}, log: [...] }, __pomo: { count, min }, ... }
 *   "lele_assistant_todos"   → 乐乐小助手的本机待办
 *   "lele_assistant_ideas"   → 乐乐小助手的本机灵感
 *
 * 桌宠 → 工作台：生成一段代码，在工作台网页按 F12 → Console 粘贴回车。
 *   代码按「奖励键」去重：已经同步过的不会再加；番茄钟一轮同时加 __pomo.count / __pomo.min。
 * 工作台 → 桌宠：在工作台 Console 运行 READ_SNIPPET，它把数据复制到剪贴板，再粘到桌宠的「导入」框。
 *   导入后桌宠的星琼 = 工作台余额 + 桌宠还没同步过去的奖励。
 */
import { isoDay, jadeBalance, mutate, type StoreData, type TodoItem } from '../store';
import { CN_MODE } from '../assistant/modes';

export const AMPH_KEY = 'amphoreus-workbench-v1';
export const LS_TODOS = 'lele_assistant_todos';
export const LS_IDEAS = 'lele_assistant_ideas';

/** 在工作台 Console 里运行：把工作台数据复制到剪贴板 */
export const READ_SNIPPET = `copy(JSON.stringify({from:'workbench',amph:JSON.parse(localStorage.getItem('${AMPH_KEY}')||'{}'),todos:JSON.parse(localStorage.getItem('${LS_TODOS}')||'[]'),ideas:JSON.parse(localStorage.getItem('${LS_IDEAS}')||'[]')}));'已复制，去桌宠里粘贴'`;

export function exportPayload(d: StoreData) {
  const real = d.ledger.filter((e) => !e.trial);
  return {
    from: 'lele-pet',
    at: new Date().toISOString(),
    today: isoDay(),
    ledger: real.map((e) => ({ key: e.key, amt: e.amt, reason: e.reason, at: e.at, pomoMin: e.pomoMin ?? 0 })),
    todos: d.todos
      .filter((t) => !t.trial)
      .map((t) => ({
        id: t.id,
        where: 'local',
        title: t.title,
        mode: t.mode,
        due: t.due,
        hasTime: t.hasTime,
        priority: t.priority,
        status: t.status,
        estMinutes: t.estMinutes,
        planStart: t.planStart,
        planEnd: t.planEnd,
        doneAt: t.doneAt,
        raw: t.raw,
      })),
    ideas: d.ideas
      .filter((i) => !i.trial)
      .map((i) => ({ id: i.id, where: 'local', content: i.content, mode: i.mode, tags: i.tags, createdAt: i.createdAt, raw: i.raw })),
  };
}

/** 生成「粘到工作台 Console 运行」的代码 */
export function buildWriteSnippet(d: StoreData): string {
  const P = JSON.stringify(exportPayload(d));
  return `(()=>{const P=${P};const K='${AMPH_KEY}';const d=JSON.parse(localStorage.getItem(K)||'{}');
const s=d.__shop=d.__shop||{v:1,since:P.today,jade:0,tickets:0,earned:{},wishes:[],redeemed:[],log:[]};s.rx=s.rx||{};s.log=s.log||[];s.jade=Number(s.jade)||0;
d.__pomo=d.__pomo||{count:0,min:0};let n=0,j=0;
for(const e of P.ledger){if(s.rx[e.key])continue;s.rx[e.key]=e.at.slice(0,10);s.jade+=e.amt;j+=e.amt;s.log.unshift({at:e.at,txt:'桌宠 · '+e.reason,amt:e.amt,cur:'jade'});if(e.pomoMin){d.__pomo.count++;d.__pomo.min+=e.pomoMin;}n++;}
if(s.log.length>60)s.log.length=60;localStorage.setItem(K,JSON.stringify(d));
const mg=(k,list)=>{const a=JSON.parse(localStorage.getItem(k)||'[]');const m=new Map(a.map(x=>[x.id,x]));let c=0;for(const x of list){if(!m.has(x.id))c++;m.set(x.id,{...m.get(x.id),...x});}localStorage.setItem(k,JSON.stringify([...m.values()]));return c;};
const t=mg('${LS_TODOS}',P.todos),i=mg('${LS_IDEAS}',P.ideas);
alert('乐乐桌宠同步完成：新奖励 '+n+' 笔（+'+j+' 星琼），新待办 '+t+' 条，新灵感 '+i+' 条。页面将刷新。');location.reload();})()`;
}

interface WbTodo {
  id: string;
  title: string;
  mode: string | null;
  due: number | null;
  hasTime: boolean;
  priority: string;
  status: string;
  estMinutes: number | null;
  planStart: number | null;
  planEnd: number | null;
  doneAt: number | null;
  raw: string;
}

/** 导入工作台数据（READ_SNIPPET 复制出来的那段 JSON） */
export async function importFromWorkbench(text: string): Promise<{ jade: number; todos: number; ideas: number }> {
  const p = JSON.parse(text.trim());
  if (!p || p.from !== 'workbench') throw new Error('这段内容不是工作台导出的数据');
  const shop = (p.amph && p.amph.__shop) || {};
  const rx: Record<string, string> = shop.rx || {};
  let added = { todos: 0, ideas: 0 };
  const d = await mutate((d) => {
    const keys = Object.keys(rx);
    const counted = d.ledger.filter((e) => rx[e.key]).reduce((a, e) => a + e.amt, 0);
    d.jadeBase = Math.max(0, Math.floor(Number(shop.jade) || 0)) - counted;
    d.baseKeys = keys;
    const ids = new Set(d.todos.map((t) => t.id));
    (Array.isArray(p.todos) ? (p.todos as WbTodo[]) : []).forEach((t) => {
      if (ids.has(t.id)) {
        const mine = d.todos.find((x) => x.id === t.id)!;
        if (t.status === '已完成' && mine.status !== '已完成') {
          mine.status = '已完成';
          mine.doneAt = t.doneAt;
        }
        return;
      }
      const item: TodoItem = {
        id: t.id,
        title: t.title,
        mode: (t.mode && (CN_MODE[t.mode] || (t.mode as TodoItem['mode']))) || null,
        due: t.due,
        hasTime: !!t.hasTime,
        priority: t.priority || '中',
        status: t.status === '已完成' ? '已完成' : '待办',
        estMinutes: t.estMinutes ?? null,
        planStart: t.planStart ?? null,
        planEnd: t.planEnd ?? null,
        doneAt: t.doneAt ?? null,
        raw: t.raw || t.title,
        createdAt: Date.now(),
      };
      d.todos.push(item);
      added.todos++;
    });
    const iids = new Set(d.ideas.map((i) => i.id));
    (Array.isArray(p.ideas) ? p.ideas : []).forEach((i: { id: string; content: string; mode: string | null; tags: string[]; createdAt: number | null; raw: string }) => {
      if (iids.has(i.id)) return;
      d.ideas.push({ id: i.id, content: i.content, mode: (i.mode && (CN_MODE[i.mode] || (i.mode as 'research'))) || null, tags: i.tags || [], createdAt: i.createdAt || Date.now(), raw: i.raw || i.content });
      added.ideas++;
    });
    d.lastSync.imported = new Date().toISOString();
  });
  return { jade: jadeBalance(d), ...added };
}
