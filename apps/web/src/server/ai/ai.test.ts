import { describe, expect, it } from 'vitest';
import { library } from '@circuitforge/component-library';
import { createEmptyDocument } from '@circuitforge/core-model';
import { aiOperation, getExample, type AiReply } from '@circuitforge/schematic-engine';
import { AiLocaleSchema, assist, languageInstruction, replyJsonSchema, systemPrompt } from './assistant';
import { isLocalEndpoint, readAiConfig, type AiConfig } from './config';
import { AiProviderError, AnthropicProvider, isDegenerate, OpenAiCompatibleProvider, type AiCompletionRequest, type AiProvider } from './providers';

/** A fetch that records requests and answers from a queue. */
function fakeFetch(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ url: String(url), init: init ?? {}, body });
    const next = responses.shift();
    if (!next) throw new Error('no more fake responses');
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fn, calls };
}

const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const REQ: AiCompletionRequest = { system: 'rules', messages: [{ role: 'user', content: 'hi' }], schema: { type: 'object' }, schemaName: 'reply' };

const local = (over: Partial<AiConfig> = {}): AiConfig => ({
  provider: 'openai-compatible',
  model: 'gemma4:12b',
  baseUrl: 'http://127.0.0.1:11434/v1',
  apiKey: null,
  timeoutMs: 5000,
  maxTokens: 4000,
  effort: 'high',
  reasoningEffort: 'low',
  ...over,
});

describe('configuration', () => {
  it('picks the provider from the environment and keeps secrets server-side', () => {
    expect(readAiConfig({})).toMatchObject({ ok: false });
    const claude = readAiConfig({ ANTHROPIC_API_KEY: 'sk-test' });
    expect(claude).toMatchObject({ ok: true, config: { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'high', apiKey: 'sk-test' } });
    const ollama = readAiConfig({ AI_BASE_URL: 'http://127.0.0.1:11434/v1/', AI_MODEL: 'gemma4:12b', AI_REASONING_EFFORT: 'low' });
    expect(ollama).toMatchObject({ ok: true, config: { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', reasoningEffort: 'low' } });
    expect(ollama.ok && isLocalEndpoint(ollama.config)).toBe(true);
    expect(readAiConfig({ AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'http://x' })).toMatchObject({ ok: false, reason: expect.stringContaining('AI_MODEL') });
    expect(readAiConfig({ AI_PROVIDER: 'anthropic' })).toMatchObject({ ok: false, reason: expect.stringContaining('API_KEY') });
    expect(readAiConfig({ AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'file:///etc/passwd', AI_MODEL: 'm' })).toMatchObject({ ok: false });
    expect(readAiConfig({ AI_PROVIDER: 'skynet' })).toMatchObject({ ok: false, code: 'UNKNOWN_PROVIDER', params: { provider: 'skynet' } });
    // Each reason has a code, so the browser can word it in the interface language.
    expect(readAiConfig({})).toMatchObject({ code: 'NO_PROVIDER' });
    expect(readAiConfig({ AI_PROVIDER: 'anthropic' })).toMatchObject({ code: 'ANTHROPIC_KEY' });
    expect(readAiConfig({ AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'http://x' })).toMatchObject({ code: 'MODEL_REQUIRED' });
    expect(readAiConfig({ AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'file:///etc/passwd', AI_MODEL: 'm' })).toMatchObject({ code: 'BASE_URL_SCHEME' });
    expect(readAiConfig({ AI_PROVIDER: 'openai-compatible', AI_MODEL: 'm' })).toMatchObject({ code: 'BASE_URL_REQUIRED' });
    expect(readAiConfig({ AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'not a url', AI_MODEL: 'm' })).toMatchObject({ code: 'BASE_URL_INVALID' });
  });
});

describe('OpenAI-compatible provider', () => {
  it('sends a strict JSON-schema chat completion and returns the JSON text', async () => {
    const { fn, calls } = fakeFetch([jsonResponse(200, { model: 'gemma4:12b', choices: [{ message: { content: '{"message":"ok","operations":[]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } })]);
    const out = await new OpenAiCompatibleProvider(local({ apiKey: 'k' }), fn).complete(REQ);
    expect(out).toEqual({ text: '{"message":"ok","operations":[]}', model: 'gemma4:12b', usage: { inputTokens: 10, outputTokens: 5 } });
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer k');
    expect(calls[0]!.body).toMatchObject({
      model: 'gemma4:12b',
      messages: [{ role: 'system', content: 'rules' }, { role: 'user', content: 'hi' }],
      response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: { type: 'object' } } },
      reasoning_effort: 'low',
    });
  });

  it('falls back to json_object (schema in the prompt) when the server rejects json_schema', async () => {
    const { fn, calls } = fakeFetch([
      jsonResponse(400, { error: { message: "response_format type 'json_schema' is not supported" } }),
      jsonResponse(200, { choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] }),
    ]);
    await new OpenAiCompatibleProvider(local(), fn).complete(REQ);
    expect(calls[1]!.body.response_format).toEqual({ type: 'json_object' });
    expect(String((calls[1]!.body.messages as { content: string }[])[0]!.content)).toContain('JSON schema');
  });

  it('reads a streamed reply, and cuts off a runaway generation early', async () => {
    const sse = (chunks: string[]) =>
      new Response(chunks.map((c) => `data: ${JSON.stringify({ model: 'gemma4:12b', choices: [{ delta: { content: c } }] })}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    const ok = fakeFetch([sse(['{"message":', '"hi",', '"operations":[]}'])]);
    expect((await new OpenAiCompatibleProvider(local(), ok.fn).complete(REQ)).text).toBe('{"message":"hi","operations":[]}');
    expect(ok.calls[0]!.body.stream).toBe(true);
    const runaway = fakeFetch([sse(['{"message":"5 V / 1000', ...Array(80).fill('\\u00a0')])]);
    await expect(new OpenAiCompatibleProvider(local(), runaway.fn).complete(REQ)).rejects.toMatchObject({ code: 'AI_DEGENERATE' });
    expect(isDegenerate('x'.repeat(239))).toBe(false);
    expect(isDegenerate('{"a": ' + 'ab'.repeat(130))).toBe(true);
    expect(isDegenerate(JSON.stringify({ operations: Array.from({ length: 12 }, (_, i) => ({ type: 'connect', from: `R${i}.1`, to: 'GND' })) }))).toBe(false);
  });

  it('maps failures to clear errors without leaking request details', async () => {
    const cases: [Response | Error, string][] = [
      [jsonResponse(401, { error: 'bad key' }), 'AI_AUTH'],
      [jsonResponse(404, { error: { message: 'model not found' } }), 'AI_ERROR'],
      [jsonResponse(429, {}), 'AI_RATE_LIMITED'],
      [jsonResponse(500, {}), 'AI_UNAVAILABLE'],
      [jsonResponse(200, { choices: [{ message: { content: '{"message":' }, finish_reason: 'length' }] }), 'AI_TRUNCATED'],
      [jsonResponse(200, { choices: [{ message: { content: '' } }] }), 'AI_BAD_RESPONSE'],
      [new TypeError('fetch failed'), 'AI_UNAVAILABLE'],
      [Object.assign(new Error('timed out'), { name: 'TimeoutError' }), 'AI_TIMEOUT'],
    ];
    for (const [response, code] of cases) {
      const { fn } = fakeFetch([response]);
      const err = await new OpenAiCompatibleProvider(local({ apiKey: 'secret-key-123' }), fn).complete(REQ).catch((e: unknown) => e);
      expect(err, code).toBeInstanceOf(AiProviderError);
      expect((err as AiProviderError).code).toBe(code);
      expect((err as AiProviderError).message).not.toContain('secret-key-123');
    }
  });
});

describe('Anthropic provider (official SDK)', () => {
  const claude = (over: Partial<AiConfig> = {}): AiConfig => ({ ...local(), provider: 'anthropic', model: 'claude-opus-5-5', baseUrl: null, apiKey: 'sk-ant-test', ...over });
  const message = (over: Record<string, unknown> = {}) => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text: '{"message":"hi","operations":[]}' }],
    stop_reason: 'end_turn',
    stop_details: null,
    usage: { input_tokens: 1200, output_tokens: 80 },
    ...over,
  });

  it('uses structured outputs, effort, a cached system prompt and server-side refusal fallbacks', async () => {
    const { fn, calls } = fakeFetch([jsonResponse(200, message())]);
    const out = await new AnthropicProvider(claude(), fn).complete({ ...REQ, schema: replyJsonSchema() });
    expect(out).toEqual({ text: '{"message":"hi","operations":[]}', model: 'claude-opus-5-5', usage: { inputTokens: 1200, outputTokens: 80 } });
    const call = calls[0]!;
    expect(call.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    const headers = new Headers(call.init.headers);
    expect(headers.get('x-api-key')).toBe('sk-ant-test');
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(call.body).toMatchObject({
      model: 'claude-opus-5-5',
      fallbacks: 'default',
      system: [{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } }],
      output_config: { effort: 'high', format: { type: 'json_schema' } },
    });
    expect(call.body).not.toHaveProperty('thinking'); // Opus 5.5: thinking is always on, effort controls it
  });

  it('models without server-side fallback get none; refusals and truncation are errors, not replies', async () => {
    const haiku = fakeFetch([jsonResponse(200, message({ model: 'claude-haiku-5-5' }))]);
    await new AnthropicProvider(claude({ model: 'claude-haiku-5-5' }), haiku.fn).complete(REQ);
    expect(haiku.calls[0]!.body).not.toHaveProperty('fallbacks');
    const refused = fakeFetch([jsonResponse(200, message({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: null }, content: [] }))]);
    await expect(new AnthropicProvider(claude(), refused.fn).complete(REQ)).rejects.toMatchObject({ code: 'AI_REFUSED' });
    const cut = fakeFetch([jsonResponse(200, message({ stop_reason: 'max_tokens' }))]);
    await expect(new AnthropicProvider(claude(), cut.fn).complete(REQ)).rejects.toMatchObject({ code: 'AI_TRUNCATED' });
    const denied = fakeFetch([jsonResponse(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })]);
    await expect(new AnthropicProvider(claude(), denied.fn).complete(REQ)).rejects.toMatchObject({ code: 'AI_AUTH' });
  });
});

describe('assistant', () => {
  /** A scripted provider: returns the given texts in order and records the requests. */
  const scripted = (texts: string[]) => {
    const requests: AiCompletionRequest[] = [];
    const provider: AiProvider = {
      id: 'openai-compatible',
      model: 'scripted',
      complete: async (req) => {
        requests.push(req);
        const text = texts.shift();
        if (text === undefined) throw new Error('script exhausted');
        return { text, model: 'scripted', usage: { inputTokens: 1, outputTokens: 1 } };
      },
    };
    return { provider, requests };
  };

  it('sends the rules, the catalog and the real circuit; dry-runs the proposed operations', async () => {
    const reply: AiReply = {
      message: 'Add an LED indicator with a current-limiting resistor.',
      operations: [
        aiOperation({ type: 'add_component', component: 'resistor', reference: 'R2', parameters: [{ name: 'resistance', value: '330' }] }),
        aiOperation({ type: 'add_component', component: 'led', reference: 'D1' }),
        aiOperation({ type: 'connect', from: 'R2.2', to: 'D1.A' }),
        aiOperation({ type: 'connect', from: 'D1.K', to: 'GND' }),
        aiOperation({ type: 'add_component', component: 'ne555', reference: 'U1' }),
      ],
    };
    const { provider, requests } = scripted([JSON.stringify(reply)]);
    const doc = getExample('dc-resistor')!.build(library);
    const result = await assist(provider, library, { doc, mode: 'edit', prompt: 'add an LED', history: [], extras: { results: 'I(R1) = 5 mA' } });
    expect(requests[0]!.system).toContain('Component catalog');
    expect(requests[0]!.system).toContain('- led — LED');
    const user = requests[0]!.messages.at(-1)!.content;
    expect(user).toContain('<circuit>');
    expect(user).toMatch(/- R1: resistor/);
    expect(user).toContain('I(R1) = 5 mA');
    expect(user).toContain('User: add an LED');
    expect(result.reply).toEqual(reply);
    expect(result.validation!.results.map((r) => r.ok)).toEqual([true, true, true, true, false]);
    expect(result.validation!.results[4]!.error).toContain('not in the component library');
    expect(result.validation!.verification.ok).toBe(true);
  });

  it('retries once after a runaway generation', async () => {
    let calls = 0;
    const provider: AiProvider = {
      id: 'openai-compatible',
      model: 'scripted',
      complete: async (req) => {
        calls++;
        if (calls === 1) throw new AiProviderError('AI_DEGENERATE', 'stuck');
        expect(req.messages.at(-1)!.content).toContain('degenerated');
        return { text: '{"message":"ok","operations":[]}', model: 'scripted', usage: null };
      },
    };
    const result = await assist(provider, library, { doc: createEmptyDocument('x'), mode: 'chat', prompt: 'hi', history: [], extras: {} });
    expect([calls, result.reply.message]).toEqual([2, 'ok']);
  });

  it('asks once for a correction when the reply is not valid JSON, then gives up with an error', async () => {
    const good = scripted(['Sure! Here you go: {broken', '{"message":"fixed","operations":[]}']);
    const result = await assist(good.provider, library, { doc: createEmptyDocument('x'), mode: 'chat', prompt: 'hi', history: [], extras: {} });
    expect(result.reply.message).toBe('fixed');
    expect(good.requests[1]!.messages.at(-1)!.content).toMatch(/not valid JSON/);
    const bad = scripted(['nope', '{"message": 3}']);
    await expect(assist(bad.provider, library, { doc: createEmptyDocument('x'), mode: 'chat', prompt: 'hi', history: [], extras: {} })).rejects.toMatchObject({ code: 'AI_BAD_RESPONSE' });
  });

  it('asks for the message in the interface language, in the user turn, leaving the cached system prompt alone', async () => {
    const ask = async (locale?: 'en' | 'fr' | 'ar') => {
      const { provider, requests } = scripted(['{"message":"ok","operations":[]}']);
      await assist(provider, library, { doc: getExample('dc-resistor')!.build(library), mode: 'explain', prompt: 'What does it do?', history: [], extras: {}, ...(locale ? { locale } : {}) });
      return requests[0]!;
    };
    const [none, en, fr, ar] = [await ask(), await ask('en'), await ask('fr'), await ask('ar')];
    const user = (r: AiCompletionRequest) => r.messages.at(-1)!.content;
    expect(user(fr)).toContain('Language: write "message" in French; French accented letters are allowed in it.');
    expect(user(ar)).toContain('Language: write "message" in Modern Standard Arabic; Arabic letters are allowed in it.');
    for (const r of [fr, ar]) {
      expect(user(r)).toContain('Keep component references, net names, values with units, catalog ids and all operation fields exactly as they are');
      // After the task, before the circuit and the user's words.
      expect(user(r)).toMatch(/^Task: [^\n]+\nLanguage: [^\n]+\n\n<circuit>/);
      expect(user(r)).toContain('User: What does it do?');
    }
    // English (and no locale, as before) gets no language instruction: the prompt is unchanged.
    expect(user(en)).not.toContain('Language:');
    expect(user(en)).toBe(user(none));
    expect(languageInstruction('en')).toBeNull();
    // The system prompt (cached by Anthropic) is identical in every language.
    expect(new Set([none, en, fr, ar].map((r) => r.system)).size).toBe(1);
    expect(fr.system).not.toContain('French');
  });

  it('validates the locale of a request, defaulting to English', () => {
    expect(AiLocaleSchema.parse(undefined)).toBe('en');
    expect(AiLocaleSchema.parse('fr')).toBe('fr');
    expect(AiLocaleSchema.parse('ar')).toBe('ar');
    expect(AiLocaleSchema.safeParse('de').success).toBe(false);
    expect(AiLocaleSchema.safeParse(3).success).toBe(false);
  });

  it('the reply schema is closed and fully required at every level (strict mode on every provider)', () => {
    const walk = (node: unknown, path: string) => {
      if (!node || typeof node !== 'object') return;
      const n = node as Record<string, unknown>;
      for (const banned of ['maxLength', 'maxItems', '$schema']) expect(n, path).not.toHaveProperty(banned);
      if (n.type === 'object') {
        expect(n.additionalProperties, path).toBe(false);
        expect([...(n.required as string[])].sort(), path).toEqual(Object.keys(n.properties as object).sort());
      }
      for (const [k, v] of Object.entries(n)) walk(v, `${path}.${k}`);
    };
    walk(replyJsonSchema(), 'reply');
    expect(systemPrompt(library)).toContain('Never invent simulation numbers');
  });
});
