/**
 * 派活：一句话没点名时自动选目标（2026-12-15）。纯函数，不碰存档（tests/misc.test.ts 测）。
 * agent.ts 再导出，派活窗口（views/agent.ts）进确认卡时调用。
 */
import type { AgentHist, AgentKind, AgentTarget } from './agent';

const isGui = (k: AgentKind) => k === 'trae-gui' || k === 'workbuddy-gui';

export type TaskCat = 'code' | 'doc' | 'other';
export const CAT_NAME: Record<TaskCat, string> = { code: '写代码/改仓库', doc: '长文档/整理资料', other: '一般的活' };
const CODE_RE = /代码|写个?程序|编程|bug|报错|异常|崩溃|仓库|repo|git|commit|提交|分支|合并|pull ?request|\bpr\b|函数|接口|api|脚本|编译|构建|部署|单元测试|测试用例|npm|pip|python|typescript|javascript|\bts\b|\bjs\b|rust|java|c\+\+|前端|后端|页面|网页|网站|组件|重构|小程序|插件|命令行|终端|数据库|sql|tauri|vite|react|vue|css|html|\.(ts|js|py|rs|json|vue|tsx|css|html)\b/i;
const DOC_RE = /文档|资料|论文|报告|总结|汇总|整理|翻译|润色|改写|ppt|课件|教案|讲义|大纲|综述|文献|周报|月报|材料|申报|本子|word|docx|excel|xlsx|表格|pdf|读一下|读完|摘要|长文|稿子|文章|写一篇|邮件|通知|方案|说明书/i;
/** 一句话 → 活的类型（两种都沾时，代码词多算代码） */
export function taskCat(text: string): TaskCat {
  const t = text || '';
  const c = (t.match(new RegExp(CODE_RE.source, 'gi')) || []).length;
  const d = (t.match(new RegExp(DOC_RE.source, 'gi')) || []).length;
  if (c && c >= d) return 'code';
  if (d) return 'doc';
  return 'other';
}
/** 能直接用吗：命令行要有项目文件夹，窗口粘贴要校准过输入框 */
export const targetReady = (t: Pick<AgentTarget, 'kind' | 'cwd' | 'calib'>) => (isGui(t.kind) ? !!t.calib : !!(t.cwd && t.cwd.trim()));
const CAT_KINDS: Record<TaskCat, AgentKind[]> = {
  code: ['claude-cli', 'codex-cli'],
  doc: ['workbuddy-cli', 'workbuddy-gui'],
  other: [],
};
export interface AutoPick { id: string; cat: TaskCat; reason: string; alts: string[] }
/**
 * 没点名时挑目标：
 *  ① 同类型的活最近 30 次里某个目标用了 ≥3 次且最多 → 按习惯（她常用 TRAE 宝就会落到这里）；
 *  ② 按类型：写代码/改仓库 → Claude Code / Codex，长文档/资料 → WorkBuddy；一般的活 → 最近 30 次里用得最多的；
 *  同一档里先挑能直接用的（设好文件夹/校准过），再挑上次用过的、用得多的。
 *  alts = 卡上「一键改」的其它目标（最多 4 个）。
 */
export function autoPick(text: string, targets: Pick<AgentTarget, 'id' | 'kind' | 'name' | 'cwd' | 'calib'>[], hist: AgentHist[] = [], lastByKind: Partial<Record<AgentKind, string>> = {}, last = ''): AutoPick | null {
  if (!targets.length) return null;
  const cat = taskCat(text);
  const recent = hist.slice(-30);
  const count = (id: string, c?: TaskCat) => recent.filter((h) => h.id === id && (!c || h.cat === c)).length;
  const lastAt = (id: string) => Math.max(0, ...recent.filter((h) => h.id === id).map((h) => h.at));
  const rank = (pool: typeof targets, c?: TaskCat) => [...pool].sort((a, b) =>
    Number(targetReady(b)) - Number(targetReady(a))
    || count(b.id, c) - count(a.id, c)
    || Number(b.id === lastByKind[b.kind] || b.id === last) - Number(a.id === lastByKind[a.kind] || a.id === last)
    || lastAt(b.id) - lastAt(a.id)
    || CAT_KINDS[cat].indexOf(a.kind) - CAT_KINDS[cat].indexOf(b.kind));
  const why: string[] = [];
  let pick: (typeof targets)[number] | undefined;
  // ① 习惯
  const habit = [...targets].sort((a, b) => count(b.id, cat) - count(a.id, cat))[0];
  const hn = habit ? count(habit.id, cat) : 0;
  if (habit && hn >= 3 && targets.every((t) => t.id === habit.id || count(t.id, cat) < hn)) {
    pick = habit;
    why.push(`${CAT_NAME[cat]}最近 ${hn} 次都派给它`);
  }
  // ② 按类型
  if (!pick && CAT_KINDS[cat].length) {
    const pool = targets.filter((t) => CAT_KINDS[cat].includes(t.kind));
    if (pool.length) {
      pick = rank(pool, cat)[0];
      why.push(`像是${CAT_NAME[cat]}的活`);
      if (count(pick.id)) why.push('上次用过');
    }
  }
  if (!pick) {
    const used = [...targets].filter((t) => count(t.id)).sort((a, b) => count(b.id) - count(a.id) || lastAt(b.id) - lastAt(a.id));
    if (used.length) { pick = rank(used.filter((t) => count(t.id) === count(used[0].id)))[0]; why.push(`最近 30 次里用得最多（${count(pick.id)} 次）`); }
    else { pick = targets.find((t) => t.id === last) || targets.find((t) => t.kind === 'trae-gui') || targets[0]; why.push(pick.id === last ? '上次用的就是它' : '还没有派活记录，先用它'); }
  }
  why.push(targetReady(pick) ? (isGui(pick.kind) ? '输入框已校准' : '项目文件夹已设好') : (isGui(pick.kind) ? '⚠ 还没校准输入框' : '⚠ 还没设项目文件夹'));
  const alts = rank(targets.filter((t) => t.id !== pick!.id)).slice(0, 4).map((t) => t.id);
  return { id: pick.id, cat, reason: why.join('，'), alts };
}

