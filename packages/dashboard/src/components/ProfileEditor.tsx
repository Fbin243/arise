import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ProviderProfile } from "../api";
import { chip, chipOk } from "../ui";
import { ConfirmDialog } from "./ConfirmDialog";
import { Presence } from "./Presence";
import { Swap } from "./Motion";
import { IconButton } from "./IconButton";
import type { ProfileActions } from "./useProfileActions";

const nameField = "min-w-0 flex-1 truncate border border-transparent bg-transparent px-1.5 py-1 text-md font-semibold text-fg outline-none transition-colors duration-150 hover:border-edge focus:border-accent focus:bg-bg disabled:opacity-55";

function useInlineName(profile: ProviderProfile, actions: ProfileActions) {
  const [label, setLabel] = useState(profile.label);
  const reverting = useRef(false);
  useEffect(() => {
    setLabel(profile.label);
  }, [profile.label]);
  const commit = () => {
    if (reverting.current) {
      reverting.current = false;
      return;
    }
    const next = label.trim();
    if (!next) setLabel(profile.label);
    else if (next !== profile.label) actions.rename.mutate(next, { onError: () => setLabel(profile.label) });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") event.currentTarget.blur();
    if (event.key !== "Escape") return;
    event.preventDefault();
    reverting.current = true;
    setLabel(profile.label);
    event.currentTarget.blur();
  };
  const onFocus = () => {
    reverting.current = false;
  };
  return { label, setLabel, commit, onKeyDown, onFocus };
}

export function ProfileEditor({ profile, actions, onReauth }: {
  profile: ProviderProfile; actions: ProfileActions; onReauth: (profile: ProviderProfile) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const name = useInlineName(profile, actions);
  return <div className="flex min-w-0 items-center gap-1">
    <input aria-label={`Name for ${profile.label}`} title="Rename profile" className={nameField} value={name.label} maxLength={120}
      spellCheck={false} disabled={actions.rename.isPending} onChange={(event) => name.setLabel(event.target.value)}
      onFocus={name.onFocus} onBlur={name.commit} onKeyDown={name.onKeyDown} />
    <span className={profile.active ? chipOk : chip}><Swap value={profile.active ? "Active" : "Standby"} /></span>
    {!profile.active && <IconButton icon="check" label={`Use ${profile.label}`} tone="success" disabled={actions.busy || profile.needsAuth}
      title={profile.provider === "claude-agent" ? `Use ${profile.label} for new sessions only` : `Use ${profile.label}`}
      onClick={() => actions.activate.mutate()} />}
    <IconButton icon="external" label={`Sign in again to ${profile.label}`} disabled={actions.busy}
      onClick={() => onReauth({ ...profile, label: name.label.trim() || profile.label })} />
    <IconButton icon="delete" label={`Delete ${profile.label}`} tone="danger" disabled={actions.busy} onClick={() => setDeleting(true)} />
    <Presence show={deleting}><ConfirmDialog title={`Delete ${profile.label}?`} confirmLabel="Delete profile" danger
      onConfirm={() => { setDeleting(false); actions.remove.mutate(); }} onCancel={() => setDeleting(false)}>
      <p className="text-sm text-muted">Removes this saved profile from Arise only. Your provider subscription is not cancelled.</p>
    </ConfirmDialog></Presence>
  </div>;
}
