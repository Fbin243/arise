#!/usr/bin/env python3
import json
import sys
import urllib.error
import urllib.request

request = json.load(sys.stdin)
url = request["params"]["url"]
state = request.get("state", {})
try:
    code = urllib.request.urlopen(url, timeout=15).status
except urllib.error.HTTPError as error:
    code = error.code
events = []
if state.get("code") is not None and state["code"] != code:
    events.append({"name": "acme.http.status-changed", "payload": {"url": url, "from": state["code"], "to": code}, "key": f"{url}:{code}"})
print(json.dumps({"events": events, "state": {"code": code}}))
