import { defineCommand } from "citty";
import { defaultSkillsDest, expandHome, formatImportReport, importSkills } from "./skills-import.js";
import { recordResult, requirePrivateConfirmation } from "./output.js";

const importCommand = defineCommand({
  meta: { name: "import", description: "Copy SKILL.md folders into ~/.arise/skills, rewriting old arise layout references" },
  args: {
    dir: { type: "positional", required: true, description: "folder whose subfolders contain SKILL.md" },
    dest: { type: "string", description: "destination (default: $ARISE_HOME/skills or ~/.arise/skills)" },
    "dry-run": { type: "boolean", description: "print what would be copied and rewritten without writing" },
    force: { type: "boolean", description: "replace skills that already exist in the destination" },
  },
  async run({ args }) {
    const dest = typeof args.dest === "string" ? expandHome(args.dest) : defaultSkillsDest();
    const opts = { source: expandHome(String(args.dir)), dest, dryRun: args["dry-run"] === true, force: args.force === true };
    if (!opts.dryRun) await requirePrivateConfirmation("skills_import", opts);
    const report = importSkills(opts);
    recordResult(report);
    formatImportReport(report, opts).forEach((line) => console.log(line));
  },
});

export const skillsCommand = defineCommand({
  meta: { name: "skills", description: "Manage local skills" },
  subCommands: { import: importCommand },
});
