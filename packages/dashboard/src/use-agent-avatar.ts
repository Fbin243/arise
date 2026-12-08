import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { storedAvatar, type StoredAvatar } from "./agent-avatar";
import { useScope } from "./scope";

export function useAgentAvatar(agent: string | undefined): StoredAvatar | null {
  const { scope } = useScope();
  const list = useQuery({
    queryKey: ["registry", "list", "agents", scope.repo],
    queryFn: () => api.registryList("agents", scope.repo),
    enabled: agent !== undefined,
    staleTime: 60_000,
  });
  const items = Array.isArray(list.data?.items) ? list.data.items : [];
  return storedAvatar(items.find((item) => item.id === agent)?.value["avatar"]);
}
