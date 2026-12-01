import { defineCommand } from "citty";
import { ownerOperations } from "./confirmation-policy.js";
import { OwnerPolicy } from "./owner-policy.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";

export function permissionsCommand(daemon: string, policy = new OwnerPolicy()) {
  const operation = {
    operation: { type: "positional", required: true, description: `Exact operation: ${ownerOperations.join(", ")}` },
  } as const;
  return defineCommand({
    meta: {
      name: "permissions",
      description: "Owner-only unattended CLI grants for the selected daemon; grants require interactive approval",
    },
    subCommands: {
      list: defineCommand({
        meta: { name: "list", description: "Read owner CLI policy, independent of project config and ARISE_HOME" },
        run() {
          const result = { daemon, operations: policy.read().grants.find((grant) => grant.daemon === daemon)?.operations ?? [] };
          recordResult(result);
          console.log(JSON.stringify(result));
        },
      }),
      grant: defineCommand({
        meta: { name: "grant", description: "Interactively authorize a named operation to run unattended, including JSON mode" },
        args: operation,
        async run({ args }) {
          const name = ownerOperations.find((value) => value === args.operation);
          if (name === undefined)
            throw new CliError("INVALID_GRANT", "Credentials, pack trust and unknown operations cannot be allowlisted");
          await requirePrivateConfirmation("owner_policy_grant", { daemon, operation: name });
          policy.change(daemon, name, true);
          recordResult({ daemon, granted: name });
        },
      }),
      revoke: defineCommand({
        meta: { name: "revoke", description: "Immediately revoke one named operation; safe to run unattended" },
        args: operation,
        run({ args }) {
          const name = ownerOperations.find((value) => value === args.operation);
          if (name === undefined) throw new CliError("INVALID_GRANT", "Expected an exact owner-allowlistable operation");
          policy.change(daemon, name, false);
          recordResult({ daemon, revoked: args.operation });
        },
      }),
    },
  });
}
