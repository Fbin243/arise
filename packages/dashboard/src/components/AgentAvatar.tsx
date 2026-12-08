import { useId } from "react";
import { avatarOf, mixColor, subpaths, type StoredAvatar } from "../agent-avatar";

const NIGHT = "#0a0f18";

function Layer({ d, fill }: { d: string; fill: string }) {
  return subpaths(d).map((path, index) => <path key={`${index}:${path.length}`} d={path} fill={fill} />);
}

export function AgentAvatar({ id, avatar = null, size = 28, className = "" }: {
  id: string; avatar?: StoredAvatar | null; size?: number; className?: string;
}) {
  const uid = useId();
  const { animal, palette } = avatarOf(id, avatar);
  const holes = `${uid}-holes`;
  const disc = `${uid}-disc`;
  return <svg role="img" aria-label={`${id} avatar (${animal.name})`} data-animal={animal.name} data-palette={palette.name}
    viewBox="0 0 64 64" width={size} height={size} className={`shrink-0 ${className}`}>
    <defs>
      <clipPath id={disc}><circle cx="32" cy="32" r="32" /></clipPath>
      <mask id={holes} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
        <rect width="64" height="64" fill="#fff" />
        <path d={animal.holes} fill="#000" />
      </mask>
    </defs>
    <g clipPath={`url(#${disc})`}>
      <rect width="64" height="64" fill={NIGHT} />
      <rect width="64" height="64" fill={palette.color} fillOpacity="0.14" />
      <g mask={`url(#${holes})`} strokeLinecap="round" strokeLinejoin="round">
        <Layer d={animal.body} fill={palette.color} />
        <Layer d={animal.tone} fill={mixColor(palette.color, "#ffffff", 0.45)} />
        <Layer d={animal.shade} fill={mixColor(palette.color, NIGHT, 0.6)} />
        {animal.lines.map((line, index) => <path key={`${index}:${line.d.length}`} d={line.d} fill="none" stroke={palette.color} strokeWidth={line.w} />)}
      </g>
    </g>
  </svg>;
}
