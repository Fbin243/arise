#!/usr/bin/env python3
import json
import sys

text = json.load(sys.stdin)["params"]["text"]
print(json.dumps({"outcome": "success", "detail": "echoed", "outputs": {"text": text}, "facts": {"echo.last": text}}))
