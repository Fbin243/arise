import { afterEach, expect, test } from "bun:test";
import { AriseApi } from "./api.js";

const oldUrl = process.env["ARISE_API_URL"];
const oldPort = process.env["ARISE_PORT"];

afterEach(() => {
  if (oldUrl === undefined) delete process.env["ARISE_API_URL"];
  else process.env["ARISE_API_URL"] = oldUrl;
  if (oldPort === undefined) delete process.env["ARISE_PORT"];
  else process.env["ARISE_PORT"] = oldPort;
});

test("CLI uses the shared environment URL and explicit connection precedence", async () => {
  process.env["ARISE_API_URL"] = "http://localhost:8123";
  process.env["ARISE_PORT"] = "8124";
  const urls: string[] = [];
  const fetchImpl = async (input: Request | string | URL) => {
    urls.push(String(input));
    return Response.json([]);
  };
  await new AriseApi({ fetchImpl }).repos();
  await new AriseApi({ baseUrl: "http://127.0.0.1:8125", fetchImpl }).repos();
  delete process.env["ARISE_API_URL"];
  await new AriseApi({ fetchImpl }).repos();
  delete process.env["ARISE_PORT"];
  await new AriseApi({ fetchImpl }).repos();
  expect(urls).toEqual([
    "http://localhost:8123/api/repos",
    "http://127.0.0.1:8125/api/repos",
    "http://127.0.0.1:8124/api/repos",
    "http://127.0.0.1:7777/api/repos",
  ]);
});

test("CLI refuses environment remote URLs unless local configuration explicitly trusts them", async () => {
  process.env["ARISE_API_URL"] = "https://example.invalid";
  expect(() => new AriseApi()).toThrow("explicit trusted configuration");
  let url = "";
  await new AriseApi({
    trustRemote: true,
    fetchImpl: async (input) => {
      url = String(input);
      return Response.json([]);
    },
  }).repos();
  expect(url).toBe("https://example.invalid/api/repos");
});
