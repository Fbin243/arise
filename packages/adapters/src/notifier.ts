import { formatMessage } from "@arise/sdk/plugin";
import type { NotifierPort } from "@arise/sdk/ports";

export function createLogNotifier(log: (line: string) => void = (line) => process.stdout.write(`${line}\n`), locale = "en"): NotifierPort {
  return {
    notify(e) {
      log(formatMessage(e, locale));
      return Promise.resolve();
    },
  };
}

export function composeNotifiers(...list: NotifierPort[]): NotifierPort {
  return {
    async notify(e) {
      await Promise.allSettled(list.map((n) => n.notify(e)));
    },
  };
}
