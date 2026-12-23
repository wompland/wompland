/** Whom stored data belongs to: a person's AuthWomp account id (`sub`), which never changes. */
export type PersonId = string & { readonly __brand: 'PersonId' };

export function personId(sub: string): PersonId {
  return sub as PersonId;
}
