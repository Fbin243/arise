#!/usr/bin/env python3
import json
import sys

request = json.load(sys.stdin)
print(json.dumps({"outcome": "success", "detail": "echoed", "outputs": {"text": request["params"]["text"]}}))
