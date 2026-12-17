import { execFileSync } from "node:child_process";
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";

// Cross-origin isolation, for the threads of Rocq's worker; CORP, for the page embedded in a cross-origin
// isolated one
const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

// In development and vite preview, rocq/BUILD/ is the build of make full,
// compat or latest, out/BUILD/web (scripts/dist.mjs copies it into the site), or
// $ROCQ_WEB_BUILDS/BUILD (dist/rocq: the site's, while a build runs)
const types: Record<string, string> = { ".wasm": "application/wasm", ".js": "text/javascript", ".json": "application/json" };
const root = fileURLToPath(new URL("..", import.meta.url));
function rocqBuilds(): Plugin {
  const serve = (server: { middlewares: Connect.Server }) => {
    server.middlewares.use((req, res, next) => {
      const m = /^\/rocq\/(full|compat|latest)\/([^?]*)/.exec(req.url ?? "");
      if (!m) return next();
      const dir = process.env.ROCQ_WEB_BUILDS ? join(root, process.env.ROCQ_WEB_BUILDS, m[1]) : join(root, "out", m[1], "web");
      const file = join(dir, normalize(decodeURIComponent(m[2])));
      let size: number;
      try {
        const s = statSync(file);
        if (!s.isFile()) return next();
        size = s.size;
      } catch {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
      res.setHeader("Content-Length", size);
      res.setHeader("Cache-Control", "no-cache");
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      createReadStream(file).pipe(res);
    });
  };
  return { name: "rocq-builds", configureServer: serve, configurePreviewServer: serve };
}

// The built page runs only its own scripts (the development server's React
// plugin inlines one)
function csp(): Plugin {
  return {
    name: "csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: {
          "http-equiv": "Content-Security-Policy",
          content: "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'",
        },
        injectTo: "head-prepend",
      },
    ],
  };
}

// What the About panel shows of the build: rocq-web's commit, the commit of
// the last full build of the programs (out/.built-commit, written by the
// deploy workflow), vsrocq's version and the patches applied to it
function buildInfo() {
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim() || null;
    } catch {
      return null;
    }
  };
  const read = (path: string) => {
    try {
      return readFileSync(join(root, path), "utf8").trim() || null;
    } catch {
      return null;
    }
  };
  const recipe = read("emcc-recipes/vsrocq-language-server/recipe.sh") ?? "";
  const source = /^SOURCE=url:(https:\/\/github\.com\/[^/]+\/[^/]+)\/archive\/refs\/tags\/v([^/]+)\.tar\.gz$/m.exec(recipe);
  let patches: string[] = [];
  try {
    patches = readdirSync(join(root, "emcc-recipes/vsrocq-language-server/patches")).filter((f) => f.endsWith(".patch")).sort();
  } catch {}
  return {
    commit: git("rev-parse", "HEAD"),
    date: git("log", "-1", "--format=%cI"),
    built: read("out/.built-commit"),
    vsrocq: source ? { repository: source[1], version: source[2] } : null,
    patches,
  };
}

export default defineConfig({
  // relative URLs: the site works from any directory of a server
  base: "./",
  define: { __ROCQ_WEB_BUILD__: JSON.stringify(buildInfo()) },
  plugins: [react(), rocqBuilds(), csp()],
  server: { headers },
  preview: { headers },
});
