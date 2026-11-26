import { useState } from "react";
import { ActionLabel } from "../Icon";
import { actionOf, ACTION_GROUPS, ACTIONS, conflictOf, effectiveBindings, type ShortcutAction } from "../../shortcuts";
import { overriddenCount } from "../../settings";
import { setShortcut, updateSettings, useSettings } from "../../settings-store";
import { ghostButton } from "../../ui";
import { Row, Section, Toggle } from "./controls";
import { ShortcutRecorder } from "./ShortcutRecorder";

function ActionRow({ action }: { action: ShortcutAction }) {
  const settings = useSettings();
  const [message, setMessage] = useState<string | null>(null);
  const bindings = effectiveBindings(settings.shortcuts);
  const current = bindings[action.id];
  const override = settings.shortcuts[action.id];
  const commit = (binding: string) => {
    const clash = conflictOf(bindings, action.id, binding);
    if (clash !== null) {
      setMessage(`Conflicts with "${actionOf(clash).label}"`);
      return;
    }
    setMessage(null);
    setShortcut(action.id, binding === action.binding ? undefined : binding);
  };
  const toggle = (enabled: boolean) => {
    if (!enabled) {
      setMessage(null);
      setShortcut(action.id, null);
      return;
    }
    const clash = conflictOf(bindings, action.id, action.binding);
    if (clash !== null) {
      setMessage(`Default ${action.binding} conflicts with "${actionOf(clash).label}"; record a new binding`);
      return;
    }
    setMessage(null);
    setShortcut(action.id, undefined);
  };
  return (
    <Row name={action.label} note={override === undefined ? undefined : `Default: ${action.binding}`}>
      <Toggle name={`Enable ${action.label}`} checked={current !== null} onChange={toggle} />
      {current === null ? (
        <span className="min-h-9 min-w-40 content-center text-md text-muted">Disabled</span>
      ) : (
        <ShortcutRecorder binding={current} name={action.label} onCommit={commit} />
      )}
      <button
        type="button"
        className={ghostButton}
        disabled={override === undefined}
        onClick={() => {
          setMessage(null);
          setShortcut(action.id, undefined);
        }}
      >
        <ActionLabel icon="reset" label="Reset" />
      </button>
      {message !== null && (
        <span role="alert" className="basis-full text-xs text-bad">
          {message}
        </span>
      )}
    </Row>
  );
}

export function ShortcutsSection() {
  const settings = useSettings();
  return (
    <Section title="Keyboard shortcuts">
      <Row name="Enable shortcuts" note="Click a binding to record keys. Esc or Ctrl+C cancels, even when shortcuts are off. Cmd+C still copies.">
        <Toggle
          name="Enable shortcuts"
          checked={settings.shortcutsEnabled}
          onChange={(shortcutsEnabled) => updateSettings({ shortcutsEnabled })}
        />
        <button
          type="button"
          className={ghostButton}
          disabled={overriddenCount(settings) === 0}
          onClick={() => updateSettings({ shortcuts: {} })}
        >
          <ActionLabel icon="reset" label="Reset all bindings" />
        </button>
      </Row>
      {ACTION_GROUPS.map((group) => (
        <div key={group} className="mt-4">
          <h3 className="border-b border-line pb-1 font-display text-2xs font-semibold tracking-[0.16em] text-accent uppercase">{group}</h3>
          {ACTIONS.filter((a) => a.group === group).map((a) => (
            <ActionRow key={a.id} action={a} />
          ))}
        </div>
      ))}
    </Section>
  );
}
