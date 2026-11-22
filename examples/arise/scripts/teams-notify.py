#!/usr/bin/env python3
import json
import os
import sys
import urllib.request

request = json.load(sys.stdin)
event = request["event"]
card = {
    "@type": "MessageCard",
    "@context": "https://schema.org/extensions",
    "summary": event.get("title") or event["kind"],
    "title": event.get("title") or event["kind"],
    "text": event["text"],
}
req = urllib.request.Request(
    os.environ["TEAMS_WEBHOOK_URL"],
    data=json.dumps(card).encode(),
    headers={"Content-Type": "application/json"},
)
with urllib.request.urlopen(req, timeout=15) as res:
    if res.status >= 300:
        sys.exit(f"teams returned {res.status}")
