import { Segmented } from "../Page";
import { FONT_SIZE, LEADINGS, type MonoFont, type UiFont } from "../../settings";
import { updateSettings, useSettings } from "../../settings-store";
import { Row, Section, Select, Stepper, Toggle } from "./controls";

const UI_FONT_OPTIONS: readonly { value: UiFont; label: string }[] = [
  { value: "display", label: "Chakra Petch + IBM Plex Sans" },
  { value: "plex", label: "IBM Plex Sans" },
  { value: "system", label: "System UI" },
  { value: "serif", label: "Serif" },
];

const MONO_FONT_OPTIONS: readonly { value: MonoFont; label: string }[] = [
  { value: "plex", label: "IBM Plex Mono" },
  { value: "system", label: "System monospace" },
];

export function TypographySection() {
  const settings = useSettings();
  return (
    <Section title="Typography">
      <Row name="Interface font">
        <Select name="Interface font" value={settings.uiFont} options={UI_FONT_OPTIONS} onChange={(uiFont) => updateSettings({ uiFont })} />
      </Row>
      <Row name="Monospace font">
        <Select
          name="Monospace font"
          value={settings.monoFont}
          options={MONO_FONT_OPTIONS}
          onChange={(monoFont) => updateSettings({ monoFont })}
        />
      </Row>
      <Row name="Font size">
        <Stepper
          name="Font size"
          value={settings.fontSize}
          min={FONT_SIZE.min}
          max={FONT_SIZE.max}
          step={1}
          fallback={FONT_SIZE.fallback}
          unit="px"
          onChange={(fontSize) => updateSettings({ fontSize })}
        />
      </Row>
      <Row name="Line spacing">
        <Segmented label="Line spacing" value={settings.leading} options={LEADINGS} onChange={(leading) => updateSettings({ leading })} />
      </Row>
      <Row name="Uppercase labels">
        <Toggle name="Uppercase labels" checked={settings.caps} onChange={(caps) => updateSettings({ caps })} />
      </Row>
    </Section>
  );
}
