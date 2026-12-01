import { useVersion } from "../../use-version";
import { VersionBadge } from "../VersionBadge";
import { UpgradeControls } from "../upgrade/UpgradeControls";
import { Row, Section } from "./controls";

export function AriseSection() {
  const { identity } = useVersion();
  return (
    <Section title="Arise">
      <Row name="Daemon version"><VersionBadge /></Row>
      <Row name="Installation">
        <span className="break-all">{identity?.installation.kind ?? "Unavailable"} · {identity?.installation.destination ?? "Unknown destination"}</span>
      </Row>
      <UpgradeControls />
    </Section>
  );
}
