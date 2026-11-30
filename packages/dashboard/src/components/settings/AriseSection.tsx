import { useVersion } from "../../use-version";
import { Row, Section } from "./controls";

export function AriseSection() {
  const { identity, display } = useVersion();
  return (
    <Section title="Arise">
      <Row name="Current version" note="The daemon this dashboard is connected to">
        <span data-testid="settings-version" title={display.title} className="font-mono text-md">
          {display.text}
        </span>
      </Row>
      {identity !== undefined && (
        <Row name="Build" note="Product, API, config and database schema versions are separate">
          <span className="font-mono text-xs text-muted">
            build {identity.buildId} · api {identity.apiVersion} · config {identity.configVersion} · schema {identity.schemaIndex}
          </span>
        </Row>
      )}
    </Section>
  );
}
