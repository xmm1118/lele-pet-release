/**
 * 上传配饰 + 配置导出 / 导入（换电脑接着用）。
 *
 * 配饰说明文件 accessory.json（可选，和图片一起选上）：
 * { "items": [ { "name": "小王冠", "slot": "hat", "image": "crown.png",
 *                "place": { "dx": 0, "dy": -0.12, "size": 0.7, "rot": -8 } },
 *              { "name": "樱花键盘", "slot": "kbd", "colors": { "base": "#ffe1ea", "key": "#fff6f9", "edge": "#c9547e", "flash": "#ff8fb3" } } ] }
 */
import { getStore, loadStore, mutate, type StoreData } from './store';
import { DEFAULT_PLACE, SLOTS, type CustomAcc, type Slot } from './outfit';
import { IS_TAURI, invoke } from './platform';

const MAX_IMG = 600 * 1024;
const SLOT_IDS = SLOTS.map((s) => s.slot) as string[];

function readAs(f: File, how: 'url' | 'text'): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    if (how === 'url') r.readAsDataURL(f);
    else r.readAsText(f);
  });
}

const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : d);

export async function importAccFiles(list: FileList, fallbackSlot: Slot): Promise<string> {
  const files = [...list];
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
  const items: CustomAcc[] = [];
  const used = new Set<string>();
  const errs: string[] = [];
  const newId = () => `my_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  for (const jf of files.filter((f) => /\.json$/i.test(f.name))) {
    try {
      const j = JSON.parse(await readAs(jf, 'text'));
      const arr: unknown[] = Array.isArray(j) ? j : Array.isArray(j.items) ? j.items : [j];
      for (const raw of arr) {
        const it = raw as Record<string, unknown>;
        const slot = String(it.slot || fallbackSlot) as Slot;
        if (!SLOT_IDS.includes(slot)) {
          errs.push(`栏位不对：${String(it.slot)}`);
          continue;
        }
        const name = String(it.name || '我的配饰').slice(0, 16);
        if (slot === 'hat' || slot === 'face') {
          const f = byName.get(String(it.image || '').toLowerCase());
          if (!f) {
            errs.push(`「${name}」找不到图片 ${String(it.image || '')}`);
            continue;
          }
          if (f.size > MAX_IMG) {
            errs.push(`「${name}」图片超过 600 KB`);
            continue;
          }
          used.add(f.name.toLowerCase());
          const p = (it.place || {}) as Record<string, unknown>;
          const d = DEFAULT_PLACE[slot];
          items.push({ id: newId(), name, slot, img: await readAs(f, 'url'), place: { dx: num(p.dx, d.dx), dy: num(p.dy, d.dy), size: num(p.size, d.size), rot: num(p.rot, 0) } });
        } else {
          const c = it.colors as Record<string, string> | undefined;
          if (!c || typeof c !== 'object') {
            errs.push(`「${name}」没写 colors`);
            continue;
          }
          items.push({ id: newId(), name, slot, colors: c });
        }
      }
    } catch {
      errs.push(`${jf.name} 不是有效的 JSON`);
    }
  }
  for (const f of files) {
    if (!/\.(png|webp|svg)$/i.test(f.name) || used.has(f.name.toLowerCase())) continue;
    if (f.size > MAX_IMG) {
      errs.push(`${f.name} 超过 600 KB`);
      continue;
    }
    const slot = fallbackSlot === 'face' ? 'face' : 'hat';
    items.push({ id: newId(), name: f.name.replace(/\.[^.]+$/, '').slice(0, 16), slot, img: await readAs(f, 'url'), place: { ...DEFAULT_PLACE[slot] } });
  }
  if (items.length)
    await mutate((d) => {
      d.settings.customAcc = [...(d.settings.customAcc || []), ...items];
    });
  return `加好了 ${items.length} 个配饰${errs.length ? `；没加上：${errs.join('，')}` : ''}`;
}

/** 导出时去掉的密钥字段 */
function stripSecrets(d: StoreData): StoreData {
  const o = structuredClone(d);
  o.settings.feishu.appSecret = '';
  const ai = o.settings.ai as Record<string, Record<string, unknown> | undefined> | undefined;
  if (ai) for (const k of Object.keys(ai)) if (ai[k] && 'key' in ai[k]!) ai[k]!.key = '';
  return o;
}

/** withKeys：她勾了「连密钥一起导出」——留着飞书 App Secret 和语音/生图的 Key，换电脑导入就能直接用 */
export async function exportConfig(withKeys = false): Promise<string> {
  const cur = await loadStore();
  const d = withKeys ? structuredClone(cur) : stripSecrets(cur);
  const text = JSON.stringify({ kind: 'lele-pet-config', version: 1, exportedAt: new Date().toISOString(), withKeys, data: d }, null, 1);
  const name = `乐乐桌宠配置-${withKeys ? '含密钥-' : ''}${new Date().toISOString().slice(0, 10)}.json`;
  if (IS_TAURI) {
    try {
      const path = await invoke<string>('save_image', { b64: bytesToB64(new TextEncoder().encode(text)), name });
      return `已保存到 ${path}${withKeys ? '（含密钥，别发给别人）' : ''}`;
    } catch (e) {
      return `保存失败：${String(e)}`;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  return '已下载';
}

function bytesToB64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function importConfig(f: File): Promise<string> {
  try {
    const j = JSON.parse(await readAs(f, 'text'));
    if (j.kind !== 'lele-pet-config' || !j.data?.settings) return '这不是乐乐桌宠导出的配置文件';
    const cur = getStore();
    const keepSecret = cur.settings.feishu.appSecret;
    const keepAi = cur.settings.ai;
    await mutate((d) => {
      const n = j.data as StoreData;
      const ai = n.settings.ai as Record<string, Record<string, unknown> | undefined> | undefined;
      const curAi = keepAi as Record<string, Record<string, unknown> | undefined> | undefined;
      if (ai && curAi) for (const k of Object.keys(ai)) if (ai[k] && !ai[k]!.key && curAi[k]?.key) ai[k]!.key = curAi[k]!.key;
      Object.assign(d, n);
      // 飞书：文件里有值的用文件的（含密钥的导出连 App Secret 也带着），文件里空的保留本机的
      const feishu = { ...cur.settings.feishu };
      for (const [k, v] of Object.entries(n.settings.feishu || {})) if (v) (feishu as Record<string, string>)[k] = v as string;
      feishu.appSecret = n.settings.feishu?.appSecret || keepSecret;
      d.settings = { ...d.settings, ...n.settings, feishu };
      if (!n.settings.ai && keepAi) d.settings.ai = keepAi;
      d.petPos = null; // 新电脑的屏幕不一样，位置重新放
    });
    return `导入好了（${new Date(j.exportedAt || Date.now()).toLocaleString()} 导出的那份）`;
  } catch (e) {
    return `导入失败：${String((e as Error).message || e)}`;
  }
}
