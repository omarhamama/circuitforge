/**
 * Localized names for things whose English text lives in the engines and
 * the component library: components and their parameters, categories,
 * example projects, diagnostics (ERC, netlist, DRC, …) and API errors.
 * Anything without a translation falls back to the engine's English text.
 */
import { ClientApiError } from '@/lib/api';
import type { I18n } from './client';
import { format, formatPlural, type Params } from './format';
import type { PluralMessage } from './messages/types';

interface ComponentMessages {
  name: string;
  description?: string;
  /** How the part is simulated (analog model / logic model), shown in the library and properties. */
  simulationModel?: string;
  logicModel?: string;
  params?: Record<string, { label: string; description?: string }>;
  /** Enum option labels: options[paramKey][value]. */
  options?: Record<string, Record<string, string>>;
}

interface LibraryMessages {
  categories?: Record<string, string>;
  components?: Record<string, ComponentMessages>;
  examples?: Record<string, { name: string; description?: string; expected?: string }>;
  modelSources?: Record<string, string>;
}

const lib = (i: I18n) => i.t.library as unknown as LibraryMessages;

export const categoryName = (i: I18n, category: string, fallback: string) => lib(i).categories?.[category] ?? fallback;

export const componentName = (i: I18n, type: string, fallback: string) => lib(i).components?.[type]?.name ?? fallback;

export const componentDescription = (i: I18n, type: string, fallback: string) => lib(i).components?.[type]?.description ?? fallback;

export const paramLabel = (i: I18n, type: string, key: string, fallback: string) => lib(i).components?.[type]?.params?.[key]?.label ?? fallback;

export const paramDescription = (i: I18n, type: string, key: string, fallback: string | undefined) => lib(i).components?.[type]?.params?.[key]?.description ?? fallback;

export const componentModel = (i: I18n, type: string, which: 'simulationModel' | 'logicModel', fallback: string) => lib(i).components?.[type]?.[which] ?? fallback;

/** A component's model source note (library English text → interface language). */
export const modelSourceText = (i: I18n, english: string) => lib(i).modelSources?.[english] ?? english;

export const optionLabel = (i: I18n, type: string, key: string, value: string, fallback: string) => lib(i).components?.[type]?.options?.[key]?.[value] ?? fallback;

export const exampleName = (i: I18n, id: string, fallback: string) => lib(i).examples?.[id]?.name ?? fallback;

export const exampleDescription = (i: I18n, id: string, fallback: string) => lib(i).examples?.[id]?.description ?? fallback;

/** What the example's simulation shows. */
export const exampleExpected = (i: I18n, id: string, fallback: string) => lib(i).examples?.[id]?.expected ?? fallback;

type DiagEntry = string | PluralMessage | Record<string, string | PluralMessage>;

const isPlural = (v: unknown): v is PluralMessage => typeof v === 'object' && v !== null && '$plural' in v;

/**
 * A diagnostic in the interface language. Engines attach `params` (and a
 * `variant` when one code has several phrasings); without them, or when a
 * placeholder can't be filled, the engine's English message is shown.
 */
export function diagnosticText(i: I18n, d: { code: string; message: string; params?: Params }): string {
  let entry = (i.t.diag as unknown as Record<string, DiagEntry | undefined>)[d.code];
  if (entry && typeof entry === 'object' && !isPlural(entry)) entry = entry[String(d.params?.variant ?? 'default')];
  if (!entry) return d.message;
  // Component and parameter names inside the message come from the library (English equals the source).
  const params = { ...d.params };
  if (typeof params.componentType === 'string') {
    if (typeof params.name === 'string') params.name = componentName(i, params.componentType, params.name);
    if (typeof params.paramKey === 'string' && typeof params.label === 'string') params.label = paramLabel(i, params.componentType, params.paramKey, params.label);
  }
  const out = isPlural(entry) ? formatPlural(i.locale, entry, Number(params.count ?? 0), params) : format(entry, params);
  return /\{\w+\}/.test(out) ? d.message : out;
}

/** An API or network error for display. */
export function errorText(i: I18n, err: unknown): string {
  const messages = i.t.errors as unknown as Record<string, string | undefined>;
  // English shows the server's message, which is often more specific.
  if (err instanceof ClientApiError) return i.locale === 'en' ? err.message : (messages[err.code] ?? err.message);
  if (err instanceof TypeError) return i.t.errors.NETWORK;
  return err instanceof Error ? err.message : i.t.errors.UNKNOWN;
}
