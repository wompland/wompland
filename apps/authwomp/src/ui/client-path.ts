/** An app's page in /admin. The id is encoded, because it can be the address of a document. */
export function adminPathOf({ id }: { id: string }): string {
  return `/admin/clients/${encodeURIComponent(id)}`;
}
