import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { Toggle } from "./settings/controls";

export function ProfileAutoSwitch() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["provider-profile-settings"], queryFn: api.profileSettings });
  const mutation = useMutation({
    mutationFn: (autoSwitch: boolean) => api.setProfileSettings(autoSwitch),
    onSuccess: (data) => qc.setQueryData(["provider-profile-settings"], data),
  });
  const checked = mutation.isPending ? mutation.variables : settings.data?.autoSwitch;
  const error = mutation.error ?? settings.error;
  return <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
    {settings.data && <Toggle name="Auto-switch account" checked={checked ?? false} onChange={(value) => mutation.mutate(value)} />}
    <div className="grid min-w-0 gap-0.5">
      <b className="text-sm">Auto-switch account</b>
      <span className="text-xs text-muted">Switch to another account of the same provider when usage runs out. Excludes Claude Code.</span>
      {error && <span role="alert" className="text-xs text-bad wrap-anywhere">{error.message}</span>}
    </div>
  </div>;
}
