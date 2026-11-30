import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, type EntryDetail } from "../api";
import { legacyTools } from "../legacy-tools";
import { navigate } from "../router";
import { useScope } from "../scope";
import { ghostButton, hint } from "../ui";
import { Badge } from "./Badge";
import { Panel } from "./TestPanels";

export function LegacyTools({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const tools = useQuery({ queryKey: ["registry", "list", "tools", scope.repo], queryFn: () => api.registryList("tools", scope.repo) });
  const found = useMemo(() => legacyTools(entry.value, tools.data?.items ?? []), [entry.value, tools.data]);
  if (found.length === 0) return null;
  return (
    <Panel title="Legacy tools">
      <p className={hint}>Tool files are deprecated. Use shell commands allowed above with the same pattern.</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 font-mono text-xs">
        {found.map((tool) => (
          <li key={tool.id} className="flex flex-wrap items-center gap-2">
            <span>{tool.id}</span>
            {tool.pattern !== null && <Badge>{tool.pattern}</Badge>}
            {tool.placeholders && <Badge tone="warn">has {"{{ }}"} placeholders; no literal pattern</Badge>}
          </li>
        ))}
      </ul>
      <button type="button" className={`${ghostButton} self-start`} onClick={() => navigate("tools")}>
        Open tool files
      </button>
    </Panel>
  );
}
