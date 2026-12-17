// 礼物版隐私检查：打好的网页资源里不许出现送礼人的表格号、应用号、名字、域名等。找到就让打包失败。
// 名单只存 SHA-256 前缀（公开仓库里不放原文）：英数字按词比对（不分大小写），中文按 2–6 字的连续片段比对。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const H = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 20);
const TOK = new Set(['913b3615aba71fa89b53', '149a7235bb832c3b7423', '776dc5651f0c2880e773', '94a23bde84e341d80602', '73d55040e4a29e5ab7a3', '65d840da67fea8a9ddc3', '6769ba0185c94bea0c29', 'be8d99a36df14ba9b145']);
const CJK = new Set(['36af3d3af82c68bf31fb', '3d83eb459e36dd588a6e', '5fd668edc6ac7e7821f2', '5bdcc6da8734e210cbca', 'd83e0885bb0923cdfc01', '09dee698cf681ee1c9e9', '247b52471704f135bf6b', 'f72f1cc643ed8fdc0cb4', '54b253f11798e770ab2a', 'b2d342fd34b130fc9cd8', '677e63915a4f43aa213f', '8f9362143f34e7fa7bb2', '529a73be2f2da269a5e4', '38ec56490658c5b16f64', '0a1348085b41fc0e36af']);
const SHAPES = [/\btbl[A-Za-z0-9]{12}\b/, /\brec[A-Za-z0-9]{13}\b/, /"XJ\d\d"/];
const hits = [];
const check = (p, s) => {
  for (const r of SHAPES) { const m = s.match(r); if (m) hits.push(`${p}: ${m[0]}`); }
  for (const t of new Set(s.match(/[A-Za-z0-9_]{6,40}/g) || [])) if (TOK.has(H(t.toLowerCase()))) hits.push(`${p}: 命中词 ${t.slice(0, 3)}…`);
  for (const run of new Set(s.match(/[\u4e00-\u9fff]{2,}/g) || [])) for (let n = 2; n <= 6; n++) for (let i = 0; i + n <= run.length; i++) if (CJK.has(H(run.slice(i, i + n)))) hits.push(`${p}: 命中中文片段（${n} 字）`);
};
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(js|html|css|json|md|txt|ts|mjs|rs|toml|yml)$/i.test(f)) check(p, fs.readFileSync(p, 'utf8')); } };
for (const d of process.argv.slice(2).length ? process.argv.slice(2) : ['dist']) walk(d);
if (hits.length) { console.error('发现个人信息：\n' + [...new Set(hits)].join('\n')); process.exit(1); }
console.log('gift scan clean');
