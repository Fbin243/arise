import type {
  InspectionView,
  PackOutdatedReport,
  PackPublishReport,
  PackTestReport,
  PackToolReport,
  PackVerifyReport,
  PackView,
} from "./api.js";

type Planned = InspectionView["packs"][number];

function list(items: readonly string[]): string {
  return items.length === 0 ? "none" : items.join(", ");
}

function provides(pack: Planned): string {
  const parts = Object.entries(pack.report.provides)
    .filter(([, names]) => names.length > 0)
    .map(([kind, names]) => `${kind} ${names.join(" ")}`);
  return parts.length === 0 ? "nothing" : parts.join("; ");
}

function scriptLines(pack: Planned): string[] {
  const { report } = pack;
  const lines = [`  scripts (${String(report.scripts.length)}):`];
  for (const script of report.scripts) {
    const by = script.referencedBy.length === 0 ? "" : `, used by ${script.referencedBy.join(" ")}`;
    lines.push(`    ${script.path}  ${script.interpreter ?? "binary"}${script.executable ? ", executable" : ""}${by}`);
  }
  for (const command of report.commands) lines.push(`    command ${command.command}  (${command.file})`);
  return lines;
}

function changeLines(pack: Planned): string[] {
  if (pack.changes.length === 0) return [];
  const lines = [`  changes from ${pack.previous ?? "the installed version"}:`];
  for (const change of pack.changes) {
    lines.push(`    ${change.status} ${change.path} (${change.kind})`);
    for (const line of change.diff.split("\n")) lines.push(`      ${line}`);
  }
  return lines;
}

export function formatPlanned(pack: Planned): string[] {
  const { report } = pack;
  const head = `${pack.id}@${pack.version} (${pack.status}${pack.previous === null ? "" : ` from ${pack.previous}`})`;
  const commit = pack.commit === null ? "" : ` @ ${pack.commit}`;
  const perms = report.permissions;
  const conflicts = Object.entries(report.conflicts).map(([id, range]) => `${id} ${range}`);
  return [
    head,
    `  source:      ${pack.source}${commit}`,
    `  content:     ${pack.hash}`,
    `  provides:    ${provides(pack)}`,
    `  permissions: network ${list(perms.network)}; workspace ${perms.workspace}; repo ${perms.repo ? "yes" : "no"}`,
    `  secrets:     ${list(report.secrets)}`,
    `  environment: ${list(report.env)}`,
    `  binaries:    ${list(report.bins.map((bin) => `${bin.name}${bin.found ? "" : " (not found)"}`))}`,
    `  requires:    ${list(Object.entries(report.requires).map(([id, range]) => `${id} ${range}`))}`,
    ...(report.integrations.length > 0 ? [`  integrations: ${report.integrations.join(", ")}`] : []),
    ...(conflicts.length > 0 ? [`  conflicts:   ${conflicts.join(", ")}`] : []),
    ...scriptLines(pack),
    ...report.warnings.map((warning) => `  warning: ${warning}`),
    ...changeLines(pack),
  ];
}

export function formatInspection(view: InspectionView): string[] {
  const lines: string[] = [];
  for (const pack of view.packs) lines.push(...formatPlanned(pack), "");
  const first = view.packs[0];
  if (first !== undefined) lines.push(first.report.unsandboxed, "");
  for (const problem of view.problems) lines.push(`blocked: ${problem}`);
  return lines;
}

export function formatPack(pack: PackView): string {
  const where = pack.tier === "builtin" ? "builtin" : pack.tier;
  const state = pack.status === "active" ? "" : `  [${pack.status}]`;
  const warned = pack.warnings.length === 0 ? "" : `  [${pack.warnings.join("; ")}]`;
  return `${pack.id}@${pack.version}  ${where}${state}  ${pack.description}${warned}`;
}

export function formatOutdated(report: PackOutdatedReport): string[] {
  if (report.items.length === 0) return ["no packs installed"];
  return report.items.map((item) => {
    const status = item.newer ? `-> ${item.latest ?? "changed"}` : "up to date";
    return `${item.id}  ${item.current}  ${status}${item.note === undefined ? "" : `  (${item.note})`}`;
  });
}

export function formatVerify(report: PackVerifyReport): string[] {
  if (report.results.length === 0) return ["no packs installed"];
  return report.results.map((r) => (r.ok ? `ok       ${r.id}@${r.version}` : `FAILED   ${r.id}@${r.version}: ${r.problems.join("; ")}`));
}

export function formatValidation(report: PackToolReport): string[] {
  const lines = report.warnings.map((warning) => `warning: ${warning}`);
  lines.push(...report.problems.map((problem) => `error: ${problem}`));
  lines.push(report.ok ? `ok (${String(report.files)} files)` : `${String(report.problems.length)} problem(s)`);
  return lines;
}

export function formatTest(report: PackTestReport): string[] {
  const lines = report.problems.map((problem) => `error: ${problem}`);
  for (const result of report.results) {
    lines.push(`${result.ok ? "pass" : "FAIL"}  ${result.name}  (${String(result.durationMs)} ms)`);
    for (const failure of result.failures) lines.push(`      ${failure}`);
  }
  return lines;
}

export function formatPublish(report: PackPublishReport): string[] {
  if (!report.ok) return report.problems.map((problem) => `error: ${problem}`);
  const action = report.created ? "created" : "already at";
  return [
    `${report.id ?? ""}@${report.version ?? ""}: tag ${report.tag ?? ""} ${action} ${report.commit ?? ""}`,
    ...report.next.map((line) => `next: ${line}`),
  ];
}
