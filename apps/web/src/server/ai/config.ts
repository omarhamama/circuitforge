/**
 * AI assistant configuration, from server environment variables only — the
 * API key never reaches the browser.
 *
 *   AI_PROVIDER         anthropic | openai-compatible (default: anthropic when
 *                       ANTHROPIC_API_KEY is set, openai-compatible when AI_BASE_URL is set)
 *   AI_MODEL            model name (anthropic default: claude-opus-5-5)
 *   AI_BASE_URL         endpoint (openai-compatible: required, e.g. http://127.0.0.1:11434/v1 for Ollama;
 *                       anthropic: optional override)
 *   AI_API_KEY          key for the endpoint (anthropic falls back to ANTHROPIC_API_KEY;
 *                       local servers usually need none)
 *   AI_TIMEOUT_S        per-request limit (default 120)
 *   AI_MAX_TOKENS       response cap (default 16000)
 *   AI_EFFORT           anthropic effort: low | medium | high | xhigh | max (default high)
 *   AI_REASONING_EFFORT openai-compatible reasoning_effort, sent only when set (e.g. none, low)
 */

export type AiProviderId = 'anthropic' | 'openai-compatible';
export type AnthropicEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AiConfig {
  provider: AiProviderId;
  model: string;
  baseUrl: string | null;
  apiKey: string | null;
  timeoutMs: number;
  maxTokens: number;
  effort: AnthropicEffort;
  reasoningEffort: string | null;
}

/** Why there is no provider: `reason` is for logs and English; the code (with `params`) lets the browser word it in other languages. */
export type AiConfigProblem = 'NO_PROVIDER' | 'UNKNOWN_PROVIDER' | 'BASE_URL_SCHEME' | 'BASE_URL_INVALID' | 'ANTHROPIC_KEY' | 'BASE_URL_REQUIRED' | 'MODEL_REQUIRED';

export type AiConfigResult = { ok: true; config: AiConfig } | { ok: false; reason: string; code: AiConfigProblem; params?: Record<string, string> };

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

export function readAiConfig(env: Record<string, string | undefined> = process.env): AiConfigResult {
  const get = (k: string) => (env[k] ?? '').trim() || null;
  const explicit = get('AI_PROVIDER');
  const provider = (explicit ?? (get('ANTHROPIC_API_KEY') ? 'anthropic' : get('AI_BASE_URL') ? 'openai-compatible' : null)) as AiProviderId | null;
  if (!provider) return { ok: false, code: 'NO_PROVIDER', reason: 'No AI provider is configured (set AI_PROVIDER, or ANTHROPIC_API_KEY, or AI_BASE_URL for an OpenAI-compatible server)' };
  if (provider !== 'anthropic' && provider !== 'openai-compatible') return { ok: false, code: 'UNKNOWN_PROVIDER', params: { provider }, reason: `Unknown AI_PROVIDER "${provider}" (use anthropic or openai-compatible)` };
  const baseUrl = get('AI_BASE_URL');
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, code: 'BASE_URL_SCHEME', reason: 'AI_BASE_URL must be an http(s) URL' };
    } catch {
      return { ok: false, code: 'BASE_URL_INVALID', reason: 'AI_BASE_URL is not a valid URL' };
    }
  }
  const apiKey = get('AI_API_KEY') ?? (provider === 'anthropic' ? get('ANTHROPIC_API_KEY') : null);
  if (provider === 'anthropic' && !apiKey) return { ok: false, code: 'ANTHROPIC_KEY', reason: 'The anthropic provider needs AI_API_KEY or ANTHROPIC_API_KEY' };
  if (provider === 'openai-compatible' && !baseUrl) return { ok: false, code: 'BASE_URL_REQUIRED', reason: 'The openai-compatible provider needs AI_BASE_URL' };
  const model = get('AI_MODEL') ?? (provider === 'anthropic' ? DEFAULT_ANTHROPIC_MODEL : null);
  if (!model) return { ok: false, code: 'MODEL_REQUIRED', reason: 'Set AI_MODEL to the model name your OpenAI-compatible server serves' };
  const number = (k: string, def: number, min: number, max: number) => {
    const v = Number(get(k) ?? def);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  };
  const effort = (get('AI_EFFORT') ?? 'high') as AnthropicEffort;
  return {
    ok: true,
    config: {
      provider,
      model,
      baseUrl: baseUrl ? baseUrl.replace(/\/+$/, '') : null,
      apiKey,
      timeoutMs: number('AI_TIMEOUT_S', 120, 5, 600) * 1000,
      maxTokens: Math.round(number('AI_MAX_TOKENS', 16000, 512, 64000)),
      effort: EFFORTS.has(effort) ? effort : 'high',
      reasoningEffort: get('AI_REASONING_EFFORT'),
    },
  };
}

/** Whether the endpoint runs on this machine (shown to users: their circuit stays local). */
export function isLocalEndpoint(config: AiConfig): boolean {
  if (!config.baseUrl) return false;
  const host = new URL(config.baseUrl).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost');
}
