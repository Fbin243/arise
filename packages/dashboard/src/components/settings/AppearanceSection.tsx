import type { ThemeId } from "../../settings";
import { ActionLabel } from "../Icon";
import { updateSettings, useSettings } from "../../settings-store";
import { THEMES, themeInfo, type ThemeInfo } from "../../themes";
import { ghostButton } from "../../ui";
import { Row, Section } from "./controls";

function Swatches({ theme }: { theme: ThemeInfo["look"] }) {
  const split = theme === "split";
  const look = split ? "system" : theme;
  return (
    <span data-theme={look} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden bg-bg p-2.5">
      <span className="size-4 border border-line-2 bg-panel-2" />
      <span className="size-4 bg-accent" />
      <span className="size-4 bg-ok" />
      {!split && <span className="size-4 bg-warn" />}
      {!split && <span className="size-4 bg-bad" />}
    </span>
  );
}

function Tile({ info, on, onPick }: { info: ThemeInfo; on: boolean; onPick: (id: ThemeId) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onPick(info.id)}
      className={`flex cursor-pointer flex-col border p-0 text-left ${on ? "border-accent" : "border-line-2 hover:border-muted"}`}
    >
      <span className="flex">
        <Swatches theme={info.look} />
        {info.look === "split" && <Swatches theme="light" />}
      </span>
      <span className="flex flex-col gap-0.5 border-t border-line bg-panel px-2.5 py-1.5">
        <span className={`text-md font-medium ${on ? "text-accent" : "text-fg"}`}>{info.label}</span>
        <span className="text-2xs wrap-anywhere text-dim">{info.hint}</span>
      </span>
    </button>
  );
}

export function AppearanceSection() {
  const settings = useSettings();
  const base = themeInfo(settings.theme);
  const shown = settings.accent ?? base.accent;
  return (
    <Section title="Appearance">
      <fieldset className="m-0 grid grid-cols-2 gap-3 border-0 p-0 py-3 sm:grid-cols-3">
        <legend className="sr-only">Theme</legend>
        {THEMES.map((info) => (
          <Tile key={info.id} info={info} on={settings.theme === info.id} onPick={(id) => updateSettings({ theme: id })} />
        ))}
      </fieldset>
      <Row name="Accent">
        <input
          type="color"
          aria-label="Accent colour"
          className="h-9 w-14 cursor-pointer border border-line-2 bg-bg p-0.5"
          value={shown}
          onChange={(e) => updateSettings({ accent: e.target.value })}
        />
        <span className="font-mono text-md text-muted">{shown}</span>
        <button type="button" className={ghostButton} disabled={settings.accent === null} onClick={() => updateSettings({ accent: null })}>
          <ActionLabel icon="close" label="Clear" />
        </button>
      </Row>
    </Section>
  );
}
