import { useState } from "react";
import type { Provider, ProviderProfile } from "../api";
import { type Method, answerError, defaultAnswer, methodKinds, visibleAnswer } from "../provider-form";
import { type ConnectionMethod, connectionMethodKey } from "../provider-groups";
import { useProviderConnection } from "../use-provider-connection";
import { button, chip, chipOk, errorText, field, primaryButton } from "../ui";
import { ProviderAttempt } from "./ProviderAttempt";
import { ProviderFields } from "./ProviderFields";
import { ProviderLogo } from "./ProviderLogo";
import { LoadingIndicator } from "./EmptyState";
import { ActionLabel, Icon, type IconName } from "./Icon";
import { ProviderAlternatives } from "./ProviderAlternatives";
import { ProviderConnectionHelp } from "./ProviderConnectionHelp";
import { CodeBlock } from "./LogBlock";
import { shellBlock } from "../log-format";

const methodIcons: Record<Method["kind"], IconName> = { key: "key", oauth: "external", command: "terminal", external: "users", env: "braces" };

function MethodForm({ method, connection, label, provider }: {
  method: Method; connection: ReturnType<typeof useProviderConnection>; label: string; provider: string;
}) {
  const [key, setKey] = useState("");
  const fields = method.form ?? [];
  const [answer, setAnswer] = useState(() => defaultAnswer(fields));
  const [validation, setValidation] = useState<string | undefined>();
  const { connect } = connection;
  if (method.kind === "env") return (
    <div className="grid gap-3 text-md text-muted">
      <p>Provide one of these environment variables to the Arise daemon. Values are never displayed here.</p>
      <div className="flex flex-wrap gap-2">{(method.names ?? []).map((name) => <code key={name} className={chip}>{name}</code>)}</div>
      <p>After changing the daemon environment, restart Arise and refresh the provider list. A terminal export does not change an already-running desktop app.</p>
      <button type="button" className={button} onClick={connection.refresh}><ActionLabel icon="refresh" label="Refresh connection" /></button>
    </div>
  );
  return (
    <form className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (method.kind === "env") return;
      const error = answerError(fields, answer);
      setValidation(error);
      if (error) return;
       connection.begin({ kind: method.kind, methodId: method.id, key: method.kind === "key" ? key.trim() : undefined,
         answer: visibleAnswer(fields, answer), ...(label.trim() ? { label: label.trim() } : {}) }, () => setKey(""), provider);
    }}>
      {method.kind === "key" && <label className="grid gap-1.5 text-xs text-muted">
        API key
        <input aria-label="API key" className={field} type="password" autoComplete="off" spellCheck={false} value={key}
          placeholder="Enter your API key" onChange={(e) => setKey(e.target.value)} required />
      </label>}
      <ProviderFields fields={fields} answer={answer} onChange={(name, value) => setAnswer((current) => ({ ...current, [name]: value }))} />
      {method.kind === "command" && <div className="grid gap-2 text-md text-muted">
        <p>Arise will run the runtime-provided sign-in command on the daemon host. Continue only if you trust it.</p>
        <CodeBlock block={shellBlock((method.command ?? []).join(" "))} className="m-0 border border-line bg-bg p-3 text-xs" />
      </div>}
      {method.kind === "external" && <p className="text-md text-muted">Connect using the credentials and settings required by this method.</p>}
      <ProviderConnectionHelp provider={provider} method={method} />
      {connect.error && <p role="alert" className={errorText}>{connect.error.message}</p>}
      {validation && <p role="alert" className={errorText}>{validation}</p>}
      <button type="submit" className={primaryButton} disabled={connect.isPending}>
        {connect.isPending ? <LoadingIndicator label="Connecting…" /> : <ActionLabel icon="plus" label={`Connect with ${method.label}`} showLabel />}
      </button>
      <p className="text-xs text-muted">Credentials are handled by Arise's private runtime, not your personal OpenCode account.</p>
    </form>
  );
}

export function ProviderConnection({ provider, onBack, profile, onConnected }: {
  provider: Omit<Provider, "methods"> & { methods: ConnectionMethod[] }; onBack: () => void;
  profile?: ProviderProfile; onConnected?: () => void;
}) {
  const methods = profile ? provider.methods.filter((method) => (method.integration?.id ?? provider.id) === profile.provider) : provider.methods;
  const [only] = methods;
  const [label, setLabel] = useState(profile?.label ?? "");
  const [selected, setSelected] = useState(methods.length === 1 && only ? connectionMethodKey(only) : "");
  const connection = useProviderConnection(provider, { ...(profile ? { profile } : {}), ...(onConnected ? { onConnected } : {}) });
  const active = methods.find((method) => connectionMethodKey(method) === selected);
  const busy = connection.connect.isPending || connection.attempt !== null;
  return (
    <section className="grid gap-5 py-4" aria-label={`Connect ${provider.name}`}>
      <button type="button" className={`${button} justify-self-start`} onClick={onBack} disabled={busy}><ActionLabel icon="back" label="All providers" /></button>
      <div className="flex items-center gap-3">
        <ProviderLogo id={provider.id} name={provider.name} />
        <div className="min-w-0 flex-1"><h3 className="font-display text-xl font-semibold wrap-anywhere">{provider.name}</h3>
          <p className="font-mono text-xs text-muted wrap-anywhere">{provider.id}</p></div>
        <span className={provider.connected ? chipOk : chip}>{provider.connected ? "Connected" : "Not connected"}</span>
      </div>
      {profile && <p className="rounded-sm bg-accent/8 p-3 text-sm text-accent">Replace authentication for {profile.label}. The saved profile is kept until the new connection succeeds. Stay within {profile.provider}; credentials from another runtime integration cannot replace it.</p>}
      {!connection.attempt && <label className="grid gap-1.5 text-xs text-muted">
        Profile name (optional)
        <input aria-label="Profile name" value={label} onChange={(event) => setLabel(event.target.value)} className={field}
          disabled={busy} maxLength={120} placeholder="e.g. Personal or Work" />
        <span>Name this profile before choosing a sign-in method. You can edit it later in Models.</span>
      </label>}
      {!connection.attempt && <div>
        <p className="mb-3 text-md text-muted">Choose a connection method. All methods reported by the runtime are shown, including legacy options.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {methods.map((method) => <button key={connectionMethodKey(method)} type="button" aria-pressed={selected === connectionMethodKey(method)}
            disabled={busy} onClick={() => {
              connection.connect.reset();
              connection.complete.reset();
              connection.cancel.reset();
              setSelected(connectionMethodKey(method));
              if (method.kind === "oauth" && !(method.form ?? []).some((item) => !item.hidden && item.type !== "external")) {
                connection.begin({ kind: "oauth", methodId: method.id, answer: visibleAnswer(method.form ?? [], defaultAnswer(method.form ?? [])),
                  ...(label.trim() ? { label: label.trim() } : {}) }, undefined, method.integration?.id ?? provider.id);
              }
            }}
            className={`min-w-0 grid gap-1 border p-3 text-left disabled:opacity-55 ${selected === connectionMethodKey(method) ? "border-accent bg-accent/8" : "border-line-2 bg-panel hover:border-edge"}`}>
            <span className="flex items-center gap-2 text-md font-medium"><Icon name={methodIcons[method.kind]} />{method.label}</span>
            <span className="text-xs text-muted wrap-anywhere">{methodKinds[method.kind]}{method.integration && ` · ${method.integration.name} (${method.integration.id})`}</span>
          </button>)}
        </div>
      </div>}
      {!connection.attempt && <ProviderAlternatives provider={provider} />}
      {methods.length === 0 && <p className="text-muted">The runtime reports no connection methods for this provider.</p>}
      {connection.attempt ? <div className="grid gap-3">
        <p className="text-xs text-muted">{active?.label}</p>
        <ProviderAttempt connection={connection} />
      </div> : active && (
        <div className="border-t border-line pt-5">
          <MethodForm key={connectionMethodKey(active)} method={active} connection={connection} label={label} provider={active.integration?.id ?? provider.id} />
        </div>
      )}
    </section>
  );
}
