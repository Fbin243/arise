#!/usr/bin/env python3
import json
import subprocess
import sys

request = json.load(sys.stdin)
state = request.get("state") or {}
seen = state.get("restarts", {})
namespace = sys.argv[1] if len(sys.argv) > 1 else "--all-namespaces"
scope = ["-A"] if namespace == "--all-namespaces" else ["-n", namespace]

out = subprocess.run(["kubectl", "get", "pods", *scope, "-o", "json"], capture_output=True, text=True)
if out.returncode != 0:
    sys.stderr.write(out.stderr)
    sys.exit(1)

restarts = {}
events = []
lines = []
for pod in json.loads(out.stdout)["items"]:
    meta = pod["metadata"]
    for status in pod.get("status", {}).get("containerStatuses", []):
        key = f'{meta["namespace"]}/{meta["name"]}/{status["name"]}'
        count = status.get("restartCount", 0)
        restarts[key] = count
        waiting = status.get("state", {}).get("waiting", {})
        if waiting.get("reason") == "CrashLoopBackOff" and count > seen.get(key, 0):
            events.append(
                {
                    "name": "custom.k8s.crashloop",
                    "payload": {"pod": meta["name"], "namespace": meta["namespace"], "container": status["name"], "restarts": count},
                    "key": f"{key}:{count}",
                }
            )
            lines.append(f"{key} is in CrashLoopBackOff ({count} restarts)")

if not events:
    json.dump({"state": {"restarts": restarts}}, sys.stdout)
    sys.exit(0)

json.dump({"events": events, "state": {"restarts": restarts}, "notify": "\n".join(lines)}, sys.stdout)
