/**
 * 写飞书多维表格前按表里真有的列裁一遍（2026-12-15）。
 * 起因：记账写了表里没有的「source」列，飞书整条拒收（1254045 FieldNameNotFound）。
 * 规则：值为空的不写；表里没有的列不写，能看懂的（文字/数字）并进「备注」，备注列也没有就丢掉；
 * names 为空（列表没读到）时原样返回，交给飞书判断。纯函数，ci/expense-test.mjs 直接测。
 */
export function fitFields(fields: Record<string, unknown>, names: string[], noteCol = '备注'): { fields: Record<string, unknown>; dropped: string[] } {
  const out: Record<string, unknown> = {};
  const dropped: string[] = [];
  const has = new Set(names);
  const extra: string[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    if (!names.length || has.has(k)) { out[k] = v; continue; }
    dropped.push(k);
    if (k === 'source') continue; // 来源标记不是她要看的内容，不进备注
    if (typeof v === 'string' || typeof v === 'number') extra.push(`${k}：${v}`);
  }
  if (extra.length && has.has(noteCol)) out[noteCol] = [typeof out[noteCol] === 'string' ? (out[noteCol] as string) : '', ...extra].filter(Boolean).join('；');
  return { fields: out, dropped };
}
