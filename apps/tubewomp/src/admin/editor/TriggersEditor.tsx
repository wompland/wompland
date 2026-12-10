import type { Trigger } from '../../core/pipe.ts';

const DEFAULTS: Record<Trigger['type'], Trigger> = {
  schedule: { type: 'schedule', everyMinutes: 60 },
  request: { type: 'request', maxAgeSeconds: 3600 },
};

const AMOUNTS = {
  schedule: { label: 'every (minutes)', min: 1 },
  request: { label: 'rerun when older than (seconds)', min: 0 },
} as const;

export function TriggersEditor({
  triggers,
  onChange,
}: {
  triggers: Trigger[];
  onChange: (triggers: Trigger[]) => void;
}) {
  const replace = (index: number, trigger: Trigger) =>
    onChange(triggers.map((old, at) => (at === index ? trigger : old)));
  return (
    <div className="flex flex-col gap-2">
      <p className="text-label text-[var(--muted)]">Runs by hand need no trigger.</p>
      {triggers.map((trigger, index) => (
        <div key={index} className="flex items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="caps-label">Type</span>
            <select
              className="select select-sm"
              value={trigger.type}
              onChange={(event) => replace(index, DEFAULTS[event.target.value as Trigger['type']])}
            >
              <option value="schedule">schedule</option>
              <option value="request">request</option>
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1">
            <span className="caps-label">{AMOUNTS[trigger.type].label}</span>
            <input
              type="number"
              className="input input-sm"
              min={AMOUNTS[trigger.type].min}
              value={amountOf(trigger)}
              onChange={(event) => replace(index, withAmount(trigger, event.target.valueAsNumber))}
            />
          </label>
          <button
            type="button"
            className="btn btn-sm btn-outline border-base-content"
            onClick={() => onChange(triggers.filter((_, at) => at !== index))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-sm btn-outline border-base-content self-start"
        onClick={() => onChange([...triggers, DEFAULTS.request])}
      >
        Add trigger
      </button>
    </div>
  );
}

function amountOf(trigger: Trigger): number {
  return trigger.type === 'schedule' ? trigger.everyMinutes : trigger.maxAgeSeconds;
}

function withAmount(trigger: Trigger, amount: number): Trigger {
  const value = Number.isFinite(amount) ? amount : 0;
  return trigger.type === 'schedule'
    ? { ...trigger, everyMinutes: value }
    : { ...trigger, maxAgeSeconds: value };
}
