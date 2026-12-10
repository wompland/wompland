import type { PipeIssue } from '../../core/analyze.ts';
import type { Trigger } from '../../core/pipe.ts';
import type { TransformerInfo } from '../api.ts';
import type { NewBlock } from './graph.ts';
import { Palette } from './Palette.tsx';
import { TriggersEditor } from './TriggersEditor.tsx';

interface PipeSidebarProps {
  transformers: TransformerInfo[];
  triggers: Trigger[];
  issues: PipeIssue[];
  onAdd: (kind: NewBlock) => void;
  onTriggersChange: (triggers: Trigger[]) => void;
}

export function PipeSidebar({
  transformers,
  triggers,
  issues,
  onAdd,
  onTriggersChange,
}: PipeSidebarProps) {
  return (
    <aside className="flex w-72 flex-col gap-6 overflow-y-auto border-r-2 border-base-content p-4">
      <Section title="Add a block">
        <Palette transformers={transformers} onAdd={onAdd} />
      </Section>
      <Section title="Triggers">
        <TriggersEditor triggers={triggers} onChange={onTriggersChange} />
      </Section>
      <Section title={issues.length === 0 ? 'No issues' : `${issues.length} issues`}>
        <ul className="flex flex-col gap-1 text-small" data-testid="issues">
          {issues.map((issue, index) => (
            <li key={index} className="text-error">
              {issue.message}
            </li>
          ))}
        </ul>
      </Section>
    </aside>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-h3 font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}
