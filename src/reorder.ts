/**
 * 按住拖动换顺序（她 2026-12-04：底栏按钮要能排顺序）。用指针事件，不用 HTML5 拖放
 * （Tauri 窗口在 Windows 上开着文件拖放时，网页里的 HTML5 拖放收不到事件）。
 * 拖动中直接在 DOM 里挪位置，元素跟着指针走；松手回调新顺序。拖过的那次不算点击。
 * 父元素被 CSS 缩放过也行（按元素实际显示大小换算位移）。
 */
export type ReorderOpts = {
  /** 可拖的项（相对 box 的选择器） */
  item: string;
  axis: 'x' | 'y';
  /** 只有按在这里才能拖（不给 = 整项都能按住拖） */
  handle?: string;
  /** 这一项不参与拖（例如按住说话的 🎤） */
  skip?: (el: HTMLElement) => boolean;
  key: (el: HTMLElement) => string;
  onStart?: () => void;
  onDone: (keys: string[]) => void;
  /** 移动多少像素才算开始拖（默认 6） */
  threshold?: number;
};

let busy = false;
/** 现在是不是正拖着（别的定时重绘先别动 DOM 顺序） */
export function reordering() {
  return busy;
}

export function bindReorder(box: HTMLElement, o: ReorderOpts) {
  const th = o.threshold ?? 6;
  const items = () => [...box.querySelectorAll<HTMLElement>(o.item)].filter((e) => !e.hidden && e.offsetParent !== null);
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (o.handle && !t.closest(o.handle)) return;
    const el = t.closest<HTMLElement>(o.item);
    if (!el || !box.contains(el) || o.skip?.(el)) return;
    if (!o.handle && t.closest('input,select,textarea')) return;
    const pid = e.pointerId;
    const p0 = o.axis === 'x' ? e.clientX : e.clientY;
    const r0 = el.getBoundingClientRect();
    const base0 = o.axis === 'x' ? r0.left : r0.top;
    const k = (o.axis === 'x' ? r0.width / (el.offsetWidth || 1) : r0.height / (el.offsetHeight || 1)) || 1;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const p = o.axis === 'x' ? ev.clientX : ev.clientY;
      if (!dragging) {
        if (Math.abs(p - p0) < th) return;
        dragging = true;
        busy = true;
        try { el.setPointerCapture(pid); } catch { /* 无所谓 */ }
        el.classList.add('reo-drag');
        box.classList.add('reo-on');
        o.onStart?.();
      }
      ev.preventDefault();
      el.style.translate = '';
      const r = el.getBoundingClientRect();
      const now = o.axis === 'x' ? r.left : r.top;
      const size = o.axis === 'x' ? r.width : r.height;
      const off = p - p0 - (now - base0);
      el.style.translate = o.axis === 'x' ? `${off / k}px 0` : `0 ${off / k}px`;
      const center = now + off + size / 2;
      const list = items();
      const i = list.indexOf(el);
      const prev = list[i - 1];
      const next = list[i + 1];
      const mid = (x: HTMLElement) => { const q = x.getBoundingClientRect(); return o.axis === 'x' ? q.left + q.width / 2 : q.top + q.height / 2; };
      if (prev && center < mid(prev)) prev.before(el);
      else if (next && center > mid(next)) next.after(el);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      if (!dragging) return;
      busy = false;
      el.style.translate = '';
      el.classList.remove('reo-drag');
      box.classList.remove('reo-on');
      // 拖过的这一下不算点击
      const eat = (ce: Event) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 300);
      o.onDone(items().map(o.key));
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  });
}

/** 按存的顺序排：先放存了的（按存的顺序），其余按原来的顺序跟在后面 */
export function orderBy<T>(all: T[], key: (x: T) => string, saved: string[]): T[] {
  const pos = new Map(saved.map((k, i) => [k, i]));
  return [...all].sort((a, b) => (pos.get(key(a)) ?? 1e6 + all.indexOf(a)) - (pos.get(key(b)) ?? 1e6 + all.indexOf(b)));
}
