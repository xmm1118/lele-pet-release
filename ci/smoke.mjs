// 真 Windows 自检：启动 exe，通过 WebView2 调试端口点试玩按钮、截图、收集报错
import { chromium } from 'playwright-core';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
const out = 'smoke'; fs.mkdirSync(out, { recursive: true });
const log = (...a) => { const s = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(s); fs.appendFileSync(`${out}/log.txt`, s + '\n'); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const desk = (n) => { try { execSync(`powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${out}/desk_${n}.png')"`); } catch (e) { log('deskshot fail', String(e)); } };
const env = { ...process.env, LELE_CDP: '1' };
const app = spawn('src-tauri/target/release/lele-pet.exe', [], { env, stdio: 'inherit' });
app.on('exit', (c) => log('APP EXITED', c));
let browser;
for (let i = 0; i < 40 && !browser; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9222'); } catch { await sleep(1000); } }
if (!browser) { log('no CDP'); desk('nocdp'); process.exit(0); }
const pages = () => browser.contexts().flatMap(c => c.pages());
const hook = (p) => { if (p._h) return; p._h = 1; p.on('console', m => log('[console]', p.url(), m.type(), m.text())); p.on('pageerror', e => log('[pageerror]', p.url(), String(e))); };
await sleep(6000);
for (const p of pages()) hook(p);
log('pages', pages().map(p => p.url()));
desk('1_start');
const find = (w) => pages().find(p => p.url().includes('w=' + w));
// 截图 / 点按钮在慢 runner 上偶尔超时：同一步再试一次（日志记 RETRY），两次都不行才算 FAIL
async function step(name, fn) {
  const t0 = Date.now();
  const once = (ms) => Promise.race([fn(), sleep(ms).then(() => { throw new Error(`TIMEOUT ${ms / 1000}s (hang?)`); })]);
  try { await once(8000); log('OK', name, Date.now() - t0 + 'ms'); }
  catch (e) {
    if (!/ shot$|^click /.test(name)) { log('FAIL', name, String(e)); return; }
    log('RETRY', name, String(e).split('\n')[0]);
    await sleep(1500);
    try { await once(15000); log('OK', name, '(retry)', Date.now() - t0 + 'ms'); }
    catch (e2) { log('FAIL', name, String(e2)); }
  }
}
let g = find('guide');
log('guide?', !!g);
if (g) {
  // 名字以 shot 结尾：刚建好的窗口在慢 runner 上第一张截图偶尔超时，按截图步骤的规矩重试一次（3155566 那次 8 秒超时，之后都正常）
  await step('guide 0 shot', () => g.screenshot({ path: `${out}/guide0.png` }));
  await step('guide eval', async () => log('guide html', (await g.evaluate(() => document.body.innerText)).slice(0, 200)));
  await step('click 开始试玩', () => g.click('[data-act=start]', { timeout: 5000 }));
  await sleep(1000);
  await step('guide step1 shot', () => g.screenshot({ path: `${out}/guide1.png` }));
  log('guide step after start', (await g.evaluate(() => document.querySelector('.steps .on, .on')?.textContent || document.body.innerText.slice(0, 60)).catch(e => String(e))));
  await step('click 让乐乐看看', () => g.click('button[type=submit]', { timeout: 5000 }));
  await sleep(800);
  await step('click 保存', () => g.click('[data-act=save]', { timeout: 5000 }));
  await sleep(800);
  await step('guide step1b shot', () => g.screenshot({ path: `${out}/guide1b.png` }));
  await step('click 跳过', () => g.click('[data-act=skip]', { timeout: 5000 }));
  await sleep(2000);
  log('pages after skip', pages().map(p => p.url()));
}
desk('2_afterguide');
const pet = find('pet');
if (pet) {
  hook(pet);
  await step('pet shot', () => pet.screenshot({ path: `${out}/pet.png`, omitBackground: true }));
  await step('pet store', async () => log('store', (await pet.evaluate(() => document.querySelector('#petRoot')?.className))));
}
// 闲置分级先关掉（CI 里没人动鼠标，不然一分钟后就开始发呆、自由模式不走了），最后单独测
if (pet) await pet.evaluate(() => window.__petExtras?.idleTier(0)).catch(() => {});
const inv = (cmd, args) => pet.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
for (const kind of ['settings', 'chat']) {
  await step('open ' + kind, () => inv('open_window', { kind, tab: kind === 'settings' ? 'ai' : null, rect: null }));
  await sleep(2500);
  const w = find(kind);
  log(kind + ' window?', !!w);
  if (w && kind === 'settings') {
    for (const sel of ['[data-act=ai-test][data-kind=asr]', '[data-act=test-tts]', '[data-act=ai-test][data-kind=image]']) {
      await step('click ' + sel, () => w.click(sel, { timeout: 5000 }));
      await sleep(2500);
    }
    log('ai notes', await w.evaluate(() => [...document.querySelectorAll('.btns .note')].map((n) => n.textContent)).catch((e) => String(e)));
  }
  if (w && kind === 'chat') await step('ai selftest', async () => log('ai', JSON.stringify(await w.evaluate(() => window.__leleSelfTest?.()))));
  if (w) { hook(w); await step(kind + ' shot', () => w.screenshot({ path: `${out}/${kind}.png` })); await step('close ' + kind, () => inv('close_window', { label: kind })); }
}
// 换成真理猫猫，打开计时屏：应显示工作台的黑板时钟
await step('switch lele', () => pet.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:lele' })));
await sleep(1500);
await step('pet lele shot', () => pet.screenshot({ path: `${out}/pet_lele.png`, omitBackground: true }));

for (const c of ['snake', 'dh', 'mydei', 'ratio', 'phn', 'wx']) {
  await step('switch ' + c, () => pet.evaluate((c) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:' + c }), c));
  await new Promise((r) => setTimeout(r, 1200));
  await step('pet ' + c + ' shot', () => pet.screenshot({ path: `${out}/pet_${c}.png`, omitBackground: true }));
}

// ── 角色本领（2026-12-12）：每个角色的本领都能启动、结束后回到正常状态（没有残留道具、没有临时模式、身体不歪）；录几个角色的演示 ──
{
  const SK = ['phn', 'mgg', 'dh', 'mydei', 'ratio', 'snake', 'lele', 'lelepx', 'mimi', 'nmt', 'rcat', 'bcat', 'mcat', 'mjr', 'bcr', 'xh'];
  const REC = new Set(['phn', 'dh', 'mydei', 'ratio', 'lelepx', 'mimi', 'rcat']);
  fs.mkdirSync(`${out}/rec_skills`, { recursive: true });
  const dpr = await pet.evaluate(() => devicePixelRatio).catch(() => 1);
  const fakeCur = (x, y) => pet.evaluate((p) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'cursor', payload: p }), { x, y, wx: 0, wy: 0, ww: 0, wh: 0, sf: dpr }).catch(() => {});
  const st = () => pet.evaluate(() => window.__play?.state()).catch((e) => ({ err: String(e) }));
  const bad = [];
  for (let ci = 0; ci < SK.length; ci++) {
    const c = SK[ci];
    await step('skill switch ' + c, () => pet.evaluate((c) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:' + c }), c));
    await sleep(1300);
    await pet.evaluate((d) => window.__petExtras?.moveTo(520 * d, 380 * d), dpr).catch(() => {});
    await sleep(500);
    const key = c === 'xh' ? 'fly' : 'skill';
    const doClick = ci % 2 === 1;
    await pet.evaluate((k) => window.__play.act(k, 3500), key).catch((e) => log('skill act fail', c, String(e)));
    let started = '', seenBusy = false, n = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      const a = (Date.now() - t0) / 1000;
      await fakeCur(Math.round((640 + Math.cos(a * 1.6) * 260) * dpr), Math.round((300 + Math.sin(a * 1.6) * 90) * dpr));
      const s1 = await st();
      if (s1?.busy) seenBusy = true;
      if (s1?.skill) started = s1.skill;
      if (doClick && n === 9) await pet.evaluate(() => window.__play.click()).catch(() => {});
      if (REC.has(c) && n < 40) await pet.screenshot({ path: `${out}/rec_skills/${c}_${String(n).padStart(3, '0')}.png`, omitBackground: true }).catch(() => {});
      n++;
      if (seenBusy && !s1?.busy && Date.now() - t0 > 1500) break;
      await sleep(150);
    }
    await sleep(500);
    const s2 = await st();
    const ok = seenBusy && (c === 'xh' || !!started) && s2 && s2.busy === '' && !s2.override && s2.props === 0 && !s2.rot;
    if (!ok) bad.push(c);
    log('SKILL', c, ok ? 'OK' : 'BAD', JSON.stringify({ started, seenBusy, click: doClick, ms: Date.now() - t0, end: s2 }));
  }
  log('SKILL CHECK', bad.length ? 'FAIL ' + bad.join(',') : `PASS（${SK.length} 个角色本领都能启动、结束后回到正常状态）`);
}

// ── 真鼠标：移到桌宠左边 / 右边，看是否换成握鼠标的帧、眼睛方向 ──
const curTo = (x, y) => { try { execSync(`powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x},${y})"`); } catch (e) { log('cursor fail', String(e)); } };
const dbg = () => pet.evaluate(() => window.__petDbg?.info()).catch((e) => String(e));
await step('switch dh for mouse', () => pet.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:dh' })));
await sleep(1500);
const geo = await pet.evaluate(() => ({ x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight, dpr: devicePixelRatio, sw: screen.width, sh: screen.height }));
log('pet geo', geo);
for (const [tag, fx] of [['left', 0.05], ['right', 0.95], ['mid', 0.5]]) {
  const tx = Math.round(geo.sw * fx * geo.dpr), ty = Math.round(geo.sh * 0.3 * geo.dpr);
  for (let i = 0; i < 6; i++) { curTo(tx + i * 7, ty + i * 3); await sleep(120); }
  await sleep(300);
  log('mouse ' + tag, await dbg());
  await step('pet mouse ' + tag + ' shot', () => pet.screenshot({ path: `${out}/pet_mouse_${tag}.png`, omitBackground: true }));
}
await sleep(2500);
log('mouse idle after 2.5s', await dbg());
// CI 的桌面拿不到真光标时：直接发 cursor 事件，验证「看左/看右、手换到鼠标」这条链路
const fake = (x) => pet.evaluate((p) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'cursor', payload: p }), { x, y: geo.y + 80, wx: geo.x, wy: geo.y, ww: geo.w, wh: geo.h, sf: geo.dpr });
for (const [tag, x0] of [['L', 20], ['R', geo.sw - 20]]) {
  for (let i = 0; i < 6; i++) { await fake(x0 + i * 9).catch((e) => log('fake fail', String(e))); await sleep(90); }
  await sleep(250);
  log('fake mouse ' + tag, await dbg());
  await step('pet fake mouse ' + tag + ' shot', () => pet.screenshot({ path: `${out}/pet_fake_${tag}.png`, omitBackground: true }));
}
// ── 贴边探头 ──
await step('peek right', () => pet.evaluate(() => window.__petDbg?.peek('right')));
await sleep(800);
log('peek info', await dbg());
await step('pet peek shot', () => pet.screenshot({ path: `${out}/pet_peek.png`, omitBackground: true }));
await step('unpeek', () => pet.evaluate(() => window.__petDbg?.peek('')));
// ── 缩放 / 下面一排按钮 / 胶囊 ──
await sleep(800);
log('scale info', await pet.evaluate(() => ({ scale: window.__petExtras?.scale, iw: innerWidth, ih: innerHeight, bar: !!document.querySelector('#petBar.on'), stage: document.getElementById('stage')?.style.getPropertyValue('--s') })).catch((e) => String(e)));
await step('center pet', () => pet.evaluate(async (g) => { await window.__petExtras.moveTo(400 * g.dpr, 150 * g.dpr); window.__petDbg?.peek(''); }, geo));
await sleep(800);
await step('scale 1.3', () => pet.evaluate(() => window.__petExtras.setSize(1.3)));
await sleep(800);
log('scale 1.3 info', await pet.evaluate(() => ({ iw: innerWidth, ih: innerHeight, pet: (() => { const r = document.getElementById('pet').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })() })).catch((e) => String(e)));
await step('pet big shot', () => pet.screenshot({ path: `${out}/pet_big.png`, omitBackground: true }));
// 右键菜单完整可见（2026-12-03：按钮多了顶上被切）：大号一次、窗口顶到屏幕上沿外一次
const menuRect = () => pet.evaluate(() => { const m = document.getElementById('menu'); const r = m.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), sh: m.scrollHeight, ch: m.clientHeight, ih: innerHeight, n: m.querySelectorAll('button').length, sY: window.screenY, fit: window.__menuFit || null }; }).catch((e) => String(e));
await step('menu big', () => pet.evaluate(() => window.__petExtras.menu(true)));
await sleep(900);
log('menu big rect', await menuRect());
await step('pet menu big shot', () => pet.screenshot({ path: `${out}/pet_menu_big.png`, omitBackground: true }));
await step('menu big close', () => pet.evaluate(() => window.__petExtras.menu(false)));
// 节奏小卡片（rb-pop）要在可点遮罩里（2026-12-03：提醒卡按钮点不动）：右键菜单 → 😊 记心情 弹出同一种卡
await step('rb mood open', () => pet.evaluate(() => window.__petExtras.menu(true)));
await sleep(400);
await step('rb mood click', () => pet.click('[data-act="rb-mood"]', { timeout: 4000 }));
await sleep(700);
log('rb-pop mask', await pet.evaluate(() => { const e = document.querySelector('.rb-pop'); if (!e || e.hidden) return 'no pop'; const k = Math.max(1, window.__petExtras.scale); const r = e.getBoundingClientRect(); const m = window.__mask; const pts = [[0.5, 0.2], [0.2, 0.8], [0.8, 0.8], [0.95, 0.15]].map(([fx, fy]) => { const x = Math.floor((r.left + r.width * fx) / k / 5), y = Math.floor((r.top + r.height * fy) / k / 5); return m.bits[y * m.cols + x] ? 1 : 0; }); return { pts, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }; }).catch((e) => String(e)));
await step('pet rb pop shot', () => pet.screenshot({ path: `${out}/pet_rb_pop.png`, omitBackground: true }));
await step('rb pop close', () => pet.click('.rb-pop [data-rb="close"]', { timeout: 4000 }));
await sleep(300);
log('rb-pop after close', await pet.evaluate(() => document.querySelector('.rb-pop')?.hidden).catch((e) => String(e)));
await step('pet to top', () => pet.evaluate(async (g) => { await window.__petExtras.moveTo(400 * g.dpr, -260 * g.dpr); }, geo));
await sleep(600);
await step('menu top', () => pet.evaluate(() => window.__petExtras.menu(true)));
await sleep(1200);
log('menu top rect', await menuRect());
await step('pet menu top shot', () => pet.screenshot({ path: `${out}/pet_menu_top.png`, omitBackground: true }));
await step('menu top close', () => pet.evaluate(() => window.__petExtras.menu(false)));
await step('center pet again', () => pet.evaluate(async (g) => { await window.__petExtras.moveTo(400 * g.dpr, 150 * g.dpr); }, geo));
await sleep(600);
await step('scale 0.6', () => pet.evaluate(() => window.__petExtras.setSize(0.6)));
await sleep(800);
log('scale 0.6 info', await pet.evaluate(() => ({ iw: innerWidth, ih: innerHeight })).catch((e) => String(e)));
await step('pet small shot', () => pet.screenshot({ path: `${out}/pet_small.png`, omitBackground: true }));
await step('menu small', () => pet.evaluate(() => window.__petExtras.menu(true)));
await sleep(500);
await step('pet menu small shot', () => pet.screenshot({ path: `${out}/pet_menu_small.png`, omitBackground: true }));
await step('menu close btn', () => pet.click('[data-act=menu-close]', { timeout: 4000 }));
log('menu after close', await pet.evaluate(() => document.getElementById('menu')?.hidden).catch((e) => String(e)));
for (const n of ['think', 'wave']) log('act ' + n, await pet.evaluate((x) => window.__petExtras.act(x), n).catch((e) => String(e)));
await step('pet act shot', () => pet.screenshot({ path: `${out}/pet_act.png`, omitBackground: true }));
await step('notice open', () => pet.click('[data-act=bar-notice]', { timeout: 4000 }));
await sleep(600);
await step('pet notice shot', () => pet.screenshot({ path: `${out}/pet_notice.png`, omitBackground: true }));
await step('notice close', () => pet.click('[data-act=bar-notice]', { timeout: 4000 }));
// 2026-12-08 起默认底栏没有 📅（换成 📋 面板），按钮藏着：直接点它
await step('week open', () => pet.evaluate(() => document.querySelector('[data-act=bar-week]').click()));
await sleep(600);
await step('pet week shot', () => pet.screenshot({ path: `${out}/pet_week.png`, omitBackground: true }));
await step('week close', () => pet.evaluate(() => document.querySelector('[data-act=bar-week]').click()));
await step('capsule on', () => pet.evaluate(() => window.__petExtras.enterCapsule()));
await sleep(1200);
log('capsule info', await pet.evaluate(() => ({ iw: innerWidth, ih: innerHeight, text: document.getElementById('capsule')?.textContent?.replace(/\s+/g, ' ').trim() })).catch((e) => String(e)));
await step('capsule shot', () => pet.screenshot({ path: `${out}/pet_capsule.png`, omitBackground: true }));
// ── 胶囊周/月日历（2026-12-12）：单击胶囊展开、一句话加固定日程（每周重复）、拖一件改日期 + 撤销、月视图双击某天跳到那一周、Esc 收回；录 rec_cal ──
{
  fs.mkdirSync(`${out}/rec_cal`, { recursive: true });
  let fr = 0;
  const snap = async (n = 1) => { for (let i = 0; i < n; i++) { await pet.screenshot({ path: `${out}/rec_cal/f_${String(fr++).padStart(3, '0')}.png`, omitBackground: true }).catch(() => {}); await sleep(120); } };
  const ci = () => pet.evaluate(() => window.__cal?.info()).catch((e) => ({ err: String(e) }));
  const res = {};
  await pet.evaluate(() => window.__cal?.clean('CI')).catch(() => {});
  await step('cal open by click', () => pet.click('.cap-bar', { timeout: 4000 }));
  await sleep(900);
  let i0 = await ci();
  if (!i0?.open) { await pet.evaluate(() => window.__cal.open('week')).catch(() => {}); await sleep(800); i0 = await ci(); }
  res.open = i0?.open === 'week';
  await step('cal force week', () => pet.evaluate(() => window.__cal.open('week')));
  await sleep(700);
  await snap(3);
  await step('capsule panel shot', () => pet.screenshot({ path: `${out}/pet_cal_week.png`, omitBackground: true }));
  const today = await pet.evaluate(() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; });
  const a1 = await pet.evaluate(() => window.__cal.add({ text: '每周三10点到11点半 CI固定课', mode: 'dated', date: '' })).catch((e) => ({ err: String(e) }));
  const occ = await pet.evaluate(() => (window.__cal.occ('CI固定课', 5) || []).map((x) => { const t = new Date(x); return [t.getDay(), t.getHours(), t.getMinutes()]; })).catch(() => []);
  res.fixed = !!a1?.ok && occ.length >= 4 && occ.every((x) => x[0] === 3 && x[1] === 10 && x[2] === 0);
  const a2 = await pet.evaluate((d) => window.__cal.add({ text: 'CI写报告', mode: 'dated', date: d }), today).catch((e) => ({ err: String(e) }));
  await sleep(500);
  await snap(4);
  log('cal add', JSON.stringify({ a1, a2, occ }));
  // 拖：当天栏里的「CI写报告」拖到后一天（周末就拖到前一天）
  const g = await pet.evaluate(() => {
    const h = document.querySelector('.cap-cal-host');
    const c = [...(h?.querySelectorAll('.cal-bar .cal-chip') || [])].find((x) => x.innerText.includes('CI写报告'));
    if (!c) return null;
    const bars = [...h.querySelectorAll('.cal-bar')]; const i = bars.indexOf(c.closest('.cal-bar'));
    const t = bars[i < 6 ? i + 1 : i - 1]; const r = c.getBoundingClientRect(), q = t.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, tx: q.x + q.width / 2, ty: q.y + q.height - 4, day: t.dataset.day };
  }).catch(() => null);
  const before = await pet.evaluate(() => window.__cal.item('CI写报告')).catch(() => null);
  if (g) {
    await pet.mouse.move(g.x, g.y); await pet.mouse.down();
    for (let k = 1; k <= 8; k++) { await pet.mouse.move(g.x + (g.tx - g.x) * k / 8, g.y + (g.ty - g.y) * k / 8); await sleep(40); if (k % 3 === 0) await snap(1); }
    await pet.mouse.up(); await sleep(500); await snap(4);
  }
  const moved = await pet.evaluate(() => window.__cal.item('CI写报告')).catch(() => null);
  const toast = (await ci())?.toast || '';
  await step('cal undo', () => pet.click('.cap-cal-host [data-cal=undo]', { timeout: 3000 }));
  await sleep(400);
  const undone = await pet.evaluate(() => window.__cal.item('CI写报告')).catch(() => null);
  const dk = (ms) => { if (!ms) return ''; const t = new Date(ms); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  res.drag = !!g && !!moved && dk(moved.due) === g.day && /已改到/.test(toast) && !!undone && dk(undone.due) === dk(before?.due);
  log('cal drag', JSON.stringify({ g, before, moved, toast, undone }));
  // 月视图 → 单击某天出当天清单 → 双击跳到那一周
  await step('cal month', () => pet.click('.cap-cal-host [data-cal=v-month]', { timeout: 3000 }));
  await sleep(600); await snap(4);
  const im = await ci();
  await step('capsule month shot', () => pet.screenshot({ path: `${out}/pet_cal_month.png`, omitBackground: true }));
  const pick = await pet.evaluate(() => { const c = [...document.querySelectorAll('.cap-cal-host .cal-mc:not(.out)')]; const x = c[Math.min(c.length - 1, 16)]; return x ? x.dataset.calMday : ''; }).catch(() => '');
  await step('cal month dblclick', () => pet.dblclick(`.cap-cal-host .cal-mc[data-cal-mday="${pick}"] .cal-mn`, { timeout: 3000 }));
  await sleep(700); await snap(4);
  const iw = await ci();
  const wkHas = await pet.evaluate((p) => [...document.querySelectorAll('.cap-cal-host .cal-col')].some((x) => x.dataset.day === p), pick).catch(() => false);
  res.month = im?.view === 'month' && iw?.view === 'week' && wkHas;
  log('cal month', JSON.stringify({ month: im?.view, pick, after: iw?.view, wkHas }));
  await step('cal today', () => pet.click('.cap-cal-host [data-cal=today]', { timeout: 3000 }));
  await pet.evaluate(() => window.__cal.clean('CI')).catch(() => {});
  await sleep(400); await snap(2);
  await step('cal esc', () => pet.keyboard.press('Escape'));
  await sleep(700);
  let ie = await ci();
  if (ie?.open) { await pet.keyboard.press('Escape').catch(() => {}); await sleep(600); ie = await ci(); }
  res.close = !ie?.open;
  await snap(2);
  const left = await pet.evaluate(() => window.__cal.item('CI固定课') || window.__cal.item('CI写报告')).catch(() => 'err');
  res.clean = left === null;
  const badC = Object.entries(res).filter(([, v]) => !v).map(([k]) => k);
  log('CAL CHECK', badC.length ? 'FAIL ' + badC.join(',') + ' ' + JSON.stringify(res) : 'PASS（单击展开、固定日程每周重复、拖动改日期并能撤销、月视图双击跳到那一周、Esc 收回、自检数据已清掉）');
  log('rec_cal frames', fr);
}
await step('capsule menu', () => pet.click('.cap-bar', { button: 'right', timeout: 4000 }));
await sleep(700);
await step('capsule menu shot', () => pet.screenshot({ path: `${out}/pet_capsule_menu.png`, omitBackground: true }));
await step('capsule todo panel', () => pet.click('.cap-menu [data-cap="panel"]', { timeout: 4000 }));
await sleep(700);
await step('capsule todo panel shot', () => pet.screenshot({ path: `${out}/pet_capsule_panel.png`, omitBackground: true }));
await step('capsule off', () => pet.click('[data-cap="back"]', { timeout: 4000 }));
await sleep(1000);
log('after capsule', await pet.evaluate(() => ({ capsule: window.__petExtras?.capsule, iw: innerWidth, ih: innerHeight })).catch((e) => String(e)));
// ── 三餐：没 Key 时记一餐 → 插画卡；今日三餐 ──

// ── 对话框顶部跟着换角色 ──
await step('open chat 2', () => inv('open_window', { kind: 'chat', tab: null, rect: null }));
await sleep(3000);
const cw = find('chat');
if (cw) {
  await step('chat meal', async () => { await cw.fill('#say', '午饭吃了番茄炒蛋和米饭'); await cw.press('#say', 'Enter'); });
  await sleep(1500);
  await step('chat two meals', async () => { await cw.fill('#say', '午餐是土豆炒肉丁和凉拌紫菜甘蓝。早餐是四个油煎小笼包和6个煎饺'); await cw.press('#say', 'Enter'); });
  await sleep(1500);
  log('two meals', await cw.evaluate(() => [...document.querySelectorAll('.meal-card')].map((c) => c.querySelector('select')?.value + ':' + c.querySelector('input')?.value)).catch((e) => String(e)));
  await step('chat meals today', async () => { await cw.fill('#say', '今天吃了什么'); await cw.press('#say', 'Enter'); });
  await sleep(1200);
  log('meal cards', await cw.evaluate(() => ({ meal: document.querySelectorAll('.meal-card').length, ph: document.querySelectorAll('.meal-ph').length, grid: document.querySelector('.meal-grid')?.textContent?.replace(/\s+/g, ' ').slice(0, 80), hint: document.querySelector('.meal-card .hint')?.textContent })).catch((e) => String(e)));
  await step('chat meal shot', () => cw.screenshot({ path: `${out}/chat_meal.png` }));
  log('chat head before', await cw.evaluate(() => document.getElementById('headName')?.textContent));
  await step('switch mydei', () => pet.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:mydei' })));
  await sleep(1500);
  log('chat head after', await cw.evaluate(() => document.getElementById('headName')?.textContent));
  await step('close chat 2', () => inv('close_window', { label: 'chat' }));
}
// ── 万敌番茄钟：时间和开始按钮要在一屏里 ──
await step('open timer mydei', () => inv('open_window', { kind: 'timer', tab: null, rect: { x: 0, y: 0, w: geo.sw * geo.dpr, h: geo.sh * geo.dpr } }));
await sleep(6000);
const tm = find('timer');
if (tm) {
  hook(tm);
  log('mydei timer fit', await tm.evaluate(() => { const f = document.querySelector('iframe'); const d = f?.contentDocument; if (!d) return 'no doc'; const btns = [...d.querySelectorAll('button')].filter((b) => /开始/.test(b.textContent || '')); const st = d.querySelector('.stage'); return { vh: f.contentWindow.innerHeight, stage: st && st.getBoundingClientRect().height, startBtns: btns.map((b) => Math.round(b.getBoundingClientRect().bottom)), maxW: st && st.style.maxWidth }; }).catch((e) => String(e)));
  await step('timer mydei shot', () => tm.screenshot({ path: `${out}/timer_mydei.png` }));
  await step('close timer mydei', () => inv('close_window', { label: 'timer' }));
  await sleep(1000);
}
// ── 手打键盘：按哪个键拍哪个键 ──
for (const [c, keys] of [['rcat', ['KeyD', 'KeyK']], ['mydei', ['KeyQ', 'KeyP']], ['snake', ['KeyG']]]) {
  log('kbd ' + c, await pet.evaluate(([c, k]) => window.__petExtras.kbTest(c, k), [c, keys]).catch((e) => String(e)));
  await sleep(300);
  await step('kbd shot ' + c, () => pet.screenshot({ path: `${out}/pet_kbd_${c}.png` }));
  await sleep(4000);
}
log('kbd back', await pet.evaluate(() => window.__petExtras.kbTest('lele', [], 'desk')).catch((e) => String(e)));
// ── 2026-12-11 动画升级：每帧时长表生效、单击两次反应不同、闲置分级、几个角色放一遍动作录像 ──
{
  const ev = (f, a) => pet.evaluate(f, a).catch((e) => String(e));
  // CI 机器时区可能正好是深夜（深夜犯困会盖过这些动作）：先关掉深夜犯困，测完再打开
  log('sleepy off', await ev(() => window.__petExtras.setSleepy(false)));
  await ev(() => window.__petExtras.kbTest('mydei', [], 'stand'));
  await sleep(1500);
  const ci = await ev(() => window.__petExtras.clipInfo());
  log('clip info', ci);
  const walkVar = ci && ci.walk ? new Set(ci.walk.map((x) => x[1])).size : 0;
  log('CLIP CHECK', ci && ci.smooth && ci.wave > 0 && ci.wave !== 1800 && ci.jump !== 1800 && walkVar > 1 ? 'PASS（挥手 ' + ci.wave + 'ms、跳 ' + ci.jump + 'ms 按时长表；走路每帧步长 ' + walkVar + ' 种）' : 'FAIL');
  const ct = await ev(() => window.__petExtras.clickTwice());
  log('click picks', ct);
  log('CLICK CHECK', Array.isArray(ct) && ct.length >= 2 && ct.every((x, i) => !i || x !== ct[i - 1]) ? 'PASS（单击连续 ' + ct.length + ' 次没有两次挨着一样）' : 'FAIL');
  const tiers = [];
  for (const n of [1, 2, 3]) { tiers.push(await ev((k) => window.__petExtras.idleTier(k), n)); await sleep(1300); await pet.screenshot({ path: `${out}/tier_${n}.png`, omitBackground: true }).catch(() => {}); }
  log('tiers', tiers);
  log('TIER CHECK', tiers.length === 3 && tiers[0].key === 'daze' && tiers[1].key === 'doze' && tiers[2].key === 'sleep' ? 'PASS（发呆→打盹→睡着）' : 'FAIL');
  await ev(() => window.__petExtras.idleTier(0));
  for (const RC of ['mydei', 'lele', 'dh', 'ratio']) {
    await ev((c) => window.__petExtras.kbTest(c, [], 'stand'), RC);
    await sleep(1200);
    const dir = `${out}/rec_clip_${RC}`; fs.mkdirSync(dir, { recursive: true });
    let k = 0;
    for (const row of [3, 4, 8]) {
      const dur = await ev((r) => window.__petExtras.shotRow(r), row);
      log('clip ' + RC + ' row ' + row, dur);
      const n = Math.min(26, Math.ceil((Number(dur) || 2000) / 110) + 3);
      for (let i = 0; i < n; i++) { await sleep(100); await pet.screenshot({ path: `${dir}/c${String(k++).padStart(3, '0')}.png`, omitBackground: true }).catch(() => {}); }
    }
  }
  await ev(() => window.__petExtras.kbTest('lele', [], 'desk'));
  await ev(() => window.__petExtras.setSleepy(true));
}
// ── 录像：真理猫猫视线跟随（光标绕一圈）+ 手打键盘 ──
for (const RC of ['xh', 'mjr', 'bcr', 'mcat']) {
  const fsm = await import('node:fs');
  const rd = `${out}/rec_${RC}`;
  fsm.mkdirSync(rd, { recursive: true });
  const meta = [];
  log(RC + ' rec stand', await pet.evaluate((c) => window.__petExtras.kbTest(c, [], 'stand'), RC).catch((e) => String(e)));
  await sleep(1200);
  const g = await pet.evaluate(() => ({ x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight, dpr: devicePixelRatio }));
  const cx = g.x + g.w / 2, cy = g.y + g.h * 0.45;
  let n = 0;
  for (let i = 0; i < 64; i++) {
    const a = (i / 32) * Math.PI * 2 - Math.PI / 2;
    const R = 340;
    const px = cx + Math.cos(a) * R, py = cy + Math.sin(a) * R;
    await pet.evaluate((p) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'cursor', payload: p }), { x: px * g.dpr, y: py * g.dpr, wx: g.x * g.dpr, wy: g.y * g.dpr, ww: g.w * g.dpr, wh: g.h * g.dpr, sf: g.dpr }).catch(() => {});
    await sleep(230);
    const f = `g${String(n++).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
    meta.push({ f, dx: px - cx, dy: py - cy });
  }
  // 站着被拖：被拎起来那 4 帧
  for (let i = 0; i < 10; i++) {
    await pet.evaluate(() => window.__petExtras.dragFor(800)).catch(() => {});
    await sleep(160);
    const f = `d${String(i).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
    meta.push({ f, drag: true });
  }
  await sleep(900);
  log(RC + ' rec kbd', await pet.evaluate((c) => window.__petExtras.kbTest(c, [], 'kbd'), RC).catch((e) => String(e)));
  await sleep(1200);
  let m = 0;
  for (const k of ['KeyH', 'KeyE', 'KeyL', 'KeyL', 'KeyO', 'Space', 'KeyL', 'KeyE', 'KeyL', 'KeyE', 'Return', 'KeyQ', 'KeyP', 'KeyA', 'SemiColon', 'Space']) {
    await pet.evaluate((k) => window.__petExtras.kbPress(k, 320), k).catch(() => {});
    await sleep(60);
    const f = `k${String(m++).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
    meta.push({ f, key: k });
    await sleep(320);
    const f2 = `k${String(m++).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f2}`, omitBackground: true }).catch(() => {});
    meta.push({ f: f2 });
  }
  // 说话：嘴巴开合（有分区动画的角色）
  await pet.evaluate(() => window.__petExtras.say('今天也要好好记笔记')).catch(() => {});
  for (let i = 0; i < 8; i++) {
    await sleep(130);
    const f = `k${String(m++).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
    meta.push({ f, talk: true });
  }
  // 手打键盘：动鼠标，爪子去握画上的鼠标，中间点两下
  for (let i = 0; i < 14; i++) {
    if (i < 10) {
      const a2 = (i / 10) * Math.PI * 2;
      const px = cx + Math.cos(a2) * 240, py = cy + 160 + Math.sin(a2) * 80;
      await pet.evaluate((p) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'cursor', payload: p }), { x: px * g.dpr, y: py * g.dpr, wx: g.x * g.dpr, wy: g.y * g.dpr, ww: g.w * g.dpr, wh: g.h * g.dpr, sf: g.dpr }).catch(() => {});
    }
    if (i === 4 || i === 7) await pet.evaluate(() => window.__petExtras.kbClick()).catch(() => {});
    await sleep(i === 4 || i === 7 ? 40 : 230);
    const f = `k${String(m++).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
    meta.push({ f, kmouse: i < 10 ? (i === 4 || i === 7 ? 'click' : 'move') : 'stop' });
    if (i === 9) log(RC + ' rec kbmouse', await pet.evaluate(() => (document.querySelector('.kb-back g') ? 'mouse drawn' : 'no mouse')).catch((e) => String(e)));
  }
  // 桌前：先敲几下键盘，再晃鼠标（应换成手握鼠标的图），停 2 秒（应回到全套动作）
  log(RC + ' rec desk', await pet.evaluate((c) => window.__petExtras.kbTest(c, [], 'desk'), RC).catch((e) => String(e)));
  await sleep(1500);
  let q = 0;
  for (let i = 0; i < 28; i++) {
    if (i < 10) {
      const a2 = (i / 10) * Math.PI * 2;
      const px = cx + Math.cos(a2) * 260, py = cy + 200 + Math.sin(a2) * 60;
      await pet.evaluate((p) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'cursor', payload: p }), { x: px * g.dpr, y: py * g.dpr, wx: g.x * g.dpr, wy: g.y * g.dpr, ww: g.w * g.dpr, wh: g.h * g.dpr, sf: g.dpr }).catch(() => {});
    }
    await sleep(230);
    const f = `m${String(q++).padStart(3, '0')}.png`;
    await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
    meta.push({ f, mouse: i < 10 });
    if (i === 9) log(RC + ' rec mouse info', await pet.evaluate(() => JSON.stringify(window.__petDbg?.info?.() || {})).catch((e) => String(e)));
  }
  // 桌前侧身：六个姿势各放 2.4 秒，看两帧循环
  if (RC === 'rcat' || RC === 'mydei' || RC === 'lelepx' || RC === 'dh' || RC === 'mgg' || RC === 'bcat' || RC === 'mcat' || RC === 'bcr' || RC === 'mjr' || RC === 'xh') {
    await sleep(1600);
    let z = 0;
    for (const sp of RC === 'mgg' ? ['type', 'mouse', 'shout', 'pillow', 'coffee', 'idle'] : ['type', 'mouse', 'idle', 'coffee', 'stretch', 'doze']) {
      log('rec side ' + sp, await pet.evaluate((x) => window.__petExtras.sidePose(x), sp).catch((e) => String(e)));
      for (let i = 0; i < 12; i++) {
        await sleep(200);
        const f = `s${String(z++).padStart(3, '0')}.png`;
        await pet.screenshot({ path: `${rd}/${f}`, omitBackground: true }).catch(() => {});
        meta.push({ f, side: sp });
      }
    }
    await pet.evaluate(() => window.__petExtras.sidePose(null)).catch(() => {});
  }
  fsm.writeFileSync(`${rd}/meta.json`, JSON.stringify(meta));
  log(RC + ' rec frames', meta.length);
  await pet.evaluate(() => window.__petExtras.kbTest('lele', [], 'desk')).catch(() => {});
}
await step('switch back lele', () => pet.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:lele' })));
// 自由模式：自己走、增殖分身、清掉分身
{
  await step('free mode on', () => pet.evaluate(() => window.__petExtras.kbTest('lele', [], 'free')));
  const pos = [];
  for (let i = 0; i < 6; i++) { await sleep(900); pos.push(await pet.evaluate(async () => { const w = window.__TAURI_INTERNALS__; const r = window.__petExtras.roam(); return { r, x: window.screenX, y: window.screenY }; }).catch((e) => String(e))); }
  log('free roam', JSON.stringify(pos));
  await step('free shot', () => pet.screenshot({ path: `${out}/pet_free.png` }));
  await step('spawn clone 1', () => inv('spawn_clone', {}));
  await step('spawn clone 2', () => inv('spawn_clone', {}));
  await sleep(3500);
  const cl = pages().filter(p => p.url().includes('w=clone'));
  log('clone pages', cl.length);
  for (const [i, c] of cl.entries()) { hook(c); await step('clone shot ' + i, () => c.screenshot({ path: `${out}/clone_${i}.png`, omitBackground: true })); }
  await step('close clones', () => inv('close_clones', {}));
  await sleep(1500);
  log('clone pages after close', pages().filter(p => p.url().includes('w=clone')).length, 'pet alive', !!find('pet') || pages().some(p => !p.url().includes('w=')));
  // 猫猫番茄钟录像（桃桃 / 咪酱）：专注（进度从 5% 到 95%）→ 结束 → 休息
  for (const [PC, PN] of [['bcat', 'tao'] /* 2026-12-03 卡通桃桃改成坐垫+小花牌；其余临时关掉：['mjr', 'mjrr'], ['bcr', 'taor'], ['mcat', 'mj'] */]) {
    fs.mkdirSync(`${out}/rec_pomo_${PN}`, { recursive: true });
    let n = 0;
    const shot = async () => pet.screenshot({ path: `${out}/rec_pomo_${PN}/f${String(n++).padStart(3, '0')}.png`, omitBackground: true }).catch(() => {});
    log('pomo scene ' + PN, String(await pet.evaluate((c) => window.__petExtras.pomoScene(c, 'focus', 0.05), PC).catch((e) => String(e))));
    await sleep(1200);
    for (let i = 0; i < 70; i++) { if (i % 2 === 0) await pet.evaluate((a) => window.__petExtras.pomoScene(a[0], 'focus', a[1]), [PC, 0.05 + (i / 69) * 0.9]).catch(() => {}); if (i === 20 || i === 26) log('cat tap ' + PN, String(await pet.evaluate(() => window.__petExtras.catTap()).catch((e) => String(e)))); if (i === 40) log('cat peek ' + PN, String(await pet.evaluate(() => window.__petExtras.catPeek()).catch((e) => String(e)))); await sleep(90); await shot(); }
    await pet.evaluate((c) => window.__petExtras.pomoScene(c, 'end', 1), PC).catch(() => {});
    for (let i = 0; i < 55; i++) { await sleep(90); await shot(); }
    await pet.evaluate((c) => window.__petExtras.pomoScene(c, 'break', 0.3), PC).catch(() => {});
    for (let i = 0; i < 40; i++) { await sleep(90); await shot(); }
    await pet.evaluate((c) => window.__petExtras.pomoScene(c, null), PC).catch(() => {});
  }
  // 番茄钟「准备」小卡片（2026-12-03）
  await pet.evaluate(() => window.__petExtras.pomoScene('bcat', null)).catch(() => {});
  await sleep(6500);
  log('prep card', String(await pet.evaluate(() => window.__petExtras.prep(true)).catch((e) => String(e))));
  await sleep(700);
  await step('prep shot', () => pet.screenshot({ path: `${out}/pet_prep.png`, omitBackground: true }));
  await pet.evaluate(() => window.__petExtras.prep(false)).catch(() => {});
  // 猫猫番茄钟页面（计时屏，2026-12-03）：桃桃书桌页 专注 5%→95%（中间点猫、睁一只眼）→ 结束 → 休息
  await step('open timer cat', () => inv('open_window', { kind: 'timer', tab: null, rect: { x: 0, y: 0, w: 1280, h: 720 } }));
  await sleep(5000);
  { const tc = find('timer');
    log('cat page', !!tc, tc ? String(await tc.evaluate(() => !!window.__catPage && document.querySelector('.cg')?.dataset.scene).catch((e) => String(e))) : '');
    if (tc) {
      hook(tc);
      await step('cat page idle shot', () => tc.screenshot({ path: `${out}/timer_cat_idle.png` }));
      fs.mkdirSync(`${out}/rec_catpage_bcat`, { recursive: true });
      let n = 0;
      const shot = async () => tc.screenshot({ path: `${out}/rec_catpage_bcat/f${String(n++).padStart(3, '0')}.png` }).catch(() => {});
      for (let i = 0; i < 50; i++) { if (i % 2 === 0) await tc.evaluate((p) => window.__catPage.force('focus', p), 0.05 + (i / 49) * 0.9).catch(() => {}); if (i === 15 || i === 18) await tc.evaluate(() => window.__catPage.tap()).catch(() => {}); if (i === 30) await tc.evaluate(() => window.__catPage.peek()).catch(() => {}); await sleep(120); await shot(); }
      await tc.evaluate(() => window.__catPage.force('end', 1)).catch(() => {});
      for (let i = 0; i < 45; i++) { await sleep(120); await shot(); }
      await tc.evaluate(() => window.__catPage.force('break', 0.3)).catch(() => {});
      for (let i = 0; i < 25; i++) { if (i === 8) await tc.evaluate(() => window.__catPage.tap()).catch(() => {}); await sleep(120); await shot(); }
      await tc.evaluate(() => window.__catPage.force(null)).catch(() => {});
      await step('close timer cat', () => inv('close_window', { label: 'timer' }));
      await sleep(1000);
    }
  }
  // 自由模式录像：丹恒（新的自由模式套图）、真理医生（新全套）；每只录 10 秒，中间拎起来 2 秒
  for (const FC of ['bcr']) {
  await step(FC + ' free on', () => pet.evaluate((c) => window.__petExtras.kbTest(c, [], 'free'), FC));
  await sleep(1500);
  fs.mkdirSync(`${out}/rec_${FC}free`, { recursive: true });
  for (let i = 0; i < 40; i++) {
    if (i === 24) await pet.evaluate(() => window.__petExtras.dragFor(2200)).catch(() => {});
    await sleep(250);
    await pet.screenshot({ path: `${out}/rec_${FC}free/f${String(i).padStart(3, '0')}.png`, omitBackground: true }).catch(() => {});
  }
  }
  await step('free mode off', () => pet.evaluate(() => window.__petExtras.kbTest('lele', [], 'desk')));
}
// 专注监测：读前台窗口、设置页「专注监测」
log('fg_window', JSON.stringify(await inv('fg_window', {}).catch((e) => String(e))));
await step('open settings focus', () => inv('open_window', { kind: 'settings', tab: 'focus', rect: null }));
await sleep(3000);
{ const sw = find('settings'); if (sw) { hook(sw); await step('focus tab shot', () => sw.screenshot({ path: `${out}/settings_focus.png` })); await step('close settings focus', () => inv('close_window', { label: 'settings' })); } else log('settings window? false'); }
// 乐乐面板（2026-12-08）：每一页截一张，页内切换（open-tab）不整页重载；标题、返回条、草稿看 log
await step('open panel home', () => inv('open_window', { kind: 'settings', tab: 'home', rect: null }));
await sleep(3000);
{
  const pw = find('settings');
  if (pw) {
    hook(pw);
    for (const t of ['home', 'timeline', 'tasks', 'records', 'review', 'review/week', 'tools/flows', 'settings/rhy', 'settings/general', 'rhythm-month', 'screens']) {
      await step('panel ' + t, () => inv('open_window', { kind: 'settings', tab: t, rect: null }));
      await sleep(1800);
      log('panel', t, JSON.stringify(await pw.evaluate(() => ({ title: document.title, h1: document.querySelector('#pvBody h1')?.textContent?.trim(), on: [...document.querySelectorAll('#pvNav button.on')].map((b) => b.textContent?.trim()), back: document.querySelector('#pvBack')?.textContent?.trim(), err: document.querySelector('#pvBody .rb-err')?.textContent })).catch((e) => String(e))));
      await step('panel shot ' + t, () => pw.screenshot({ path: `${out}/panel_${t.replace(/\//g, '_')}.png` }));
    }
    // 时间轴：实际 / 对比两种看法
    for (const m of ['actual', 'compare']) {
      await step('panel axis ' + m, () => inv('open_window', { kind: 'settings', tab: 'timeline', rect: null }));
      await sleep(800);
      await step('click axmode ' + m, () => pw.click(`[data-axmode=${m}]`, { timeout: 5000 }));
      await sleep(1500);
      await step('panel shot axis ' + m, () => pw.screenshot({ path: `${out}/panel_timeline_${m}.png` }));
    }
    await pw.click('[data-axmode=plan]', { timeout: 3000 }).catch(() => {});
    // 设置 → 「打开 ›」→ 功能页顶上「‹ 回到 设置 · …」
    await step('panel settings pomo', () => inv('open_window', { kind: 'settings', tab: 'pomo', rect: null }));
    await sleep(1200);
    await step('click 打开', () => pw.click('[data-open=home]', { timeout: 5000 }));
    await sleep(1200);
    log('panel back', await pw.evaluate(() => document.querySelector('#pvBack')?.textContent?.trim() + ' | ' + document.title).catch((e) => String(e)));
    await step('panel shot back', () => pw.screenshot({ path: `${out}/panel_back.png` }));
    await step('close panel', () => inv('close_window', { label: 'settings' }));
  } else log('panel window? false');
}
// 右键菜单分组
await step('menu open', () => pet.evaluate(() => { const el = document.querySelector('#pet') || document.querySelector('#petRoot'); el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); }));
await sleep(800);
log('menu', await pet.evaluate(() => [...document.querySelectorAll('#menu button')].map((b) => b.textContent?.trim()).join(' | ')).catch((e) => String(e)));
await step('menu shot', () => pet.screenshot({ path: `${out}/pet_menu.png`, omitBackground: true }));
await pet.evaluate(() => (document.querySelector('[data-act=menu-close]'))?.click()).catch(() => {});
await sleep(500);
// ── 2026-12-09：开始专注先选任务（＋新增）、角标 暂停/终止 都先确认、终止后桌宠和计时屏都回到空闲且不再自己开始 ──
{
  const st = async () => { try { const d = JSON.parse(await inv('store_load', {})); return d.pomo; } catch (e) { return String(e); } };
  const ev = (fn, a) => pet.evaluate(fn, a).catch((e) => 'ERR ' + String(e));
  await step('pomo test switch dh', () => pet.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:dh' })));
  await sleep(1500);
  await ev(() => window.__petExtras.moveTo(400 * devicePixelRatio, 260 * devicePixelRatio));
  await sleep(600);
  log('pick open', await ev(() => window.__petExtras.prep(true, '🔍 早餐记录')));
  await sleep(700);
  log('pick list', await ev(() => [...document.querySelectorAll('.pp-pop .pp-ti')].map((x) => (x.classList.contains('on') ? '●' : '○') + x.textContent.trim()).join(' | ')));
  await step('pick shot', () => pet.screenshot({ path: `${out}/pet_task_pick.png`, omitBackground: true }));
  await ev(() => document.querySelector('.pp-pop [data-pp=add]').click());
  await sleep(300);
  await ev(() => { const i = document.querySelector('.pp-pop [data-pp-in=new]'); i.value = '冒烟新增任务'; document.querySelector('.pp-pop [data-pp=add-ok]').click(); });
  await sleep(900);
  log('pick after add', await ev(() => [...document.querySelectorAll('.pp-pop .pp-ti')].map((x) => (x.classList.contains('on') ? '●' : '○') + x.textContent.trim()).join(' | ')));
  log('todo saved', await ev(async () => JSON.parse(await window.__TAURI_INTERNALS__.invoke('store_load', {})).todos.some((t) => t.title === '冒烟新增任务')));
  await step('pick add shot', () => pet.screenshot({ path: `${out}/pet_task_pick_add.png`, omitBackground: true }));
  await ev(() => document.querySelector('.pp-pop [data-pp=go]').click());
  await sleep(1500);
  log('pomo after go', await st());
  await step('badge shot', () => pet.screenshot({ path: `${out}/pet_badge_ctrl.png`, omitBackground: true }));
  log('badge html', await ev(() => document.getElementById('badge').innerText + ' | btns=' + [...document.querySelectorAll('#badge button')].map((b) => b.dataset.act).join(',')));
  // 暂停：先确认
  await ev(() => document.querySelector('#badge [data-act=pomo-pause]').click());
  await sleep(500);
  log('pause ask', await ev(() => document.querySelector('.pc-ask')?.innerText));
  await step('pause ask shot', () => pet.screenshot({ path: `${out}/pet_pause_ask.png`, omitBackground: true }));
  await ev(() => document.querySelector('.pc-ask [data-act=pomo-yes]').click());
  await sleep(1200);
  const pa = await st();
  await sleep(3000);
  const pb = await st();
  { const lA = Math.round((pa.endsAt - Date.now()) / 1000), lB = Math.round((pb.endsAt - Date.now()) / 1000); log('paused', JSON.stringify({ pausedA: pa.paused, pausedB: pb.paused, leftA: lA, leftB: lB })); log('PAUSE CHECK', pa.paused && pb.paused && lB >= lA - 1 ? 'PASS（暂停中时间不往下走）' : 'FAIL'); }
  await step('paused shot', () => pet.screenshot({ path: `${out}/pet_paused.png`, omitBackground: true }));
  await ev(() => document.querySelector('#badge [data-act=pomo-resume]').click());
  await sleep(1000);
  log('resumed', JSON.stringify(await st()));
  // 计时屏（丹恒页）跟着走
  await step('open timer dh', () => inv('open_window', { kind: 'timer', tab: null, rect: { x: 0, y: 0, w: 1280, h: 800 } }));
  await sleep(7000);
  const tdh = find('timer');
  const pageState = () => (tdh ? tdh.evaluate(() => { const d = document.querySelector('iframe')?.contentDocument; const g = d?.querySelector('#bGo,#go,#baie-toggle'); return { go: g?.textContent?.trim(), pc: document.getElementById('tsPc')?.innerText?.replace(/\s+/g, ' ') }; }).catch((e) => String(e)) : 'no timer');
  if (tdh) {
    hook(tdh);
    log('timer dh running', JSON.stringify(await pageState()));
    await step('timer pc shot', () => tdh.screenshot({ path: `${out}/timer_pc_bar.png` }));
    await tdh.evaluate(() => document.querySelector('#tsPc [data-pc=end]')?.click()).catch(() => {});
    await sleep(500);
    log('timer end ask', JSON.stringify(await pageState()));
    await step('timer end ask shot', () => tdh.screenshot({ path: `${out}/timer_end_ask.png` }));
    await tdh.evaluate(() => document.querySelector('#tsPc [data-pc=no]')?.click()).catch(() => {});
  }
  // 从桌宠终止
  await ev(() => document.querySelector('#badge [data-act=pomo-end]').click());
  await sleep(500);
  log('end ask', await ev(() => document.querySelector('.pc-ask')?.innerText));
  await step('end ask shot', () => pet.screenshot({ path: `${out}/pet_end_ask.png`, omitBackground: true }));
  await ev(() => document.querySelector('.pc-ask [data-act=pomo-yes]').click());
  await sleep(2500);
  log('after end pomo', JSON.stringify(await st()), 'page', JSON.stringify(await pageState()));
  await sleep(6000);
  const fin = await st();
  const pg = await pageState();
  log('after end +6s', JSON.stringify(fin), 'page', JSON.stringify(pg));
  log('STOP CHECK', fin.phase === 'idle' && !/暂停/.test(pg?.go || '') ? 'PASS 桌宠和计时屏都空闲' : 'FAIL');
  if (tdh) { await step('timer after end shot', () => tdh.screenshot({ path: `${out}/timer_after_end.png` })); await step('close timer dh', () => inv('close_window', { label: 'timer' })); }
  await step('pet after end shot', () => pet.screenshot({ path: `${out}/pet_after_end.png`, omitBackground: true }));
  log('BADGE AFTER END', await ev(() => { const b = document.getElementById('badge'); return b.hidden && getComputedStyle(b).display === 'none' ? 'PASS 角标已收起' : 'FAIL ' + b.innerText; }));
  // 主动问的那张卡：点「开始专注」→ 出任务选择
  await sleep(1000);
}
// ── 2026-12-12 派活 / Agent 状态提醒：本地 HTTP 服务（token）、审批提醒、确认卡不点不发、CLI 不存在提示、rec_agent 录像 ──
{
  const ev = (fn, a) => pet.evaluate(fn, a).catch((e) => 'ERR ' + String(e));
  const info = await inv('agent_info', {}).catch((e) => ({ err: String(e) }));
  log('agent info', JSON.stringify({ port: info.port, tokLen: (info.token || '').length, err: info.err }));
  const url = `http://127.0.0.1:${info.port}/agent-event`;
  const post = async (tok, body) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(5000), method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lele-Token': tok }, body: JSON.stringify(body) }); return r.status; } catch (e) { return 'ERR ' + String(e); } };
  log('agent t0', new Date().toISOString());
  const okS = await post(info.token, { source: 'smoke', task_id: 's1', event: 'start', title: '冒烟任务' });
  log('agent first post', okS, new Date().toISOString());
  const badS = await post('wrong-token', { source: 'smoke', task_id: 's1', event: 'start' });
  let qS = 'ERR';
  try { qS = (await fetch(`${url}?token=${info.token}&source=claude`, { signal: AbortSignal.timeout(5000), method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'cc1', prompt: '冒烟：Claude hook 原样格式', cwd: 'C:\\\\x' }) })).status; } catch (e) { qS = String(e); }
  // 非本地：用这台机器的局域网 IP 去连同一个端口，应该连不上
  const net = await import('node:net');
  const os = await import('node:os');
  const ips = Object.values(os.networkInterfaces()).flat().filter((x) => x && x.family === 'IPv4' && !x.internal).map((x) => x.address);
  const tryConn = (host) => new Promise((res) => { const c = net.connect({ host, port: info.port, timeout: 2500 }); c.on('connect', () => { c.destroy(); res('OPEN'); }); c.on('error', (e) => res('refused ' + e.code)); c.on('timeout', () => { c.destroy(); res('timeout'); }); });
  const ext = [];
  for (const ip of ips.slice(0, 3)) ext.push(ip + '=' + (await tryConn(ip)));
  log('agent http', JSON.stringify({ okS, badS, qS, ext }));
  log('HTTP CHECK', okS === 200 && badS === 401 && qS === 200 && ext.every((x) => !x.endsWith('OPEN')) ? 'PASS（带 token 200、错 token 401、只听 127.0.0.1）' : 'FAIL');
  // 录像：开始 → 思考中 → 等你审批 → 做完 → 另一个出错
  await step('agent switch mydei', () => pet.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:mydei' })));
  await sleep(1200);
  await ev(() => window.__petExtras.kbTest('mydei', [], 'stand'));
  await ev(() => window.__petExtras.moveTo(420 * devicePixelRatio, 260 * devicePixelRatio));
  await sleep(800);
  fs.mkdirSync(`${out}/rec_agent`, { recursive: true });
  const seq = { 2: { event: 'start', title: '把第三章改成表格' }, 10: { event: 'thinking' }, 18: { event: 'approval', message: '要运行：npm test' }, 34: { event: 'done', message: '改好了' }, 46: { source: 'codex', task_id: 'x9', event: 'error', title: '跑测试', message: 'rate_limit' } };
  let apr = null;
  for (let i = 0; i < 60; i++) {
    if (seq[i]) await post(info.token, { source: 'claude', task_id: 'demo1', ...seq[i] });
    await sleep(220);
    if (i === 24) { apr = await ev(() => window.__petExtras.agent()); }
    await pet.screenshot({ path: `${out}/rec_agent/f${String(i).padStart(3, '0')}.png`, omitBackground: true }).catch(() => {});
  }
  log('agent approval state', JSON.stringify(apr));
  log('APPROVAL CHECK', apr && apr.state === 'remind' && /等你审批/.test(apr.remind || '') && /等你审批/.test(apr.bubble || '') ? 'PASS（收到 approval 进入提醒状态）' : 'FAIL');
  log('agent after', JSON.stringify(await ev(() => window.__petExtras.agent())));
  log('agent tasks', JSON.stringify((await inv('agent_tasks', {}).catch(() => [])).map((t) => [t.id, t.event, t.title])));
  // 确认卡：填好内容进到确认卡，不点「确认发送」，过 2 秒看有没有多出任务
  await step('open agent window', () => inv('open_window', { kind: 'agent', tab: null, rect: null }));
  await sleep(3000);
  const aw = find('agent');
  if (aw) {
    hook(aw);
    const n0 = (await inv('agent_tasks', {}).catch(() => [])).length;
    log('agent confirm', JSON.stringify(await aw.evaluate(() => window.__agentWin.setDraft('冒烟测试：没点确认，不该发出去')).catch((e) => String(e))));
    await sleep(2000);
    const n1 = (await inv('agent_tasks', {}).catch(() => [])).length;
    const st = await aw.evaluate(() => window.__agentWin.stage()).catch((e) => String(e));
    await step('agent confirm shot', () => aw.screenshot({ path: `${out}/agent_confirm.png` }));
    log('CONFIRM CHECK', st === 'confirm' && n1 === n0 ? 'PASS（停在确认卡，没点确认就没发）' : `FAIL stage=${st} n0=${n0} n1=${n1}`);
    const r1 = await aw.evaluate((d) => window.__agentWin.trySend('claude-cli', d), process.cwd()).catch((e) => String(e));
    const r2 = await aw.evaluate((d) => window.__agentWin.trySend('codex-cli', d), process.cwd()).catch((e) => String(e));
    log('agent cli', JSON.stringify({ r1: String(r1).slice(0, 120), r2: String(r2).slice(0, 120) }));
    const miss = (r, n) => new RegExp(`没找到 ${n} 命令`).test(r) || !/^ERR/.test(r);
    log('CLI CHECK', miss(String(r1), 'claude') && miss(String(r2), 'codex') ? (/^ERR/.test(String(r1)) ? 'PASS（命令不存在时提示安装方法）' : 'PASS（runner 上装了命令，已在后台跑）') : 'FAIL');
    // ── 2026-12-12 派活加 WorkBuddy / DeepSeek Harness：列表、确认卡、老存档补齐、参数拼接（不含 -y）、hooks 内容、hooks 真跑一次 ──
    try {
      const pathM = await import('node:path');
      const { spawnSync } = await import('node:child_process');
      const tg = await aw.evaluate(() => window.__agentWin.targets()).catch((e) => String(e));
      log('agent targets', JSON.stringify(tg));
      const hasT = Array.isArray(tg) && tg.some((t) => t.id === 'workbuddy' && t.kind === 'workbuddy-cli') && tg.some((t) => t.id === 'dsh' && t.kind === 'dsh-cli');
      const pk1 = await aw.evaluate(() => window.__agentWin.pick('workbuddy')).catch((e) => ({ err: String(e) }));
      const pk2 = await aw.evaluate(() => window.__agentWin.pick('dsh')).catch((e) => ({ err: String(e) }));
      await step('agent confirm dsh shot', () => aw.screenshot({ path: `${out}/agent_confirm_dsh.png` }));
      log('agent pick', JSON.stringify({ pk1, pk2 }));
      const opts = (pk1.options || []).join('|');
      log('NEWTARGET CHECK', hasT && pk1.value === 'workbuddy' && pk2.value === 'dsh' && /WorkBuddy/.test(opts) && /DeepSeek Harness/.test(opts) ? 'PASS（WorkBuddy、DeepSeek Harness 在列表里，确认卡能选到）' : 'FAIL');
      const mg = await aw.evaluate(() => window.__agentWin.migrateTest()).catch((e) => ({ err: String(e) }));
      log('agent migrate', JSON.stringify(mg));
      log('MIGRATE CHECK', mg.changed && (mg.ids || []).join(',') === 'trae,claude,codex,workbuddy,dsh' && mg.claude?.name === '我的 Claude' && mg.claude?.cwd === 'D:\\p' && mg.again === false && (mg.deletedIds || []).join(',') === 'claude' ? 'PASS（老存档补上两个新目标、改过的不动、删掉的不再补）' : 'FAIL');
      const r3 = await aw.evaluate((d) => window.__agentWin.trySend('workbuddy-cli', d), process.cwd()).catch((e) => String(e));
      const r4 = await aw.evaluate((d) => window.__agentWin.trySend('dsh-cli', d), process.cwd()).catch((e) => String(e));
      log('agent cli2', JSON.stringify({ r3: String(r3).slice(0, 140), r4: String(r4).slice(0, 140) }));
      const miss2 = (r, re) => re.test(r) || !/^ERR/.test(r);
      log('CLI CHECK 2', miss2(String(r3), /没找到 codebuddy/) && miss2(String(r4), /没找到 dsh/) ? (/^ERR/.test(String(r3)) ? 'PASS（没装时提示安装方法，不自动装）' : 'PASS（runner 上装了命令，已在后台跑）') : 'FAIL');
      // 参数拼接：Rust 拼出来的真实命令
      const tmp = fs.mkdtempSync(pathM.join(os.tmpdir(), 'lele-ag-'));
      const pv = (kind, cmd = '', extra = '') => aw.evaluate(([k, c, x, e]) => window.__agentWin.preview(k, c, x, e), [kind, tmp, cmd, extra]).catch((e) => ['ERR', String(e)]);
      const a1 = await pv('workbuddy-cli');
      const a2 = await pv('workbuddy-cli', '', '--permission-mode plan');
      const a3 = await pv('dsh-cli');
      const pf = pathM.join(tmp, '.dsh', 'lele-hooks.patch.yml');
      const hf = pathM.join(tmp, '.dsh', 'lele-hooks.json');
      const hk = await aw.evaluate(() => window.__agentWin.hooks()).catch((e) => ({ err: String(e) }));
      const wr = await inv('agent_write_text', { path: pf, content: String(hk.patch || '').replace('C:\\proj\\.dsh\\lele-hooks.json', hf) }).catch((e) => 'ERR ' + e);
      const a4 = await pv('dsh-cli');
      const a5 = await pv('dsh-cli', 'npx');
      const J = (a) => JSON.stringify(a);
      log('agent args', J({ a1, a2, a3, a4, a5, wr }));
      const noY = [a1, a2, a3, a4, a5].every((a) => Array.isArray(a) && !a.some((x) => x === '-y' || x === '--yes' || /dangerously|bypassPermissions|skip-permissions/i.test(x)));
      const argsOk = J(a1) === J(['codebuddy', '-p', '--output-format', 'json', '--permission-mode', 'acceptEdits'])
        && J(a2) === J(['codebuddy', '-p', '--output-format', 'json', '--permission-mode', 'plan'])
        && J(a3) === J(['dsh', '--profile', 'headless', '--permission-mode', 'workspace-write', '--json', '-'])
        && J(a4) === J(['dsh', '--patch', pf, '--profile', 'headless', '--permission-mode', 'workspace-write', '--json', '-'])
        && J(a5) === J(['npx', '--no', '@deepseek-ai/dsh', '--patch', pf, '--profile', 'headless', '--permission-mode', 'workspace-write', '--json', '-']);
      log('ARGS CHECK', argsOk && noY ? 'PASS（codebuddy -p json acceptEdits / dsh headless workspace-write，额外参数能覆盖，没有 -y）' : `FAIL argsOk=${argsOk} noY=${noY}`);
      // hooks 配置内容
      const tokQ = `/agent-event?source=workbuddy&token=${info.token}`;
      const wb = hk.workbuddy?.hooks || {};
      const ds = hk.dsh?.hooks || {};
      const wbCmd = wb.Notification?.[0]?.hooks?.[0]?.command || '';
      const dsCmd = ds.Stop?.[0]?.hooks?.[0]?.command || '';
      const hooksOk = ['UserPromptSubmit', 'PreToolUse', 'Notification', 'Stop', 'StopFailure'].every((k) => Array.isArray(wb[k]) && wb[k][0].hooks[0].type === 'command')
        && wb.Notification[0].matcher === 'permission_prompt'
        && wbCmd.includes(`127.0.0.1:${info.port}${tokQ}`) && wbCmd.includes('"@-"')
        && ['UserPromptSubmit', 'PreToolUse', 'Stop'].every((k) => Array.isArray(ds[k]) && ds[k][0].hooks[0].type === 'command')
        && /^curl\.exe /.test(dsCmd) && dsCmd.includes(`source=dsh&token=${info.token}`)
        && /name: '@deepseek-ai\/dsh-hooks-claude-code'/.test(hk.patch || '') && (hk.patch || '').includes("configPath: 'C:\\proj\\.dsh\\lele-hooks.json'");
      log('agent hooks', J({ wbCmd: wbCmd.replace(info.token, 'TOKEN'), dsCmd: dsCmd.replace(info.token, 'TOKEN') }));
      // 写入 → 读回（WorkBuddy 项目本地配置）
      const wf = pathM.join(tmp, '.codebuddy', 'settings.local.json');
      await inv('agent_write_text', { path: wf, content: JSON.stringify(hk.workbuddy, null, 2) }).catch(() => {});
      const back = await inv('agent_read_text', { path: wf }).catch((e) => 'ERR ' + e);
      let backOk = false; try { backOk = JSON.parse(back).hooks.Stop[0].hooks[0].command === wb.Stop[0].hooks[0].command; } catch {}
      log('HOOKS CHECK', hooksOk && backOk ? 'PASS（WorkBuddy 5 个事件 + DeepSeek Harness 3 个事件 + 覆盖层，写入读回一致）' : `FAIL hooksOk=${hooksOk} backOk=${backOk}`);
      // 真跑一次 hook 命令：WorkBuddy 用 Git Bash，DeepSeek Harness 用 cmd
      const gitBash = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'].find((p) => fs.existsSync(p)) || 'bash';
      const runWb = spawnSync(gitBash, ['-c', wbCmd], { input: JSON.stringify({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'CodeBuddy needs your permission to use Bash', session_id: 'wb-smoke', cwd: tmp }), encoding: 'utf8', timeout: 15000 });
      const runDs = spawnSync(dsCmd, { shell: true, input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'dsh-smoke', cwd: tmp }), encoding: 'utf8', timeout: 15000 });
      await sleep(1200);
      const tl = await inv('agent_tasks', {}).catch(() => []);
      const tWb = tl.find((t) => t.id === 'workbuddy:wb-smoke');
      const tDs = tl.find((t) => t.id === 'dsh:dsh-smoke');
      log('agent hookrun', J({ bash: gitBash, wb: [runWb.status, (runWb.stdout || '').slice(0, 40), (runWb.stderr || '').slice(0, 120)], ds: [runDs.status, (runDs.stdout || '').slice(0, 40), (runDs.stderr || '').slice(0, 120)], tWb: tWb && [tWb.event, tWb.message], tDs: tDs && tDs.event }));
      log('HOOKRUN CHECK', tWb?.event === 'approval' && tDs?.event === 'done' ? 'PASS（WorkBuddy 审批 hook → 等你审批，DeepSeek Harness Stop hook → 做完了）' : 'FAIL');
      await sleep(600);
      await pet.screenshot({ path: `${out}/agent_wb_approval.png`, omitBackground: true }).catch(() => {});
    } catch (e) { log('NEWTARGET CHECK', 'FAIL 异常 ' + String(e)); }
    // ── 2026-12-13 一句话里点名 / 接着做 / TRAE 做完回报 ──
    const J2 = (a) => JSON.stringify(a);
    try {
      const T = [{ id: 'trae', kind: 'trae-gui', name: 'TRAE 宝' }, { id: 'trae2', kind: 'trae-gui', name: 'TRAE 2' }, { id: 'claude', kind: 'claude-cli', name: 'Claude Code' }, { id: 'codex', kind: 'codex-cli', name: 'Codex' }, { id: 'workbuddy', kind: 'workbuddy-cli', name: 'WorkBuddy' }, { id: 'dsh', kind: 'dsh-cli', name: 'DeepSeek Harness' }];
      const S = [['让 Codex 把第三章改成表格', 'codex', '把第三章改成表格'], ['@Claude 修一下登录 bug', 'claude', '修一下登录 bug'], ['交给 WorkBuddy：整理下载文件夹', 'workbuddy', '整理下载文件夹'], ['给 TRAE 宝 写个番茄钟页面', 'trae', '写个番茄钟页面'], ['给TRAE 2做个首页', 'trae2', '做个首页'], ['让 trae 改一下样式', 'trae2', '改一下样式'], ['让 deepseek 看看日志', 'dsh', '看看日志'], ['整理一下周报，交给 Codex', 'codex', '整理一下周报'], ['把给 codex 的说明写清楚', null, null]];
      const got = await aw.evaluate(([S, T]) => S.map(([x]) => window.__agentWin.route(x, T, { 'trae-gui': 'trae2' }, 'claude')), [S, T]);
      const bad = S.filter((x, i) => (x[1] === null ? got[i] !== null : !(got[i] && got[i].id === x[1] && got[i].text === x[2]))).map((x) => x[0]);
      const amb = !!(got[5] && /有 2 个/.test(got[5].note));
      const card = await aw.evaluate(() => { window.__agentWin.setDraft('让 Codex 把第三章改成表格'); return window.__agentWin.card(); });
      await step('agent route shot', () => aw.screenshot({ path: `${out}/agent_route.png` }));
      log('agent route', J2({ got: got.map((g) => g && [g.id, g.text]), card }));
      const cardOk = card.stage === 'confirm' && card.target === 'codex' && card.text === '把第三章改成表格' && /已选 Codex/.test(card.note) && !card.locked;
      log('ROUTE CHECK', !bad.length && amb && cardOk ? `PASS（${S.length} 条样例：点名选对目标并去掉点名的字、同类型多个按上次用的选并提示、正文里提到的名字不误认；确认卡选上 Codex）` : 'FAIL ' + J2({ bad, amb, cardOk }));
    } catch (e) { log('ROUTE CHECK', 'FAIL 异常 ' + String(e)); }
    try {
      const pathM = await import('node:path');
      const tmp2 = fs.mkdtempSync(pathM.join(os.tmpdir(), 'lele-rs-'));
      const pv = (kind, resume) => aw.evaluate(([k, c, r]) => window.__agentWin.preview(k, c, '', '', r), [kind, tmp2, resume]).catch((e) => ['ERR', String(e)]);
      const r1 = await pv('claude-cli', 'S-cc1'); const r2 = await pv('codex-cli', '0199a213-81c0'); const r3 = await pv('workbuddy-cli', 'wb-1'); const r4 = await pv('dsh-cli', 'session-abc');
      const r5 = await pv('claude-cli', ''); const r6 = await pv('codex-cli', ''); const r7 = await pv('claude-cli', 'bad id;&');
      log('agent resume args', J2({ r1, r2, r3, r4, r5, r6, r7 }));
      const argsOk = J2(r1) === J2(['claude', '-p', '--output-format', 'json', '--resume', 'S-cc1'])
        && J2(r2) === J2(['codex', 'exec', '--json', 'resume', '0199a213-81c0', '-'])
        && J2(r3) === J2(['codebuddy', '-p', '--output-format', 'json', '--permission-mode', 'acceptEdits', '--resume', 'wb-1'])
        && J2(r4) === J2(['dsh', '--profile', 'headless', '--permission-mode', 'workspace-write', '--json', '--session-id', 'session-abc', '-'])
        && J2(r5) === J2(['claude', '-p', '--output-format', 'json']) && J2(r6) === J2(['codex', 'exec', '--json', '-']) && J2(r7) === J2(r5);
      const P = (kind, args, lines) => inv('agent_parse_output', { kind, args: args.slice(1), stdout: lines.map((x) => JSON.stringify(x)).join('\n') }).catch((e) => ({ err: String(e) }));
      const p1 = await P('claude-cli', r1, [{ type: 'result', subtype: 'success', is_error: false, result: '改好了', session_id: 'S-cc2' }]);
      const p2 = await P('codex-cli', r6, [{ type: 'thread.started', thread_id: '0199a213-81c0' }, { type: 'turn.started' }, { type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: '仓库有三个目录' } }, { type: 'turn.completed', usage: {} }]);
      const p3 = await P('workbuddy-cli', r3, [{ type: 'result', result: '整理好了', session_id: 'wb-2', is_error: false }]);
      const p4 = await P('dsh-cli', r4, [{ type: 'session', sessionId: 'session-xyz', cwd: 'C:\\x' }, { type: 'text', text: '中间' }, { type: 'final', sessionId: 'session-xyz', reason: null, text: '测试都过了' }]);
      const p5 = await P('codex-cli', r6, [{ type: 'thread.started', thread_id: 't9' }, { type: 'turn.failed', error: { message: 'rate limit' } }]);
      log('agent resume parse', J2({ p1, p2, p3, p4, p5 }));
      const parseOk = p1.session === 'S-cc2' && p1.text === '改好了' && !p1.is_err && p2.session === '0199a213-81c0' && p2.text === '仓库有三个目录' && p3.session === 'wb-2' && p4.session === 'session-xyz' && p4.text === '测试都过了' && p5.is_err === true && p5.session === 't9';
      // 任务卡上的「↩ 接着做」：有会话号的 → 目标锁定的确认卡；没会话号的 → 提示开新对话
      await post(info.token, { source: 'claude-cli', task_id: 'runSmokeR', session: 'S-cc2', event: 'done', title: '把第三章改成表格', message: '改好了' });
      await post(info.token, { source: 'codex-cli', task_id: 'runSmokeN', event: 'done', title: '没会话号的任务', message: '好了' });
      await sleep(1200);
      const b1 = await aw.evaluate(() => window.__agentWin.resumeBtn('claude-cli:runSmokeR'));
      const b2 = await aw.evaluate(() => window.__agentWin.resumeBtn('codex-cli:runSmokeN'));
      const clicked = await aw.evaluate(() => window.__agentWin.resumeTask('claude-cli:runSmokeR'));
      await sleep(400);
      const rc = await aw.evaluate(() => window.__agentWin.card());
      await step('agent resume shot', () => aw.screenshot({ path: `${out}/agent_resume.png` }));
      await aw.evaluate(() => document.querySelector('[data-ag=back]')?.click());
      log('agent resume ui', J2({ b1, b2, clicked, rc }));
      const uiOk = b1?.has && !b1.hint && b2?.has && /没拿到会话号/.test(b2.hint) && clicked && rc.stage === 'confirm' && rc.locked && rc.target === 'claude' && rc.resume === 'claude-cli:runSmokeR' && /同一段对话/.test(rc.hint);
      log('RESUME CHECK', argsOk && parseOk && uiOk ? 'PASS（Claude --resume / Codex exec resume / WorkBuddy --resume / DeepSeek Harness --session-id 命令拼对，四家输出都取到会话号，坏会话号不拼；任务卡「接着做」→ 目标锁定的确认卡，没会话号的提示开新对话）' : 'FAIL ' + J2({ argsOk, parseOk, uiOk }));
    } catch (e) { log('RESUME CHECK', 'FAIL 异常 ' + String(e)); }
    try {
      const { spawnSync } = await import('node:child_process');
      const tid = 'gsmoke' + Date.now().toString(36);
      await inv('agent_fake_sent', { source: 'trae', tid, name: 'TRAE 宝', target: 'trae' });
      await sleep(800);
      const t0 = (await inv('agent_tasks', {}).catch(() => [])).find((t) => t.id === 'trae:' + tid);
      const note = await aw.evaluate(([i, id]) => window.__agentWin.reportNote(i, 'trae', id), [info, tid]);
      const gt = await aw.evaluate(([i, id]) => [window.__agentWin.guiText({ id: 'trae', kind: 'trae-gui', name: 'TRAE 宝', cwd: '' }, '写个页面', i, id), window.__agentWin.guiText({ id: 'trae', kind: 'trae-gui', name: 'TRAE 宝', cwd: '', noreport: true }, '写个页面', i, id)], [info, tid]);
      const line = String(note).split('\n').find((l) => l.startsWith('Invoke-RestMethod')) || '';
      const sum = '首页做好了，三个按钮都能点';
      const ps = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(line.replace('一句话总结', sum), 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 20000 });
      await sleep(1500);
      const t1 = (await inv('agent_tasks', {}).catch(() => [])).find((t) => t.id === 'trae:' + tid);
      const pa = await ev(() => window.__petExtras.agent());
      await pet.screenshot({ path: `${out}/agent_trae_done.png`, omitBackground: true }).catch(() => {});
      // curl 写法（Git Bash）：出错回报
      const tid2 = tid + 'b';
      await inv('agent_fake_sent', { source: 'trae', tid: tid2, name: 'TRAE 宝', target: 'trae' });
      const nl = String(note).split('\n'); const ci0 = nl.findIndex((l) => l.startsWith('curl -s'));
      const cl = (ci0 >= 0 ? nl.slice(ci0, ci0 + 3).join('\n') : '').split(tid).join(tid2).replace('"event":"done"', '"event":"error"').replace('一句话总结', '端口被占了');
      const gb = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'].find((x) => fs.existsSync(x));
      // 写成 UTF-8 的 .sh 再跑（终端里敲命令也是 UTF-8 进 bash；直接 bash -c 传参在英文系统 runner 上中文会变问号）
      const shf = (await import('node:path')).join(os.tmpdir(), `lele-cb-${tid2}.sh`);
      fs.writeFileSync(shf, cl + '\n', 'utf8');
      const cr = gb ? spawnSync(gb, [shf], { encoding: 'utf8', timeout: 20000, env: { ...process.env, LANG: 'C.UTF-8' } }) : null;
      await sleep(1200);
      const t2 = (await inv('agent_tasks', {}).catch(() => [])).find((t) => t.id === 'trae:' + tid2);
      await sleep(400);
      await step('agent callback shot', () => aw.screenshot({ path: `${out}/agent_callback.png` }));
      log('agent callback', J2({ t0: t0 && [t0.event, t0.wait], ps: [ps.status, (ps.stdout || '').slice(0, 60), (ps.stderr || '').slice(0, 200)], t1: t1 && [t1.event, t1.message, t1.reported], bubble: pa?.bubble, curl: cr ? [cr.status, (cr.stderr || '').slice(0, 120)] : 'no git bash', t2: t2 && [t2.event, t2.message], noteHasId: String(note).includes(tid), withNote: String(gt[0]).length > 20 && String(gt[0]).includes('agent-event'), noNote: gt[1] === '写个页面' }).split(info.token).join('TOKEN'));
      const ok = t0?.event === 'sent' && t1?.event === 'done' && t1.message === sum && t1.reported && /做完了/.test(pa?.bubble || '') && String(note).includes(tid) && String(gt[0]).includes('/agent-event') && gt[1] === '写个页面' && (!gb || (t2?.event === 'error' && t2.message === '端口被占了'));
      log('TRAE CALLBACK CHECK', ok ? `PASS（已发送 → 照说明里的 PowerShell 命令回报 → 做完了，中文总结不乱码，桌宠冒泡${gb ? '；Git Bash curl 写法回报出错也认' : ''}；关掉「让它做完回报」不加说明）` : 'FAIL');
    } catch (e) { log('TRAE CALLBACK CHECK', 'FAIL 异常 ' + String(e)); }
    // 自检留下的任务清掉（「已发送」的不算结束，「清除已结束的」不会清它，后面光球自检要小列表是空的）
    for (const t of await inv('agent_tasks', {}).catch(() => [])) if (/^trae:gsmoke|^(claude|codex)-cli:runSmoke/.test(t.id)) await inv('agent_clear', { id: t.id }).catch(() => {});
    await sleep(800);
    await step('agent tasks shot', () => aw.screenshot({ path: `${out}/agent_tasks.png` }));
    await step('close agent', () => inv('close_window', { label: 'agent' }));
  } else log('agent window? false');
  await step('open settings agent', () => inv('open_window', { kind: 'settings', tab: 'agent', rect: null }));
  await sleep(3000);
  { const sw = find('settings'); if (sw) { hook(sw); log('agent set', await sw.evaluate(() => document.querySelector('#pvBody h1')?.textContent + ' | ' + [...document.querySelectorAll('.ag-tc')].length + ' 个目标').catch((e) => String(e))); log('TITLE CHECK', await sw.evaluate(() => { const h1 = document.querySelector('#pvBody h1')?.textContent || ''; const dup = [...document.querySelectorAll('#pvBody h2')].some((h) => h.textContent.trim() === h1.trim()); const names = [...document.querySelectorAll('.ag-tc [data-agf=name]')].map((i) => i.value); return !dup && names.includes('WorkBuddy') && names.includes('DeepSeek Harness') && /实验性/.test(document.body.textContent) ? 'PASS（标题不重复，设置里有两个新目标和「实验性」说明）' : 'FAIL ' + h1 + ' ' + names.join(','); }).catch((e) => 'FAIL ' + String(e))); log('GUI SET CHECK', await sw.evaluate(async () => { const lb = document.querySelector('[data-agset=listwin]'); const ck = document.querySelector('.ag-tc [data-agf=noreport]'); if (!lb || !ck) return 'FAIL 没有按钮/开关'; lb.click(); await new Promise((r) => setTimeout(r, 1500)); const t = document.body.textContent || ''; return ck.checked && /列出当前 TRAE 窗口/.test(t) && /让它做完回报/.test(t) && /允许它运行终端命令/.test(t) && (/没找到 TRAE 窗口/.test(t) || !!document.querySelector('[data-agset=pickwin]')) ? 'PASS（「列出当前 TRAE 窗口」能点、「让它做完回报」默认开、有终端命令提示）' : 'FAIL ' + ck.checked; }).catch((e) => 'FAIL ' + String(e))); await step('settings agent shot', () => sw.screenshot({ path: `${out}/settings_agent.png`, fullPage: true })); await step('close settings agent', () => inv('close_window', { label: 'settings' })); } }
  await step('menu agent', () => pet.evaluate(() => window.__petExtras.menu(true)));
  await sleep(600);
  log('menu has 派活', await ev(() => !!document.querySelector('#menu [data-act=agent]')));
  await pet.evaluate(() => window.__petExtras.menu(false)).catch(() => {});
}
// ── 2026-12-12 语音对话光球：没填 Key 的提示、四态切换、字幕最多两行、打断、确认简卡、rec_orb 录像 ──
{
  await step('open orb', () => inv('open_window', { kind: 'orb', tab: null, rect: null }));
  await sleep(3000);
  const ow = find('orb');
  log('orb window?', !!ow);
  if (ow) {
    hook(ow);
    const oe = (fn, a) => ow.evaluate(fn, a).catch((e) => 'ERR ' + String(e));
    const hint = await oe(() => window.__orb.hint());
    log('ORB HINT CHECK', /还没填语音识别的 Key/.test(String(hint)) ? 'PASS（没填 Key 给大白话提示，没崩）' : 'FAIL ' + String(hint).slice(0, 80));
    await step('orb hint shot', () => ow.screenshot({ path: `${out}/orb_hint.png`, omitBackground: true }));
    log('orb mic', await oe(() => window.__orb.micTest()));
    fs.mkdirSync(`${out}/rec_orb`, { recursive: true });
    const meta = [];
    let fi = 0;
    const snap = async (cap) => { const f = `f${String(fi).padStart(3, '0')}.png`; await ow.screenshot({ path: `${out}/rec_orb/${f}`, omitBackground: true }).catch(() => {}); meta.push({ f, cap, t: Date.now() }); fi++; };
    const states = [];
    await oe(() => { document.querySelector('#orbHint')?.classList.remove('on'); return window.__orb.force('idle'); });
    for (let i = 0; i < 18; i++) { await sleep(330); await snap('待机：约 6 秒一次慢呼吸'); }
    states.push(await oe(() => window.__orb.force('listen')));
    await oe(() => { window.__orb.fakeLevel(true); window.__orb.you('明天下午三点提醒我交督导材料'); });
    for (let i = 0; i < 12; i++) { await sleep(200); await snap('听：跟着麦克风音量起伏'); }
    await oe(() => window.__orb.fakeLevel(false));
    states.push(await oe(() => window.__orb.force('think')));
    for (let i = 0; i < 12; i++) { await sleep(250); await snap('想：光圈缓慢旋转收拢'); }
    states.push(await oe(() => window.__orb.simSpeak('好的，明天下午三点交督导材料，我记下了。到时候提前十分钟提醒你，记得带上附件，别太累啦。', 6000)));
    let maxLines = 0, maxLv = 0, pages = 0;
    for (let i = 0; i < 22; i++) {
      await sleep(220);
      await snap('说：跟着声音脉动，字幕逐字浮现');
      const r = await oe(() => ({ l: window.__orb.lines().length, lv: window.__orb.level(), p: window.__orb.pages() }));
      if (r && typeof r === 'object') { maxLines = Math.max(maxLines, r.l); maxLv = Math.max(maxLv, r.lv); pages = Math.max(pages, r.p); }
    }
    for (let i = 0; i < 6; i++) { await sleep(300); await snap('说完回到待机'); }
    fs.writeFileSync(`${out}/rec_orb/meta.json`, JSON.stringify(meta));
    log('orb states', states.join('>'), 'speak level max', maxLv.toFixed(3), 'end', await oe(() => window.__orb.state()));
    log('ORB STATE CHECK', states.join('>') === 'listen>think>speak' ? 'PASS（待机→听→想→说，说完回 ' + (await oe(() => window.__orb.state())) + '）' : 'FAIL ' + states.join('>'));
    log('ORB CAPTION CHECK', maxLines >= 1 && maxLines <= 2 && pages >= 2 ? `PASS（长句分 ${pages} 页，每页最多 ${maxLines} 行）` : `FAIL lines=${maxLines} pages=${pages}`);
    await oe(() => window.__orb.simSpeak('这句话说到一半会被打断。', 5000));
    await sleep(800);
    const before = await oe(() => window.__orb.state());
    await oe(() => window.__orb.tap());
    await sleep(500);
    const ist = await oe(() => ({ st: window.__orb.state(), sp: window.__orb.speaking() }));
    log('ORB INTERRUPT CHECK', before === 'speak' && ist && ist.st !== 'speak' && !ist.sp ? `PASS（说话中点一下停下，现在 ${ist.st}）` : 'FAIL ' + JSON.stringify({ before, ist }));
    const cd = await oe(() => window.__orb.card('提醒我明天下午3点交督导材料'));
    log('orb card', JSON.stringify(cd));
    log('ORB CARD CHECK', cd && cd.card && /交督导材料/.test(cd.card[1]) ? 'PASS（「提醒我…」出确认简卡，没点确认不记）' : 'FAIL');
    await sleep(600);
    await step('orb card shot', () => ow.screenshot({ path: `${out}/orb_card.png`, omitBackground: true }));
    // 2026-12-12 光球外观：切到网格光球蓝/橙各截一帧（说话态，火花多），再切回原来的样式
    {
      const looks = [];
      for (const th of ['blue', 'orange']) {
        const r = await oe((t) => window.__orb.look('mesh', t), th);
        await oe(() => { window.__orb.force('listen'); window.__orb.fakeLevel(true); });
        await sleep(1500);
        const st = await oe(() => window.__orb.meshStats());
        await step(`orb mesh ${th} shot`, () => ow.screenshot({ path: `${out}/orb_mesh_${th}.png`, omitBackground: true }));
        await oe(() => window.__orb.fakeLevel(false));
        looks.push({ th, r, st });
      }
      const back = await oe(() => window.__orb.look('classic'));
      await oe(() => window.__orb.force('idle'));
      log('orb looks', JSON.stringify(looks), 'back', JSON.stringify(back));
      const ok = looks.every((x) => x.r && x.r.look === 'mesh' && x.r.theme === x.th && x.st && x.st.theme === x.th && x.st.edges > 300 && x.st.sparks > 0) && back && back.look === 'classic';
      log('ORB LOOK CHECK', ok ? `PASS（网格光球蓝/橙即时切换，火花 ${looks.map((x) => x.st.sparks).join('/')} 个，每帧 ${looks.map((x) => x.st.cost).join('/')}ms，切回原来的样式）` : 'FAIL ' + JSON.stringify(looks).slice(0, 300));
    }
    // 2026-12-15 光球重做：WebGL 三套（流光丝/光环/虹彩液态）各截四态；WebGL 建不起来会退回「原来的样式」（look 变 classic，记 FALLBACK 不算 FAIL）
    {
      const res = [];
      fs.mkdirSync(`${out}/rec_orb3`, { recursive: true });
      for (const lk of ['strands', 'halo', 'iris']) {
        const r = await oe((l) => window.__orb.look(l), lk);
        for (const st of ['idle', 'listen', 'think', 'speak']) {
          await oe((st) => { window.__orb.force(st); window.__orb.fakeLevel(st === 'listen' || st === 'speak'); }, st);
          await sleep(900);
          await step(`orb3 ${lk} ${st} shot`, () => ow.screenshot({ path: `${out}/rec_orb3/${lk}_${st}.png`, omitBackground: true }));
        }
        await oe(() => { window.__orb.fakeLevel(false); window.__orb.force('idle'); });
        res.push({ lk, got: r && r.look });
      }
      log('orb3 looks', JSON.stringify(res));
      const ok = res.every((x) => x.got === x.lk);
      const fb = res.every((x) => x.got === 'classic');
      log('ORB GL CHECK', ok ? 'PASS（流光丝/光环/虹彩液态 WebGL 即时切换，四态截图在 rec_orb3/）' : fb ? 'FALLBACK（这台 runner 没有 WebGL，三套都退回原来的样式，没报错）' : 'FAIL ' + JSON.stringify(res));
      await oe(() => window.__orb.look('strands'));
    }
    await step('close orb', () => inv('close_window', { label: 'orb' }));
  }
  await step('menu orb', () => pet.evaluate(() => window.__petExtras.menu(true)));
  await sleep(500);
  log('menu has 语音对话', await pet.evaluate(() => !!document.querySelector('#menu [data-act=orb]')).catch((e) => String(e)));
  await pet.evaluate(() => window.__petExtras.menu(false)).catch(() => {});
}
// ── 2026-12-13 光球放进角色列表：选「光球」→ 桌宠里画光球、不进走路/键盘/桌前；单击开语音小窗；小窗的听/想/说同步过来；不支持的动作安全跳过；切回原角色 ──
if (pet) {
  const pe = (fn, a) => pet.evaluate(fn, a).catch((e) => 'ERR ' + String(e));
  const tray = (c) => pet.evaluate((c) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'tray', payload: 'char:' + c }), c);
  const errs0 = [];
  const onErr = (e) => errs0.push(String(e));
  pet.on('pageerror', onErr);
  const backTo = 'lele';
  const bad = [];
  try {
    // 先在设置的角色列表里看到「光球」和它的缩略图
    await step('orbchar open settings look', () => inv('open_window', { kind: 'settings', tab: 'look', rect: null }));
    await sleep(2500);
    const sw = find('settings');
    if (sw) {
      hook(sw);
      const card = await sw.evaluate(() => { const b = document.querySelector('.char-card[data-char=orb]'); const pv = b?.querySelector('.char-prev'); return b ? { name: b.querySelector('b')?.textContent, bg: (pv?.style.backgroundImage || '').slice(0, 30) } : null; }).catch((e) => 'ERR ' + String(e));
      log('orbchar card', JSON.stringify(card));
      if (!card || typeof card !== 'object' || card.name !== '光球' || !/data:image\/png/.test(card.bg)) bad.push('card');
      await sw.evaluate(() => document.querySelector('.char-card[data-char=orb]')?.scrollIntoView({ block: 'center' })).catch(() => {});
      await sleep(300);
      await step('orbchar settings shot', () => sw.screenshot({ path: `${out}/settings_orbchar.png` }));
      // 在列表里点「光球」= 真的选它
      await step('click orbchar card', () => sw.click('.char-card[data-char=orb]', { timeout: 5000 }));
      await sleep(1500);
      await step('close settings orbchar', () => inv('close_window', { label: 'settings' }));
    } else { bad.push('nosettings'); await step('orbchar tray', () => tray('orb')); }
    await sleep(1500);
    await pe(() => window.__petExtras.orbChar());
    await sleep(800);
    const a = await pe(() => window.__petExtras.orbChar());
    log('orbchar pet', JSON.stringify(a));
    if (!a || !a.on || !/is-orbchar/.test(a.cls) || a.view !== 'stand' || a.roam || !a.drawn || a.kbd || a.desk || !/^none$|^$/.test(a.body || '')) bad.push('pet');
    // 前面派活自检留下的「等你审批」提醒和小列表先清掉（提醒气泡优先级比说话高，会盖住要看的那句）
    await pe(() => { const b = document.createElement('button'); b.dataset.act = 'ack'; document.querySelector('#petRoot').appendChild(b); b.click(); b.remove(); });
    await inv('agent_clear', { id: null }).catch(() => {});
    await sleep(800);
    await step('pet orbchar shot', () => pet.screenshot({ path: `${out}/pet_orbchar.png`, omitBackground: true }));
    // 不支持的：🎬 动作、手模式、叫伙伴 → 只冒一句，不报错
    for (const act of ['acts', 'bar-fun', 'bar-hand', 'buddy']) {
      const r = await pe((act) => { const b = document.createElement('button'); b.dataset.act = act; document.querySelector('#petRoot').appendChild(b); b.click(); b.remove(); return document.querySelector('#bubble')?.innerText || ''; }, act);
      await sleep(200);
      if (!/光球没有这些动作/.test(String(r))) bad.push('skip:' + act + ':' + String(r).slice(0, 30));
    }
    // 右键菜单：光球角色才有「光球样式」一行（5 个），点「光环」立刻换
    {
      await pe(() => window.__petExtras.menu(true));
      await sleep(500);
      const row = await pe(() => [...document.querySelectorAll('#menu .m-orbrow [data-act=orb-look]')].map((b) => b.dataset.look));
      await step('pet orbchar menu shot', () => pet.screenshot({ path: `${out}/pet_orbchar_menu.png`, omitBackground: true }));
      await pe(() => document.querySelector('#menu [data-act=orb-look][data-look=halo]')?.click());
      await sleep(900);
      const on = await pe(() => document.querySelector('#menu [data-act=orb-look].on')?.dataset.look || '');
      await pe(() => document.querySelector('#menu [data-act=orb-look][data-look=strands]')?.click());
      await sleep(500);
      await pe(() => window.__petExtras.menu(false));
      log('orbchar menu looks', JSON.stringify(row), 'after click', on);
      if (!Array.isArray(row) || row.length !== 5 || on !== 'halo') bad.push('menu:' + JSON.stringify(row) + on);
    }
    const fx = await pe(() => { window.__play?.act('row-3', 800); return window.__play?.state(); });
    log('orbchar fx', JSON.stringify(fx));
    // 小窗的听/想/说同步到桌宠里的光球（模拟心跳），2 秒没心跳回待机
    const sync = [];
    for (const s of ['listen', 'think', 'speak']) sync.push(await pe((s) => window.__petExtras.orbRemote(s, 0.6), s));
    await sleep(700);
    await step('pet orbchar speak shot', () => pet.screenshot({ path: `${out}/pet_orbchar_speak.png`, omitBackground: true }));
    await sleep(2200);
    const after = await pe(() => window.__petExtras.orbChar().state);
    log('orbchar sync', sync.join('>'), 'after 2.6s', after);
    if (sync.join('>') !== 'listen>think>speak' || after !== 'idle') bad.push('sync');
    // 单击 → 语音对话小窗打开，小窗进听/想时桌宠这边真的收到
    await pe(() => window.__petExtras.petClick());
    await sleep(3000);
    const ow = find('orb');
    log('orbchar orb window?', !!ow);
    if (!ow) bad.push('click');
    else {
      hook(ow);
      await ow.evaluate(() => { window.__orb.force('think'); }).catch(() => {});
      await sleep(900);
      const got = await pe(() => window.__petExtras.orbChar().state);
      log('orbchar real sync', got);
      if (got !== 'think') bad.push('realsync:' + got);
      await ow.evaluate(() => window.__orb.force('idle')).catch(() => {});
      await step('close orb orbchar', () => inv('close_window', { label: 'orb' }));
    }
  } catch (e) { bad.push('ex:' + String(e).slice(0, 80)); }
  // 切回原角色
  await step('orbchar back ' + backTo, () => tray(backTo));
  await sleep(1500);
  const back = await pe(() => window.__petExtras.orbChar());
  log('orbchar back', JSON.stringify(back));
  if (!back || back.on || /is-orbchar/.test(back.cls || '') || back.drawn) bad.push('back');
  pet.off('pageerror', onErr);
  if (errs0.length) bad.push('pageerror:' + errs0.join('|').slice(0, 120));
  log('ORB CHAR CHECK', bad.length ? 'FAIL ' + bad.join(',') : 'PASS（角色列表有光球+代码画缩略图，选中后只画光球、不走路不打键盘，单击开语音小窗，听/想/说同步、没心跳回待机，动作/手模式/伙伴安全跳过，切回乐乐正常）');
}
// ── 2026-12-15 桌面壁纸：图片（设→读回→恢复）；视频窗口能建、挂在桌面上（父窗口非空、是 Progman/WorkerW）、真的在播；关掉后窗口没了 ──
if (pet) {
  const bad = [];
  const pe = (fn, a) => pet.evaluate(fn, a).catch((e) => ({ err: String(e).slice(0, 200) }));
  const norm = (p) => String(p || '').replace(/^\\\\\?\\/, '').toLowerCase();
  try {
    const img = await pe(async () => {
      const I = (c, a, o) => window.__TAURI_INTERNALS__.invoke(c, a, o);
      const out = {};
      out.info0 = await I('wall_info');
      const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540;
      const g = cv.getContext('2d'); const gr = g.createLinearGradient(0, 0, 960, 540); gr.addColorStop(0, '#4f8cff'); gr.addColorStop(1, '#ff7a59');
      g.fillStyle = gr; g.fillRect(0, 0, 960, 540); g.fillStyle = '#fff'; g.font = 'bold 64px sans-serif'; g.fillText('LELE WALL IMAGE', 180, 290);
      const png = new Uint8Array(await (await new Promise((r) => cv.toBlob(r, 'image/png'))).arrayBuffer());
      out.path = await I('wall_import', png, { headers: { 'x-ext': 'png' } });
      out.back = await I('wall_set_image', { path: out.path, fit: 'fit' });
      out.info1 = await I('wall_info');
      return out;
    });
    log('wall image', JSON.stringify(img));
    await sleep(1500);
    desk('wall_image');
    if (!img || img.err || norm(img.info1?.current) !== norm(img.path)) bad.push('image-set');
    const rs = await pe(async () => { const I = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a); const back = await I('wall_restore'); return { back, info: await I('wall_info') }; });
    log('wall restore', JSON.stringify(rs));
    if (!rs || rs.err || norm(rs.info?.current) === norm(img?.path) || rs.info?.original) bad.push('restore');
    await sleep(800);
    desk('wall_restored');
    // 视频：页面里用 MediaRecorder 录 3 秒会动的 webm，导入后开视频壁纸
    const vid = await pe(async () => {
      const I = (c, a, o) => window.__TAURI_INTERNALS__.invoke(c, a, o);
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360;
      const g = cv.getContext('2d');
      const st = cv.captureStream(30);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ? 'video/webm;codecs=vp8' : 'video/webm';
      const rec = new MediaRecorder(st, { mimeType: mime });
      const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      let t0 = performance.now(), run = true;
      const draw = () => { if (!run) return; const t = (performance.now() - t0) / 1000; g.fillStyle = `hsl(${(t * 120) % 360},70%,45%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.beginPath(); g.arc(320 + Math.cos(t * 3) * 200, 180 + Math.sin(t * 3) * 100, 40, 0, 7); g.fill(); g.font = 'bold 40px sans-serif'; g.fillText('LELE VIDEO WALL', 150, 60); setTimeout(draw, 33); };
      draw(); rec.start(200);
      await new Promise((r) => setTimeout(r, 3000));
      await new Promise((r) => { rec.onstop = r; rec.stop(); }); run = false;
      const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
      const path = await I('wall_import', bytes, { headers: { 'x-ext': 'webm' } });
      const d = JSON.parse(await I('store_load'));
      d.settings = d.settings || {};
      d.settings.wall = { ...(d.settings.wall || {}), mode: 'video', video: path, layout: 'primary', vfit: 'fill', muted: true, pauseFull: false, pausePomo: false, pauseSaver: false };
      await I('store_save', { data: JSON.stringify(d), source: 'smoke' });
      const stats = await I('wall_video_start', { layout: 'primary' });
      return { size: bytes.length, path, stats };
    });
    log('wall video start', JSON.stringify(vid));
    const s0 = vid?.stats?.[0];
    if (!vid || vid.err || !s0 || !s0.parent || !/^(Progman|WorkerW)$/.test(s0.parent_class)) bad.push('attach');
    await sleep(5000);
    const ww = find('wall');
    log('wall window?', !!ww);
    let vs1 = null, vs2 = null;
    if (ww) {
      hook(ww);
      vs1 = await ww.evaluate(() => window.__wall?.state()).catch((e) => String(e));
      await sleep(1500);
      vs2 = await ww.evaluate(() => window.__wall?.state()).catch((e) => String(e));
      await step('wall page shot', () => ww.screenshot({ path: `${out}/wall_video_page.png` }));
    } else bad.push('nowin');
    log('wall video state', JSON.stringify(vs1), JSON.stringify(vs2));
    if (!vs2 || typeof vs2 !== 'object' || !(vs2.vw > 0) || vs2.paused || !(vs2.t !== vs1?.t)) bad.push('play');
    const st1 = await inv('wall_video_status').catch((e) => String(e));
    log('wall status', JSON.stringify(st1));
    desk('wall_video');
    // 右键菜单里有快捷开关
    await pe(() => window.__petExtras?.menu(true));
    await sleep(400);
    const hasMenu = await pet.evaluate(() => document.querySelector('#menu [data-act=wall]')?.textContent || '').catch(() => '');
    await pe(() => window.__petExtras?.menu(false));
    log('wall menu', hasMenu);
    if (!/关掉桌面壁纸/.test(hasMenu)) bad.push('menu');
    await step('wall video stop', () => inv('wall_video_stop'));
    await sleep(1500);
    const st2 = await inv('wall_video_status').catch((e) => String(e));
    log('wall after stop', JSON.stringify(st2), 'page?', !!find('wall'));
    if (!Array.isArray(st2) || st2.length || find('wall')) bad.push('stop');
    desk('wall_stopped');
  } catch (e) { bad.push('ex:' + String(e).slice(0, 80)); }
  // 收尾：设置改回关闭、壁纸换回原来的（失败了也要做）
  await pe(async () => { const I = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a); const d = JSON.parse(await I('store_load')); if (d.settings?.wall) d.settings.wall.mode = 'off'; await I('store_save', { data: JSON.stringify(d), source: 'smoke' }); await I('wall_restore'); });
  log('WALLPAPER CHECK', bad.length ? 'FAIL ' + bad.join(',') : 'PASS（图片壁纸设上、读回一致、恢复原壁纸；视频窗口挂到桌面（父窗口 Progman/WorkerW）、在播，关掉后窗口没了；右键菜单有开关）');
}
// ── 2026-12-15 状态数值（默认关、开了按时间掉/吃饭回升/低了冒泡/右键能看）、打开软件就开工（喂假前台进程 → 2 分钟问番茄、离开收卡、列开着的软件）、派活没点名自动选目标 ──
if (pet) {
  const J3 = (a) => JSON.stringify(a);
  const pe = (fn, a) => pet.evaluate(fn, a).catch((e) => ({ err: String(e).slice(0, 200) }));
  const setS = (patch) => pe(async (p) => { const I = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a); const d = JSON.parse(await I('store_load')); d.settings = { ...d.settings, ...p.settings }; if ('vitals' in p) d.vitals = p.vitals; await I('store_save', { data: JSON.stringify(d), source: 'smoke' }); return true; }, patch);
  // 状态数值
  const bad = [];
  try {
    const v0 = await pe(() => window.__vitals?.state());
    if (!v0 || v0.err || v0.cfg.on !== false || v0.line !== '') bad.push('default-on');
    const t = Date.now();
    await setS({ settings: { vitals: { on: true } }, vitals: { hunger: 50, mood: 50, energy: 50, favor: 50, xp: 0, at: t - 2 * 3600e3, mealAt: t, waterAt: t, roundKey: '', petAt: 0, chatAt: t, warned: {} } });
    await sleep(1500);
    const s1 = await pe(() => window.__vitals.settle());
    log('vitals settle', J3(s1));
    if (!s1 || s1.err || !(s1.hunger < 50) || !(s1.mood < 50)) bad.push('decay');
    const s2 = await pe(() => window.__vitals.event('meal'));
    if (!s2 || !(s2.hunger > s1.hunger + 30)) bad.push('meal');
    await pe(() => window.__vitals.set({ hunger: 10 }));
    await sleep(500);
    const k = await pe(() => window.__vitals.nag());
    const bub = await pet.evaluate(() => document.querySelector('#bubble')?.innerText || '').catch(() => '');
    log('vitals nag', k, bub.slice(0, 60));
    if (k !== 'hunger' || !/饿|吃饭/.test(bub)) bad.push('nag');
    await pe(() => window.__petExtras?.menu(true)); await sleep(400);
    const ml = await pet.evaluate(() => document.querySelector('#menu [data-act=vitals]')?.textContent || '').catch(() => '');
    await step('vitals menu shot', () => pet.screenshot({ path: `${out}/vitals_menu.png`, omitBackground: true }));
    await pe(() => window.__petExtras?.menu(false));
    log('vitals menu', ml);
    if (!/Lv\d/.test(ml)) bad.push('menu');
    const st = await pe(() => window.__vitals.state());
    log('vitals state', J3({ bias: st.bias, line: st.line }));
    if (!(st.bias?.sleepyMul >= 1)) bad.push('bias');
  } catch (e) { bad.push('ex:' + String(e).slice(0, 80)); }
  await setS({ settings: { vitals: { on: false } } });
  log('VITALS CHECK', bad.length ? 'FAIL ' + bad.join(',') : 'PASS（默认关；打开后 2 小时饱腹/心情往下掉、记一餐回升、饿了冒泡、右键菜单顶上显示 Lv 和数值，测完关回去）');

  // 打开软件就开工
  const bad2 = [];
  try {
    const a0 = await pe(() => window.__appwatch?.state());
    if (!a0 || a0.err || a0.cfg.on !== false || a0.cfg.min !== 2) bad2.push('default');
    await setS({ settings: { appwatch: { on: true, min: 2 } } });
    await sleep(1500);
    const r = await pe(async () => { const w = window.__appwatch; w.reset(); const t0 = Date.now(); let last = null; for (let t = 0; t <= 125000; t += 5000) last = w.feed('Photoshop.exe', t0 + t); const card = last.card; const html = last.html; const leave = []; for (let t = 130000; t <= 160000; t += 5000) leave.push(w.feed('chrome.exe', t0 + t).card); return { card, html, after: leave[leave.length - 1] }; });
    log('appwatch feed', J3(r));
    if (!r || r.err || !/Photoshop/.test(r.card) || !/要开始番茄/.test(r.card) || !/aw-go/.test(r.html)) bad2.push('fire');
    if (r && r.after) bad2.push('leave-card');
    // 再来一次，看气泡卡、点「这次不用」
    const r2 = await pe(async () => { const w = window.__appwatch; w.reset(); const t0 = Date.now(); for (let t = 0; t <= 125000; t += 5000) w.feed('krita.exe', t0 + t); return w.state().card; });
    await sleep(500);
    const bub = await pet.evaluate(() => document.querySelector('#bubble')?.innerText || '').catch(() => '');
    await step('appwatch card shot', () => pet.screenshot({ path: `${out}/appwatch_card.png`, omitBackground: true }));
    log('appwatch bubble', r2, bub.slice(0, 80));
    if (!/开始番茄/.test(bub)) bad2.push('bubble');
    await pe(() => window.__appwatch.act('aw-no'));
    const q = await pe(() => window.__appwatch.state());
    if (q.card || !(q.st.quietUntil?.krita > Date.now())) bad2.push('quiet');
    const run = await inv('running_apps', {}).catch((e) => 'ERR ' + e);
    log('running apps', J3(Array.isArray(run) ? run.slice(0, 8) : run));
    if (!Array.isArray(run)) bad2.push('running_apps');
    await pe(() => window.__appwatch.reset());
  } catch (e) { bad2.push('ex:' + String(e).slice(0, 80)); }
  await setS({ settings: { appwatch: { on: false } } });
  log('APPWATCH CHECK', bad2.length ? 'FAIL ' + bad2.join(',') : 'PASS（默认关；Photoshop 前台满 2 分钟弹「要开始番茄吗」、切走收卡、「这次不用」进安静期、running_apps 能列开着的软件，测完关回去）');

  // 设置页两个新小节
  await step('open settings vitals', () => inv('open_window', { kind: 'settings', tab: 'vitals', rect: null }));
  await sleep(3500);
  { const sw = find('settings'); let v = false, a = false; if (sw) { hook(sw); v = await sw.evaluate(() => !!document.querySelector('#sec-vitals [data-vit=on]')).catch(() => false); await step('settings vitals shot', () => sw.screenshot({ path: `${out}/settings_vitals.png` })); await step('close settings vitals', () => inv('close_window', { label: 'settings' })); }
    await sleep(1000);
    await step('open settings appw', () => inv('open_window', { kind: 'settings', tab: 'appw', rect: null }));
    await sleep(3500);
    const sw2 = find('settings'); if (sw2) { hook(sw2); a = await sw2.evaluate(() => !!document.querySelector('#sec-appw [data-aw=on]') && document.querySelectorAll('#sec-appw .aw-row').length >= 8).catch(() => false); await step('settings appwatch shot', () => sw2.screenshot({ path: `${out}/settings_appwatch.png` })); await step('close settings appw', () => inv('close_window', { label: 'settings' })); }
    log('SETTINGS MISC CHECK', v && a ? 'PASS（玩法里有「状态数值」，番茄钟与专注里有「打开软件就开工」和预置软件列表）' : 'FAIL ' + J3({ v, a, win: !!sw, win2: !!sw2 })); }

  // 派活：没点名自动选
  await step('open agent window auto', () => inv('open_window', { kind: 'agent', tab: null, rect: null }));
  await sleep(3500);
  const aw2 = find('agent');
  if (aw2) {
    hook(aw2);
    try {
      const T = [{ id: 'trae', kind: 'trae-gui', name: 'TRAE 宝', cwd: '', calib: { fx: 0.5, fy: 0.9 } }, { id: 'claude', kind: 'claude-cli', name: 'Claude Code', cwd: 'D:\\p' }, { id: 'codex', kind: 'codex-cli', name: 'Codex', cwd: '' }, { id: 'workbuddy', kind: 'workbuddy-cli', name: 'WorkBuddy', cwd: 'D:\\d' }];
      const H = [1, 2, 3].map((i) => ({ id: 'trae', at: 1000 + i, cat: 'code' }));
      const got = await aw2.evaluate(([T, H]) => [window.__agentWin.auto('修一下登录 bug', T), window.__agentWin.auto('把论文整理成综述大纲', T), window.__agentWin.auto('写个番茄钟页面', T, H), window.__agentWin.auto('想三个班会主题', T)], [T, H]);
      log('agent auto', J3(got.map((g) => [g.id, g.reason])));
      const okPick = got[0].id === 'claude' && got[1].id === 'workbuddy' && got[2].id === 'trae' && /最近 3 次/.test(got[2].reason) && got[3].id === 'trae';
      const n0 = (await inv('agent_tasks', {}).catch(() => [])).length;
      await aw2.evaluate(() => window.__agentWin.setDraft('冒烟测试：改一下仓库里的脚本（没点名，不该发出去）'));
      await sleep(400);
      const card = await aw2.evaluate(() => window.__agentWin.autoCard());
      await step('agent auto shot', () => aw2.screenshot({ path: `${out}/agent_auto.png` }));
      const alt = card.alts[0] ? await aw2.evaluate((id) => window.__agentWin.clickAlt(id), card.alts[0]) : null;
      const after = await aw2.evaluate(() => window.__agentWin.card());
      const n1 = (await inv('agent_tasks', {}).catch(() => [])).length;
      log('agent auto card', J3({ card, alt, after: { target: after.target, note: after.note } }));
      const okCard = /自动选了/.test(card.text) && /原因/.test(card.text) && card.alts.length >= 1 && alt === card.alts[0] && /已改成/.test(after.note) && n1 === n0;
      log('AUTOPICK CHECK', okPick && okCard ? 'PASS（写代码→Claude Code、资料→WorkBuddy、常派 TRAE 宝按习惯、一般活按历史；确认卡显示「自动选了 X，原因…」，一键改能换，没点确认不发）' : 'FAIL ' + J3({ okPick, okCard }));
    } catch (e) { log('AUTOPICK CHECK', 'FAIL 异常 ' + String(e)); }
    await step('close agent auto', () => inv('close_window', { label: 'agent' }));
  } else log('AUTOPICK CHECK', 'FAIL 没开出派活窗口');
}
await step('open timer', () => inv('open_window', { kind: 'timer', tab: null, rect: { x: 0, y: 0, w: 1024, h: 768 } }));
await sleep(5000);
const tw = find('timer');
log('timer window?', !!tw);
if (tw) { hook(tw); await step('timer shot', () => tw.screenshot({ path: `${out}/timer_lele.png` })); log('timer iframe', await tw.evaluate(() => document.querySelector('iframe')?.src || 'none')); await step('close timer', () => inv('close_window', { label: 'timer' })); }
await sleep(1000);
log('pages at end', pages().map(p => p.url()));
// 托盘退出不好点，直接结束进程前看看它还活着没
await step('pet alive eval', () => pet.evaluate(() => 1));
desk('3_end');
try { app.kill(); } catch {}
process.exit(0);
