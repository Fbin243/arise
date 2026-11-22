#!/usr/bin/env python3
import json
import sys

request = json.load(sys.stdin)
payload = request["payload"]
if payload.get("duplicate_of"):
    print("[SILENT]")
else:
    print(json.dumps({"payload": payload}))
