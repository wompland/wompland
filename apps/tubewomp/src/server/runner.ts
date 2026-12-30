import type { RssCloud } from '@wompland/rsscloud';
import { runPipe } from '../core/engine.ts';
import type { EarlierRuns } from '../core/engine.ts';
import { errorMessage } from '../core/errors.ts';
import { formats } from '../core/formats/index.ts';
import type { FormatId, FormatSpec, Value } from '../core/formats/index.ts';
import { serializeOpml } from '../core/formats/opml.ts';
import type { BlockId, Pipe, PipeId } from '../core/pipe.ts';
import { publishSlugs } from '../core/pipe.ts';
import { reusedResults } from '../core/resume.ts';
import {
  abortedRun,
  blockFingerprints,
  cutShortRun,
  finishedRun,
  queuedRun,
  startedRun,
} from '../core/run.ts';
import type { BlockProgress, Run, RunCause, RunProgress } from '../core/run.ts';
import type { DiscoveredFeeds, RunContext } from '../core/transformers/index.ts';
import { ConflictError } from './errors.ts';
import type { RunLogLine } from './run-log.ts';
import { RunLog } from './run-log.ts';
import { RunTelemetry } from './run-telemetry.ts';
import type { Published, Store } from './store.ts';

const RUN_LIMIT_MINUTES = 30;

export interface RunnerOptions {
  store: Store;
  fetch: typeof fetch;
  /** How long a run may take. */
  limitMs?: number;
  /** Tells readers when a published OPML list changes. Without it, they find out when they next poll. */
  rssCloud?: RssCloud | undefined;
}

interface RunUnderWay {
  run: Run;
  startedAt: number;
  blocks: Record<BlockId, BlockProgress>;
  /** Aborting it stops the run as a person would. */
  stop: AbortController;
}

/**
 * Runs pipes, one run per pipe at a time. A request that arrives while its
 * pipe is running joins that run instead of starting another.
 */
export class Runner {
  readonly #options: RunnerOptions & { limitMs: number };
  readonly #running = new Map<PipeId, Promise<Run>>();
  readonly #underWay = new Map<PipeId, RunUnderWay>();
  /** Each pipe's newest run, also after it has ended. */
  readonly #logs = new Map<PipeId, RunLog>();
  readonly #telemetry = new RunTelemetry();

  constructor(options: RunnerOptions) {
    this.#options = { limitMs: RUN_LIMIT_MINUTES * 60_000, ...options };
  }

  /**
   * With `from`, the run starts at that block and reuses the last complete
   * run's results for the blocks it leaves alone. It throws a ConflictError
   * when those do not fit the pipe as it is now.
   */
  request(pipeId: PipeId, cause: RunCause, from?: BlockId): Promise<Run> {
    const running = this.#running.get(pipeId);
    if (running !== undefined) return running;
    const earlier = from === undefined ? undefined : this.#resumeFrom(pipeId, from);
    const run = this.#telemetry
      .trace(pipeId, cause, () => this.#run(pipeId, cause, earlier))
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
      limitSeconds: this.#options.limitMs / 1000,
      blocks: underWay.blocks,
    };
  }

  /** What the pipe's newest run did, after line number `seq`. Empty after a restart. */
  logAfter(pipeId: PipeId, seq: number): RunLogLine[] {
    return this.#logs.get(pipeId)?.after(seq) ?? [];
  }

  /** Ends the pipe's run early, if it is running. What the run had not published stays as it was. */
  stop(pipeId: PipeId): void {
    this.#underWay.get(pipeId)?.stop.abort(new Error('The run was stopped'));
  }

  async #run(pipeId: PipeId, cause: RunCause, resumed?: EarlierRuns): Promise<Run> {
    const { store } = this.#options;
    const pipe = store.getPipe(pipeId);
    const queued = queuedRun(crypto.randomUUID(), pipe, cause);
    store.saveRun(queued);
    const started = startedRun(queued, now());
    store.saveRun(started);
    const log = new RunLog();
    this.#logs.set(pipeId, log);
    log.add(`Run started (${cause})`);
    const finished = await this.#execute(
      pipe,
      started,
      resumed ?? this.#comparableRun(started),
      log,
    );
    store.saveRun(finished);
    this.#publish(pipe, finished);
    log.add(`Run ${finished.status}${finished.error === undefined ? '' : `: ${finished.error}`}`);
    return finished;
  }

  async #execute(pipe: Pipe, run: Run, earlier: EarlierRuns, log: RunLog): Promise<Run> {
    const blocks: Record<BlockId, BlockProgress> = Object.fromEntries(
      pipe.blocks.map((block) => [block.id, { status: 'waiting' }]),
    );
    const stop = new AbortController();
    const outOfTime = AbortSignal.timeout(this.#options.limitMs);
    this.#underWay.set(pipe.id, { run, startedAt: performance.now(), blocks, stop });
    const context: RunContext = {
      fetch: this.#options.fetch,
      signal: AbortSignal.any([stop.signal, outOfTime]),
      discoveredFeeds: this.#discoveredFeeds(run.cause),
    };
    try {
      const results = await runPipe(pipe, context, earlier, {
        onProgress: (block, progress) => {
          blocks[block] = progress;
        },
        onLog: (text) => log.add(text),
      });
      const ended = finishedRun(run, results, now());
      // One that got through every block before it noticed the signal was not cut short.
      if (ended.status === 'succeeded' || !context.signal.aborted) return ended;
      if (stop.signal.aborted) return cutShortRun(run, results, now());
      return cutShortRun(run, results, now(), outOfTimeError(this.#options.limitMs));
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
      isReportedBroken: (feedUrl) => store.isReportedBroken(feedUrl),
    };
  }

  /**
   * A run-all run gets none, so every block runs. Only a run of the same pipe
   * definition is comparable, so an edited pipe never halts on state from
   * before the edit. A failed run is not comparable either, since what it
   * failed to publish would stay stale.
   */
  #comparableRun(run: Run): EarlierRuns {
    if (run.cause === 'run-all' || run.pipeFingerprint === undefined) return {};
    const previous = this.#options.store.findLastSucceededRun(run.pipeId, run.pipeFingerprint);
    return previous === undefined ? {} : { previous: blockFingerprints(previous) };
  }

  /** Without previous fingerprints, so no block that stops when unchanged halts the ones after it. */
  #resumeFrom(pipeId: PipeId, from: BlockId): EarlierRuns {
    const { store } = this.#options;
    const reused = reusedResults(store.getPipe(pipeId), from, store.findLastCompleteRun(pipeId));
    if (reused === undefined) {
      throw new ConflictError(
        `Cannot run from "${from}": an earlier block has no result from the pipe as it is now`,
      );
    }
    return { reused };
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
      const published = {
        slug: block.slug,
        pipeId: pipe.id,
        contentType: formats[value.format].contentType,
        body: this.#bodyOf(value),
        runId: run.id,
        updatedAt: run.finishedAt ?? now(),
      };
      const previous = this.#options.store.findPublished(pipe.id, block.slug);
      this.#options.store.publish(published);
      if (value.format === 'opml' && published.body !== previous?.body) {
        this.#announceChange(published);
      }
    }
  }

  /** A published OPML list names the rssCloud server that hears of its changes. */
  #bodyOf(value: Value): string {
    if (value.format === 'opml' && !value.list) {
      return serializeOpml(value.data, this.#options.rssCloud?.pleaseNotifyUrl);
    }
    const spec = formats[value.format] as FormatSpec<FormatId>;
    return spec.serialize(value.data as never);
  }

  /**
   * Call it only when the body changed. The rssCloud server fetches the list in answer, which
   * can run a pipe with a request trigger again, so announcing every run would never end.
   */
  #announceChange({ pipeId, slug }: Published): void {
    const { store, rssCloud } = this.#options;
    rssCloud?.announceChange(store.publishedPathOf(pipeId, slug));
  }
}

function outOfTimeError(limitMs: number): string {
  return `Ran out of time after ${limitMs / 60_000} minutes`;
}

function now(): string {
  return new Date().toISOString();
}
