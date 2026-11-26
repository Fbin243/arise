import { useQuery } from "@tanstack/react-query";
import { api, type Provider, type ProviderProfile } from "../api";
import { errorText } from "../ui";
import { EmptyState, ErrorState, LoadingIndicator, Skeleton } from "./EmptyState";
import { ProfileUsage } from "./ProfileUsage";
import { ProviderUsageLink } from "./ProviderUsageLink";
import { groupProfiles } from "../provider-groups";
import { ActionButton } from "./ActionButton";
import { ProfileEditor } from "./ProfileEditor";
import { ProviderSection } from "./ProviderSection";
import { ProfileAutoSwitch } from "./ProfileAutoSwitch";
import { RefreshUsage } from "./RefreshUsage";
import { useProfileActions } from "./useProfileActions";
import { providerUsageLink } from "../provider-usage-links";
import { Reveal } from "./Reveal";

function ProfileRow({ profile, onReauth }: { profile: ProviderProfile; onReauth: (profile: ProviderProfile) => void }) {
  const actions = useProfileActions(profile);
  return <article data-nav-item={profile.id} className="grid min-w-0 gap-1.5 rounded-sm bg-panel px-3 py-2" aria-label={`Profile ${profile.label}`}>
    <ProfileEditor profile={profile} actions={actions} onReauth={onReauth} />
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1.5 text-2xs">
      <span className="font-mono text-muted wrap-anywhere">{profile.provider} · {profile.method}</span>
      {profile.needsAuth && <span className="text-bad">Sign-in required</span>}
      {providerUsageLink(profile.provider, profile.method) && <ProviderUsageLink provider={profile.provider} method={profile.method} />}
    </div>
    <div className="px-1.5"><ProfileUsage usage={profile.usage} /></div>
    {actions.activate.isPending && <LoadingIndicator label="Switching profile…" />}
    {actions.error && <p role="alert" className={errorText}>{actions.error.message}</p>}
  </article>;
}

export function ProviderProfiles({ providers, onAdd, onReauth = () => undefined }: {
  providers: Provider[]; onAdd: (id?: string) => void; onReauth?: (profile: ProviderProfile) => void;
}) {
  const profiles = useQuery({ queryKey: ["provider-profiles"], queryFn: api.profiles, refetchInterval: 60_000 });
  const groups = groupProfiles(profiles.data ?? []);
  return <div className="grid gap-5 py-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ProfileAutoSwitch />
      <div className="flex items-center gap-1">
        <RefreshUsage />
        <ActionButton icon="plus" label="Add profile" onClick={() => onAdd()} />
      </div>
    </div>
    <Reveal loading={profiles.isPending} fallback={<Skeleton rows={3} label="Loading profiles and usage…" />}>
    {profiles.error && <ErrorState message={profiles.error.message} onRetry={() => void profiles.refetch()} />}
    {profiles.data?.length === 0 && <EmptyState title="No saved profiles" hint="Connect a provider to add your first profile. Environment credentials are not saved profiles." />}
    <div className="grid gap-4">
      {groups.map((group) => <ProviderSection key={group.id} id={group.id}
        name={providers.find((provider) => provider.id === group.id)?.name ?? group.name} count={group.profiles.length} onAdd={() => onAdd(group.id)}>
        {group.profiles.map((profile) => <ProfileRow key={profile.id} profile={profile} onReauth={onReauth} />)}
      </ProviderSection>)}
    </div>
    </Reveal>
  </div>;
}
