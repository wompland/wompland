type Nullish<V> = null extends V ? true : undefined extends V ? true : false;

/** `T` with each field that may be null or undefined made optional instead. */
type Present<T> = {
  [K in keyof T as Nullish<T[K]> extends true ? never : K]: T[K];
} & {
  [K in keyof T as Nullish<T[K]> extends true ? K : never]?: NonNullable<T[K]>;
};

/**
 * The record without its null and undefined fields, so each reads as absent. A client
 * that passes a null date to `new Date()` gets 1970, so absent beats null.
 */
export function withoutNullish<T extends object>(record: T): Present<T> {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== null && value !== undefined),
  ) as Present<T>;
}
