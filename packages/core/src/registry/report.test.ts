import { expect, test } from "bun:test";
import { Report } from "./report.js";

test("prefixes each problem with where it was found", () => {
  const problems: string[] = [];
  const rep = new Report("pipeline p step s", problems);
  rep.add("unknown agent");
  new Report("cron c", problems).add("bad");
  expect(problems).toEqual(["pipeline p step s: unknown agent", "cron c: bad"]);
});
