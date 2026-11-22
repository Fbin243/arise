#!/usr/bin/env python3
import json
import sys

request = json.load(sys.stdin)
body = request["payload"]
events = []
if body.get("type") == "invoice.payment_failed":
    customer = body["data"]["object"]["customer"]
    events.append({"name": "stripe.payment.failed", "key": body["id"], "payload": {"customer": customer, "invoice": body["data"]["object"]["id"]}})
print(json.dumps({"events": events}))
