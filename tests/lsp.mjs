// Drives the LSP worker under node (stdio), as an editor would:
//   node tests/lsp.mjs WORKER.js FILE.v LINE:CHAR...
// opens FILE.v, checks it to the end and prints its diagnostics, then the
// goals at each LINE:CHAR (0-based), and exits. LSP_MODE=1: checked as it
// changes (Continuous), not on request.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [worker, file, ...positions] = process.argv.slice(2);
const uri = pathToFileURL(resolve(file)).href;
const child = spawn(process.execPath, [worker], { stdio: ["pipe", "pipe", "inherit"] });

const settings = {
  proof: { mode: Number(process.env.LSP_MODE ?? 0), delegation: "None", block: false },
  goals: { ppmode: "String" },
  completion: { enable: true },
};

let buffer = Buffer.alloc(0);
const handlers = new Map();
const listeners = [];
let nextId = 1;

const trace = process.env.LSP_TRACE;
child.stdout.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const len = Number(/Content-Length: *(\d+)/i.exec(buffer.subarray(0, end).toString())[1]);
    if (buffer.length < end + 4 + len) return;
    const raw = buffer.subarray(end + 4, end + 4 + len).toString("utf8");
    const msg = JSON.parse(raw);
    buffer = buffer.subarray(end + 4 + len);
    if (trace) console.error(`<- ${msg.method ?? "response " + msg.id} ${JSON.stringify(msg.params ?? msg.result ?? null).slice(0, 150)}`);
    if (msg.method === "workspace/configuration") sendRaw(`{"jsonrpc":"2.0","id":${/"id":(\d+)/.exec(raw)[1]},"result":${JSON.stringify([settings])}}`);
    else if (msg.id !== undefined && !msg.method && handlers.has(msg.id)) {
      handlers.get(msg.id)(msg);
      handlers.delete(msg.id);
    } else listeners.forEach((l) => l(msg));
  }
});

function send(msg) {
  sendRaw(JSON.stringify({ jsonrpc: "2.0", ...msg }));
}
function sendRaw(s) {
  const body = Buffer.from(s, "utf8");
  child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
  child.stdin.write(body);
}
function request(method, params) {
  const id = nextId++;
  return new Promise((ok) => {
    handlers.set(id, ok);
    send(params === null ? { id, method } : { id, method, params });
  });
}
function notification(method, test = () => true) {
  return new Promise((ok) => {
    const l = (msg) => {
      if (msg.method === method && test(msg.params)) {
        listeners.splice(listeners.indexOf(l), 1);
        ok(msg.params);
      }
    };
    listeners.push(l);
  });
}

const t0 = Date.now();
const init = await request("initialize", {
  processId: process.pid,
  rootUri: pathToFileURL(resolve(".")).href,
  capabilities: {},
  initializationOptions: settings,
});
console.log(`initialize: ${init.result ? "ok" : JSON.stringify(init.error)} (${Date.now() - t0} ms)`);
send({ method: "initialized", params: {} });

const diagnostics = [];
listeners.push((msg) => {
  if (msg.method === "textDocument/publishDiagnostics") diagnostics.splice(0, diagnostics.length, ...msg.params.diagnostics);
});
const text = readFileSync(file, "utf8");
const t1 = Date.now();
send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "rocq", version: 1, text } } });
const checked = notification("prover/proofView");
send({ method: "prover/interpretToEnd", params: { textDocument: { uri, version: 1 } } });
await checked;
console.log(`checked in ${Date.now() - t1} ms`);
for (const d of diagnostics)
  console.log(`${d.range.start.line}:${d.range.start.character} [${d.severity}] ${d.message}`);

for (const p of positions) {
  const [line, character] = p.split(":").map(Number);
  const view = notification("prover/proofView");
  send({ method: "prover/interpretToPoint", params: { textDocument: { uri, version: 1 }, position: { line, character } } });
  const { pp_proof, pp_messages } = await view;
  console.log(`goals at ${p}:`);
  for (const g of pp_proof?.goals ?? []) console.log(`${g.hypotheses.map((h) => `${h.ids.join(", ")}${h.body ? ` := ${h.body}` : ""} : ${h._type}`).join("\n")}\n----------\n${g.goal}\n`);
  for (const [, m] of pp_messages ?? []) console.log(m);
}
send({ method: "exit" });
setTimeout(() => process.exit(0), 1000);
