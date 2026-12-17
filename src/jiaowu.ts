/** 礼物版：这一块功能不包含，全部为空实现 */
export const KB_ON = false;
export function isKbAsk(_text: string): boolean { return false; }
export function kbSearch(_q: string, _lim = 3): never[] { return []; }
export function kbReply(_text: string): string { return ''; }
export function isDubanCmd(_text: string): boolean { return false; }
export async function saveDuban(_text: string, _due: number | null): Promise<string> { return ''; }
export async function dueDuban(): Promise<string[]> { return []; }
export async function jiaowuBriefLine(): Promise<string> { return ''; }
