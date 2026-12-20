import type { PipeAnalysis } from '../core/analyze.ts';
import type { BlockId, Pipe, PipeDraft } from '../core/pipe.ts';
import type { Run, RunProgress } from '../core/run.ts';
import type { RunLogLine } from '../server/run-log.ts';
import type { TransformerId, TransformerPorts } from '../core/transformers/index.ts';

/** The subset of JSON Schema that z.toJSONSchema writes for transformer configs. */
export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema>;
  /** What each item of an array is. */
  items?: JsonSchema;
  required?: string[];
  enum?: unknown[];
  default?: unknown;
  description?: string;
  minLength?: number;
}

export interface TransformerInfo {
  id: TransformerId;
  label: string;
  description: string;
  configSchema: JsonSchema;
  defaultConfig: unknown;
  ports: TransformerPorts;
}

/** How to run a pipe. By default, every block runs until one that stops when unchanged. */
export interface RunOptions {
  /** Run every block, and look up every feed again. */
  all?: boolean;
  /** Start at this block, and reuse the last results of the blocks it does not lead to. */
  from?: BlockId;
}

export type PipeWithLastRun = Pipe & { lastRun: Run | null };

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
  if (response.status === 401) signInAgain(init.method ?? 'GET');
  if (!response.ok) throw new ApiError(response.status, await errorText(response));
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/**
 * The session ended. A load can go and sign in at once; a change keeps the
 * page as it is, so the person does not lose what they were editing.
 */
function signInAgain(method: string): never {
  if (method === 'GET') {
    const returnTo = window.location.pathname + window.location.hash;
    window.location.assign(`/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }
  throw new ApiError(401, 'Your sign-in has ended. Sign in again in another tab, then try again.');
}

export interface SignedInUser {
  sub: string;
  name?: string;
  picture?: string;
}

/** Who is signed in, or undefined when sign-in is off. */
export async function signedInUser(): Promise<SignedInUser | undefined> {
  const response = await fetch('/auth/me');
  return response.ok ? ((await response.json()) as SignedInUser) : undefined;
}

/** An app in the menu of everything the person may use. */
export interface MenuApp {
  name: string;
  url: string;
  logo?: string;
}

export async function menuApps(): Promise<MenuApp[]> {
  const response = await fetch('/auth/apps');
  if (!response.ok) throw new ApiError(response.status, await errorText(response));
  return ((await response.json()) as { apps: MenuApp[] }).apps;
}

async function errorText(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `${response.status} ${response.statusText}`;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

function runQuery({ all, from }: RunOptions): URLSearchParams {
  return new URLSearchParams({ ...(all && { all: 'true' }), ...(from !== undefined && { from }) });
}

let publicName: Promise<string> | undefined;

/** What stands for the signed-in person in published URLs, asked for once. */
function currentPublicName(): Promise<string> {
  publicName ??= request<{ publicName: string }>('/me').then((me) => me.publicName);
  return publicName;
}

export const api = {
  currentPublicName,
  listPipes: () => request<PipeWithLastRun[]>('/pipes'),
  getPipe: (id: string) => request<Pipe>(`/pipes/${id}`),
  createPipe: (draft: PipeDraft) => request<Pipe>('/pipes', json('POST', draft)),
  updatePipe: (id: string, draft: PipeDraft) => request<Pipe>(`/pipes/${id}`, json('PUT', draft)),
  deletePipe: (id: string) => request<undefined>(`/pipes/${id}`, { method: 'DELETE' }),
  /** Starts a run, or joins the one under way. Null when it ended at once. */
  startRun: (id: string, options: RunOptions) =>
    request<RunProgress | null>(`/pipes/${id}/runs?${runQuery(options)}`, { method: 'POST' }),
  /** The blocks that a run of the draft could start from. */
  possibleStarts: (id: string, draft: PipeDraft) =>
    request<BlockId[]>(`/pipes/${id}/starts`, json('POST', draft)),
  /** How far the pipe's run has got, or null when it is not running. */
  runProgress: (id: string) => request<RunProgress | null>(`/pipes/${id}/run-progress`),
  /** What the pipe's newest run did, after line number `seq`. */
  runLog: (id: string, seq: number) => request<RunLogLine[]>(`/pipes/${id}/run-log?after=${seq}`),
  stopRun: (id: string) => request<undefined>(`/pipes/${id}/stop`, { method: 'POST' }),
  listRuns: (id: string, limit = 50) => request<Run[]>(`/pipes/${id}/runs?limit=${limit}`),
  listTransformers: () => request<TransformerInfo[]>('/transformers'),
  analyze: (draft: PipeDraft) => request<PipeAnalysis>('/analyze', json('POST', draft)),
};
