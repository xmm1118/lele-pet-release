export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as T[];

/** datetime-local 输入框用的本地时间字符串 */
export function toLocalInput(ms: number | null): string {
  if (ms == null) return '';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(s: string): number | null {
  if (!s) return null;
  const t = new Date(s).getTime();
  return Number.isFinite(t) ? t : null;
}

export function hhmm(ms: number) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 重新渲染时保住输入框里的内容、焦点和光标位置（别的窗口改了数据、这里重画时不丢用户正在填的东西）。
 * 用 id，或「所在卡片的 data-i + name」来对应。
 */
export function preserveInputs(container: HTMLElement, renderFn: () => void) {
  const keyOf = (el: Element) => {
    const e = el as HTMLInputElement;
    if (e.id) return `#${e.id}`;
    const card = e.closest('[data-i]') as HTMLElement | null;
    return e.name ? `${card?.dataset.i ?? ''}|${e.name}` : '';
  };
  const vals = new Map<string, { v: string; c: boolean }>();
  container.querySelectorAll('input,textarea,select').forEach((el) => {
    const k = keyOf(el);
    const e = el as HTMLInputElement;
    if (k && e.type !== 'radio') vals.set(k, { v: e.value, c: e.checked });
  });
  const act = document.activeElement as HTMLInputElement | null;
  const actKey = act && container.contains(act) ? keyOf(act) : '';
  let sel: [number | null, number | null] = [null, null];
  try {
    if (act && 'selectionStart' in act) sel = [act.selectionStart, act.selectionEnd];
  } catch {
    /* 有的输入框不支持 selection */
  }
  renderFn();
  container.querySelectorAll('input,textarea,select').forEach((el) => {
    const k = keyOf(el);
    const e = el as HTMLInputElement;
    const s = vals.get(k);
    if (!s || e.type === 'radio') return;
    if (e.type === 'checkbox') return; // 复选框跟着数据走
    if (e.dataset.set || e.dataset.feishu) return; // 设置项以保存的数据为准
    e.value = s.v;
  });
  if (actKey) {
    const el = Array.from(container.querySelectorAll('input,textarea,select')).find((x) => keyOf(x) === actKey) as HTMLInputElement | undefined;
    if (el) {
      el.focus();
      try {
        if (sel[0] != null) el.setSelectionRange(sel[0], sel[1]);
      } catch {
        /* 忽略 */
      }
    }
  }
}
