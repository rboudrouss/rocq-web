// Which build of the worker this browser runs (docs/design.md): "full"
// (wasm64 + JSPI) or "compat" (wasm32 + CPS stack) of the stable Rocq, or
// "latest" (as full) of the latest Rocq.

// A module with one 64-bit memory: magic, version, memory section
// (1 memory, flags 0x04 = i64 index, min 0).
const MEMORY64 = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 0]);

export function hasMemory64(): boolean {
  try {
    return WebAssembly.validate(MEMORY64);
  } catch {
    return false;
  }
}

export function hasJSPI(): boolean {
  const w = WebAssembly as unknown as { Suspending?: unknown; promising?: unknown };
  return typeof w.Suspending === "function" && typeof w.promising === "function";
}

export type Build = "full" | "compat" | "latest";
// stable: the newest Rocq every package supports (full or compat); latest:
// the newest Rocq, with the packages that support it (full only)
export type Rocq = "stable" | "latest";

const ROCQ = "rocq-web:rocq";

export const canRunLatest = () => hasMemory64() && hasJSPI();

export function rocqChoice(): Rocq {
  try {
    return JSON.parse(localStorage.getItem(ROCQ) ?? "") === "latest" ? "latest" : "stable";
  } catch {
    return "stable";
  }
}

// (the page starts again with it)
export function chooseRocq(rocq: Rocq) {
  localStorage.setItem(ROCQ, JSON.stringify(rocq));
  const url = new URL(location.href);
  url.searchParams.delete("build");
  location.replace(url);
}

// (?build=full, compat or latest in the page's URL forces one, for tests)
export function pickBuild(): Build {
  const forced = new URLSearchParams(location.search).get("build");
  if (forced === "full" || forced === "compat" || forced === "latest") return forced;
  if (!canRunLatest()) return "compat";
  return rocqChoice() === "latest" ? "latest" : "full";
}
