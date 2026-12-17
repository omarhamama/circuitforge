/** Random, URL-safe ids. Uses Web Crypto, available in browsers, workers and Node 20+. */
export function newId(prefix: string): string {
  const uuid = globalThis.crypto.randomUUID().replace(/-/g, '');
  return `${prefix}_${uuid.slice(0, 20)}`;
}

/** Pin ids are derived from the owning component id so they stay unique and stable. */
export function pinId(componentId: string, pinNumber: string): string {
  return `${componentId}.${pinNumber}`;
}
