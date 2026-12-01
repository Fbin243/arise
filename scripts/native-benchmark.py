import hashlib
import json
import os
import pathlib
import pwd
import re
import resource
import shutil
import signal
import subprocess
import time


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def command(args, cwd, env):
    result = subprocess.run([str(a) for a in args], cwd=cwd, env=env, capture_output=True, text=True, timeout=120)
    if result.returncode != 0:
        raise RuntimeError(f"{args[0]} failed: {result.stderr[-2000:]}")
    return result.stdout.strip()


def save(root, name, value):
    (root / f"{name}.json").write_text(json.dumps(value, indent=2) + "\n")


def snapshot(root):
    paths = command(["/usr/bin/git", "ls-files", "-z"], root, environment(root.parent / "control")).split("\0")
    return {name: digest(root / name) for name in sorted(paths) if name}


def dependencies(root):
    entries = {}
    for directory, folders, files in os.walk(root, followlinks=False):
        folders[:] = [name for name in folders if name != ".git"]
        path = pathlib.Path(directory)
        if "node_modules" not in path.parts:
            continue
        for name in folders + files:
            item = path / name
            if item.is_symlink():
                entries[str(item.relative_to(root))] = {"link": os.readlink(item)}
            elif item.is_file() and not any(part in [".vite", ".vite-temp", ".cache"] for part in item.parts):
                entries[str(item.relative_to(root))] = digest(item)
    return entries


def environment(state, tools=None):
    home = state / "home"
    tmp = state / "tmp"
    for path in [home, tmp / "opencode", home / ".local/share/arise/runtime"]:
        path.mkdir(parents=True, exist_ok=True, mode=0o700)
    env = {
        "HOME": str(home), "TMPDIR": str(tmp) + "/", "ARISE_HOME": str(state / "arise"),
        "XDG_CONFIG_HOME": str(home / ".config"), "XDG_DATA_HOME": str(home / ".local/share"),
        "XDG_CACHE_HOME": str(home / ".cache"), "XDG_STATE_HOME": str(home / ".local/state"),
        "CARGO_HOME": str(home / ".cargo"), "RUSTUP_HOME": str(home / ".rustup"),
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8", "NO_COLOR": "1", "TERM": "dumb",
        "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_OPTIONAL_LOCKS": "0",
        "GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "file", "OPENCODE_DISABLE_AUTOUPDATE": "true",
        "HTTP_PROXY": "http://127.0.0.1:9", "HTTPS_PROXY": "http://127.0.0.1:9",
        "ALL_PROXY": "http://127.0.0.1:9", "NO_PROXY": "localhost,127.0.0.1,::1",
        "http_proxy": "http://127.0.0.1:9", "https_proxy": "http://127.0.0.1:9",
        "all_proxy": "http://127.0.0.1:9", "no_proxy": "localhost,127.0.0.1,::1",
    }
    if tools is not None:
        env["PATH"] = f"{tools}:" + env["PATH"]
        shutil.copy2(tools / "opencode", home / ".local/share/arise/runtime/opencode")
    return env


def summarize(log, expected):
    counts = {}
    for kind in ["pass", "fail", "skip", "todo"]:
        values = re.findall(rf"(?m)^\s*(\d+) {kind}\s*$", log)
        counts[kind] = int(values[-1]) if values else 0
    summaries = re.findall(r"Ran (\d+) tests? across (\d+) files?", log)
    assertions = re.findall(r"(\d+) expect\(\) calls", log)
    snapshots = re.findall(r"\b(\d+) snapshots?\b", log)
    files = {line[:-1] for line in log.splitlines() if line.endswith(":") and line[:-1] in expected}
    skips = [line for line in log.splitlines() if line.startswith("(skip)")]
    return {
        "counts": counts, "summary": list(map(int, summaries[-1])) if summaries else None,
        "assertions": int(assertions[-1]) if assertions else None, "snapshots": int(snapshots[-1]) if snapshots else 0,
        "missingFiles": sorted(set(expected) - files), "expectedFiles": len(expected), "skipNames": skips,
        "runtimePasses": len(re.findall(r"^\(pass\) real OpenCode isolated runtime >", log, re.M)),
    }


def accepted(result):
    counts = result["counts"]
    skips = result["skipNames"]
    return bool(
        result["exit"] == 0 and counts["pass"] > 0 and counts["fail"] == 0 and counts["todo"] == 0
        and result["assertions"] and result["summary"] and result["summary"][1] == result["expectedFiles"]
        and result["summary"][0] == counts["pass"] + counts["fail"] + counts["skip"] + counts["todo"]
        and counts["skip"] == 11 and len(skips) == 11
        and all(name.startswith("(skip) real Debian tools >") for name in skips)
        and result["runtimePasses"] == 16 and not result["missingFiles"] and result["lcovComplete"]
    )


def comparison(before, after):
    keys = ["counts", "summary", "assertions", "snapshots", "missingFiles"]
    valid = before["valid"] and after["valid"] and all(before[k] == after[k] for k in keys)
    result = {"valid": valid, "platform": "native Darwin arm64 only", "countsMatch": all(before[k] == after[k] for k in keys)}
    if valid:
        first, second = before["wallSeconds"], after["wallSeconds"]
        result.update(baselineSeconds=first, parallelSeconds=second, improvementPercent=100 * (first - second) / first)
    return result


def execute(args, context, timeout=2400):
    evidence, label, env, source = context
    log = evidence / f"{label}.log"
    if log.exists():
        raise RuntimeError("refusing a repeated command")
    save(evidence, f"{label}-command", {"args": [str(a) for a in args], "uid": os.getuid(), "timeoutSeconds": timeout})
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    started = time.monotonic()
    with log.open("w") as output:
        child = subprocess.Popen([str(a) for a in args], cwd=source, env=env, stdout=output,
                                 stderr=subprocess.STDOUT, start_new_session=True)
        try:
            code = child.wait(timeout=timeout)
        except BaseException:
            os.killpg(child.pid, signal.SIGTERM)
            try:
                child.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
            raise
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    return {
        "exit": code, "wallSeconds": time.monotonic() - started,
        "userSeconds": usage.ru_utime - before.ru_utime, "systemSeconds": usage.ru_stime - before.ru_stime,
        "childMaxRssBytes": usage.ru_maxrss, "memoryScope": "Darwin lifetime child maximum, not aggregate concurrent RSS",
    }


def prepare(root, inputs):
    workspace, sha, base, tool_cache = inputs
    env = environment(root / "prepare")
    source = root / "source"
    tools = root / "tools"
    tools.mkdir(mode=0o700)
    candidates = sorted((tool_cache / "bun/1.4.4").glob("**/bun"))
    if not candidates:
        raise RuntimeError("existing Bun 1.4.4 toolcache missing; no download authorized")
    shutil.copy2(candidates[0], tools / "bun")
    home = pathlib.Path(pwd.getpwuid(os.getuid()).pw_dir)
    shutil.copy2(home / ".local/share/arise/runtime/opencode", tools / "opencode")
    for binary in tools.iterdir():
        binary.chmod(0o700)
    env = environment(root / "install", tools)
    if command([tools / "bun", "--version"], root, env) != "1.4.4":
        raise RuntimeError("Bun pin mismatch")
    if command([tools / "opencode", "--version"], root, env) != "opencode v2.3.2":
        raise RuntimeError("runtime pin mismatch")
    command(["/usr/bin/git", "clone", "--no-local", "--no-hardlinks", "--no-checkout", workspace, source], root, env)
    command(["/usr/bin/git", "checkout", "--detach", sha], source, env)
    command(["/usr/bin/git", "update-ref", "refs/remotes/origin/main", base], source, env)
    command(["/usr/bin/git", "config", "core.hooksPath", "/dev/null"], source, env)
    if command(["/usr/bin/git", "rev-parse", "HEAD"], source, env) != sha:
        raise RuntimeError("checkout mismatch")
    pristine = snapshot(source)
    cache = root / "dependency-cache"
    existing_cache = home / ".bun/install/cache"
    cache_bytes = sum(p.stat().st_size for p in existing_cache.rglob("*") if p.is_file() and not p.is_symlink())
    if not existing_cache.is_dir() or cache_bytes > 5 * 1024 ** 3:
        raise RuntimeError("existing offline package cache absent or exceeds the 5 GiB staging bound")
    shutil.copytree(existing_cache, cache, symlinks=True)
    command([tools / "bun", "install", "--offline", "--frozen-lockfile", "--ignore-scripts",
             "--backend=copyfile", f"--cache-dir={cache}"], source, env)
    if snapshot(source) != pristine:
        raise RuntimeError("offline installation changed tracked source")
    command([tools / "bun", "scripts/runtime-release.ts", "--check"], source, env)
    command(["/bin/ps", "-o", "lstart=", "-p", str(os.getpid())], source, env)
    probe = (
        'import assert from "node:assert/strict";'
        'import {createRequire} from "node:module";'
        'const require=createRequire(process.cwd()+"/packages/dashboard/package.json");'
        'const vite=await import(require.resolve("vite"));assert.equal(typeof vite.createServer,"function");'
        'const locks=await import(process.cwd()+"/packages/server/src/boot/home-lock.ts");'
        'assert.notEqual(locks.processLockDeps.startId(process.pid),"");'
    )
    command([tools / "bun", "-e", probe], source, env)
    payload = pathlib.Path(env["TMPDIR"]) / "archive-payload"
    payload.write_text("owned")
    archive = payload.parent / "probe.a"
    command(["/usr/bin/ar", "-rc", archive, payload.name], payload.parent, env)
    if command(["/usr/bin/ar", "-p", archive, payload.name], payload.parent, env) != "owned":
        raise RuntimeError("native ar preflight failed")
    paths = snapshot(source)
    expected = sorted(name for name in paths if re.search(r"(?:\.test|\.spec|_test|_spec)\.(?:[cm]?[jt]sx?)$", name))
    info = {
        "commit": sha, "base": base, "tree": command(["/usr/bin/git", "rev-parse", "HEAD^{tree}"], source, env),
        "mergeBase": command(["/usr/bin/git", "merge-base", "HEAD", "origin/main"], source, env),
        "bunSha256": digest(tools / "bun"), "runtimeSha256": digest(tools / "opencode"),
        "sourceManifest": paths, "expectedFiles": expected, "dependencies": dependencies(source),
        "cacheBias": "serial first; OS caches not flushed; fresh HOME/TMPDIR and archived Vite caches each run",
        "network": "offline installation; execution proxies and clean credentials, not kernel egress isolation",
        "uid": os.getuid(), "platform": os.uname().sysname, "python": os.sys.version,
    }
    save(root / "evidence", "snapshot", info)
    return source, tools, info


def verify(source, tools, info):
    env = environment(source.parent / "control")
    if snapshot(source) != info["sourceManifest"] or dependencies(source) != info["dependencies"]:
        raise RuntimeError("source or dependencies changed")
    if digest(tools / "bun") != info["bunSha256"] or digest(tools / "opencode") != info["runtimeSha256"]:
        raise RuntimeError("tool hash changed")
    if command(["/usr/bin/git", "rev-parse", "origin/main"], source, env) != info["base"]:
        raise RuntimeError("private main moved")
    if command(["/usr/bin/git", "rev-parse", "HEAD"], source, env) != info["commit"]:
        raise RuntimeError("private HEAD moved")
    if command(["/usr/bin/git", "merge-base", "HEAD", "origin/main"], source, env) != info["mergeBase"]:
        raise RuntimeError("diff coverage merge base moved")
    if (source / ".git/objects/info/alternates").exists():
        raise RuntimeError("shared Git objects forbidden")
    if any(p.stat().st_nlink != 1 for p in (source / ".git/objects/pack").glob("*.pack")):
        raise RuntimeError("hardlinked Git packs forbidden")


def run_mode(mode, setup):
    source, tools, info = setup
    root = source.parent
    evidence = root / "evidence"
    verify(source, tools, info)
    if shutil.disk_usage(root).free < 30 * 1024 ** 3:
        raise RuntimeError("need 30 GiB free for compiled fixture evidence")
    save(evidence, f"{mode}-started", {"time": time.time(), "commit": info["commit"]})
    for relative in ["node_modules/.vite", "node_modules/.cache", "packages/dashboard/node_modules/.vite-temp", "coverage"]:
        path = source / relative
        if path.exists():
            target = root / f"{mode}-prior-output" / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            path.rename(target)
    env = environment(root / mode, tools)
    args = [tools / "bun", "test", "--ci"]
    if mode == "parallel":
        args += ["--no-orphans", "--parallel=2"]
    args += ["--coverage", "--coverage-reporter=lcov", "--coverage-dir=coverage",
             f"--timings={evidence / (mode + '-timings.json')}", "--update-timings"]
    result = execute(args, (evidence, mode, env, source))
    result.update(summarize((evidence / f"{mode}.log").read_text(), info["expectedFiles"]))
    lcov = source / "coverage/lcov.info"
    result["lcovComplete"] = lcov.exists() and "SF:" in lcov.read_text() and lcov.read_text().endswith("end_of_record\n")
    if lcov.exists():
        shutil.copy2(lcov, evidence / f"{mode}-lcov.info")
        result["lcovSha256"] = digest(lcov)
    verify(source, tools, info)
    result["gates"] = []
    if accepted(result):
        for gate in ["coverage.ts", "diff-coverage.ts"]:
            result["gates"].append(execute([tools / "bun", f"scripts/{gate}"], (evidence, f"{mode}-{gate}", env, source), 120))
    result["valid"] = accepted(result) and len(result["gates"]) == 2 and all(g["exit"] == 0 for g in result["gates"])
    save(evidence, f"{mode}-result", result)
    if not result["valid"]:
        raise RuntimeError(f"{mode} invalid; no next run or retry")
    return result


def main():
    if os.getuid() != 502 or os.uname().sysname != "Darwin" or os.uname().machine != "arm64":
        raise RuntimeError("requires the existing dedicated UID502 native macOS ARM64 runner")
    values = [os.environ[name] for name in ["BENCHMARK_SHA", "BENCHMARK_BASE"]]
    if not all(re.fullmatch("[a-f0-9]{40}", value) for value in values):
        raise RuntimeError("invalid source/base SHA")
    root = pathlib.Path(os.environ["RUNNER_TEMP"]).resolve() / f"arise-test-benchmark-{os.environ['GITHUB_RUN_ID']}-{os.environ['GITHUB_RUN_ATTEMPT']}"
    root.mkdir(mode=0o700)
    (root / "evidence").mkdir(mode=0o700)
    os.umask(0o077)
    try:
        if shutil.disk_usage(root).free < 35 * 1024 ** 3:
            raise RuntimeError("need 35 GiB free before isolated staging")
        setup = prepare(root, (os.environ["GITHUB_WORKSPACE"], *values, pathlib.Path(os.environ["BENCHMARK_TOOL_CACHE"])))
        before = run_mode("baseline", setup)
        after = run_mode("parallel", setup)
        result = comparison(before, after)
        save(root / "evidence", "comparison", result)
        if not result["valid"]:
            raise RuntimeError("pair parity mismatch; no speedup accepted")
        print(json.dumps(result))
    except Exception as error:
        save(root / "evidence", "STOPPED", {"error": str(error), "parallelStarted": (root / "evidence/parallel-started.json").exists(),
                                          "noRetry": True, "noSpeedupClaim": True})
        raise


if __name__ == "__main__":
    main()
