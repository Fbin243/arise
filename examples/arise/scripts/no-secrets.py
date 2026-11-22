#!/usr/bin/env python3
import json
import re
import sys

request = json.load(sys.stdin)
text = json.dumps(request.get("input", {}))
if re.search(r"(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,})", text):
    print(json.dumps({"decision": "block", "reason": "the input contains something that looks like a secret"}))
else:
    print(json.dumps({"decision": "allow"}))
