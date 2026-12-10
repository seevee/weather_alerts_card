/**
 * Overrides that may set a field to `undefined` on purpose.
 *
 * `Partial<T>` forbids that under `exactOptionalPropertyTypes`, but a test that
 * checks how a parser copes with a missing field needs to write exactly that.
 */
export type Overrides<T> = { [K in keyof T]?: T[K] | undefined };
