#!/usr/bin/env bash
set -euo pipefail

input=$(cat)

if [ "$(jq -r '.payload.object_kind // ""' <<<"$input")" != "merge_request" ]; then
  echo "[SILENT]"
  exit 0
fi

jq -c '
  .payload as $p
  | {
      payload: {
        title: $p.object_attributes.title,
        url: $p.object_attributes.url,
        action: $p.object_attributes.action,
        branch: $p.object_attributes.source_branch,
        author: $p.user.username,
        project: $p.project.path_with_namespace
      },
      notify: "Merge request \($p.object_attributes.action): \($p.object_attributes.title) by \($p.user.username)\n\($p.object_attributes.url)"
    }
' <<<"$input"
