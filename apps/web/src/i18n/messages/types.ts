import type { Plural } from '../format';

/** A message with plural forms. Every locale writes it with `plural()`. */
export type PluralMessage = Plural & { readonly $plural: true };

export const plural = (forms: Plural): PluralMessage => ({ ...forms, $plural: true });

/**
 * The shape every translation must have: the English messages with each
 * string widened to `string` and each plural to `PluralMessage` (so Arabic
 * can add its zero/two/few/many forms). Missing or extra keys fail typecheck.
 */
export type Translation<T> = {
  [K in keyof T]: T[K] extends PluralMessage ? PluralMessage : T[K] extends string ? string : Translation<T[K]>;
};
