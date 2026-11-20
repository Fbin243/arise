import type { StepTone } from "../progress";
import { type EdgeKind, edgeColor, edgeDash, edgeLabel, TONES, toneLabel, toneSwatch } from "../graph-style";

interface Props {
  edges: EdgeKind[];
  tones?: StepTone[];
}

export function GraphLegend({ edges, tones }: Props) {
  const shown = tones === undefined ? [] : TONES.filter((t) => tones.includes(t));
  if (edges.length === 0 && shown.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2 border border-b-0 border-line px-3 py-2 text-xs text-muted">
      <span className="sr-only">Legend</span>
      {shown.length > 0 && (
        <ul aria-label="Step status" className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0">
          {shown.map((t) => (
            <li key={t} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-3 w-1 ${toneSwatch[t]}`} />
              {toneLabel[t]}
            </li>
          ))}
        </ul>
      )}
      {edges.length > 0 && (
        <ul aria-label="Arrows" className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0">
          {edges.map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className="shrink-0">
                <line x1="0" y1="4" x2="22" y2="4" stroke={edgeColor[k]} strokeWidth="1.5" strokeDasharray={edgeDash[k]} />
                <path d="M21 0 L28 4 L21 8 z" fill={edgeColor[k]} />
              </svg>
              {edgeLabel[k]}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
