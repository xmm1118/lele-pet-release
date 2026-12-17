/**
 * 陪你敲键盘用的小键盘（代码画 SVG，四排 40 来个键），以及按键名 → 键帽的对应。
 * 按键名是 rdev 的叫法（KeyA、Num1、Space、Return…），只在内存里用来亮键，不存。
 */

type R = [string, number][];
const ROWS: R[] = [
  [...'QWERTYUIOP'.split('').map((c): [string, number] => ['Key' + c, 1]), ['Backspace', 1.4]],
  [['_pad', 0.5], ...'ASDFGHJKL'.split('').map((c): [string, number] => ['Key' + c, 1]), ['Return', 1.9]],
  [['ShiftLeft', 1.2], ...'ZXCVBNM'.split('').map((c): [string, number] => ['Key' + c, 1]), ['ShiftRight', 3.2]],
  [['ControlLeft', 1.4], ['Alt', 1.2], ['Space', 6.2], ['AltGr', 1.2], ['ControlRight', 1.4]],
];
const U = 94 / 11.4;
const X0 = 3;
const RY = [4, 11.8, 19.6, 27.4];
const KH = 6.6;

interface Cap { id: string; x: number; y: number; w: number }
const CAPS: Cap[] = [];
ROWS.forEach((row, ri) => {
  let x = X0;
  for (const [id, w] of row) {
    if (id !== '_pad') CAPS.push({ id, x: x + 0.4, y: RY[ri], w: w * U - 0.8 });
    x += w * U;
  }
});
const BY = Object.fromEntries(CAPS.map((c) => [c.id, c]));
const LETTERS = CAPS.filter((c) => c.id.startsWith('Key'));
const TOP = ROWS[0].slice(0, 10).map(([id]) => id);

const ALIAS: Record<string, string> = {
  BackQuote: 'KeyQ', Tab: 'KeyQ', Escape: 'KeyQ', Minus: 'KeyP', Equal: 'Backspace',
  LeftBracket: 'Backspace', RightBracket: 'Backspace', BackSlash: 'Backspace', Delete: 'Backspace',
  CapsLock: 'KeyA', SemiColon: 'Return', Quote: 'Return',
  Comma: 'ShiftRight', Dot: 'ShiftRight', Slash: 'ShiftRight',
  UpArrow: 'ShiftRight', DownArrow: 'ShiftRight', LeftArrow: 'ShiftRight', RightArrow: 'ShiftRight',
  Home: 'Backspace', End: 'Return', PageUp: 'Backspace', PageDown: 'Return', Insert: 'Backspace',
  MetaLeft: 'ControlLeft', MetaRight: 'ControlRight', Function: 'AltGr',
};

/** 按键名 → 小键盘上的键（id）和它的横向位置（0–1，左到右） */
export function keyPos(name: string): { id: string; x: number } {
  let id = name;
  if (!BY[id]) {
    if (/^Num\d$/.test(name)) id = TOP[(Number(name.slice(3)) + 9) % 10];
    else if (/^F\d+$/.test(name)) id = TOP[(Number(name.slice(1)) - 1) % 10];
    else if (/^Kp/.test(name)) id = 'Return';
    else id = ALIAS[name] || LETTERS[Math.floor(Math.random() * LETTERS.length)].id;
  }
  const c = BY[id];
  return { id, x: (c.x + c.w / 2) / 100 };
}

export function kbSvg(): string {
  const caps = CAPS.map((c) => `<rect class="fx-cap" data-k="${c.id}" data-x="${((c.x + c.w / 2) / 100).toFixed(3)}" x="${c.x.toFixed(2)}" y="${c.y}" width="${c.w.toFixed(2)}" height="${KH}" rx="1.3"/>`).join('');
  return `<svg viewBox="0 0 100 36" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">
<rect x="0.8" y="1.6" width="98.4" height="34" rx="4.5" fill="rgba(0,0,0,.18)"/>
<rect class="fx-kbbody" x="0.8" y="0.6" width="98.4" height="34" rx="4.5"/>${caps}</svg>`;
}
