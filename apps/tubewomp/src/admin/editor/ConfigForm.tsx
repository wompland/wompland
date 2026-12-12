import type { JsonSchema } from '../api.ts';

interface ConfigFormProps {
  schema: JsonSchema;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
}

/** A form for a transformer's config, drawn from the JSON Schema of its zod schema. */
export function ConfigForm({ schema, value, onChange }: ConfigFormProps) {
  const fields = Object.entries(schema.properties ?? {});
  if (fields.length === 0)
    return <p className="text-small text-[var(--muted)]">This transformer has no settings.</p>;
  return (
    <div className="flex flex-col gap-3">
      {fields.map(([name, field]) => {
        const label = (
          <span className="caps-label">
            {name}
            {schema.required?.includes(name) ? ' *' : ''}
          </span>
        );
        const help = field.description && (
          <span className="text-label text-[var(--muted)]">{field.description}</span>
        );
        const set = (next: unknown) => onChange({ ...value, [name]: next });
        if (field.type === 'array' && field.items !== undefined) {
          return (
            <fieldset key={name} className="flex flex-col gap-2">
              <legend className="contents">{label}</legend>
              {help}
              <ListInput item={field.items} value={value[name] ?? field.default} onChange={set} />
            </fieldset>
          );
        }
        return (
          <label key={name} className="flex flex-col gap-1">
            {label}
            <FieldInput field={field} value={value[name] ?? field.default} onChange={set} />
            {help}
          </label>
        );
      })}
    </div>
  );
}

interface ListInputProps {
  item: JsonSchema;
  value: unknown;
  onChange: (value: unknown[]) => void;
}

/** A list of objects, each with a form of its own. */
function ListInput({ item, value, onChange }: ListInputProps) {
  const items = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  return (
    <>
      {items.map((current, index) => (
        <div key={index} className="flex flex-col gap-2 border-2 border-base-300 p-2">
          <ConfigForm
            schema={item}
            value={current}
            onChange={(next) => onChange(items.with(index, next))}
          />
          <button
            type="button"
            className="btn btn-ghost btn-xs self-start"
            onClick={() => onChange(items.toSpliced(index, 1))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-outline btn-xs self-start"
        onClick={() => onChange([...items, {}])}
      >
        Add
      </button>
    </>
  );
}

interface FieldInputProps {
  field: JsonSchema;
  value: unknown;
  onChange: (value: unknown) => void;
}

function FieldInput({ field, value, onChange }: FieldInputProps) {
  if (field.enum) {
    return (
      <select
        className="select select-sm w-full"
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value)}
      >
        {field.enum.map((option) => (
          <option key={String(option)} value={String(option)}>
            {String(option)}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'boolean') {
    return (
      <input
        type="checkbox"
        className="checkbox"
        checked={value === true}
        onChange={(event) => onChange(event.target.checked)}
      />
    );
  }
  if (field.type === 'number' || field.type === 'integer') {
    return (
      <input
        type="number"
        className="input input-sm w-full"
        value={typeof value === 'number' ? value : ''}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    );
  }
  return (
    <input
      type="text"
      className="input input-sm w-full font-mono"
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
