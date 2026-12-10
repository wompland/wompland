import type { TransformerInfo } from '../api.ts';
import { isMappable } from './graph.ts';
import type { NewBlock } from './graph.ts';

export function Palette({
  transformers,
  onAdd,
}: {
  transformers: TransformerInfo[];
  onAdd: (kind: NewBlock) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <PaletteGroup title="Ends">
        <PaletteButton label="Source" onClick={() => onAdd({ type: 'source' })} />
        <PaletteButton label="Publish" onClick={() => onAdd({ type: 'publish' })} />
      </PaletteGroup>
      <PaletteGroup title="Transform">
        {transformers.map((transformer) => (
          <PaletteButton
            key={transformer.id}
            label={transformer.label}
            onClick={() => onAdd({ type: 'transform', transformer })}
          />
        ))}
      </PaletteGroup>
      <PaletteGroup title="Map over a list">
        {transformers.filter(isMappable).map((transformer) => (
          <PaletteButton
            key={transformer.id}
            label={`Map ${transformer.label}`}
            onClick={() => onAdd({ type: 'map', transformer })}
          />
        ))}
      </PaletteGroup>
    </div>
  );
}

function PaletteGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="caps-label">{title}</h3>
      {children}
    </section>
  );
}

function PaletteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="btn btn-sm btn-outline justify-start border-base-content"
      onClick={onClick}
    >
      + {label}
    </button>
  );
}
