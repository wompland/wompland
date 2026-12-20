import type { Value } from '../../core/formats/index.ts';
import type { BlockResult } from '../../core/run.ts';
import { StatusBadge } from '../components/RunStatus.tsx';

const MAX_ITEMS = 50;
const MAX_TEXT = 4000;

export function ResultPreview({ result }: { result: BlockResult | undefined }) {
  if (result === undefined)
    return <p className="text-small text-[var(--muted)]">Run the pipe to preview this block.</p>;
  return (
    <div className="flex flex-col gap-2 text-small">
      <StatusBadge status={result.status} />
      {result.status === 'failed' && <p className="text-error">{result.error}</p>}
      {result.status === 'skipped' && (
        <p className="text-[var(--muted)]">
          Skipped because a block before it did not succeed, or the run was cut short.
        </p>
      )}
      {result.status === 'halted' && (
        <p className="text-[var(--muted)]">
          Halted because a block before it had not changed since the last run. Its last result still
          stands.
        </p>
      )}
      {result.status === 'unchanged' && (
        <p className="text-[var(--muted)]">
          Same output as the last run, so the blocks after it were halted.
        </p>
      )}
      {result.status === 'reused' && (
        <p className="text-[var(--muted)]">
          The last run started at a later block or on another branch, so this is from an earlier
          run.
        </p>
      )}
      {'outputs' in result && (
        <>
          {result.warnings && <Warnings warnings={result.warnings} />}
          {Object.entries(result.outputs).map(([port, value]) => (
            <div key={port}>
              <p className="caps-label">
                {port}: {value.format}
                {value.list ? ` list of ${value.data.length}` : ''}
              </p>
              <ValuePreview value={value} />
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Warnings({ warnings }: { warnings: string[] }) {
  return (
    <details className="border-2 border-warning p-2">
      <summary className="cursor-pointer text-warning">{warnings.length} items dropped</summary>
      <ul className="mt-1 list-inside list-disc">
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </details>
  );
}

function ValuePreview({ value }: { value: Value }) {
  if (!value.list) return <ItemPreview format={value.format} data={value.data} />;
  const items = value.data as unknown[];
  return (
    <ol className="flex list-inside list-decimal flex-col gap-1">
      {items.slice(0, MAX_ITEMS).map((item, index) => (
        <li key={index}>
          <ItemPreview format={value.format} data={item} />
        </li>
      ))}
      {items.length > MAX_ITEMS && (
        <li className="text-[var(--muted)]">and {items.length - MAX_ITEMS} more</li>
      )}
    </ol>
  );
}

function ItemPreview({ format, data }: { format: Value['format']; data: unknown }) {
  if (format === 'url') return <ExternalLink url={String(data)} />;
  if (format === 'subscription') {
    const subscription = data as { title: string; feedUrl: string };
    return (
      <span>
        {subscription.title} <ExternalLink url={subscription.feedUrl} />
      </span>
    );
  }
  if (format === 'html') {
    const document = data as { url: string; html: string };
    return (
      <>
        <ExternalLink url={document.url} />
        <Code text={document.html} />
      </>
    );
  }
  if (format === 'text') return <Code text={(data as { text: string }).text} />;
  return <Code text={JSON.stringify(data, null, 2)} />;
}

function ExternalLink({ url }: { url: string }) {
  return (
    <a
      className="link link-primary break-all font-mono text-label"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      {url}
    </a>
  );
}

function Code({ text }: { text: string }) {
  const shown =
    text.length > MAX_TEXT
      ? `${text.slice(0, MAX_TEXT)}\n… ${text.length - MAX_TEXT} more characters`
      : text;
  return (
    <pre className="max-h-64 overflow-auto border-2 border-base-content bg-base-200 p-2 font-mono text-label whitespace-pre-wrap">
      {shown}
    </pre>
  );
}
