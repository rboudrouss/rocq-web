// A JSON-RPC client of vsrocq's language server, running in a Web Worker
// (public/rocq/worker.js): messages are JSON strings.
import type { Pp, Text } from "./pp";
import { positionAt } from "./sentences";

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };
// (code "quickfix-replace": Rocq's fixes in data)
export type Diagnostic = { range: Range; severity: number; message: string; code?: string; data?: QuickFix[] };
export type QuickFix = { range: Range; text: string };

// (texts: Rocq's documents, src/pp.tsx)
export type Hyp = { names: string[]; def?: Text | null; ty: Text };
export type Goal = { hyps: Hyp[]; ty: Text };
export type GoalsResult = {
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
// prover/documentProofs: a proof's end (qedType: Opaque for Qed, Axiom for
// Admitted, Drop for Abort; none while unfinished), its steps' errors,
// whether Rocq checked all of it
export type ProofBlock = {
  statement: { statement: string; range: Range };
  range: Range;
  steps: { tactic: string; range: Range; checkingError?: unknown }[];
  qedType?: string | null;
  fullyChecked: boolean;
};
// A Printing flag at a point (overridden: set by the user for the document)
export type PrintingOption = { name: string; value: boolean; overridden: boolean };
// rocqWeb/runAtPoint: the messages of a command run at a point, with
// their severity (1: error...)
export type RunResult = { messages: [number, Text][] };

type Handlers = {
  diagnostics?: (uri: string, version: number, diagnostics: Diagnostic[]) => void;
  status?: (status: string) => void;
  progress?: (uri: string, unchecked: Range[], checked: Range[]) => void;
  // no document left to check (vsrocq loads the Requires as it parses, unchecked)
  settled?: () => void;
  log?: (message: string) => void;
  // a file of the libraries downloaded by the worker (web/rocq-web-fs.js)
  fetch?: (path: string, size: number) => void;
};

// vsrocq's documents (Ppcmd_*) as Rocq's (Pp_*)
type VsPp = [string, ...unknown[]];
function pp(p: VsPp): Pp {
  switch (p[0]) {
    case "Ppcmd_glue":
      return ["Pp_glue", (p[1] as VsPp[]).map(pp)];
    case "Ppcmd_box":
      return ["Pp_box", p[1] as [string, number?], pp(p[2] as VsPp)];
    case "Ppcmd_tag":
      return ["Pp_tag", p[1] as string, pp(p[2] as VsPp)];
    default:
      return ["Pp_" + p[0].slice("Ppcmd_".length), ...p.slice(1)] as Pp;
  }
}

type VsGoal = { hyps: { names: string[]; def?: VsPp | null; ty: VsPp }[]; goal: VsPp };
type ProofView = {
  range: Range;
  proof: { goals: VsGoal[]; shelvedGoals: VsGoal[]; givenUpGoals: VsGoal[]; unfocusedGoals: VsGoal[] } | null;
  messages: [number, VsPp][];
};

const goal = (g: VsGoal): Goal => ({
  hyps: g.hyps.map((h) => ({ names: h.names, def: h.def ? pp(h.def) : null, ty: pp(h.ty) })),
  ty: pp(g.goal),
});

function goalsResult(v: ProofView): GoalsResult {
  const p = v.proof;
  const error = v.messages.find(([s]) => s === 1);
  return {
    range: v.range.end.line || v.range.end.character ? v.range : null,
    goals: p
      ? {
          goals: p.goals.map(goal),
          stack: p.unfocusedGoals.length ? [[p.unfocusedGoals.map(goal), []]] : [],
          shelf: p.shelvedGoals.map(goal),
          given_up: p.givenUpGoals.map(goal),
        }
      : undefined,
    messages: v.messages.filter((m) => m !== error).map(([level, text]) => ({ level, text: pp(text) })),
    error: error ? pp(error[1]) : null,
  };
}

// vsrocq's settings (its protocol/settings.ml): the document checked step
// by step (Manual) or all of it as it changes (Continuous)
const settings = (checkOnRequest: boolean, memoryGb: number) => ({
  proof: { mode: checkOnRequest ? 0 : 1, delegation: "None", block: false, pointInterpretationMode: 0 },
  goals: { ppmode: "Pp" },
  completion: { enable: true },
  // (above it, closed documents are dropped)
  memory: { limit: memoryGb },
});

type Waiting = { uri: string; position: Position; ok: (v: ProofView) => void; fail: (e: Error) => void };

// The range of [old] that [now] replaces, and its text (not within a
// surrogate pair)
function changed(old: string, now: string): [number, number, string] {
  const low = (s: string, i: number) => /[\udc00-\udfff]/.test(s[i] ?? "");
  let p = 0;
  while (p < old.length && p < now.length && old[p] === now[p]) p++;
  if (p > 0 && (low(old, p) || low(now, p))) p--;
  let q = 0;
  while (q < old.length - p && q < now.length - p && old[old.length - 1 - q] === now[now.length - 1 - q]) q++;
  if (q > 0 && (low(old, old.length - q) || low(now, now.length - q))) q--;
  return [p, old.length - q, now.slice(p, now.length - q)];
}

const before = (a: Position, b: Position) => a.line < b.line || (a.line === b.line && a.character <= b.character);

export class LspClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, { ok: (r: unknown) => void; fail: (e: Error) => void }>();
  private handlers: Handlers;
  // The version of the worker's libraries (a hash of their files: the
  // .vo kept by lib/project.ts were compiled against them)
  readonly version: Promise<string>;
  private checkOnRequest = false;
  // the open documents: their version and text
  private documents = new Map<string, { version: number; text: string }>();
  // (one interpretToPoint at a time: vsrocq answers it with the proof view
  // of a sentence ending before its point, among the ones it sends as it
  // checks)
  private view: Waiting | null = null;
  private viewQueue: Promise<unknown> = Promise.resolve();
  private busy = new Set<string>();

  constructor(
    workerUrl: string,
    handlers: Handlers,
    private memoryGb: number,
  ) {
    this.handlers = handlers;
    let gotVersion = (_: string) => {};
    this.version = new Promise((ok) => (gotVersion = ok));
    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (e) => {
      if (typeof e.data === "string") this.receive(e.data);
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
  }

  private receive(raw: string) {
    const msg: { id?: number; method?: string; params?: any; result?: unknown; error?: { message: string } } = JSON.parse(raw);
    if (msg.id !== undefined && msg.method) {
      // (its id is OCaml's max_int, which a JavaScript number rounds)
      const id = /"id"\s*:\s*("[^"]*"|-?\d+)/.exec(raw)?.[1] ?? "null";
      const result = msg.method === "workspace/configuration" ? [settings(this.checkOnRequest, this.memoryGb)] : null;
      this.post(`{"jsonrpc":"2.0","id":${id},"result":${JSON.stringify(result)}}`);
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p?.fail(new Error(msg.error.message));
      else p?.ok(msg.result);
      return;
    }
    const h = this.handlers;
    switch (msg.method) {
      case "textDocument/publishDiagnostics": {
        const u = msg.params.uri;
        h.diagnostics?.(u, this.documents.get(u)?.version ?? 0, msg.params.diagnostics);
        break;
      }
      case "prover/updateHighlights": {
        const u = msg.params.uri;
        const unchecked: Range[] = [...(msg.params.preparedRange ?? []), ...msg.params.processingRange];
        h.progress?.(u, unchecked, msg.params.processedRange);
        if (unchecked.length && !this.busy.has(u)) {
          this.busy.add(u);
          if (this.busy.size === 1) h.status?.("Busy");
        } else if (!unchecked.length && this.busy.delete(u) && this.busy.size === 0) h.status?.("Idle");
        if (this.busy.size === 0) h.settled?.();
        break;
      }
      case "prover/proofView": {
        const w = this.view;
        if (w && msg.params.uri === w.uri && before(msg.params.range.end, w.position)) {
          this.view = null;
          w.ok(msg.params);
        }
        break;
      }
      case "window/logMessage":
      case "window/showMessage":
        h.log?.(msg.params.message);
        break;
    }
  }

  private post(s: string) {
    this.worker.postMessage(s);
  }

  private send(msg: object) {
    this.post(JSON.stringify({ jsonrpc: "2.0", ...msg }));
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
      this.worker.postMessage({ rocqWebFs: { id, op, path, data } });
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
  // requests (goals...), not all of it after each change. (vsrocq reads
  // the project file of each document, from its directory up.)
  async initialize(checkOnRequest: boolean) {
    this.checkOnRequest = checkOnRequest;
    await this.request("initialize", {
      processId: null,
      rootUri: "file:///workspace",
      capabilities: {},
      initializationOptions: settings(checkOnRequest, this.memoryGb),
    });
    this.notify("initialized", {});
  }

  configure(checkOnRequest: boolean) {
    this.checkOnRequest = checkOnRequest;
    this.notify("workspace/didChangeConfiguration", { settings: settings(checkOnRequest, this.memoryGb) });
  }

  open(uri: string, text: string, version: number) {
    this.documents.set(uri, { version, text });
    this.notify("textDocument/didOpen", { textDocument: { uri, languageId: "rocq", version, text } });
  }

  // (vsrocq takes only changes of a range: the one that changed)
  change(uri: string, text: string, version: number) {
    const d = this.documents.get(uri);
    if (!d) return;
    this.notify("prover/interrupt", { textDocument: { uri, version: d.version } });
    this.documents.set(uri, { version, text });
    this.outdated(uri);
    const [start, end, inserted] = changed(d.text, text);
    const range = { start: positionAt(d.text, start), end: positionAt(d.text, end) };
    this.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ range, text: inserted }] });
  }

  // Files Rocq reads changed (a project file, a .vo): the closed documents
  // are checked again when they open
  filesChanged() {
    this.notify("workspace/didChangeWatchedFiles", { changes: [] });
  }

  close(uri: string) {
    this.documents.delete(uri);
    this.outdated(uri);
    if (this.busy.delete(uri) && this.busy.size === 0) this.handlers.status?.("Idle");
    this.notify("textDocument/didClose", { textDocument: { uri } });
  }

  // (the proof view it waits for will not come)
  private outdated(uri: string, why = "the document changed") {
    const w = this.view;
    if (w?.uri !== uri) return;
    this.view = null;
    w.fail(new Error(why));
  }

  // Writes the .vo of a document once it is checked (an error if it fails)
  saveVo(uri: string, _version: number) {
    return this.request<null>("rocqWeb/saveVo", { textDocument: { uri } });
  }

  // Rechecks the open documents with the .vo files written since
  workspaceUpdate() {
    for (const uri of this.documents.keys())
      this.request("prover/resetRocq", { textDocument: { uri } }).catch(() => {});
  }

  symbols(uri: string) {
    return this.request<DocumentSymbol[] | null>("textDocument/documentSymbol", { textDocument: { uri } });
  }

  async foldingRanges(uri: string): Promise<Range[]> {
    const r = await this.request<{ startLine: number; startCharacter?: number; endLine: number; endCharacter?: number }[] | null>(
      "textDocument/foldingRange",
      { textDocument: { uri } },
    );
    return (r ?? []).map((f) => ({
      start: { line: f.startLine, character: f.startCharacter ?? 0 },
      end: { line: f.endLine, character: f.endCharacter ?? 0 },
    }));
  }

  async proofs(uri: string) {
    return (await this.request<{ proofs: ProofBlock[] }>("prover/documentProofs", { textDocument: { uri } })).proofs;
  }

  async printingOptions(uri: string, version: number, position: Position) {
    return (await this.request<{ options: PrintingOption[] }>("prover/printingOptions", { textDocument: { uri, version }, position })).options;
  }

  // (the goals, queries and hovers of the document printed with it)
  setPrintingOption(uri: string, name: string, value: boolean) {
    return this.request<null>("prover/setPrintingOption", { textDocument: { uri }, name, value });
  }

  resetPrintingOptions(uri: string) {
    return this.request<null>("prover/resetPrintingOptions", { textDocument: { uri } });
  }

  definition(uri: string, position: Position) {
    return this.request<Location | Location[] | null>("textDocument/definition", { textDocument: { uri }, position });
  }

  // A command (Search, About...) run after the sentence at a point, without
  // changing the document
  async run(uri: string, version: number, position: Position, command: string): Promise<RunResult> {
    const r = await this.request<{ messages: [number, VsPp][] }>("rocqWeb/runAtPoint", {
      textDocument: { uri, version },
      position,
      command,
    });
    return { messages: r.messages.map(([s, m]) => [s, pp(m)]) };
  }

  // The goals after the sentence ending at a position or before it, which
  // Rocq checks up to there (step by step, the document is checked up to
  // the last point asked)
  goals(uri: string, version: number, position: Position): Promise<GoalsResult> {
    const view = this.viewQueue.then(
      () =>
        new Promise<ProofView>((ok, fail) => {
          if (this.documents.get(uri)?.version !== version) return fail(new Error("the document changed"));
          this.view = { uri, position, ok, fail };
          this.notify("prover/interpretToPoint", { textDocument: { uri, version }, position });
        }),
    );
    this.viewQueue = view.catch(() => {});
    return view.then(goalsResult);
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
    this.view?.fail(e);
    this.view = null;
  }

  // (its requests never answered: their callers are gone with it)
  terminate() {
    this.worker.terminate();
    this.pending.clear();
    this.view = null;
  }
}
