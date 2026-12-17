/**
 * 语音和生图（接口写法与工作台 assistant.service 一致）：
 *  - 语音识别：OpenAI 兼容 POST {base}/audio/transcriptions（硅基流动 SenseVoice）
 *  - 语音合成：小米 MiMo（chat/completions + audio）或 OpenAI 兼容 /audio/speech；没填 Key 时用 Windows 自带朗读
 *  - 生图：OpenAI 兼容 /images/generations（只有文字）和 /images/edits（带一张图），默认 gpt-image-2
 * Key 只存在这台电脑的数据文件里，不写进程序。
 * 桌面版用 tauri-plugin-http 发请求（不受网页跨域限制）；浏览器预览用普通 fetch。
 */
import { IS_TAURI, invoke } from './platform';
import { getStore } from './store';

export interface AiSettings {
  asr: { baseUrl: string; model: string; key: string };
  tts: { on: boolean; protocol: 'mimo-chat' | 'openai-speech'; baseUrl: string; model: string; voice: string; key: string };
  image: { baseUrl: string; model: string; key: string; size: string };
}

export const DEFAULT_AI: AiSettings = {
  asr: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall', key: '' },
  tts: { on: true, protocol: 'mimo-chat', baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5-tts', voice: 'mimo_default', key: '' },
  image: { baseUrl: 'https://api.teamorouter.cn/v1', model: 'gpt-image-2', key: '', size: '1024x1024' },
};

export function aiCfg(): AiSettings {
  const a = (getStore().settings as unknown as { ai?: Partial<AiSettings> }).ai || {};
  return {
    asr: { ...DEFAULT_AI.asr, ...(a.asr || {}) },
    tts: { ...DEFAULT_AI.tts, ...(a.tts || {}) },
    image: { ...DEFAULT_AI.image, ...(a.image || {}) },
  };
}

export async function hfetch(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), init.timeoutMs ?? 45000);
  try {
    if (IS_TAURI) {
      const m = await import('@tauri-apps/plugin-http');
      return await m.fetch(url, { ...init, signal: ctl.signal, connectTimeout: 15000 } as RequestInit);
    }
    return await fetch(url, { ...init, signal: ctl.signal });
  } catch (e) {
    if (ctl.signal.aborted) throw new Error('连接超时，检查网络或接口地址');
    throw new Error('连不上接口：' + String((e as Error)?.message || e).slice(0, 100));
  } finally {
    clearTimeout(timer);
  }
}

const trim = (s: string) => s.replace(/\/+$/, '');

export async function failText(r: Response): Promise<string> {
  let t = '';
  try {
    t = (await r.text()).slice(0, 160);
  } catch {}
  if (r.status === 401 || r.status === 403) return 'Key 不对或没有权限（设置 → 语音和生图里检查一下）';
  if (r.status === 429) return '请求太频繁或额度用完了，过一会儿再试';
  return `接口返回 ${r.status}${t ? '：' + t : ''}`;
}

/* ───────── 录音 ───────── */

let rec: MediaRecorder | null = null;
let chunks: Blob[] = [];
let stream: MediaStream | null = null;

export function recording() {
  return !!rec && rec.state === 'recording';
}

export async function startRecording(): Promise<void> {
  stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  chunks = [];
  const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();
}

export function stopRecording(): Promise<Blob> {
  return new Promise((res) => {
    if (!rec) return res(new Blob());
    rec.onstop = () => {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      res(new Blob(chunks, { type: rec?.mimeType || 'audio/webm' }));
      rec = null;
    };
    rec.stop();
  });
}

/** 说话 → 文字 */
export async function transcribe(audio: Blob): Promise<string> {
  const c = aiCfg().asr;
  if (!c.key) throw new Error('还没填语音识别的 Key（设置 → 语音和生图）');
  const fd = new FormData();
  fd.append('file', audio, 'voice.webm');
  fd.append('model', c.model);
  const r = await hfetch(`${trim(c.baseUrl)}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${c.key}` }, body: fd });
  if (!r.ok) throw new Error(await failText(r));
  const j = (await r.json()) as { text?: string };
  // SenseVoice 偶尔带情绪/语种标记，去掉
  return (j.text || '').replace(/<\|[^|]*\|>/g, '').trim();
}

/* ───────── 朗读 ───────── */

let audioEl: HTMLAudioElement | null = null;

/** 每个角色可以配不同音色（设置 → 语音和生图 → 语音对话）；没配就用上面那个通用音色（2026-12-12 光球） */
export function voiceFor(charId?: string): string {
  const c = aiCfg().tts;
  const s = getStore().settings as unknown as { character?: string; orb?: { voices?: Record<string, string> } };
  const id = charId || s.character || '';
  return (s.orb?.voices || {})[id] || c.voice || 'mimo_default';
}

/** MiMo 预置音色（mimo.mi.com 文档 2026-07）：默认在国内是「冰糖」 */
export const MIMO_VOICES: Array<[string, string]> = [
  ['mimo_default', '默认（国内=冰糖）'], ['冰糖', '冰糖 · 女 · 甜'], ['茉莉', '茉莉 · 女 · 温柔'], ['苏打', '苏打 · 男 · 活力'], ['白桦', '白桦 · 男 · 沉稳'],
  ['Mia', 'Mia · 英文女'], ['Chloe', 'Chloe · 英文女'], ['Milo', 'Milo · 英文男'], ['Dean', 'Dean · 英文男'],
];

export const ttsClean = (text: string) => text.replace(/[✨🍅✓🎉💬]/gu, '');

/** 只取声音不播放（光球要接 Web Audio 量振幅）；没填 Key 返回 null，接口出错抛大白话 */
export async function ttsAudio(text: string, voice?: string): Promise<HTMLAudioElement | null> {
  const c = aiCfg().tts;
  if (!c.key) return null;
  const clean = ttsClean(text);
  const v = voice || voiceFor();
  if (c.protocol === 'mimo-chat') {
    const r = await hfetch(`${trim(c.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.key}`, 'api-key': c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: c.model, messages: [{ role: 'assistant', content: clean }], audio: { format: 'mp3', voice: v || 'mimo_default' } }),
    });
    if (!r.ok) throw new Error(await failText(r));
    const j = (await r.json()) as { choices?: Array<{ message?: { audio?: { data?: string } } }> };
    const b64 = j.choices?.[0]?.message?.audio?.data || '';
    if (!b64) throw new Error('没拿到声音');
    // blob: 地址（同源）：光球用 createMediaElementSource 读振幅，data: 地址有的内核读出来全是 0
    return new Audio(URL.createObjectURL(b64ToBlob(b64, 'audio/mpeg')));
  }
  const r = await hfetch(`${trim(c.baseUrl)}/audio/speech`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: c.model, input: clean, voice: v, response_format: 'mp3' }),
  });
  if (!r.ok) throw new Error(await failText(r));
  return new Audio(URL.createObjectURL(await r.blob()));
}

/** 读出来；返回实际用的方式，方便设置页显示结果 */
export async function speak(text: string, force = false): Promise<string> {
  const c = aiCfg().tts;
  if ((!c.on && !force) || !text.trim()) return '朗读已关闭';
  let mimoErr = '';
  const clean = ttsClean(text);
  stopSpeaking();
  if (c.key) {
    try {
      audioEl = await ttsAudio(clean);
      if (!audioEl) throw new Error('没拿到声音');
      await audioEl.play();
      return 'ok';
    } catch (e) {
      mimoErr = String((e as Error)?.message || e);
      console.warn('TTS 失败，改用系统朗读', e);
    }
  }
  if ('speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'zh-CN';
    const zh = speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'));
    if (zh) u.voice = zh;
    speechSynthesis.speak(u);
    return mimoErr ? `MiMo 没成功（${mimoErr}），已改用 Windows 自带朗读` : 'system';
  }
  return mimoErr ? `MiMo 没成功（${mimoErr}）` : '这台电脑没有可用的朗读';
}

/** 设置页「测试」：只验证 Key 和地址能用，不花生图额度 */
export async function testAi(kind: 'asr' | 'image'): Promise<string> {
  const c = aiCfg()[kind];
  if (!c.key) return '还没填 Key';
  const r = await hfetch(`${trim(c.baseUrl)}/models`, { headers: { Authorization: `Bearer ${c.key}` }, timeoutMs: 20000 });
  if (!r.ok) throw new Error(await failText(r));
  let ids: string[] = [];
  try {
    const j = (await r.json()) as { data?: Array<{ id?: string }> };
    ids = (j.data || []).map((x) => x.id || '');
  } catch {}
  if (ids.length && !ids.includes(c.model)) return `连上了，但列表里没找到模型 ${c.model}，检查一下模型名`;
  return '连上了 ✓';
}

export function stopSpeaking() {
  try {
    audioEl?.pause();
    speechSynthesis?.cancel();
  } catch {}
}

/* ───────── 生图 ───────── */

function b64ToBlob(b64: string, type = 'image/png'): Blob {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type });
}

async function blobToB64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** 文字（可带一张参考图）→ 新图，返回 PNG 的 base64 */
export async function genImage(prompt: string, ref?: Blob | null): Promise<string> {
  const c = aiCfg().image;
  if (!c.key) throw new Error('还没填生图的 Key（设置 → 语音和生图）');
  const base = trim(c.baseUrl);
  let r: Response;
  if (ref) {
    const fd = new FormData();
    fd.append('model', c.model);
    fd.append('prompt', prompt);
    fd.append('size', c.size);
    fd.append('image', ref, ref.type.includes('jpeg') ? 'ref.jpg' : 'ref.png');
    r = await hfetch(`${base}/images/edits`, { method: 'POST', headers: { Authorization: `Bearer ${c.key}` }, body: fd });
  } else {
    r = await hfetch(`${base}/images/generations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: c.model, prompt, size: c.size, n: 1 }),
    });
  }
  if (!r.ok) throw new Error(await failText(r));
  const j = (await r.json()) as { data?: Array<{ b64_json?: string; url?: string }>; images?: Array<{ url?: string }> };
  const d = j.data?.[0];
  if (d?.b64_json) return d.b64_json;
  const url = d?.url || j.images?.[0]?.url;
  if (!url) throw new Error('接口没返回图片');
  const img = await hfetch(url);
  return blobToB64(await img.blob());
}

export function b64Url(b64: string) {
  return URL.createObjectURL(b64ToBlob(b64));
}

/** 存到「图片\乐乐桌宠」文件夹，返回完整路径 */
export async function saveImage(b64: string): Promise<string> {
  const name = `乐乐生图_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.png`;
  if (!IS_TAURI) {
    const a = document.createElement('a');
    a.href = `data:image/png;base64,${b64}`;
    a.download = name;
    a.click();
    return name;
  }
  return invoke<string>('save_image', { b64, name });
}

export { b64ToBlob };

/** 自检用：不带 Key 请求一次接口（应返回 401，说明网络通、不受跨域限制）；再试一下麦克风 */
export async function selfTest() {
  const out: Record<string, string> = {};
  try {
    const r = await hfetch('https://api.siliconflow.cn/v1/models');
    out.http = String(r.status);
  } catch (e) {
    out.http = 'ERR ' + (e as Error).message;
  }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    out.mic = 'ok';
  } catch (e) {
    out.mic = (e as Error).name + ' ' + (e as Error).message;
  }
  out.speech = 'speechSynthesis' in window ? String(speechSynthesis.getVoices().map((v) => v.lang).join(',')) : 'none';
  return out;
}
