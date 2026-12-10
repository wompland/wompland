import type { PipeAnalysis } from '../core/analyze.ts';
import type { Pipe, PipeDraft } from '../core/pipe.ts';
import type { Run } from '../core/run.ts';
import type { TransformerId, TransformerPorts } from '../core/transformers/index.ts';

/** The subset of JSON Schema that z.toJSONSchema writes for transformer configs. */
export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema>;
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
  if (!response.ok) throw new ApiError(response.status, await errorText(response));
  return (response.status === 204 ? undefined : await response.json()) as T;
}

async function errorText(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `${response.status} ${response.statusText}`;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const api = {
  listPipes: () => request<PipeWithLastRun[]>('/pipes'),
  getPipe: (id: string) => request<Pipe>(`/pipes/${id}`),
  createPipe: (draft: PipeDraft) => request<Pipe>('/pipes', json('POST', draft)),
  updatePipe: (id: string, draft: PipeDraft) => request<Pipe>(`/pipes/${id}`, json('PUT', draft)),
  deletePipe: (id: string) => request<undefined>(`/pipes/${id}`, { method: 'DELETE' }),
  runPipe: (id: string, all: boolean) =>
    request<Run>(`/pipes/${id}/runs${all ? '?all=true' : ''}`, { method: 'POST' }),
  listRuns: (id: string, limit = 50) => request<Run[]>(`/pipes/${id}/runs?limit=${limit}`),
  listTransformers: () => request<TransformerInfo[]>('/transformers'),
  analyze: (draft: PipeDraft) => request<PipeAnalysis>('/analyze', json('POST', draft)),
};
