# CLI confirmation policy

Routine inspection and setup run unattended, including JSON and non-TTY use:
`doctor`, route previews, dashboard URL retrieval, repository registration,
non-destructive initialization, pack inspection, update/restore reviews,
search and outdated checks. Pack reviews never install anything.

Execution and recovery still require interactive approval by default.
The owner can authorize exact named operations for the selected daemon:

```sh
arise permissions list
arise permissions grant start
arise permissions grant retry
arise permissions revoke start
```

`grant` requires the trusted terminal confirmation phrase and cannot run in
JSON mode. `list` and `revoke` work unattended. Revocation is read on the next
operation, even in the same CLI process. Grants apply to human and JSON output.
Use the exact API operation names printed by `arise permissions grant --help`.
`request_submit` covers full request submission; `start` covers ordinary quests.

Policy is separate owner-level configuration at
`~/.arise/cli-policy/policy.json`, resolved from the OS account home, not
`ARISE_HOME`, the current project, a pack or a daemon's configuration API.
The strict generated schema is `schemas/cli-policy.schema.json`. The file
must belong to the current user, be a regular file with no group/other
permissions, and reside in an owner-controlled, non-symlinked directory.
Unreadable, unsafe or invalid policy never grants permission.
Each grant is scoped to the exact selected daemon connection origin.

Writers use a nonblocking OS advisory lock on the private `write.lock` file.
The file stays in place; its presence does not mean a writer is running.
The OS releases the lock when the descriptor closes or the process exits,
including after SIGKILL. Do not delete the lock file to resolve contention;
retry after the active writer finishes. An empty private lock file left by an
older CLI is reusable. Unsafe lock files are rejected rather than replaced.

Credentials, OAuth, pack installation/publication/removal and policy grants
are always interactive and cannot be allowlisted. Unknown operations also
remain interactive. Existing request-hash validation and credential redaction
are unchanged.

`script test` executes a real script; it is not a parse-only check. It remains
gated unless the owner explicitly grants `testScript`. No parse-only script
mode is currently provided.
