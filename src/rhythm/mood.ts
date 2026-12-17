/**
 * 情绪速记：一句话（「有点烦 6」「开心 9」「心情 3」）→ 飞书「情绪日记」，字段同手机端 LeleStartData.addMood。
 * 手机的「心情」是 1–5（五个表情）；说 6–10 的按十分制折半记，原话留在「记录」里。
 */
import { GIFT } from '../personal';
import { createRec, dayKey, hmOf, day0, rb, rbMut, rhythmReady, ME, type MoodLog } from './base';

export const FEELS = ['平静', '开心', '满足', '感恩', '兴奋', '焦虑', '疲惫', '烦躁', '低落', '委屈', '孤单', '紧张'];
export const FACES = ['😣', '😕', '😐', '🙂', '😄'];
const SYN: [RegExp, string][] = [
  [/烦|躁|不爽|气/, '烦躁'], [/累|困|疲|没劲|没精神/, '疲惫'], [/焦虑|担心|慌/, '焦虑'], [/紧张/, '紧张'],
  [/难过|低落|丧|emo|郁闷|沮丧|伤心|down/i, '低落'], [/委屈/, '委屈'], [/孤单|孤独|寂寞/, '孤单'],
  [/开心|高兴|快乐|爽|棒|不错|挺好|nice/i, '开心'], [/满足|充实/, '满足'], [/感恩|感谢|感动/, '感恩'], [/兴奋|激动/, '兴奋'], [/平静|还行|一般|还好|淡定|平稳/, '平静'],
];
const NEG = new Set(['烦躁', '疲惫', '焦虑', '紧张', '低落', '委屈', '孤单']);

export interface MoodParse { level: number; feels: string[]; note: string; raw: number }

/** 看起来像在记心情就返回解析结果，否则 null（只认短句，免得吃掉待办） */
export function parseMood(text: string): MoodParse | null {
  const t = text.trim();
  const head = /^(记(一下|个)?)?(心情|情绪|今天心情|现在心情)\s*[:：]?\s*/.exec(t);
  const body = head ? t.slice(head[0].length) : t;
  if (!head && t.length > 16) return null;
  const nm = /(\d{1,2})(\s*(分|\/10|\/5))?\s*$/.exec(body);
  const feels = [...new Set(SYN.filter(([r]) => r.test(body)).map(([, f]) => f))];
  if (!head && (!nm || !feels.length)) return null; // 没说「心情」时：要有情绪词 + 分数
  if (nm && +nm[1] > 10) return null;
  if (/\d{1,2}\s*[点:：]|明天|后天|周[一二三四五六日天]|提醒|买|交|开会|上课|元|块|¥|花了|记一笔|打卡/.test(body)) return null;
  const raw = nm ? Math.min(10, +nm[1]) : 0;
  let level = raw > 5 || (nm && /\/10/.test(nm[0])) ? Math.round(raw / 2) : raw;
  if (!level && feels.length) level = feels.some((f) => NEG.has(f)) ? 2 : 4;
  if (!level && !feels.length && !body) return null;
  return { level: Math.max(1, Math.min(5, level || 3)), feels, note: body.replace(/\s*\d{1,2}(\s*(分|\/10|\/5))?\s*$/, '').trim(), raw };
}

/** 记一条心情：本机留一份（连续天数用），飞书写「情绪日记」 */
export async function addMood(level: number, feels: string[], note: string, raw = ''): Promise<{ ok: boolean; msg: string }> {
  const at = Date.now();
  const m: MoodLog = { at, level, feels, note: note || raw };
  await rbMut((r) => { r.moods = [...(r.moods || []), m].slice(-500); });
  // 礼物版没开通飞书：本机记下就算记好了，不说「没连上」
  if (!rhythmReady()) return GIFT ? { ok: true, msg: '' } : { ok: false, msg: '先记在这台电脑上了（飞书没连上）' };
  try {
    await createRec('moodTableId', {
      记录: (raw || note).trim() || feels.join('、') || '打卡', 日期: day0(at), 时间: hmOf(at), 心情: level > 0 ? level : undefined,
      情绪: feels.length ? feels : undefined, 类型: '打卡', source: ME, dedup_key: `lele-mood|${at}`,
    });
    return { ok: true, msg: '' };
  } catch (e) {
    return { ok: false, msg: `本机记下了，飞书没写进去：${(e as Error).message}` };
  }
}

/** 一句话记心情（聊天、右键都走这里）。不像心情就返回 null */
export async function moodFromText(text: string): Promise<string | null> {
  const p = parseMood(text);
  if (!p) return null;
  const r = await addMood(p.level, p.feels, p.note, text.trim());
  const face = FACES[p.level - 1];
  const s = streak();
  return `${face} 记下了${p.feels.length ? '：' + p.feels.join('、') : ''}，心情 ${p.level}/5${p.raw > 5 ? `（按十分制 ${p.raw} 折算）` : ''}${s > 1 ? ` · 连续 ${s} 天` : ''}${r.ok ? '' : '\n' + r.msg}`;
}

export function streak(): number {
  const days = new Set((rb().moods || []).map((m) => dayKey(m.at)));
  let n = 0;
  const c = new Date();
  if (!days.has(dayKey(c.getTime()))) c.setDate(c.getDate() - 1);
  while (days.has(dayKey(c.getTime()))) { n++; c.setDate(c.getDate() - 1); }
  return n;
}
