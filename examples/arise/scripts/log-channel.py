#!/usr/bin/env python3
import json
import os
import sys

request = json.load(sys.stdin)
event = request["event"]
path = os.path.expanduser("~/.arise/notifications.log")
with open(path, "a", encoding="utf-8") as out:
    out.write(f"[{event['kind']}] {event['text']}\n")
