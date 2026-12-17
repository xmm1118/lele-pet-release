/**
 * 文字模型：和截屏读取一样，用「设置 → 语音和生图」里语音识别那组接口（硅基流动，OpenAI 兼容 /chat/completions）和它的 Key。
 * 没填 Key / 调不通就返回 ''，调用方用规则兜底。
 */
import { aiCfg, hfetch } from '../ai';
import { IS_TAURI } from '../platform';

/** 浏览器预览自测：无头浏览器注入 window.__llmMock(system, user) 返回文字；装好的桌宠里不走这里 */
type LlmMock = (system: string, user: string) => string | Promise<string>;
const llmMock = (): LlmMock | undefined => (!IS_TAURI ? (globalThis as unknown as { __llmMock?: LlmMock }).__llmMock : undefined);

const MODELS = ['Qwen/Qwen2.5-32B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'];

export const llmReady = () => !!aiCfg().asr.key || !!llmMock();

export async function askText(system: string, user: string, maxTokens = 600): Promise<string> {
  const mk = llmMock();
  if (mk) return mk(system, user);
  return askMessages([{ role: 'system', content: system }, { role: 'user', content: user }], maxTokens);
}

/** 多轮对话（语音光球用）：messages 原样给 /chat/completions；没 Key / 都失败返回 '' */
export async function askMessages(messages: { role: 'system' | 'user' | 'assistant'; content: string }[], maxTokens = 600): Promise<string> {
  const mk = llmMock();
  if (mk) return mk(messages[0]?.content || '', messages[messages.length - 1]?.content || '');
  const a = aiCfg().asr;
  if (!a.key) return '';
  for (const model of MODELS) {
    try {
      const r = await hfetch(`${a.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${a.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.6 }),
        timeoutMs: 45000,
      });
      if (!r.ok) continue;
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
      const t = (j.choices?.[0]?.message?.content || '').trim();
      if (t) return t;
    } catch {
      /* 换下一个模型 */
    }
  }
  return '';
}

export function jsonOf<T>(text: string, kind: '[' | '{'): T | null {
  const close = kind === '[' ? ']' : '}';
  const s = text.indexOf(kind);
  const e = text.lastIndexOf(close);
  if (s < 0 || e <= s) return null;
  try {
    return JSON.parse(text.slice(s, e + 1)) as T;
  } catch {
    return null;
  }
}
