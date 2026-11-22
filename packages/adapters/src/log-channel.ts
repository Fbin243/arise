import { type Channel, formatMessage } from "@arise/sdk/plugin";

export function createLogChannel(log: (line: string) => void = (line) => process.stdout.write(`${line}\n`), locale = "en"): Channel {
  return {
    id: "log",
    send(message) {
      log(formatMessage(message, locale));
      return Promise.resolve();
    },
  };
}
