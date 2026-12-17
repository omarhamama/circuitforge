import { parseEngineering, type ComponentInstance } from '@circuitforge/core-model';
import { ParameterError, parseErrorDetail, type ComponentDefinition, type MessageParams } from '@circuitforge/component-library';

/**
 * Reads component parameters for the simulators, applying the definition's
 * units, bounds and enum options. Problems throw ParameterError.
 */
export function readOptionalQuantity(def: ComponentDefinition, component: ComponentInstance, key: string): number | undefined {
  const param = def.parameters.find((p) => p.key === key);
  if (!param) throw new Error(`${def.id} has no parameter ${key}`);
  const raw = (component.properties[key] ?? param.default).trim();
  if (raw === '') {
    if (param.optional) return undefined;
    throw new ParameterError(key, 'is required', 'required');
  }
  const parsed = parseEngineering(raw, param.unit ?? '');
  if (!parsed.ok) {
    const detail = parseErrorDetail(parsed.error);
    throw new ParameterError(key, parsed.error, detail.reason, detail.params);
  }
  const v = parsed.value;
  if (param.min !== undefined && (param.minExclusive ? v <= param.min : v < param.min)) {
    throw new ParameterError(key, `must be ${param.minExclusive ? 'greater than' : 'at least'} ${param.min}`, param.minExclusive ? 'greaterThan' : 'atLeast', { min: param.min });
  }
  if (param.max !== undefined && v > param.max) throw new ParameterError(key, `must be at most ${param.max}`, 'atMost', { max: param.max });
  return v;
}

export function readQuantity(def: ComponentDefinition, component: ComponentInstance, key: string): number {
  const value = readOptionalQuantity(def, component, key);
  if (value === undefined) throw new ParameterError(key, 'is required', 'required');
  return value;
}

export function readText(def: ComponentDefinition, component: ComponentInstance, key: string): string {
  const param = def.parameters.find((p) => p.key === key);
  const raw = (component.properties[key] ?? param?.default ?? '').trim();
  if (param?.kind === 'enum' && !param.options?.some((o) => o.value === raw)) {
    throw new ParameterError(key, `"${raw}" is not a valid option`, 'notOption', { value: raw });
  }
  return raw;
}

export function parameterLabel(def: ComponentDefinition, key: string): string {
  return def.parameters.find((p) => p.key === key)?.label ?? key;
}

/**
 * Params of an INVALID_PARAMETER diagnostic from a simulator ParameterError
 * ("R1: Resistance must be at least 0"): variant `sim.<reason>`, the
 * reference, the parameter label (and the component type / parameter key it
 * comes from) and the values the reason mentions.
 */
export function parameterErrorParams(def: ComponentDefinition, component: ComponentInstance, err: ParameterError): MessageParams {
  return {
    ...err.params,
    ...(err.reason === 'other' ? { error: err.message } : {}),
    variant: `sim.${err.reason}`,
    ref: component.reference,
    label: parameterLabel(def, err.key),
    componentType: def.id,
    paramKey: err.key,
  };
}

/**
 * Params for a message built as `${label}: ${parseError}` (or similar): the
 * variant `${prefix}<reason>` and the values the parse error mentions.
 */
export function parseErrorParams(prefix: string, error: string): MessageParams {
  const detail = parseErrorDetail(error);
  return { ...detail.params, variant: `${prefix}${detail.reason}` };
}
