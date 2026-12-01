import { expect, test } from "bun:test";
import { object } from "./ci-proof-data.js";

function python(body: string): Record<string, unknown> {
  const source = new URL("./native-benchmark.py", import.meta.url).pathname;
  const code = `import runpy,json,tempfile,pathlib,types\nm=runpy.run_path(${JSON.stringify(source)})\n${body}`;
  const result = Bun.spawnSync(["/usr/bin/python3", "-I", "-c", code], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return object(JSON.parse(result.stdout.toString()));
}

const fixture = `log="a.test.ts:\\n"+"\\n".join("(pass) real OpenCode isolated runtime > case"+str(i) for i in range(16))+"\\n"+"\\n".join("(skip) real Debian tools > case"+str(i) for i in range(11))+"\\n 100 pass\\n 0 fail\\n 11 skip\\n 200 expect() calls\\nRan 111 tests across 1 file.\\n"
r=m["summarize"](log,["a.test.ts"])
r.update(exit=0,lcovComplete=True)
`;

test("native benchmark accepts only explicit Darwin Debian skips, full discovery and all runtime cases", () => {
  const result = python(`${fixture}
accepted=m["accepted"]
cases=[accepted(r)]
for key,value in [("exit",1),("lcovComplete",False),("runtimePasses",15),("missingFiles",["b.test.ts"]),("assertions",None),("skipNames",["(skip) runtime unavailable"]*11)]:
 d=dict(r);d[key]=value;cases.append(accepted(d))
print(json.dumps({"cases":cases,"counts":r["counts"]}))`);
  expect(result["cases"]).toEqual([true, false, false, false, false, false, false]);
  expect(result["counts"]).toEqual({ pass: 100, fail: 0, skip: 11, todo: 0 });
});

test("only fully valid count-matching pairs produce a percentage; invalid results are not compared", () => {
  const result = python(`${fixture}
r.update(valid=True,wallSeconds=10)
p=dict(r,wallSeconds=5)
good=m["comparison"](r,p)
bad=m["comparison"](r,dict(p,valid=False))
mismatch=m["comparison"](r,dict(p,assertions=1))
print(json.dumps({"good":good,"bad":bad,"mismatch":mismatch}))`);
  expect(object(result["good"])["improvementPercent"]).toBe(50);
  expect(object(result["bad"])["valid"]).toBe(false);
  expect(object(result["bad"])["improvementPercent"]).toBeUndefined();
  expect(object(result["mismatch"])["valid"]).toBe(false);
});

test("a failed baseline saves its raw result and stops before coverage gates or parallel work", () => {
  const result = python(`root=pathlib.Path(tempfile.mkdtemp(prefix="arise-bench-unit-"))
source=root/"source";source.mkdir();evidence=root/"evidence";evidence.mkdir();tools=root/"tools";tools.mkdir()
g=m["run_mode"].__globals__;calls=[]
g["verify"]=lambda *args: None
g["environment"]=lambda *args: {}
g["shutil"].disk_usage=lambda path: types.SimpleNamespace(free=10**12)
def execute(args,context):
 calls.append([str(a) for a in args])
 (evidence/"baseline.log").write_text("a.test.ts:\\n 0 pass\\n 1 fail\\n 1 expect() calls\\nRan 1 test across 1 file.\\n")
 return {"exit":1,"wallSeconds":1}
g["execute"]=execute
try:
 m["run_mode"]("baseline",(source,tools,{"expectedFiles":["a.test.ts"],"commit":"a"*40}))
except RuntimeError as error:
 message=str(error)
data=json.loads((evidence/"baseline-result.json").read_text())
print(json.dumps({"calls":len(calls),"valid":data["valid"],"gates":data["gates"],"message":message}))`);
  expect(result["calls"]).toBe(1);
  expect(result["valid"]).toBe(false);
  expect(result["gates"]).toEqual([]);
  expect(result["message"]).toContain("no next run or retry");
});

test("the opt-in label workflow is reachable on a new PR and serializes entire workflows with ordinary CI", async () => {
  const bench = object(Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/test-benchmark.yml", import.meta.url)).text()));
  const ci = object(Bun.YAML.parse(await Bun.file(new URL("../.github/workflows/ci.yml", import.meta.url)).text()));
  expect(object(object(bench["on"])["pull_request"])["types"]).toEqual(["labeled"]);
  expect(object(bench["on"])["workflow_dispatch"]).toBeUndefined();
  expect(object(ci["on"])["pull_request"]).toBeNull();
  expect(bench["permissions"]).toEqual({ contents: "read" });
  expect(bench["concurrency"]).toEqual(ci["concurrency"]);
  expect(object(bench["concurrency"])["cancel-in-progress"]).toBe(false);
  const jobs = object(bench["jobs"]);
  expect(String(object(jobs["authorize"])["if"])).toContain("head.repo.full_name == github.repository");
  expect(String(object(jobs["authorize"])["if"])).toContain("benchmark:test-parallel");
  expect(object(jobs["benchmark"])["needs"]).toBe("authorize");
  expect(object(jobs["benchmark"])["concurrency"]).toBeUndefined();
  expect(object(jobs["authorize"])["concurrency"]).toBeUndefined();
  expect(String(object(jobs["benchmark"])["runs-on"])).toContain("vars.ARISE_MAC_RUNNER");
  expect(object(jobs["authorize"])["permissions"]).toEqual({ contents: "read", actions: "read", "pull-requests": "read" });
});
