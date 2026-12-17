import 'server-only';
import { readAiConfig, isLocalEndpoint, type AiConfig } from './config';
import { createProvider, type AiProvider } from './providers';

export { AI_MODES, AiLocaleSchema, assist, type AiMode } from './assistant';
export { AiProviderError } from './providers';

let cached: { key: string; provider: AiProvider; config: AiConfig } | null = null;

/** The configured provider (rebuilt when the environment changes), or the reason there is none. */
export function aiProvider(): { ok: true; provider: AiProvider; config: AiConfig } | { ok: false; reason: string; code: string } {
  const result = readAiConfig();
  if (!result.ok) return result;
  const key = JSON.stringify(result.config);
  if (!cached || cached.key !== key) cached = { key, provider: createProvider(result.config), config: result.config };
  return { ok: true, provider: cached.provider, config: cached.config };
}

/** What the browser may know about the configuration: never the key or the endpoint. */
export function aiStatus() {
  const result = readAiConfig();
  if (!result.ok) return { configured: false as const, reason: result.reason, reasonCode: result.code, ...(result.params ? { reasonParams: result.params } : {}) };
  return { configured: true as const, provider: result.config.provider, model: result.config.model, local: isLocalEndpoint(result.config) };
}
