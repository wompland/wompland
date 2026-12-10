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
      {fields.map(([name, field]) => (
        <label key={name} className="flex flex-col gap-1">
          <span className="caps-label">
            {name}
            {schema.required?.includes(name) ? ' *' : ''}
          </span>
          <FieldInput
            field={field}
            value={value[name] ?? field.default}
            onChange={(next) => onChange({ ...value, [name]: next })}
          />
          {field.description && (
            <span className="text-label text-[var(--muted)]">{field.description}</span>
          )}
        </label>
      ))}
    </div>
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
