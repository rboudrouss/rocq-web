// A JSON-RPC client of coq-lsp's server, running in a Web Worker
// (public/rocq/worker.js): messages are JSON strings.
import { Channel } from "./channel";
import type { Text } from "./pp";

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };
export type Diagnostic = { range: Range; severity: number; message: string };

// (texts: Rocq's documents, src/pp.tsx, with pp_format "Pp")
export type Hyp = { names: string[]; def?: Text | null; ty: Text };
export type Goal = { hyps: Hyp[]; ty: Text };
export type GoalsResult = {
  position?: Position;
  // the sentence's
  range?: Range | null;
  goals?: { goals: Goal[]; stack: [Goal[], Goal[]][]; shelf: Goal[]; given_up: Goal[] };
  messages: (Text | { level: number; text: Text })[];
  error?: Text | null;
};

export type CompletionItem = {
  label: string;
  insertText?: string;
  labelDetails?: { detail?: string };
  textEdit?: { range: Range; newText: string };
};
export type Hover = { contents: { kind: string; value: string } | string; range?: Range };
export type Location = { uri: string; range: Range };
export type DocumentSymbol = {
  name: string;
  detail?: string;
  kind: number;
  range: Range;
  selectionRange?: Range;
  children?: DocumentSymbol[];
};
// petanque/run_at_point: the messages of a command run at a point
export type RunResult = { feedback: [number, string][] };

type Handlers = {
  diagnostics?: (uri: string, version: number, diagnostics: Diagnostic[]) => void;
  status?: (status: string) => void;
  progress?: (uri: string, processing: Range[]) => void;
  log?: (message: string) => void;
  // a file of the libraries downloaded by the worker (web/rocq-web-fs.js)
  fetch?: (path: string, size: number) => void;
};

const folder = (dir: string) => ({ uri: `file://${dir}`, name: dir });

export class LspClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, { ok: (r: unknown) => void; fail: (e: Error) => void }>();
  private handlers: Handlers;
  // The version of the worker's libraries (a hash of their files: the
  // .vo kept by lib/project.ts were compiled against them)
  readonly version: Promise<string>;

  // (the compat build: the page's messages through shared memory,
  // src/channel.ts, which needs a cross-origin isolated page)
  private channel: Channel | null = null;

  constructor(workerUrl: string, handlers: Handlers, options: { channel?: boolean } = {}) {
    this.handlers = handlers;
    let gotVersion = (_: string) => {};
    this.version = new Promise((ok) => (gotVersion = ok));
    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (e) => {
      if (typeof e.data === "string") this.receive(JSON.parse(e.data));
      else if (e.data?.rocqWebFetch) handlers.fetch?.(e.data.rocqWebFetch, e.data.size);
      else if (e.data?.rocqWebAbort) this.stopped(e.data.rocqWebAbort);
      else if (e.data?.rocqWebVersion !== undefined) gotVersion(String(e.data.rocqWebVersion));
      else if (e.data?.rocqWebFsReply) {
        const { id, result, error } = e.data.rocqWebFsReply;
        const p = this.pending.get(id);
        this.pending.delete(id);
        if (error !== undefined) p?.fail(new Error(error));
        else p?.ok(result);
      }
    };
    // the worker stopped (an abort of the WebAssembly, out of memory...)
    this.worker.onerror = (e) => this.stopped(e.message);
    if (this.interruptFlag) this.worker.postMessage({ interrupt: this.interruptFlag });
    if (options.channel) {
      if (typeof SharedArrayBuffer === "function" && crossOriginIsolated) {
        this.channel = new Channel();
        this.worker.postMessage({ rocqWebChannel: this.channel.buffer });
      } else setTimeout(() => this.stopped("this browser needs a cross-origin isolated page to run Rocq"));
    }
  }

  private receive(msg: { id?: number; method?: string; params?: any; result?: unknown; error?: { message: string } }) {
    if (msg.id !== undefined && !msg.method) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p?.fail(new Error(msg.error.message));
      else p?.ok(msg.result);
      return;
    }
    const h = this.handlers;
    switch (msg.method) {
      case "textDocument/publishDiagnostics":
        h.diagnostics?.(msg.params.uri, msg.params.version, msg.params.diagnostics);
        break;
      case "$/coq/serverStatus":
        h.status?.(msg.params.status);
        break;
      case "$/coq/fileProgress":
        h.progress?.(msg.params.textDocument.uri, msg.params.processing.map((p: { range: Range }) => p.range));
        break;
      case "window/logMessage":
        h.log?.(msg.params.message);
        break;
    }
  }

  // The flag Rocq reads to stop the command it checks, in memory shared
  // with the worker (only in a cross-origin isolated page)
  private interruptFlag = typeof SharedArrayBuffer === "function" && crossOriginIsolated
    ? new Int32Array(new SharedArrayBuffer(4))
    : null;

  get canInterrupt() {
    return this.interruptFlag !== null;
  }

  interrupt() {
    if (this.interruptFlag) Atomics.store(this.interruptFlag, 0, 1);
  }

  private send(msg: object) {
    const s = JSON.stringify({ jsonrpc: "2.0", ...msg });
    if (this.channel) this.channel.send(s);
    else this.worker.postMessage(s);
  }

  request<T>(method: string, params?: object): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((ok, fail) => {
      this.pending.set(id, { ok: ok as (r: unknown) => void, fail });
      this.send(params === undefined ? { id, method } : { id, method, params });
    });
  }

  // The worker's files (web/rocq-web-fs.js): its operations are done in
  // their order, before the messages to Rocq sent after them
  private fs<T>(op: string, path: string, data?: string | Uint8Array): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((ok, fail) => {
      this.pending.set(id, { ok: ok as (r: unknown) => void, fail });
      if (this.channel) this.channel.sendFs({ id, op, path, data });
      else this.worker.postMessage({ rocqWebFs: { id, op, path, data } });
    });
  }

  writeFile(path: string, data: string | Uint8Array) {
    return this.fs<null>("write", path, data);
  }

  removeFile(path: string) {
    return this.fs<null>("remove", path);
  }

  // The files under a directory: [path, size, modification time (ms)]
  listFiles(dir: string) {
    return this.fs<[string, number, number][]>("list", dir);
  }

  readFile(path: string) {
    return this.fs<Uint8Array>("read", path);
  }

  notify(method: string, params: object) {
    this.send({ method, params });
  }

  // checkOnRequest: Rocq checks a document only up to the points of
  // requests (goals...), not all of it after each change. folders: the
  // directories of the workspaces (each with its _RocqProject), a file in
  // the first one containing it
  async initialize(checkOnRequest: boolean, folders: string[]) {
    await this.request("initialize", {
      processId: null,
      rootUri: null,
      workspaceFolders: folders.map(folder),
      capabilities: {},
      initializationOptions: this.settings(checkOnRequest),
    });
    this.notify("initialized", {});
  }

  // Workspaces added (first in the order of the search for a file's) and
  // removed: their _RocqProject read again
  changeWorkspaces(added: string[], removed: string[]) {
    this.notify("workspace/didChangeWorkspaceFolders", {
      event: { added: added.map(folder), removed: removed.map(folder) },
    });
  }

  private settings(checkOnRequest: boolean) {
    return { check_only_on_request: checkOnRequest, pp_type: 0 };
  }

  configure(checkOnRequest: boolean) {
    this.notify("workspace/didChangeConfiguration", { settings: this.settings(checkOnRequest) });
  }

  open(uri: string, text: string, version: number) {
    this.notify("textDocument/didOpen", { textDocument: { uri, languageId: "rocq", version, text } });
  }

  change(uri: string, text: string, version: number) {
    this.interrupt();
    this.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
  }

  close(uri: string) {
    this.notify("textDocument/didClose", { textDocument: { uri } });
  }

  // Writes the .vo of a document once it is checked (an error if it fails)
  saveVo(uri: string, version: number) {
    return this.request<null>("coq/saveVo", { textDocument: { uri, version } });
  }

  // Rechecks the documents with the .vo files written since
  workspaceUpdate() {
    this.notify("coq/workspace_update", {});
  }

  symbols(uri: string) {
    return this.request<DocumentSymbol[] | null>("textDocument/documentSymbol", { textDocument: { uri } });
  }

  definition(uri: string, position: Position) {
    return this.request<Location | Location[] | null>("textDocument/definition", { textDocument: { uri }, position });
  }

  // A command (Search, About...) run after the sentence at a point, without
  // changing the document
  run(uri: string, version: number, position: Position, command: string) {
    return this.request<RunResult>("petanque/run_at_point", { textDocument: { uri, version }, position, command });
  }

  // The goals after the sentence at a position (mode "After"), or before
  // it ("Prev"), as Rocq's documents (or strings: "Str")
  goals(uri: string, version: number, position: Position, mode: "After" | "Prev" = "After", format: "Pp" | "Str" = "Pp") {
    return this.request<GoalsResult>("proof/goals", {
      textDocument: { uri, version },
      position,
      pp_format: format,
      mode,
    });
  }

  hover(uri: string, position: Position) {
    return this.request<Hover | null>("textDocument/hover", { textDocument: { uri }, position });
  }

  completion(uri: string, position: Position) {
    return this.request<CompletionItem[] | { items: CompletionItem[] } | null>("textDocument/completion", {
      textDocument: { uri },
      position,
    });
  }

  private stopped(why: string) {
    this.handlers.log?.(`Rocq stopped (${why})`);
    this.handlers.status?.("crashed");
    this.failPending(new Error(`Rocq stopped (${why})`));
  }

  private failPending(e: Error) {
    for (const p of this.pending.values()) p.fail(e);
    this.pending.clear();
  }

  // (its requests never answered: their callers are gone with it)
  terminate() {
    this.worker.terminate();
    this.pending.clear();
  }
}
