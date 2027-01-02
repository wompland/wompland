import { api } from '../api.ts';
import type { JsonSchema, TransformerInfo } from '../api.ts';
import { PageState } from '../components/PageState.tsx';
import { describePort } from '../../core/ports.ts';
import { useLoad } from '../useLoad.ts';

export function TransformersPage() {
  const transformers = useLoad(api.listTransformers, 'transformers');
  return (
    <section className="mx-auto w-full max-w-3xl p-4 md:p-6">
      <h1 className="mb-2 text-h2 font-bold tracking-tight md:text-h1">Transformers</h1>
      <p className="mb-6 text-[var(--muted)]">
        The operations a transform or map block can run. Ports shown are for the default config.
      </p>
      <PageState load={transformers}>
        {(list) => (
          <div className="grid gap-4">
            {list.map((transformer) => (
              <TransformerCard key={transformer.id} transformer={transformer} />
            ))}
          </div>
        )}
      </PageState>
    </section>
  );
}

function TransformerCard({ transformer }: { transformer: TransformerInfo }) {
  const fields = Object.entries(transformer.configSchema.properties ?? {});
  return (
    <article className="border-2 border-base-content p-4">
      <h2 className="text-h3 font-bold tracking-tight">
        {transformer.label}{' '}
        <code className="font-mono text-small text-[var(--muted)]">{transformer.id}</code>
      </h2>
      <p className="my-2">{transformer.description}</p>
      <p className="text-small">
        <span className="caps-label mr-2">Ports</span>
        <PortList ports={transformer.ports.inputs} /> →{' '}
        <PortList ports={transformer.ports.outputs} />
      </p>
      <div className="mt-2 text-small">
        <span className="caps-label mr-2">Config</span>
        {fields.length === 0 ? (
          <span className="text-[var(--muted)]">none</span>
        ) : (
          <ul className="mt-1 list-inside list-disc">
            {fields.map(([name, field]) => (
              <ConfigField
                key={name}
                name={name}
                field={field}
                required={transformer.configSchema.required?.includes(name) ?? false}
              />
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function PortList({ ports }: { ports: Record<string, Parameters<typeof describePort>[0]> }) {
  return (
    <span className="font-mono">
      {Object.entries(ports)
        .map(([name, port]) => `${name}: ${describePort(port)}`)
        .join(', ')}
    </span>
  );
}

function ConfigField({
  name,
  field,
  required,
}: {
  name: string;
  field: JsonSchema;
  required: boolean;
}) {
  const type = field.enum ? field.enum.map(String).join(' | ') : (field.type ?? 'any');
  return (
    <li>
      <code className="font-mono">{name}</code> ({type}
      {required ? ', required' : ''}
      {field.default !== undefined ? `, default ${JSON.stringify(field.default)}` : ''})
      {field.description ? `: ${field.description}` : ''}
    </li>
  );
}
