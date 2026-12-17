/**
 * 2026-12-17 手模式按角色台词回归：node ci/handlines-test.mjs 跑。
 * 每个角色（除光球）每个触发都抽得到台词；不连着重复；全仓文案里没有「师傅」；猫系不是只有喵。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GENERIC, HAND_LINES, HAND_TRIGGERS, handPool, pickHand } from '../src/handlines';
import { CHARS } from '../src/chars';
import { helperName } from '../src/helpers';

let fail = 0;
let n = 0;
const check = (name: string, ok: boolean, got?: unknown) => { n++; if (!ok) fail++; if (!ok || process.env.V) console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  得到 ${JSON.stringify(got)}`}`); };

const ids = Object.keys(CHARS).filter((id) => !CHARS[id as keyof typeof CHARS].orbChar);
check('17 个角色都有专属台词', ids.length === 17 && ids.every((id) => HAND_LINES[id]), ids.filter((id) => !HAND_LINES[id]));
for (const id of ids) {
  const v = CHARS[id as keyof typeof CHARS].voice;
  for (const t of HAND_TRIGGERS) {
    const pool = handPool(id, t, helperName(id), v.pokes);
    check(`${id}:${t} 有台词`, pool.length > 0 && pool.every((s) => s.trim().length > 0), pool);
    check(`${id}:${t} 用的是专属（不是通用）`, !!HAND_LINES[id][t]?.length);
    // 不连着重复
    let prev = '', rep = 0;
    for (let i = 0; i < 60; i++) { const s = pickHand(id, t, helperName(id), v.pokes); if (s === prev) rep++; prev = s; }
    check(`${id}:${t} 不连着重复`, pool.length < 2 || rep === 0, rep);
  }
  check(`${id} 戳一下包含平时的 voice.pokes`, v.pokes.every((p) => handPool(id, 'poke', '', v.pokes).includes(p)));
}
// 回退：导入的宠物用通用台词，{h} 换成小跟班名
check('codex 宠物回退通用', handPool('codex:abc', 'pat').join() === GENERIC.pat.join());
check('通用挤出小跟班带名字', handPool('codex:abc', 'squeeze', '小星星')[0] === '挤出来一只小星星！');
check('codex 戳一下 = 它的 pokes', handPool('codex:abc', 'poke', '', ['a', 'b']).join() === 'a,b');
// 冷静型不卖萌
for (const id of ['ratio', 'dh', 'wx', 'mydei']) {
  const all = HAND_TRIGGERS.flatMap((t) => HAND_LINES[id][t] ?? []);
  check(`${id} 不说嘿嘿/好舒服/头发要乱啦`, !all.some((s) => /嘿嘿|好舒服|头发要乱啦/.test(s)), all.filter((s) => /嘿嘿|好舒服|头发要乱啦/.test(s)));
}
// 猫系：说人话（每个触发至少一句去掉喵/嗷/括号后还有字）
for (const id of ['rcat', 'bcat', 'mcat', 'mjr', 'bcr', 'nmt', 'mgg', 'xh']) {
  for (const t of HAND_TRIGGERS) {
    const own = HAND_LINES[id][t] ?? [];
    const human = own.some((s) => s.replace(/（[^）]*）/g, '').replace(/[喵咪嗷呜呼噜…—～！？。，、\s]/g, '').length >= 2);
    check(`${id}:${t} 有短句人话`, human, own);
  }
}
// 小黑叫师父（她 12-17 定）；全仓文案没有「师傅」
check('小黑台词里有「师父」', HAND_TRIGGERS.some((t) => (HAND_LINES.xh[t] ?? []).some((s) => s.includes('师'+'父'))));
const bad: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|js|mjs|html|css|json|md)$/.test(f) && readFileSync(p, 'utf8').includes('师' + '傅')) bad.push(p); } };
for (const d of ['src', 'index.html', 'public', 'src-tauri/src']) { try { statSync(d).isDirectory() ? walk(d) : readFileSync(d, 'utf8').includes('师' + '傅') && bad.push(d); } catch { /* 没有这个目录 */ } }
check('全仓没有「师傅」', bad.length === 0, bad);

console.log(`手模式台词：${n - fail}/${n} 通过`);
if (fail) process.exit(1);
