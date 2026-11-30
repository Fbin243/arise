#!/usr/bin/env python3
import json
import sys

request = json.load(sys.stdin)
if request["protocol"] != 2:
    sys.exit("this script needs protocol 2")
text = request["params"]["text"]
print(json.dumps({"outcome": "success", "detail": "echoed", "outputs": {"text": text}, "facts": {"echo.last": text}}))
