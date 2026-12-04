import { expect, test } from "bun:test";
import { repositoryOptions } from "./repository-options";

test("only colliding repository names include their checkout paths", () => {
  expect(repositoryOptions("All projects", [
    { id: "one", name: "shared", path: "/first/shared" },
    { id: "two", name: "shared", path: "/second/shared" },
    { id: "three", name: "unique", path: "/third/unique" },
  ])).toEqual([
    { value: "", label: "All projects" },
    { value: "one", label: "shared — /first/shared" },
    { value: "two", label: "shared — /second/shared" },
    { value: "three", label: "unique" },
  ]);
});
