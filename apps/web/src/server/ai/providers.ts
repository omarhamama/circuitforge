import Anthropic from '@anthropic-ai/sdk';
import type { AiConfig } from './config';

/**
 * Model providers behind one interface. Both ask for JSON that follows a
 * schema (structured outputs) and return the raw JSON text; the assistant
 * validates it. Errors are mapped to a small set of codes without echoing
 * credentials or request bodies.
 */

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiCompletionRequest {
  system: string;
  messages: AiMessage[];
  /** JSON schema the reply must follow. */
  schema: Record<string, unknown>;
  schemaName: string;
}

export interface AiCompletion {
  /** The model's JSON output, as text. */
  text: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

export type AiErrorCode = 'AI_AUTH' | 'AI_RATE_LIMITED' | 'AI_TIMEOUT' | 'AI_UNAVAILABLE' | 'AI_REFUSED' | 'AI_TRUNCATED' | 'AI_DEGENERATE' | 'AI_BAD_RESPONSE' | 'AI_ERROR';

export class AiProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export interface AiProvider {
  readonly id: AiConfig['provider'];
  readonly model: string;
  complete(req: AiCompletionRequest): Promise<AiCompletion>;
}

type FetchLike = typeof fetch;

// ---------------------------------------------------------------------------
// Anthropic (Claude), through the official SDK

/** Models with server-side refusal fallbacks (`fallbacks: "default"`); others decline without one. */
const SERVER_FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-sonnet-5-5']);

export class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic' as const;
  readonly model: string;
  private readonly client: Anthropic;

  constructor(
    private readonly config: AiConfig,
    fetchImpl?: FetchLike,
  ) {
    this.model = config.model;
    this.client = new Anthropic({
      apiKey: config.apiKey ?? undefined,
      ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
      timeout: config.timeoutMs,
      maxRetries: 2,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  async complete(req: AiCompletionRequest): Promise<AiCompletion> {
    const fallbacks = SERVER_FALLBACK_MODELS.has(this.model);
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: this.config.maxTokens,
        ...(fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        // The system prompt (rules + component catalog) is stable across requests: cache it.
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        messages: req.messages,
        output_config: { effort: this.config.effort, format: { type: 'json_schema', schema: req.schema } },
      });
    } catch (err) {
      throw mapAnthropicError(err);
    }
    if (response.stop_reason === 'refusal') {
      throw new AiProviderError('AI_REFUSED', `The model declined this request${response.stop_details?.category ? ` (${response.stop_details.category})` : ''}`);
    }
    if (response.stop_reason === 'max_tokens') throw new AiProviderError('AI_TRUNCATED', 'The reply was cut off at the token limit (AI_MAX_TOKENS)');
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    if (!text) throw new AiProviderError('AI_BAD_RESPONSE', 'The model returned no text');
    return { text, model: response.model, usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens } };
  }
}

function mapAnthropicError(err: unknown): AiProviderError {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new AiProviderError('AI_AUTH', 'The AI provider rejected the API key');
  if (err instanceof Anthropic.RateLimitError) return new AiProviderError('AI_RATE_LIMITED', 'The AI provider is rate limiting requests; try again shortly', true);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new AiProviderError('AI_TIMEOUT', 'The AI provider did not answer in time', true);
  if (err instanceof Anthropic.APIConnectionError) return new AiProviderError('AI_UNAVAILABLE', 'The AI provider could not be reached', true);
  if (err instanceof Anthropic.BadRequestError) return new AiProviderError('AI_ERROR', `The AI provider rejected the request: ${err.message.slice(0, 300)}`);
  if (err instanceof Anthropic.InternalServerError) return new AiProviderError('AI_UNAVAILABLE', 'The AI provider had an internal error', true);
  if (err instanceof Anthropic.APIError) return new AiProviderError('AI_ERROR', `AI provider error ${err.status ?? ''}`.trim());
  return new AiProviderError('AI_ERROR', (err as Error).message);
}

// ---------------------------------------------------------------------------
// OpenAI-compatible chat completions (OpenAI, Ollama, LM Studio, vLLM, llama.cpp, …)

export class OpenAiCompatibleProvider implements AiProvider {
  readonly id = 'openai-compatible' as const;
  readonly model: string;
  /** Some servers only accept `json_object`; remembered after the first rejection. */
  private jsonSchemaSupported = true;

  constructor(
    private readonly config: AiConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.model = config.model;
  }

  async complete(req: AiCompletionRequest): Promise<AiCompletion> {
    try {
      return await this.request(req);
    } catch (err) {
      if (err instanceof SchemaUnsupported && this.jsonSchemaSupported) {
        this.jsonSchemaSupported = false;
        return this.request(req);
      }
      throw err;
    }
  }

  private async request(req: AiCompletionRequest): Promise<AiCompletion> {
    const strict = this.jsonSchemaSupported;
    const system = strict ? req.system : `${req.system}\n\nReply with one JSON object that matches this JSON schema exactly:\n${JSON.stringify(req.schema)}`;
    const body = {
      model: this.model,
      messages: [{ role: 'system', content: system }, ...req.messages],
      response_format: strict ? { type: 'json_schema', json_schema: { name: req.schemaName, schema: req.schema, strict: true } } : { type: 'json_object' },
      max_tokens: this.config.maxTokens,
      temperature: 0.2,
      // Streamed so slow local models never hit header timeouts, and a runaway reply can be cut off early.
      stream: true,
      ...(this.config.reasoningEffort ? { reasoning_effort: this.config.reasoningEffort } : {}),
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new TimeoutSignal()), this.config.timeoutMs);
    try {
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}) },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        throw this.transportError(err, controller.signal);
      }
      if (!res.ok) {
        const raw = await res.text();
        const detail = errorDetail(raw);
        if (res.status === 400 && strict && /response_format|json_schema|schema/i.test(detail)) throw new SchemaUnsupported();
        if (res.status === 401 || res.status === 403) throw new AiProviderError('AI_AUTH', 'The AI server rejected the API key');
        if (res.status === 404) throw new AiProviderError('AI_ERROR', `The AI server has no model "${this.model}"${detail ? `: ${detail}` : ''}`);
        if (res.status === 429) throw new AiProviderError('AI_RATE_LIMITED', 'The AI server is rate limiting requests; try again shortly', true);
        if (res.status >= 500) throw new AiProviderError('AI_UNAVAILABLE', `The AI server failed (${res.status})${detail ? `: ${detail}` : ''}`, true);
        throw new AiProviderError('AI_ERROR', `The AI server rejected the request (${res.status})${detail ? `: ${detail}` : ''}`);
      }
      const isStream = (res.headers.get('content-type') ?? '').includes('text/event-stream');
      const out = isStream ? await this.readStream(res, controller) : await readJsonCompletion(res);
      if (out.refused) throw new AiProviderError('AI_REFUSED', 'The model declined this request');
      if (out.finishReason === 'length') throw new AiProviderError('AI_TRUNCATED', 'The reply was cut off at the token limit (AI_MAX_TOKENS)');
      if (!out.text) throw new AiProviderError('AI_BAD_RESPONSE', 'The AI server returned an empty reply');
      return { text: out.text, model: out.model ?? this.model, usage: out.usage };
    } catch (err) {
      if (err instanceof AiProviderError || err instanceof SchemaUnsupported) throw err;
      throw this.transportError(err, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  private transportError(err: unknown, signal: AbortSignal): AiProviderError {
    if (signal.reason instanceof TimeoutSignal || (err as Error).name === 'TimeoutError') return new AiProviderError('AI_TIMEOUT', 'The AI server did not answer in time', true);
    return new AiProviderError('AI_UNAVAILABLE', `The AI server at ${new URL(this.config.baseUrl!).host} could not be reached`, true);
  }

  /** Server-sent events: accumulate delta content, stopping early if the model degenerates into repetition. */
  private async readStream(res: Response, controller: AbortController): Promise<StreamedCompletion> {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const out: StreamedCompletion = { text: '', model: null, usage: null, finishReason: null, refused: false };
    let buffer = '';
    let checkedAt = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return finish(out);
        let chunk: StreamChunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error) throw new AiProviderError('AI_ERROR', `The AI server failed: ${(typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? '')).slice(0, 300)}`);
        out.model ??= chunk.model ?? null;
        if (chunk.usage) out.usage = { inputTokens: chunk.usage.prompt_tokens ?? 0, outputTokens: chunk.usage.completion_tokens ?? 0 };
        const choice = chunk.choices?.[0];
        if (choice?.delta?.content) out.text += choice.delta.content;
        if (choice?.delta?.refusal) out.refused = true;
        if (choice?.finish_reason) out.finishReason = choice.finish_reason;
      }
      if (out.text.length - checkedAt >= 64) {
        checkedAt = out.text.length;
        if (isDegenerate(out.text)) {
          controller.abort();
          throw degenerate();
        }
      }
    }
    return finish(out);
  }
}

const degenerate = () => new AiProviderError('AI_DEGENERATE', 'The model got stuck repeating the same characters');

function finish(out: StreamedCompletion): StreamedCompletion {
  if (isDegenerate(out.text)) throw degenerate();
  return out;
}

interface StreamedCompletion {
  text: string;
  model: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  finishReason: string | null;
  refused: boolean;
}

interface StreamChunk {
  model?: string;
  error?: { message?: string } | string;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  choices?: { delta?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[];
}

class TimeoutSignal extends Error {}

/** A server that ignores `stream: true` answers with one JSON body. */
async function readJsonCompletion(res: Response): Promise<StreamedCompletion> {
  let data: { model?: string; choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try {
    data = JSON.parse(await res.text());
  } catch {
    throw new AiProviderError('AI_BAD_RESPONSE', 'The AI server returned something that is not JSON');
  }
  const choice = data.choices?.[0];
  return {
    text: choice?.message?.content ?? '',
    model: data.model ?? null,
    usage: data.usage ? { inputTokens: data.usage.prompt_tokens ?? 0, outputTokens: data.usage.completion_tokens ?? 0 } : null,
    finishReason: choice?.finish_reason ?? null,
    refused: !!choice?.message?.refusal,
  };
}

/** The last 240 characters are one short unit repeated (a runaway generation: spaces, escapes, a word). */
export function isDegenerate(text: string): boolean {
  const tail = text.slice(-240);
  if (tail.length < 240) return false;
  for (let unit = 1; unit <= 12; unit++) {
    let repeated = true;
    for (let i = unit; i < tail.length; i++) {
      if (tail[i] !== tail[i - unit]) {
        repeated = false;
        break;
      }
    }
    if (repeated) return true;
  }
  return false;
}

class SchemaUnsupported extends Error {}

function errorDetail(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string };
    const message = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message;
    return (message ?? '').slice(0, 300);
  } catch {
    return raw.slice(0, 200);
  }
}

export function createProvider(config: AiConfig, fetchImpl?: FetchLike): AiProvider {
  return config.provider === 'anthropic' ? new AnthropicProvider(config, fetchImpl) : new OpenAiCompatibleProvider(config, fetchImpl);
}
