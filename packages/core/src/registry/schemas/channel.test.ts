import { expect, test } from "bun:test";
import { ChannelSchema, lowerChannel } from "./channel.js";

test("channels require send as a script path", () => {
  expect(lowerChannel(ChannelSchema.parse({ send: "scripts/slack.py", env: ["SLACK_BOT_TOKEN"] }), "slack").run).toBe("scripts/slack.py");
  expect(ChannelSchema.safeParse({ send: "#!/bin/sh\necho" }).success).toBe(false);
  expect(lowerChannel(ChannelSchema.parse({ send: "c.py", pipeline: "p" }), "c").pipeline).toBe("p");
  expect(ChannelSchema.safeParse({ send: "c.py", pipeline: "" }).success).toBe(false);
});
