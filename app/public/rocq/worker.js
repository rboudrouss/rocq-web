// The Web Worker running Rocq (vsrocq's server): the emscripten build of
// make full (or compat, latest), in ./full/ (or ./compat/, ./latest/), with
// its files.
var build = new URL(self.location.href).searchParams.get("build") || "full";
var base = new URL("./" + build + "/", self.location.href).href;
// The files served from another origin, BUILD/FILE -> URL (written by
// scripts/cloudflare.mjs: Cloudflare serves no file over 25 MiB)
var remote = {};
self.Module = {
  rocqWebAssets: base,
  arguments: ["-output-directory", "/workspace"],
  locateFile: function (path) { return remote[build + "/" + path] || base + path; },
  // the page shows that Rocq stopped (src/lsp.ts)
  onAbort: function (what) { self.postMessage({ rocqWebAbort: String(what) }); },
  onExit: function (code) { self.postMessage({ rocqWebAbort: "exit " + code }); },
};
importScripts(base + "lsp_worker.js");
