export interface Womp {
  readonly name: string;
}

export function defineWomp(name: string): Womp {
  return { name };
}
