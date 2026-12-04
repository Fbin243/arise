function openClock() {
  const { dlopen, FFIType, ptr }: typeof import("bun:ffi") = import.meta.require("bun:ffi");
  const mac = process.platform === "darwin";
  const library = dlopen(mac ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
    clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  });
  const time = new BigInt64Array(2);
  const address = ptr(time);
  const clockId = mac ? 6 : 1;
  return () => {
    if (library.symbols.clock_gettime(clockId, address) !== 0) throw new Error("cannot read CLOCK_MONOTONIC");
    return (time[0] ?? 0n) * 1_000_000_000n + (time[1] ?? 0n);
  };
}

let readClock: ReturnType<typeof openClock> | undefined;

export function startupClockNs(): bigint {
  readClock ??= openClock();
  return readClock();
}
