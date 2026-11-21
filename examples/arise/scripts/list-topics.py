#!/usr/bin/env python3
import json

topics = ["pricing", "support", "security"]
print(json.dumps({"outcome": "success", "detail": f"{len(topics)} topics", "outputs": {"items": topics}}))
