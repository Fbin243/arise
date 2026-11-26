import { Segmented } from "../Page";
import { DENSITIES, MOTIONS, TIME_FORMATS, type Motion, type TimeFormat } from "../../settings";
import { updateSettings, useSettings } from "../../settings-store";
import { Row, Section, Toggle } from "./controls";

const MOTION_LABELS: Record<Motion, string> = { system: "follow OS", reduce: "reduce", full: "full" };
const TIME_LABELS: Record<TimeFormat, string> = { auto: "locale", "12h": "12-hour", "24h": "24-hour" };

export function LayoutSection() {
  const settings = useSettings();
  return (
    <Section title="Layout">
      <Row name="Density">
        <Segmented label="Density" value={settings.density} options={DENSITIES} onChange={(density) => updateSettings({ density })} />
      </Row>
      <Row name="Motion">
        <Segmented
          label="Motion"
          value={settings.motion}
          options={MOTIONS}
          labels={MOTION_LABELS}
          onChange={(motion) => updateSettings({ motion })}
        />
      </Row>
      <Row name="Kanban layout">
        <span>Automatic: five equal lanes, stacked on narrow boards.</span>
      </Row>
      <Row name="Collapse sidebar">
        <Toggle
          name="Collapse sidebar"
          checked={settings.sidebarCollapsed}
          onChange={(sidebarCollapsed) => updateSettings({ sidebarCollapsed })}
        />
      </Row>
      <Row name="Time format">
        <Segmented
          label="Time format"
          value={settings.timeFormat}
          options={TIME_FORMATS}
          labels={TIME_LABELS}
          onChange={(timeFormat) => updateSettings({ timeFormat })}
        />
      </Row>
    </Section>
  );
}
