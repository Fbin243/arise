import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { IconButton } from "./IconButton";

export function RefreshUsage() {
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey: ["provider-profiles"] }) > 0;
  return <IconButton icon="refresh" label="Refresh usage" disabled={fetching} busy={fetching}
    onClick={() => void qc.refetchQueries({ queryKey: ["provider-profiles"] })} />;
}
