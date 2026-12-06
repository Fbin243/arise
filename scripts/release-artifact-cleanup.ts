export function cleanupReleaseArtifacts(repository: string, runId: string, gh: (args: string[]) => string): void {
  const output = gh([
    "api",
    "--paginate",
    `repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`,
    "--jq",
    '.artifacts[] | select(.name == "release-assets" or (.name | startswith("cli-") or startswith("desktop-"))) | .id',
  ]).trim();
  if (!output) return;
  const ids = output.split(/\s+/);
  if (ids.some((id) => !/^[1-9]\d*$/.test(id))) throw new Error("Invalid release artifact ID");
  for (const id of ids) gh(["api", "--method", "DELETE", `repos/${repository}/actions/artifacts/${id}`]);
}

if (import.meta.main) {
  const [, , repository, runId] = Bun.argv;
  if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !runId || !/^[1-9]\d*$/.test(runId)) {
    throw new Error("Expected a repository and a workflow run ID");
  }
  cleanupReleaseArtifacts(repository, runId, (args) => {
    const result = Bun.spawnSync(["gh", ...args], { stderr: "inherit" });
    if (!result.success) throw new Error(`gh ${args.join(" ")} failed`);
    return result.stdout.toString();
  });
}
