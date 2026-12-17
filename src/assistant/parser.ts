import { guessCat } from './modes';
/**
 * 乐乐小助手 · 规则版中文解析（不联网）。
 * 入口：getAssistantParser(provider).parse(text, ctx)；同步核心：parseRules(text, ctx)。
 */
import { parseMealRules } from './meal-parser';
import { parseCheckin, parseExpense, parseSport, parseWater } from './life-parser';
import type { WorkMode } from './modes';
import type {
  DraftTodo, AssistantIntent, AssistantParser, AssistantProvider, ParseContext, Priority, QueryRange,
} from './types';

const DAY = 86_400_000;

/* ───────── 小工具 ───────── */

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
/** 周一 = 0 … 周日 = 6 */
function monIdx(d: Date): number {
  return (d.getDay() + 6) % 7;
}

const CN_NUM: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

/** 「三」「十二」「二十五」「15」→ 数字 */
export function cnToNum(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  if (!s || /[^零〇一二两三四五六七八九十]/.test(s)) return null;
  if (s === '十') return 10;
  const i = s.indexOf('十');
  if (i === -1) return s.split('').reduce((a, c) => a * 10 + CN_NUM[c], 0);
  const tens = i === 0 ? 1 : CN_NUM[s[i - 1]];
  const ones = i === s.length - 1 ? 0 : CN_NUM[s[i + 1]];
  return tens * 10 + ones;
}

const WD_CHAR: Record<string, number> = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6, 七: 6, '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, '6': 5, '7': 6 };

const NUM = '(?:\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})';

/* ───────── 日期 / 时间抽取 ───────── */

interface Extracted {
  date: Date | null;
  hour: number | null;
  minute: number;
  deadline: boolean;
  rest: string;
}

const DEADLINE_TAIL = '(?:之前|以前|前|截止|为止)?';

function extractDateTime(input: string, now: Date): Extracted {
  let text = input;
  // 用 as 声明，避免 TS 把闭包里的赋值「收窄」成 null
  let date = null as Date | null;
  let hour = null as number | null;
  let minute = 0 as number;
  let deadline = false as boolean;
  let period = null as string | null;
  const today = startOfDay(now);

  const take = (re: RegExp, fn: (m: RegExpMatchArray) => boolean | void) => {
    const m = text.match(re);
    if (!m || m.index == null) return false;
    if (fn(m) === false) return false;
    const tail = m[0].match(/(之前|以前|前|截止|为止)$/);
    if (tail) deadline = true;
    text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
    return true;
  };

  // 1) 相对日：今天/明天/后天/大后天/今晚/明早
  take(new RegExp(`(大后天|后天|明天|明日|明早|明晚|今天|今日|今早|今晚|今夜)${DEADLINE_TAIL}`), (m) => {
    const w = m[1];
    const off = w.startsWith('大后') ? 3 : w.startsWith('后') ? 2 : w.startsWith('明') ? 1 : 0;
    date = addDays(today, off);
    if (/早/.test(w)) period = '上午';
    if (/晚|夜/.test(w)) period = '晚上';
  });

  // 2) 下下周X / 下周X / 本周X / 周X
  if (!date) {
    take(new RegExp(`(下下|下|这|本)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天七1-7])${DEADLINE_TAIL}`), (m) => {
      const prefix = m[1] ?? '';
      const t = WD_CHAR[m[2]];
      let diff = t - monIdx(now);
      if (prefix === '下下') diff += 14;
      else if (prefix === '下') diff += 7;
      else if (!prefix && diff < 0) diff += 7;
      date = addDays(today, diff);
    });
  }
  // 2b) 单独的「下周 / 下个星期」→ 下周一
  if (!date) {
    take(new RegExp(`下(?:个)?(?:周|星期|礼拜)${DEADLINE_TAIL}`), () => {
      date = addDays(today, 7 - monIdx(now));
    });
  }
  // 2c) 这周内 / 本周 + 截止 → 本周日
  if (!date) {
    take(/(?:这周|本周|这个星期|这礼拜)(?:内|之内)?(之前|以前|前|截止)/, () => {
      date = addDays(today, 6 - monIdx(now));
    });
  }

  // 3) M月D日/号、M/D
  if (!date) {
    take(new RegExp(`(${NUM})月(${NUM})[日号]?${DEADLINE_TAIL}`), (m) => {
      const mo = cnToNum(m[1]);
      const d = cnToNum(m[2]);
      if (!mo || !d || mo > 12 || d > 31) return false;
      let cand = new Date(now.getFullYear(), mo - 1, d);
      if (cand.getTime() < today.getTime() - 30 * DAY) cand = new Date(now.getFullYear() + 1, mo - 1, d);
      date = cand;
    });
  }
  if (!date) {
    take(new RegExp(`(?<![\\d:：])(\\d{1,2})[/／](\\d{1,2})(?![\\d])${DEADLINE_TAIL}`), (m) => {
      const mo = Number(m[1]);
      const d = Number(m[2]);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
      let cand = new Date(now.getFullYear(), mo - 1, d);
      if (cand.getTime() < today.getTime() - 30 * DAY) cand = new Date(now.getFullYear() + 1, mo - 1, d);
      date = cand;
    });
  }
  // 3b) 单独「25号」→ 本月（已过则下月）
  if (!date) {
    take(new RegExp(`(?<![月\\d])(${NUM})号${DEADLINE_TAIL}`), (m) => {
      const d = cnToNum(m[1]);
      if (!d || d > 31) return false;
      let cand = new Date(now.getFullYear(), now.getMonth(), d);
      if (cand.getTime() < today.getTime()) cand = new Date(now.getFullYear(), now.getMonth() + 1, d);
      date = cand;
    });
  }
  // 3c) N天后 / 月底
  if (!date) {
    take(new RegExp(`(${NUM})天(?:后|之后|以后)`), (m) => {
      const n = cnToNum(m[1]);
      if (n == null) return false;
      date = addDays(today, n);
    });
  }
  if (!date) {
    take(new RegExp(`(?:这个?月|本月)?月底${DEADLINE_TAIL}`), () => {
      date = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    });
  }

  // 4) 时间：下午3点半 / 15:30 / 上午十点一刻
  take(
    new RegExp(`(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上)?\\s*(${NUM})\\s*(?:[:：](\\d{2})|点(?:钟)?\\s*(半|一刻|三刻|(${NUM})\\s*分?)?)${DEADLINE_TAIL}`),
    (m) => {
      const h = cnToNum(m[2]);
      if (h == null || h > 24) return false;
      let mi = 0;
      if (m[3]) mi = Number(m[3]);
      else if (m[4] === '半') mi = 30;
      else if (m[4] === '一刻') mi = 15;
      else if (m[4] === '三刻') mi = 45;
      else if (m[5]) mi = cnToNum(m[5]) ?? 0;
      if (mi > 59) return false;
      const p = m[1] ?? period;
      let hh = h;
      if (p && /下午|傍晚|晚上/.test(p) && hh < 12) hh += 12;
      else if (p === '中午' && hh <= 2) hh += 12;
      else if (!p && !m[3] && hh >= 1 && hh <= 6) hh += 12; // 「3点」默认下午
      hour = hh % 24;
      minute = mi;
      period = p ?? period;
    },
  );
  // 4b) 只有时段词：上午/下午/晚上
  if (hour == null) {
    take(/(上午|中午|下午|傍晚|晚上)(之前|以前|前)?/, (m) => {
      period = m[1];
    });
    if (period) hour = ({ 上午: 9, 中午: 12, 下午: 15, 傍晚: 18, 晚上: 20 } as Record<string, number>)[period] ?? null;
  }

  // 5) 独立截止词
  // 只吃「挨着日期」的截止词（「周五截止」「明天到期」「截止：…」）；「会员到期了要续费」这种是事情本身，留在标题里（2026-12-15）
  if (/(截止|截至|ddl|deadline|到期|due)/i.test(text)) {
    deadline = true;
    const W = '(截止日期|截止时间|截止|截至|到期)';
    text = text.replace(/\b(ddl|deadline|due)\b/gi, ' ').replace(new RegExp(`^\\s*${W}\\s*[:：]`), ' ');
    if (date || hour != null) text = text.replace(new RegExp(`(^|\\s)${W}|${W}(?=\\s|$)`, 'g'), ' ');
  }

  // 只说了时间没说日期 → 今天（若已过去则明天）
  if (!date && hour != null) {
    const cand = new Date(today);
    cand.setHours(hour, minute, 0, 0);
    date = cand.getTime() < now.getTime() - 60 * 60_000 ? addDays(today, 1) : today;
  }

  return { date, hour, minute, deadline, rest: text };
}

/* ───────── 归类 / 优先级 / 时长 ───────── */

const MODE_WORDS: Record<WorkMode, RegExp> = {
  research: /论文|投稿|审稿|修回|返修|基金|国自然|课题|文献|实验|数据|期刊|综述|申报|结题|中期|开题|科研|项目书|写作|稿/g,
  teaching: /上课|备课|课件|作业|批改|改卷|学生|毕设|答辩|教案|考试|出卷|试卷|课程|成绩|竞赛|大创|教学|讲课|课堂|助教|班会|实训/g,
  office: /公文|报表|开会|会议|院务|审批|报销|通知|盖章|签字|OA|材料|行政|督导|值班|文件|发文|汇报|统计表|台账|填表/g,
};

/** 话里有没有明显的科研/教学/坐班字眼；没有就 null */
function wordMode(text: string): WorkMode | null {
  let best: WorkMode | null = null;
  let bestScore = 0;
  (Object.keys(MODE_WORDS) as WorkMode[]).forEach((k) => {
    const n = (text.match(MODE_WORDS[k]) ?? []).length;
    if (n > bestScore) {
      best = k;
      bestScore = n;
    }
  });
  return best;
}

export function classifyMode(text: string, fallback: WorkMode): WorkMode {
  let best: WorkMode = fallback;
  let bestScore = 0;
  (Object.keys(MODE_WORDS) as WorkMode[]).forEach((k) => {
    const n = (text.match(MODE_WORDS[k]) ?? []).length;
    if (n > bestScore || (n === bestScore && n > 0 && k === fallback)) {
      best = k;
      bestScore = n;
    }
  });
  return best;
}

function extractPriority(text: string): { priority: Priority; rest: string } {
  if (/(紧急|很急|特别急|加急|重要|马上|尽快|优先|!!|！！)/.test(text)) {
    return { priority: '高', rest: text.replace(/(非常|特别|很)?(紧急|很急|特别急|加急|重要|马上|尽快|优先)|!!|！！/g, ' ') };
  }
  if (/(不急|不着急|有空|有时间再|低优先)/.test(text)) {
    return { priority: '低', rest: text.replace(/(不急|不着急|有空(的时候|时)?|有时间再|低优先)/g, ' ') };
  }
  return { priority: '中', rest: text };
}

function extractDuration(text: string): { minutes: number | null; rest: string } {
  const m = text.match(new RegExp(`(?:大概|大约|约|预计|花)?(半|${NUM}(?:个半)?)\\s*(?:个)?(小时|钟头|分钟)`));
  if (!m || m.index == null) return { minutes: null, rest: text };
  let minutes: number | null = null;
  const unit = m[2];
  if (m[1] === '半') minutes = unit === '分钟' ? null : 30;
  else {
    const half = m[1].endsWith('个半');
    const n = cnToNum(m[1].replace('个半', ''));
    if (n != null) minutes = unit === '分钟' ? n : n * 60 + (half ? 30 : 0);
  }
  return { minutes, rest: text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length) };
}

function cleanTitle(s: string): string {
  let t = s.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    t = t
      .replace(/^[，,。.、;；:：!！?？\s]+/, '')
      .replace(/^(请|麻烦)?(帮我|给我|替我)?(提醒我|提醒|记得|别忘了|不要忘了|记个待办|加个待办|待办|添加|新建|记录)?/, '')
      .replace(/^(我)?(要|得|需要|必须|应该|该)/, '')
      .replace(/^(之前|以前|前|的时候|左右|的)/, '')
      .replace(/^[，,。.、;；:：\s]+/, '')
      .trim();
  }
  t = t.replace(/[，,。.、;；:：!！?？~～\s]+$/, '').replace(/(之前|以前)$/, '').trim();
  t = t.replace(/\s+/g, '');
  return t;
}

/* ───────── 意图识别 ───────── */

const IDEA_HEAD = /^(?:记个?灵感|灵感|想法|记一下|记下|idea)\s*[:：，,\s-]*/i;
const DONE_TAIL = /^(?:把)?(.+?)(?:已经|都|也)?(?:做完了|写完了|改完了|批完了|交完了|弄完了|搞完了|看完了|开完了|做好了|写好了|交了|发了|搞定了|完成了|完成啦|结束了|done)[了啦！!。.\s~]*$/i;
const DONE_HEAD = /^(?:完成|搞定|勾掉|划掉|打勾|勾选)[:：\s]*(.+)$/;
const PLAN = /(帮我|给我|替我)?(安排|规划|排一下|排排|排个)(一下)?(今天|今日|今天的|今日的)(时间|日程|计划|行程|待办)?|今天(怎么|如何)安排|(安排|规划)(一下)?今天/;

function queryIntent(t: string): { range: QueryRange; deadlinesOnly: boolean } | null {
  const s = t.replace(/[？?。！!\s，,、]/g, '').replace(/^(嗯+|呃+|那个|就是|喂|乐乐|你)+/, '');
  const rangeOf = (w: string | undefined): QueryRange =>
    !w ? 'today' : /明/.test(w) ? 'tomorrow' : /周|星期|礼拜|最近/.test(w) ? 'week' : 'today';
  const dl = /截止|ddl|到期|deadline/i.test(s);
  let m = s.match(/^(?:我)?(今天|今日|明天|这周|本周|这星期|这礼拜|这个星期|最近)(?:我)?(?:还)?(?:都)?(?:有|要做|该做|要干|要)(?:什么|啥|哪些)(?:事|事情|安排|待办|任务|截止|ddl)?(?:呢|吗)?$/i);
  if (m) return { range: rangeOf(m[1]), deadlinesOnly: dl };
  m = s.match(/^(今天|今日|明天|这周|本周|这星期|这礼拜|这个星期|最近)(?:的)?(?:有什么|有哪些|有啥)?(?:安排|待办|任务|截止|ddl|到期)(?:的)?(?:事|事情|任务)?(?:有哪些|有什么|是什么|呢|吗)?$/i);
  if (m) return { range: rangeOf(m[1]), deadlinesOnly: dl };
  m = s.match(/^(?:看看|看一下|列出|列一下|查查|查一下|帮我看看)(今天|今日|明天|这周|本周|最近)?(?:的)?(?:待办|安排|任务|截止|ddl)?(?:吧|呢)?$/i);
  if (m) return { range: rangeOf(m[1]), deadlinesOnly: dl };
  if (/^(?:还有)?(?:什么|哪些|啥)(?:事)?(?:没做|没完成|要做|待办)/.test(s)) return { range: 'today', deadlinesOnly: false };
  // 口语里的提问：「帮我看一下这个月还有哪些该做没做的」「上个月有没有落下的」
  const ask = /(哪些|什么|啥|有没有|多少|吗$|呢$|看一下|看看|帮我看|帮我查|查一下|查查|列一下|列出)/.test(s);
  const about = /(事|任务|待办|计划|安排|没做|没完成|没干|落下|拖着|该做|要做|截止|ddl|到期)/i.test(s);
  if (ask && about) {
    const range: QueryRange = /(上个?月|上周|没做|没完成|没干|落下|拖着|过期|逾期|超时|欠着)/.test(s)
      ? 'overdue'
      : /(这个?月|本月|这月)/.test(s)
        ? 'month'
        : /(这周|本周|这星期|这礼拜|最近|下周)/.test(s)
          ? 'week'
          : /明天/.test(s)
            ? 'tomorrow'
            : 'today';
    return { range, deadlinesOnly: dl };
  }
  return null;
}

/**
 * 明写「待办：/todo/提醒我/要做」开头的一律记待办（2026-12-09）：优先于记账、打卡、完成、番茄等，
 * 免得「待办：测试3D打印账号和实验步骤说明」被「步」认成步数打卡。
 * 「要做什么」「待办有哪些」这种是在问，不算。
 */
const TODO_HEAD = /^(?:(?:请|麻烦)?(?:帮我|给我|替我)?(?:记个待办|加个待办|添加待办|新建待办|记一个待办|加一个待办|待办事项|待办|to-?do(?![a-z])|提醒我|提醒一下我|要做))\s*[:：，,、\s-]*/i;
export function todoHead(text: string): string | null {
  const t = text.trim();
  const m = t.match(TODO_HEAD);
  if (!m) return null;
  const rest = t.slice(m[0].length).trim();
  if (!rest || /^(?:什么|啥|哪些|有哪些|有什么|有啥|列表|清单)(?:呢|吗)?[？?]?$/.test(rest)) return null;
  return rest;
}

export function parseRules(input: string, ctx: ParseContext): AssistantIntent {
  const raw = input.trim();
  if (!raw) return { kind: 'unknown', text: raw };

  if (/^(帮助|help|你能做什么|你会什么|怎么用|使用说明|\?|？)$/i.test(raw)) return { kind: 'help' };

  const head = todoHead(raw);
  if (head) return todoIntent(raw, head, ctx);

  // 记账（2026-12-06）：有金额的账最先认，免得被番茄 / 灵感「记一下」/「XX交了」抢走；
  // 明写 灵感/想法/#灵感 的仍归灵感。没金额的空账卡放到后面（番茄、计划、完成之后）
  const tnow = +ctx.now;
  const exp = parseExpense(raw, tnow);
  const ideaTag = /^(?:记个?灵感|灵感|想法|idea)|#(灵感|想法|idea)/i.test(raw);
  if (exp && exp.amount > 0 && !ideaTag) return { kind: 'expense', expense: exp };
  if (exp && /^(?:帮我|给我)?(?:记账|记帐|记一笔|记个账|记笔账)/.test(raw)) return { kind: 'expense', expense: exp };

  // 桌宠新增：番茄钟。「开始番茄钟」「专注25分钟 写论文」「停止番茄」
  const pomoStop = /^(停止|结束|取消|暂停|停)(一下)?(番茄钟?|专注|计时)$/;
  if (pomoStop.test(raw.replace(/[。！!\s]/g, ''))) return { kind: 'pomo', action: 'stop', minutes: null, task: '' };
  const pm = raw.match(new RegExp(`^(?:开始|开个|开一个|来个|来一个|启动)?(?:一个|一轮)?(?:番茄钟?|专注)(?:一下)?\\s*(?:(${NUM})\\s*分钟)?\\s*[，,:：\\s]*(.*)$`));
  if (pm && /番茄|专注/.test(raw) && raw.length <= 40) {
    return { kind: 'pomo', action: 'start', minutes: pm[1] ? cnToNum(pm[1]) : null, task: (pm[2] || '').replace(/^(做|写|搞)?/, '').trim() };
  }

  // 灵感：「灵感/想法/记一下」开头，或带 #灵感
  if (IDEA_HEAD.test(raw) || /#(灵感|想法|idea)/i.test(raw)) {
    const content = raw.replace(IDEA_HEAD, '').replace(/#(灵感|想法|idea)/gi, '').replace(/\s+/g, ' ').trim().replace(/^[，,:：\s]+/, '');
    if (!content) return { kind: 'unknown', text: raw };
    const tags = [/想法/.test(raw) ? '想法' : '灵感'];
    (raw.match(/#([^\s#，,。]+)/g) ?? []).forEach((t) => {
      const tag = t.slice(1);
      if (!/^(灵感|想法|idea)$/i.test(tag) && !tags.includes(tag)) tags.push(tag);
    });
    return {
      kind: 'idea',
      idea: { content: content.replace(/#[^\s#，,。]+/g, '').trim() || content, mode: classifyMode(content, ctx.mode), tags, raw },
    };
  }

  if (PLAN.test(raw)) return { kind: 'plan_today' };

  const dm = raw.match(DONE_HEAD) ?? raw.match(DONE_TAIL);
  if (dm) {
    const keyword = dm[1].replace(/^(我|已经|把)+/, '').replace(/(了|啦)$/, '').replace(/[，,。！!\s]+$/, '').trim();
    if (keyword) return { kind: 'done', keyword };
  }

  // 三餐：「今天吃了什么」「今日三餐」→ 看今天的三餐；「午饭吃了番茄炒蛋和米饭」→ 记一餐
  if (/^(今天|今日)?(我)?(都)?(吃了什么|吃了啥|三餐|的三餐|吃了哪些)(呢|吗)?[？?]?$|^(看看|看一下)?(今天|今日)的?三餐/.test(raw.replace(/\s/g, ''))) return { kind: 'meals_today' };
  // 记账（没金额的空卡）/ 喝水 / 运动 / 打卡（先于三餐）
  if (exp && !ideaTag) return { kind: 'expense', expense: exp };
  const wt = parseWater(raw, tnow);
  if (wt) return { kind: 'habit', habit: wt };
  const sp = parseSport(raw, tnow);
  if (sp) return { kind: 'habit', habit: sp };
  const ck = parseCheckin(raw, tnow);
  if (ck) return { kind: 'habit', habit: ck };
  const meal = parseMealRules(raw, ctx.now);
  if (meal) return { kind: 'meal', meal };
  const q = queryIntent(raw);
  if (q) return { kind: 'query', ...q };

  // 其余 → 待办
  return todoIntent(raw, raw, ctx);
}

/** body = 去掉「待办：」前缀后的正文（没前缀就是原句）；分类、模式仍按原句看 */
function todoIntent(raw: string, body: string, ctx: ParseContext): AssistantIntent {
  const pr = extractPriority(body);
  const du = extractDuration(pr.rest);
  const ex = extractDateTime(du.rest, ctx.now);
  const title = cleanTitle(ex.rest);
  if (!title) return { kind: 'unknown', text: raw };

  let due: number | null = null;
  const hasTime = ex.hour != null;
  if (ex.date) {
    const d = new Date(ex.date);
    if (hasTime) d.setHours(ex.hour as number, ex.minute, 0, 0);
    else d.setHours(23, 59, 0, 0);
    due = d.getTime();
  }
  const todo: DraftTodo = {
    title,
    mode: classifyMode(raw, ctx.mode),
    cat: guessCat(raw, wordMode(raw), ctx.defaultCat),
    due,
    hasTime,
    isDeadline: ex.deadline,
    priority: pr.priority,
    estMinutes: du.minutes,
    raw,
  };
  return { kind: 'todo', todo };
}

/* ───────── 解析器（预留 LLM） ───────── */

export const rulesParser: AssistantParser = {
  provider: 'rules',
  parse: async (text, ctx) => parseRules(text, ctx),
};

/**
 * 以后接大模型：实现一个同样返回 AssistantIntent 的 parser（例如调用后端 /api/assistant/parse），
 * 把 config/workbench-tables.ts 里的 ASSISTANT_PROVIDER 改成 'llm'。失败时回退到规则版。
 */
export const llmParser: AssistantParser = {
  provider: 'llm',
  parse: async (text, ctx) => parseRules(text, ctx),
};

export function getAssistantParser(provider: AssistantProvider = 'rules'): AssistantParser {
  return provider === 'llm' ? llmParser : rulesParser;
}
