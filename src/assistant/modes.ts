/** 与工作台一致的三种工作模式（client/src/config/workbench-tables.ts） */
export type WorkMode = 'research' | 'teaching' | 'office';
/** 飞书「计划」「时间片」表的分类（跟她的成长仪表盘一致） */
export const PLAN_CATS = ['工作', '科研', '成长', '运动', '休息', '社交', '娱乐', '日常', '机动'] as const;
const CAT_WORDS: [string, RegExp][] = [
  ['运动', /跑步|健身|运动|瑜伽|游泳|散步|锻炼|拉伸|羽毛球|骑行|徒步|健身房|打球/],
  ['休息', /午睡|睡觉|休息|小憩|躺|补觉|放松/],
  ['社交', /聚餐|吃饭|约饭|朋友|聚会|见面|拜访|生日|家人|视频通话/],
  ['娱乐', /游戏|星铁|追剧|看剧|电影|综艺|动漫|音乐会|演出|逛街|抽卡/],
  ['成长', /学习|读书|看书|课程|练习|英语|雅思|网课|复盘|阅读|写日记|冥想/],
  ['日常', /买菜|做饭|打扫|洗衣|快递|缴费|取件|收拾|整理房间|洗澡|理发|超市/],
];
/** 一句话猜计划分类；工作类按归类：科研→科研，教学/坐班→工作 */
/** 九类分类：先看关键词；话里明显是科研/教学/坐班就归科研/工作；都看不出来就用她设的默认分类（默认「日常」） */
export function guessCat(text: string, mode: WorkMode | null, fallback = '日常'): string {
  const hit = CAT_WORDS.find(([, re]) => re.test(text));
  if (hit && !(mode === 'research' && /论文|文献|课题|基金|稿/.test(text))) return hit[0];
  if (mode === 'research') return '科研';
  if (mode) return '工作';
  return fallback;
}
export const catToMode = (c: string | undefined, fb: WorkMode | null): WorkMode | null =>
  c === '科研' ? 'research' : c === '工作' ? (fb && fb !== 'research' ? fb : 'teaching') : fb;
export const MODE_CN: Record<WorkMode, string> = { research: '科研', teaching: '教学', office: '坐班' };
export const CN_MODE: Record<string, WorkMode> = { 科研: 'research', 教学: 'teaching', 坐班: 'office' };
