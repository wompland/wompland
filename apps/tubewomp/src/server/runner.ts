import { runPipe } from '../core/engine.ts';
import type { PreviousFingerprints } from '../core/engine.ts';
import { errorMessage } from '../core/errors.ts';
import { formats } from '../core/formats/index.ts';
import type { FormatId, FormatSpec } from '../core/formats/index.ts';
import type { BlockId, Pipe, PipeId } from '../core/pipe.ts';
import { publishSlugs } from '../core/pipe.ts';
import { abortedRun, blockFingerprints, finishedRun, queuedRun, startedRun } from '../core/run.ts';
import type { BlockProgress, Run, RunCause, RunProgress } from '../core/run.ts';
import type { DiscoveredFeeds, RunContext } from '../core/transformers/index.ts';
import { RunTelemetry } from './run-telemetry.ts';
import type { Store } from './store.ts';

const RUN_TIMEOUT_MS = 5 * 60_000;

export interface RunnerOptions {
  store: Store;
  fetch: typeof fetch;
}

interface RunUnderWay {
  run: Run;
  startedAt: number;
  blocks: Record<BlockId, BlockProgress>;
}

/**
 * Runs pipes, one run per pipe at a time. A request that arrives while its
 * pipe is running joins that run instead of starting another.
 */
export class Runner {
  readonly #options: RunnerOptions;
  readonly #running = new Map<PipeId, Promise<Run>>();
  readonly #underWay = new Map<PipeId, RunUnderWay>();
  readonly #telemetry = new RunTelemetry();

  constructor(options: RunnerOptions) {
    this.#options = options;
  }

  request(pipeId: PipeId, cause: RunCause): Promise<Run> {
    const running = this.#running.get(pipeId);
    if (running !== undefined) return running;
    const run = this.#telemetry
      .trace(pipeId, cause, () => this.#run(pipeId, cause))
      .finally(() => {
        this.#running.delete(pipeId);
        this.#underWay.delete(pipeId);
      });
    this.#running.set(pipeId, run);
    return run;
  }

  /** How far the pipe's run has got, or undefined when it is not running. */
  progress(pipeId: PipeId): RunProgress | undefined {
    const underWay = this.#underWay.get(pipeId);
    if (underWay === undefined) return undefined;
    return {
      runId: underWay.run.id,
      cause: underWay.run.cause,
      elapsedSeconds: (performance.now() - underWay.startedAt) / 1000,
      limitSeconds: RUN_TIMEOUT_MS / 1000,
      blocks: underWay.blocks,
    };
  }

  async #run(pipeId: PipeId, cause: RunCause): Promise<Run> {
    const { store } = this.#options;
    const pipe = store.getPipe(pipeId);
    const queued = queuedRun(crypto.randomUUID(), pipe, cause);
    store.saveRun(queued);
    const started = startedRun(queued, now());
    store.saveRun(started);
    const finished = await this.#execute(pipe, started);
    store.saveRun(finished);
    this.#publish(pipe, finished);
    return finished;
  }

  async #execute(pipe: Pipe, run: Run): Promise<Run> {
    const blocks: Record<BlockId, BlockProgress> = Object.fromEntries(
      pipe.blocks.map((block) => [block.id, { status: 'waiting' }]),
    );
    this.#underWay.set(pipe.id, { run, startedAt: performance.now(), blocks });
    const context: RunContext = {
      fetch: this.#options.fetch,
      signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
      discoveredFeeds: this.#discoveredFeeds(run.cause),
    };
    try {
      const results = await runPipe(
        pipe,
        context,
        this.#previousFingerprints(run),
        (block, progress) => {
          blocks[block] = progress;
        },
      );
      return finishedRun(run, results, now());
    } catch (error) {
      return abortedRun(run, errorMessage(error), now());
    }
  }

  /** A run-all run looks every feed up again, and remembers what it finds. */
  #discoveredFeeds(cause: RunCause): DiscoveredFeeds {
    const { store } = this.#options;
    return {
      find: (site) =>
        cause === 'run-all' ? undefined : store.findDiscoveredFeed(site, new Date()),
      save: (site, answer) => store.saveDiscoveredFeed(site, answer, new Date()),
    };
  }

  /**
   * A run-all run gets none, so every block runs. Only a run of the same pipe definition is comparable, so an
   * edited pipe never halts on state from before the edit. A failed run is
   * not comparable either, since what it failed to publish would stay stale.
   */
  #previousFingerprints(run: Run): PreviousFingerprints {
    if (run.cause === 'run-all' || run.pipeFingerprint === undefined) return {};
    const previous = this.#options.store.findLastSucceededRun(run.pipeId, run.pipeFingerprint);
    return previous === undefined ? {} : blockFingerprints(previous);
  }

  /**
   * Stores the body of every publish block that succeeded. A halted one keeps
   * its last body. `pipe` is the pipe as it was when the run started, so a
   * slug it has since given up, or a pipe deleted meanwhile, publishes nothing.
   */
  #publish(pipe: Pipe, run: Run): void {
    const current = this.#options.store.findPipe(pipe.id);
    const heldSlugs = new Set(current === undefined ? [] : publishSlugs(current));
    for (const block of pipe.blocks) {
      const result = run.blocks[block.id];
      const value = result?.status === 'succeeded' ? result.outputs.in : undefined;
      if (block.type !== 'publish' || value === undefined || value.list) continue;
      if (!heldSlugs.has(block.slug)) continue;
      const spec = formats[value.format] as FormatSpec<FormatId>;
      this.#options.store.publish({
        slug: block.slug,
        pipeId: pipe.id,
        contentType: spec.contentType,
        body: spec.serialize(value.data),
        runId: run.id,
        updatedAt: run.finishedAt ?? now(),
      });
    }
  }
}

function now(): string {
  return new Date().toISOString();
}
