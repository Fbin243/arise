import { useState } from "react";
import { ActionLabel, Icon } from "../Icon";
import { actionOf, ACTION_GROUPS, ACTIONS, conflictOf, effectiveKeymap, sameKeys, type ActionId, type KeymapAction } from "../../keymap";
import { overriddenCount } from "../../settings";
import { setKeys, updateSettings, useSettings } from "../../settings-store";
import { ghostButton, iconButton } from "../../ui";
import { Row, Section, Toggle } from "./controls";
import { KeyRecorder } from "./KeyRecorder";

function store(id: ActionId, keys: readonly string[]): void {
  const unique = keys.filter((key, i) => keys.indexOf(key) === i);
  setKeys(id, sameKeys(unique, actionOf(id).keys) ? undefined : unique);
}

function noteOf(action: KeymapAction, overridden: boolean): string | undefined {
  const notes = [action.repeat === true ? "Hold to repeat" : null, overridden ? `Default: ${action.keys.join(", ") || "none"}` : null];
  const text = notes.filter((note) => note !== null).join(" · ");
  return text === "" ? undefined : text;
}

function KeyItem({ action, value, onCommit, onRemove }: { action: KeymapAction; value: string; onCommit: (key: string) => void; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <KeyRecorder value={value} label={`Rebind ${action.label}: ${value}`} onCommit={onCommit} />
      <button type="button" className={iconButton} aria-label={`Remove ${value} from ${action.label}`} title="Remove key" onClick={onRemove}>
        <Icon name="close" />
      </button>
    </span>
  );
}

function ActionRow({ action }: { action: KeymapAction }) {
  const settings = useSettings();
  const [message, setMessage] = useState<string | null>(null);
  const keymap = effectiveKeymap(settings.keymap);
  const keys = keymap[action.id];
  const override = settings.keymap[action.id];
  const commit = (next: readonly string[], key: string) => {
    const clash = conflictOf(keymap, action.id, key);
    if (clash !== null) {
      setMessage(`${key} conflicts with "${actionOf(clash).label}"`);
      return;
    }
    setMessage(null);
    store(action.id, next);
  };
  const reset = () => {
    const clash = action.keys.map((key) => conflictOf(keymap, action.id, key)).find((id): id is ActionId => id !== null);
    if (clash !== undefined) {
      setMessage(`Default keys conflict with "${actionOf(clash).label}"; record new keys`);
      return;
    }
    setMessage(null);
    setKeys(action.id, undefined);
  };
  return (
    <Row name={action.label} note={noteOf(action, override !== undefined)}>
      {keys.map((key, i) => (
        <KeyItem
          key={key}
          action={action}
          value={key}
          onCommit={(next) => commit(keys.map((k, j) => (j === i ? next : k)), next)}
          onRemove={() => {
            setMessage(null);
            store(action.id, keys.filter((_, j) => j !== i));
          }}
        />
      ))}
      <KeyRecorder value={null} label={`Add key for ${action.label}`} onCommit={(next) => commit([...keys, next], next)} />
      <button type="button" className={ghostButton} disabled={override === undefined} onClick={reset}>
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

export function KeymapSection() {
  const settings = useSettings();
  return (
    <Section title="Keymap">
      <Row
        name="Enable keymap"
        note="An action can have several keys. Click a key to record a new one, or Add key for another. Esc or Ctrl+C cancels, even when the keymap is off. Cmd+C still copies."
      >
        <Toggle name="Enable keymap" checked={settings.keymapEnabled} onChange={(keymapEnabled) => updateSettings({ keymapEnabled })} />
        <button type="button" className={ghostButton} disabled={overriddenCount(settings) === 0} onClick={() => updateSettings({ keymap: {} })}>
          <ActionLabel icon="reset" label="Reset all keys" />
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
