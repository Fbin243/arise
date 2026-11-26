import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type ProviderProfile } from "../api";

export function useProfileActions(profile: ProviderProfile) {
  const qc = useQueryClient();
  const refresh = async () => {
    await Promise.all(["provider-profiles", "providers", "models"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
  };
  const activate = useMutation({ mutationFn: () => api.activateProfile(profile.provider, profile.id), onSuccess: refresh });
  const rename = useMutation({ mutationFn: (label: string) => api.renameProfile(profile.provider, profile.id, label), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.deleteProfile(profile.provider, profile.id), onSuccess: refresh });
  return {
    activate,
    rename,
    remove,
    busy: activate.isPending || rename.isPending || remove.isPending,
    error: activate.error ?? rename.error ?? remove.error,
  };
}

export type ProfileActions = ReturnType<typeof useProfileActions>;
