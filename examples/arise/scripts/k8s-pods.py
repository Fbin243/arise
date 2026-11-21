#!/usr/bin/env python3
import json
import os
import subprocess
import sys

request = json.load(sys.stdin)
params = request["params"]
seen = request.get("state", {}).get("seen", {})
args = ["kubectl", "get", "pods", "-n", params["namespace"], "-o", "json"]
pods = json.loads(subprocess.run(args, capture_output=True, text=True, check=True).stdout)["items"]
prefix = params.get("workload", "")
bad = {}
for pod in pods:
    name = pod["metadata"]["name"]
    if prefix and not name.startswith(prefix):
        continue
    statuses = pod.get("status", {}).get("containerStatuses", [])
    waiting = [s["state"]["waiting"].get("reason", "") for s in statuses if "waiting" in s.get("state", {})]
    if pod["status"].get("phase") in ("Failed", "Unknown") or any(r in ("CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull") for r in waiting):
        bad[name] = ",".join(waiting) or pod["status"].get("phase", "")
fresh = [f"{name}: {why}" for name, why in bad.items() if seen.get(name) != why]
healthy = bool(pods) and not bad and all(s.get("ready") for p in pods for s in p.get("status", {}).get("containerStatuses", []))
out = {"state": {"seen": bad}, "events": [{"name": "custom.k8s.pod-unhealthy", "payload": {"pod": n}, "key": f"{n}:{w}"} for n, w in bad.items() if seen.get(n) != w]}
if fresh:
    out["notify"] = f"{params['namespace']}: " + "; ".join(fresh)
if healthy:
    out["done"] = True
    out["notify"] = f"{params['namespace']}: all pods ready"
json.dump(out, sys.stdout)
