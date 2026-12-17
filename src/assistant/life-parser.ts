/**
 * 随手记账、喝水打卡、运动打卡（她 2026-11-29）。
 * 对齐她工作台的两张表（个人成长仪表盘 Base）：
 *  - 消费记录：日期 金额 商品 商家 分类 支付方式 账户类型 来源 必要性 备注 source
 *  - 习惯打卡：一天一个习惯一行，喝水/运动这类「累计」型同一行往上加（累计值、完成次数、子项明细 JSON 记饮品种类）；
 *    是否完成 = 累计值 ≥ 习惯配置表 里的目标值
 */
/** currency：不是人民币时的币种代码（MYR/USD…），金额就是原币金额、不换算；note：写进飞书「备注」的补充 */
export interface DraftExpense { amount: number; goods: string; merchant: string; category: string; pay: string; date: number; raw: string; currency?: string; note?: string }
export interface DraftHabit { name: string; amount: number; unit: string; sub: string; date: number; raw: string; note: string }

export const EXPENSE_CATS = ['餐饮', '交通', '住房', '日用', '学习', '娱乐', '医疗', '服饰', '社交', '人情', '数码', '理财', '其他'];
const CAT_WORDS: [string, RegExp][] = [
  ['餐饮', /饭|餐|外卖|奶茶|咖啡|面包|水果|零食|饮料|早点|夜宵|火锅|烧烤|食堂|买菜|菜/],
  ['交通', /打车|滴滴|地铁|公交|高铁|火车|机票|飞机|加油|停车|过路|出租|单车|grab/i],
  ['住房', /房租|水电|物业|燃气|宽带|电费|水费/],
  ['日用', /超市|日用|纸巾|洗衣|牙膏|洗发|生活用品|淘宝|京东|拼多多/],
  ['学习', /书|课|教材|打印|文献|会议注册|版面费|知网|培训/],
  ['娱乐', /电影|游戏|充值|会员|演唱会|门票|ktv|剧本杀|抽卡/i],
  ['医疗', /药|医院|挂号|体检|看病|牙/],
  ['服饰', /衣服|鞋|裤|裙|帽|包包|外套/],
  ['社交', /聚餐|请客|请.*吃/],
  ['人情', /红包|份子|礼物|送礼/],
  ['数码', /手机|电脑|耳机|键盘|鼠标|硬盘|数据线|充电/],
];
const PAY: [string, RegExp][] = [['微信', /微信/], ['支付宝', /支付宝/], ['花呗', /花呗/], ['信用卡', /信用卡/], ['现金', /现金/], ['银行卡', /银行卡|储蓄卡/]];
const CN: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 };
const toNum = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : CN[s] ?? (s.length === 2 && s[0] === '十' ? 10 + (CN[s[1]] || 0) : NaN));

/* ───────── 记账（2026-12-06 重写：意图词 + 任意数字，中文数字、外币都认） ───────── */

/** 币种：代码 → 中文名。人民币不写币种 */
export const CURRENCY_CN: Record<string, string> = { CNY: '人民币', MYR: '马币', USD: '美元', SGD: '新币', HKD: '港币', PHP: '菲律宾比索', EUR: '欧元', GBP: '英镑', JPY: '日元', THB: '泰铢', KRW: '韩元', TWD: '新台币' };
// 金额后面的币种词（长的放前面，「日元」要先于「元」）
const CUR_AFTER: [string, RegExp][] = [
  ['MYR', /^\s*(?:马币|马来西亚币|令吉|林吉特|ringgit|myr|rm)(?![a-z])/i],
  ['USD', /^\s*(?:美元|美金|刀|usd)(?![a-z])/i],
  ['SGD', /^\s*(?:新币|新加坡元|新元|sgd)(?![a-z])/i],
  ['HKD', /^\s*(?:港币|港元|hkd)(?![a-z])/i],
  ['TWD', /^\s*(?:新台币|台币|twd)(?![a-z])/i],
  ['PHP', /^\s*(?:菲律宾比索|比索|peso|php)(?![a-z])/i],
  ['EUR', /^\s*(?:欧元|eur)(?![a-z])/i],
  ['GBP', /^\s*(?:英镑|gbp)(?![a-z])/i],
  ['JPY', /^\s*(?:日元|日币|円|jpy)(?![a-z])/i],
  ['THB', /^\s*(?:泰铢|thb)(?![a-z])/i],
  ['KRW', /^\s*(?:韩元|韩币|krw)(?![a-z])/i],
  ['CNY', /^\s*(?:块钱|块|元钱|元|人民币|rmb|cny)(?![a-z])/i],
];
// 金额前面的币种符号
const CUR_BEFORE: [string, RegExp][] = [
  ['SGD', /(?:s\$|sgd)\s*$/i],
  ['HKD', /(?:hk\$|hkd)\s*$/i],
  ['MYR', /(?:^|[^a-z])(?:rm|myr)\s*$/i],
  ['USD', /(?:us\$|usd|\$)\s*$/i],
  ['PHP', /(?:₱|php)\s*$/i],
  ['EUR', /(?:€|eur)\s*$/i],
  ['GBP', /(?:£|gbp)\s*$/i],
  ['THB', /(?:฿|thb)\s*$/i],
  ['KRW', /(?:₩|krw)\s*$/i],
  ['CNY', /(?:¥|￥|rmb|cny)\s*$/i],
];
/** 数字后面跟这些就不是钱（3本书、30分钟、3点、12月） */
const NOT_MONEY_AFTER = /^\s*(?:个|本|次|份|页|章|节|点(?![零〇一二两三四五六七八九\d])|点钟|时|小时|钟头|分钟|分|秒|号|日|月|年|天|周|星期|礼拜|岁|杯|瓶|碗|盘|口|斤|两(?!块)|公斤|千克|kg|克|g(?![a-z])|ml|毫升|升|l(?![a-z])|公里|km|米|m(?![a-z])|步|圈|人|位|张|篇|件|条|双|台|部|楼|层|室|栋|单元|折|%|％|倍|遍|级|届|期|班|组|题|集|首|句|字|袋|包|盒|箱|支|根|片|颗|只|把|套|节课|门|科|座|间|家|种|样|趟|轮|局|关|w(?![a-z])|k(?![a-z])|[:：/\-]\d)/i;
const NOT_MONEY_BEFORE = /(?:第|周|星期|礼拜|[\/\-:：]|[a-z])\s*$/i;

const CN_D: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_U: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
/** 「三十五」「一百二」(=120)「一千五」(=1500)「两万三」「三点五」→ 数字；不是金额样子的返回 NaN */
export function cnMoney(s: string): number {
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const [ip, dp] = s.split('点');
  if (!ip || /^[百千万]/.test(ip)) return NaN;
  let total = 0, sec = 0, digit = -1, lastUnit = 0;
  for (const ch of ip) {
    if (ch in CN_D) { digit = CN_D[ch]; continue; }
    const u = CN_U[ch];
    if (!u) return NaN;
    if (u === 10000) { total += (sec + Math.max(digit, 0)) * 10000; sec = 0; digit = -1; lastUnit = 10000; continue; }
    sec += (digit < 0 ? 1 : digit) * u;
    digit = -1; lastUnit = u;
  }
  // 「一百二」= 120：末尾单个数字落在上一个单位的下一位
  if (digit >= 0) sec += lastUnit >= 100 && !/零/.test(ip.slice(-2, -1)) ? digit * (lastUnit / 10) : digit;
  let n = total + sec;
  if (dp) {
    const f = dp.split('').map((c) => CN_D[c]);
    if (f.some((x) => x == null)) return NaN;
    n += Number('0.' + f.join(''));
  }
  return n;
}

interface MoneyHit { amount: number; currency: string; strong: boolean; index: number; text: string }
const NUM_TOKEN = /\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?/g;

/** 句子里所有像钱的数字：strong = 带了币种（35元、RM12、¥20），否则是光数字 */
export function moneyHits(s: string): MoneyHit[] {
  const out: MoneyHit[] = [];
  for (const m of s.matchAll(NUM_TOKEN)) {
    const tok = m[0];
    const i = m.index ?? 0;
    const before = s.slice(Math.max(0, i - 4), i);
    let after = s.slice(i + tok.length);
    const isCn = !/^\d/.test(tok);
    let amount = cnMoney(tok);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    let currency = '';
    let text = tok;
    for (const [code, re] of CUR_BEFORE) if (re.test(before)) { currency = code; break; }
    if (!currency) {
      for (const [code, re] of CUR_AFTER) {
        const cm = after.match(re);
        if (cm) {
          currency = code; text += cm[0]; after = after.slice(cm[0].length);
          // 「一块五」「三块五毛」= 1.5 / 3.5
          const tail = after.match(/^([一二两三四五六七八九\d])(?:毛|角)?(?![\d零〇一二两三四五六七八九十百千万])/);
          if (code === 'CNY' && /块|元/.test(cm[0]) && tail) { amount += cnMoney(tail[1]) / 10; text += tail[0]; }
          break;
        }
      }
    }
    if (!currency) {
      if (NOT_MONEY_AFTER.test(after) || NOT_MONEY_BEFORE.test(before)) continue;
      // 中文数字太容易撞词（一下、一起），光秃秃的只认带十百千万的
      if (isCn && !/[十百千万]/.test(tok)) continue;
      // 明显的年份/电话不要
      if (!isCn && (tok.length >= 7 || /^(19|20)\d\d$/.test(tok) && /年/.test(after.slice(0, 1)))) continue;
    }
    out.push({ amount, currency: currency || 'CNY', strong: !!currency, index: i, text });
  }
  return out;
}

const EXP_HEAD = /^(?:帮我|给我)?(?:记账|记帐|记一笔账?|记个账|记笔账|记一下账|记下账|记一个账|入账|支出)[:：，,\s]*/;
const EXP_STRONG = /记账|记帐|记一笔|记个账|记笔账|花了|花掉|花费|消费|支出|付了|付款|支付了?|充了|充值了|缴了|缴费|报销了?|转账|打车|请客|破费|共计|一共|总共|合计|实付|应付/;
// 没数字时只认这些「钱已经花出去」的说法，出空卡
const EXP_PAST = /花了|花掉|付了|付款了|消费了|支出|充了|缴了|报销了|破费|转账了/;
const EXP_WEAK = /花|买|付|充|交|缴|吃|喝|点了|订了|租/;
// 光数字 + 这些花钱的东西（午饭35、房租2000、话费50）也算账
const EXP_NOUN = /饭|餐|外卖|奶茶|咖啡|水果|零食|饮料|早点|夜宵|火锅|烧烤|食堂|买菜|菜钱|房租|水电|物业|话费|网费|车费|油费|路费|门票|机票|车票|船票|会员|红包|份子|快递|运费|学费|书费|药费|挂号|超市|淘宝|京东|拼多多|美团|饿了么|滴滴|grab|停车|加油|地铁|公交|高铁|火车|出租|的士|[\u4e00-\u9fa5]费/i;
// 「花了两个小时」「花时间」不是钱
const TIME_SPEND = /花(?:了|掉)?(?:[\d一二两三四五六七八九十半几好多]+)?(?:个)?(?:多)?(?:小时|分钟|钟头|天|周|星期|月|年|时间|功夫|工夫|精力|心思|心血|力气)/;
// 还没发生的：明天/提醒/记得…（且没有「了」）→ 是待办不是账
const FUTURE = /明天|明早|明晚|后天|下周|下个|下礼拜|下星期|周[一二三四五六日天]|星期[一二三四五六日天]|月底|月初|待会|等会|一会儿?|晚点|回头|提醒|记得|别忘|不要忘|要去|去买|得去|需要|打算|准备|计划|要交|要付|要买|该交|该付/;

export interface ExpenseOpts { /** 待办卡上点「其实是一笔账」：不看意图词，有数字就拿 */ loose?: boolean }

export function parseExpense(raw: string, now: number, opts: ExpenseOpts = {}): DraftExpense | null {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const head = EXP_HEAD.test(s);
  const timeSpend = TIME_SPEND.test(s);
  const strong = EXP_STRONG.test(s.replace(TIME_SPEND, ''));
  const weak = !timeSpend && EXP_WEAK.test(s);
  const noun = EXP_NOUN.test(s);
  const future = FUTURE.test(s) && !/了/.test(s);
  const hits = moneyHits(s);
  const hit = hits.find((h) => h.strong) || (hits.length ? hits[hits.length - 1] : undefined);
  let ok = false;
  if (opts.loose || head) ok = true;
  else if (future) ok = false;
  else if (hit?.strong) ok = true; // 35元 / RM12 / ¥20 / 三十五块
  else if (hit && (strong || weak || noun)) ok = true; // 打车花了二十、午饭35、买了3本书花了90
  else if (!hit && EXP_PAST.test(s) && !timeSpend) ok = true; // 「花了钱」「付了款」：没数字，出空卡让她填
  if (!ok) return null;
  const amount = hit ? Math.round(hit.amount * 100) / 100 : 0;
  const currency = hit && hit.currency !== 'CNY' ? hit.currency : undefined;
  const pay = PAY.find(([, re]) => re.test(s))?.[0] || '';
  let goods = s;
  if (hit) goods = goods.slice(0, hit.index) + ' ' + goods.slice(hit.index + hit.text.length);
  goods = goods
    .replace(/(?:¥|￥|us\$|s\$|hk\$|\$|€|£|₱|฿|₩|(?<![a-z])rm(?![a-z])|(?<![a-z])myr(?![a-z]))\s*(?=\s|$)/gi, ' ')
    .replace(/(用|通过)?(微信|支付宝|花呗|信用卡|现金|银行卡)(付|支付)?(了)?/g, '')
    .replace(EXP_HEAD, '').replace(/^(?:记一下|记下|记录)[:：，,\s]*/, '')
    .replace(/^(今天|刚刚|刚才|刚)[:：，,\s]*/g, '')
    .replace(/(一共|总共|共计|合计|实付|花了|花掉|花费|买了|付了|充了|交了|缴了|消费了?|支出|报销了?|花|付)/g, ' ')
    .replace(/[，,。:：!！]+/g, ' ').replace(/\s+/g, ' ').trim();
  let merchant = '';
  const mm = goods.match(/(?:在|去)(\S{2,12}?)(?:买|吃|喝|消费|\s|$)/);
  if (mm) { merchant = mm[1]; goods = goods.replace(mm[0], ' ').replace(/\s+/g, ' ').trim(); }
  goods = goods.replace(/^(了|的)+|(了|的|钱|款)+$/g, '').trim();
  const category = CAT_WORDS.find(([, re]) => re.test(s))?.[0] || '其他';
  const note = currency && hit ? `币种：${CURRENCY_CN[currency] || currency}（原币 ${amount}，未换算成人民币）` : '';
  return { amount, goods: goods || (category === '其他' ? '' : category), merchant, category, pay, date: now, raw, ...(currency ? { currency, note } : {}) };
}

/** 规则判不了、但像在说钱的句子（有像钱的数字，或说到钱/价/账）→ 值得问一下大模型 */
export function maybeExpense(raw: string): boolean {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s || TIME_SPEND.test(s) && !moneyHits(s).some((h) => h.strong)) return false;
  return moneyHits(s).length > 0 || /钱|价|账|贵|便宜|优惠|折扣|退款|收费|费用|租金|金额/.test(s);
}

/** 喝水：一杯默认 200ml；奶茶 / 咖啡 / 茶 / 饮料都算进喝水，按种类记在子项明细 */
export function parseWater(raw: string, now: number): DraftHabit | null {
  const s = raw.replace(/\s+/g, '');
  if (!/喝|饮/.test(s) || !/水|咖啡|奶茶|茶|牛奶|饮料|豆浆|果汁|汤/.test(s)) return null;
  if (/喝了?什么|喝了?多少|喝了吗/.test(s)) return null;
  // 种类和工作台喝水卡一致：白水 / 咖啡 / 奶茶 / 茶 / 饮料 / 其他
  const sub = /咖啡/.test(s) ? '咖啡' : /奶茶/.test(s) ? '奶茶' : /果汁|饮料/.test(s) ? '饮料' : /茶/.test(s) ? '茶' : /牛奶|豆浆|汤/.test(s) ? '其他' : '白水';
  let ml = 200;
  const a = s.match(/(\d+)(?:ml|毫升|mL|ML)/);
  const b = s.match(/(\d+(?:\.\d+)?|[一两二三四五六七八九十半]+)(?:杯|瓶|碗|口)/);
  if (a) ml = Number(a[1]);
  else if (b) { const n = toNum(b[1]); const per = /瓶/.test(b[0]) ? 500 : /口/.test(b[0]) ? 30 : 200; if (n > 0) ml = Math.round(n * per); }
  return { name: '喝水', amount: ml, unit: 'ml', sub, date: now, raw, note: '' };
}

/**
 * 步数：数字紧挨「步」、像在说走路（2026-12-09）。「步骤」「一步」「下一步」「第3步」「进步」「3步走」都不算；
 * 阿拉伯数字至少 100 步、中文数字要带百/千/万（八千步、一万步），或者前面明说走了 / 步数。
 */
const STEP_RE = /(?<![第下上每进让])(\d+(?:\.\d+)?(?:万|w|k)?|[零〇一二两三四五六七八九十百千万]+)步(?![骤伐调子入行道走棋法])/i;
const CN_BIG: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnBig(t: string): number {
  let total = 0, sec = 0, n = 0;
  for (const c of t) {
    if (c in CN_BIG) n = CN_BIG[c];
    else if (c === '十') { sec += (n || 1) * 10; n = 0; }
    else if (c === '百') { sec += n * 100; n = 0; }
    else if (c === '千') { sec += n * 1000; n = 0; }
    else if (c === '万') { total += (sec + n) * 10000; sec = 0; n = 0; }
  }
  // 口语省略：「一万二」= 12000、「八千五」= 8500、「三百五」= 350
  const prev = t.length >= 2 ? t[t.length - 2] : '';
  if (n && /[零〇一二两三四五六七八九]$/.test(t)) n *= prev === '万' ? 1000 : prev === '千' ? 100 : prev === '百' ? 10 : 1;
  return total + sec + n;
}
export function stepCount(s: string): number | null {
  const m = s.match(STEP_RE);
  const said = /走了|步数|计步|走路|散步|快走/.test(s);
  if (m) {
    const t = m[1];
    let n: number;
    if (/^\d/.test(t)) n = Number(t.replace(/[万wk]$/i, '')) * (/[万w]$/i.test(t) ? 10000 : /k$/i.test(t) ? 1000 : 1);
    else n = cnBig(t);
    if (Number.isFinite(n) && n > 0 && (n >= 100 || said)) return Math.round(n);
  }
  // 「步数 8000」「今天步数一万二」
  const m2 = s.match(/步数(?:是|有|达到|到了)?[:：]?(\d+(?:\.\d+)?(?:万|w|k)?|[零〇一二两三四五六七八九十百千万]+)/i);
  if (m2) {
    const t = m2[1];
    const n = /^\d/.test(t) ? Number(t.replace(/[万wk]$/i, '')) * (/[万w]$/i.test(t) ? 10000 : /k$/i.test(t) ? 1000 : 1) : cnBig(t);
    if (n > 0) return Math.round(n);
  }
  return null;
}

// 后面跟「会/员/房/机/场/鞋/服…」的是名词（运动会、健身房、跑步机），不算在运动
const SPORT_KIND = /(?:跑步|慢跑|夜跑|健身|力量|撸铁|有氧|瑜伽|游泳|散步|快走|骑行|跳绳|拉伸|普拉提|羽毛球|乒乓|篮球|网球|徒步|爬山|运动|锻炼|走路)(?![会员房机场鞋服装馆卡课品垫裤衣包])/;
const NUM_UNIT = /(?:\d+(?:\.\d+)?|[一两二三四五六七八九十半]+)(?:个)?(?:分钟|min|小时|h(?![a-z])|公里|km|圈)/i;

/**
 * 运动：跑步 30 分钟 / 健身一小时 / 走了 8000 步 / 今天跑了5公里。
 * 2026-12-09 收紧：单个「步」字不再算运动（「步骤」被认成步数打卡）；「跑一下流程」「跑通」「打印」不算；
 * 认出运动词后还要有时长/距离、明说打卡，或者运动词后面紧跟「了/完/啦/回来」（「跑步机坏了」「健身房到期了」不算）。
 */
export function parseSport(raw: string, now: number, habitNames: string[] = []): DraftHabit | null {
  const s = raw.replace(/\s+/g, '');
  const steps = stepCount(s);
  let k = s.match(SPORT_KIND)?.[0] || '';
  // 「跑了5公里」「跑了半小时」：「跑」后面直接跟量
  if (!k && /跑了?(?:\d|[一两二三四五六七八九十半])+(?:\.\d+)?(?:个)?(?:公里|km|圈|分钟|小时)/i.test(s)) k = '跑步';
  if (!k && steps) k = '走路';
  if (!k) return null;
  const done = new RegExp(`${k}(?:了|完|啦|回来|结束|打卡)`).test(s) || /打卡/.test(s);
  if (!steps && !NUM_UNIT.test(s) && !done) return null;
  let amount = 0, unit = '分钟';
  const min = s.match(/(\d+(?:\.\d+)?|[一两二三四五六七八九十半]+)(?:分钟|min)/);
  const hr = s.match(/(\d+(?:\.\d+)?|[一两二三四五六七八九十半]+)(?:个)?(?:小时|h)/);
  const km = s.match(/(\d+(?:\.\d+)?)(?:公里|km)/);
  if (min) amount = toNum(min[1]);
  else if (hr) amount = Math.round(toNum(hr[1]) * 60);
  else if (km) { amount = Number(km[1]); unit = '公里'; }
  else if (steps) { amount = steps; unit = '步'; }
  else amount = 1, unit = '次';
  // 对上她配置里的习惯名（有氧 / 力量 / 运动 / 散步…），对不上就叫「运动」
  const group = /跑|有氧|游泳|骑行|跳绳|快走|羽毛球|乒乓|篮球|网球|徒步|爬山/.test(k) ? '有氧' : /健身|力量|撸铁/.test(k) ? '力量' : /散步|走路/.test(k) ? '散步' : /瑜伽|拉伸|普拉提/.test(k) ? '拉伸' : '运动';
  const name = habitNames.find((n) => n.includes(k)) || habitNames.find((n) => n.includes(group)) || habitNames.find((n) => /运动/.test(n)) || '运动';
  return { name, amount: Number.isFinite(amount) ? amount : 1, unit, sub: k, date: now, raw, note: k };
}

/** 「打卡 读书」「早起打卡」：没有数量的简单打卡 */
export function parseCheckin(raw: string, now: number, habitNames: string[] = []): DraftHabit | null {
  const s = raw.replace(/\s+/g, '');
  const m = s.match(/^(?:打卡|签到)[:：]?(.{1,10})$|^(.{1,10}?)(?:打卡|签到)(?:了|啦)?$/);
  if (!m) return null;
  const n = (m[1] || m[2] || '').trim();
  if (!n) return null;
  const name = habitNames.find((h) => h === n) || habitNames.find((h) => h.includes(n) || n.includes(h)) || n;
  return { name, amount: 1, unit: '次', sub: '', date: now, raw, note: '' };
}
