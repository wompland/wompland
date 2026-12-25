/** Whether there were pictures in what the person dropped or pasted. Everything else is text to the editor. */
export function takeFiles(
  event: Event,
  data: DataTransfer | null,
  onFiles: (files: File[]) => void,
): boolean {
  const files = [...(data?.files ?? [])].filter(({ type }) => type.startsWith('image/'));
  if (files.length === 0) return false;
  event.preventDefault();
  onFiles(files);
  return true;
}
