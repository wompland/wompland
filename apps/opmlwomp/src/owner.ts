/** Who a list belongs to: the AuthWomp account id (`sub`) of the person who made it. */
export type OwnerId = string & { readonly __brand: 'OwnerId' };

export function ownerId(sub: string): OwnerId {
  return sub as OwnerId;
}

/** The one owner when OpmlWomp runs open, without sign-in. */
export const LOCAL_OWNER = ownerId('local');
