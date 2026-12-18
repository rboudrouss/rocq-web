// The file open in the editor as a document of vsrocq: opened after the
// files it requires are compiled (lib/project.ts), its changes, its
// diagnostics, outline, goals (and before the sentence they follow),
// checked step by step or as it changes, the moves to the next sentence or
// problem, hover and completion; the files Rocq wrote in the workspace
// (Extraction...).
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorHandle } from "../components/editor/Editor";
import { keyName, navKey } from "../lib/keys";
import type { CompletionItem, Diagnostic, DocumentSymbol, GoalsResult, Hover, Position, ProofBlock, Range } from "../lib/lsp";
import { flat } from "../lib/pp";
import { offsetAt, positionAt, type Sentence, sentenceAt, sentences } from "../lib/sentences";
import { isProject, isRocq } from "../lib/storage";
import { workerUri } from "../lib/workspaces";
import type { Session } from "./useRocqSession";
import type { Workspace } from "./useWorkspace";

export type Goals = { now: GoalsResult; before: GoalsResult | null };

// Where the checking goes: the next sentence, the previous one, the
// cursor, the start, the end
export type Move = "next" | "previous" | "cursor" | "start" | "end";

const before = (a: Position, b: Position) => a.line < b.line || (a.line === b.line && a.character < b.character);

// The parts of the text up to [to] out of [checked]
function outside(checked: Range[], to: Position): Range[] {
  const gaps: Range[] = [];
  let at: Position = { line: 0, character: 0 };
  for (const r of [...checked].sort((a, b) => (before(a.start, b.start) ? -1 : 1))) {
    if (!before(at, to)) break;
    if (before(at, r.start)) gaps.push({ start: at, end: before(r.start, to) ? r.start : to });
    if (before(at, r.end)) at = r.end;
  }
  if (before(at, to)) gaps.push({ start: at, end: to });
  return gaps;
}

// The end of the sentences up to the cursor at [o]: of the sentence it is
// in, else of the last one before it
function upTo(list: Sentence[], o: number) {
  const s = list.find((s) => s.end >= o);
  if (s && s.start < o) return s.end;
  return list.reduce((e, s) => (s.end <= o ? s.end : e), 0);
}

export function useDocument({
  session,
  ws,
  editor,
  log,
  peek,
}: {
  session: Session;
  ws: Workspace;
  editor: RefObject<EditorHandle | null>;
  log: (m: string) => void;
  // (the goals before the sentence wanted without the diffs: a phone's bar)
  peek: boolean;
}) {
  const [goals, setGoals] = useState<Goals | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [symbols, setSymbols] = useState<DocumentSymbol[]>([]);
  const [proofs, setProofs] = useState<ProofBlock[]>([]);
  // why the files the document requires were not compiled
  const [depError, setDepError] = useState<string | null>(null);
  // the files Rocq wrote in the workspace (Extraction...): [path, size]
  const [produced, setProduced] = useState<[string, number][]>([]);
  // Step by step, RocqIDE's way (the default): Rocq checks the file up to a
  // point moved a sentence at a time or to the cursor, the goals are those
  // there; else it checks all of it as it changes, the goals are those at
  // the cursor
  const [stepByStep, setStepByStep] = useState(() => localStorage.getItem("rocq-web:check") !== "all");
  // (step by step) the error the checking stopped before
  const [stopped, setStopped] = useState<string | null>(null);
  session.checkOnRequest.current = stepByStep;
  // (off by default, as in RocqIDE)
  // The Printing flags set by the user, for every document
  const [printing, setPrintingState] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("rocq-web:printing") ?? "{}");
    } catch {
      return {};
    }
  });
  const printingRef = useRef(printing);
  printingRef.current = printing;
  const [diffs, setDiffsState] = useState(() => localStorage.getItem("rocq-web:diffs") === "1");
  const wantBefore = useRef(false);
  wantBefore.current = diffs || peek;

  const { client, ready, project } = session;
  const active = ws.active;
  const activeRef = useRef(active);
  activeRef.current = active;
  const version = useRef(1);
  const cursor = useRef<Position>({ line: 0, character: 0 });
  // (step by step) the offset Rocq checked the file up to
  const checkedTo = useRef(0);
  // (step by step) what Rocq reported checked
  const checkedByRocq = useRef<Range[]>([]);
  const diagnosticsRef = useRef<Diagnostic[]>([]);
  // (the version of the document they are for)
  const diagnosticsVersion = useRef(0);
  const stepRef = useRef(stepByStep);
  stepRef.current = stepByStep;
  const read = ws.read;

  const askGoals = useCallback(() => {
    const c = client.current;
    if (!c || !ready.current || !isRocq(activeRef.current)) return;
    const v = version.current;
    const name = activeRef.current;
    const uri = workerUri(name);
    const text = read(name);
    // (step by step, where the checking is)
    const step = stepRef.current;
    const to = checkedTo.current;
    if (step && to === 0) return setGoals(null);
    // (after the sentence the cursor is in)
    const pos = cursor.current;
    const at = step ? positionAt(text, to) : positionAt(text, upTo(sentences(text), offsetAt(text, pos)));
    // (the answer for the point where it still is)
    const current = () =>
      v === version.current &&
      name === activeRef.current &&
      step === stepRef.current &&
      (step ? to === checkedTo.current : pos === cursor.current);
    // (before the sentence: at its start; asked first, Rocq's point ending
    // where the goals are)
    const s = sentenceAt(sentences(text), offsetAt(text, at) - 1);
    const before = s && wantBefore.current ? c.goals(uri, v, positionAt(text, s.start)).catch(() => null) : Promise.resolve(null);
    c.goals(uri, v, at).then(
      async (now) => {
        const b = await before;
        if (current()) setGoals({ now, before: b });
      },
      (e: Error) => current() && log(`goals: ${e.message}`),
    );
  }, [client, ready, read, log]);

  // (step by step) [to], or the end of the sentence before the first error
  // before it (known once Rocq checked there: the diagnostics of this
  // version), and the error
  const stopBefore = useCallback((text: string, to: number): [number, string | null] => {
    if (diagnosticsVersion.current !== version.current) return [to, null];
    let first: [number, string] | null = null;
    for (const d of diagnosticsRef.current) {
      if (d.severity !== 1) continue;
      const o = offsetAt(text, d.range.start);
      if (o < to && (!first || o < first[0])) first = [o, d.message];
    }
    if (!first) return [to, null];
    const at = first[0];
    return [sentences(text).reduce((e, s) => (s.end <= at ? s.end : e), 0), first[1]];
  }, []);

  // (step by step) up to [to] checked, what Rocq did not check yet of it
  // being checked
  const showChecked = useCallback(
    (text: string, to: number) => {
      const end = positionAt(text, to);
      editor.current?.setChecked(end);
      editor.current?.setProcessing(outside(checkedByRocq.current, end));
    },
    [editor],
  );

  // (step by step) where the last move put the cursor (offset)
  const placed = useRef(-1);
  // (step by step) Checks up to [to], stopping before an error, shows the
  // goals there; the cursor there too (move, or it is where the last move
  // put it: the error found once there)
  const checkUpTo = useCallback(
    (to: number, move: boolean) => {
      const text = read(activeRef.current);
      const [end, error] = stopBefore(text, to);
      checkedTo.current = end;
      setStopped(error);
      showChecked(text, end);
      if (move || offsetAt(text, cursor.current) === placed.current) {
        editor.current?.goTo(positionAt(text, end), false);
        placed.current = end;
      }
      askGoals();
    },
    [read, stopBefore, editor, askGoals, showChecked],
  );

  const askSymbols = useCallback(() => {
    const c = client.current;
    if (!c || !ready.current || !isRocq(activeRef.current)) return;
    const name = activeRef.current;
    c.symbols(workerUri(name)).then(
      (s) => name === activeRef.current && setSymbols(s ?? []),
      () => {},
    );
    c.foldingRanges(workerUri(name)).then(
      (f) => name === activeRef.current && editor.current?.setFolds(f),
      () => {},
    );
    c.proofs(workerUri(name)).then(
      (p) => name === activeRef.current && setProofs(p),
      () => {},
    );
  }, [client, ready, editor]);

  // (not Rocq's, nor the user's)
  const listProduced = useCallback(() => {
    const c = client.current;
    if (!c) return;
    c.listFiles("/workspace").then(
      (fs) => {
        const mine = new Set(ws.current.current.files);
        setProduced(
          fs
            .map(([p, size]) => [p.replace(/^\/workspace\//, ""), size] as [string, number])
            .filter(([p]) => !mine.has(p) && !/\.(vo|vos|vok|glob|aux|v)$|(^|\/)\.[^/]*$/.test(p) && !isProject(p))
            .sort(),
        );
      },
      () => {},
    );
  }, [client, ws]);

  // Opens the document, after the files it requires
  const open = useCallback(
    async (name: string) => {
      const c = client.current;
      if (!c || !isRocq(name)) return;
      // (once its workspace's project file is written)
      await session.whenSynced();
      try {
        await project.current!.prepare(name);
        setDepError(null);
      } catch (e) {
        log((e as Error).message);
        setDepError((e as Error).message);
      }
      if (name !== activeRef.current || c !== client.current) return;
      c.open(workerUri(name), read(name), ++version.current);
      for (const [flag, value] of Object.entries(printingRef.current))
        c.setPrintingOption(workerUri(name), flag, value).catch((e: Error) => log(`${flag}: ${e.message}`));
    },
    [client, project, read, log, session],
  );

  // The document open in vsrocq: [file, client]
  const opened = useRef<{ name: string; client: unknown } | null>(null);
  useEffect(() => {
    const c = client.current;
    if (!c || !ready.current) return;
    const o = opened.current;
    if (o && o.client === c && o.name === active) return;
    if (o && o.client === c && isRocq(o.name)) {
      c.close(workerUri(o.name));
    }
    opened.current = { name: active, client: c };
    setGoals(null);
    setDepError(null);
    setDiagnostics([]);
    diagnosticsRef.current = [];
    setSymbols([]);
    setProofs([]);
    cursor.current = { line: 0, character: 0 };
    checkedTo.current = 0;
    checkedByRocq.current = [];
    setStopped(null);
    editor.current?.setChecked(stepRef.current ? { line: 0, character: 0 } : null);
    open(active);
  }, [active, session.started, client, ready, open, editor]);

  // What the session reports for the document
  useEffect(() => {
    session.events.current = {
      diagnostics: (u, v, ds) => {
        if (u !== workerUri(activeRef.current)) return;
        // (sent again after each request: the editor's tooltip kept)
        if (v === diagnosticsVersion.current && JSON.stringify(ds) === JSON.stringify(diagnosticsRef.current)) return;
        editor.current?.setDiagnostics(ds);
        diagnosticsRef.current = ds;
        diagnosticsVersion.current = v;
        setDiagnostics(ds);
        // (step by step) an error where it was checked up to: stopped before
        if (stepRef.current && v === version.current && stopBefore(read(activeRef.current), checkedTo.current)[1])
          checkUpTo(checkedTo.current, false);
      },
      progress: (u, unchecked, checked) => {
        if (u !== workerUri(activeRef.current)) return;
        if (!stepRef.current) return editor.current?.setProcessing(unchecked);
        checkedByRocq.current = checked;
        showChecked(read(activeRef.current), checkedTo.current);
      },
      idle: () => {
        if (!stepRef.current) editor.current?.setProcessing([]);
        askGoals();
        askSymbols();
        listProduced();
      },
      workspacesChanged: () => {
        const c = client.current;
        const name = activeRef.current;
        if (!c || !isRocq(name)) return;
        c.close(workerUri(name));
        c.filesChanged();
        open(name);
      },
    };
  }, [session.events, editor, askGoals, askSymbols, listProduced, client, open, read, stopBefore, checkUpTo, showChecked]);

  const depsTimer = useRef<number | undefined>(undefined);
  const goalsTimer = useRef<number | undefined>(undefined);
  const onChange = useCallback(
    (t: string) => {
      const name = activeRef.current;
      let retracted = false;
      if (stepRef.current) {
        // checked up to the sentence before the change
        const old = read(name);
        let d = 0;
        while (d < t.length && d < old.length && t[d] === old[d]) d++;
        if (d < checkedTo.current) {
          checkedTo.current = sentences(t).reduce((e, s) => (s.end <= d ? s.end : e), 0);
          showChecked(t, checkedTo.current);
          retracted = true;
        }
        setStopped(null);
      }
      ws.edit(name, t);
      version.current++;
      if (!ready.current || !isRocq(name)) return;
      client.current?.change(workerUri(name), t, version.current);
      if (retracted) {
        window.clearTimeout(goalsTimer.current);
        goalsTimer.current = window.setTimeout(askGoals, 150);
      }
      // a new Require of a file of the workspace
      window.clearTimeout(depsTimer.current);
      depsTimer.current = window.setTimeout(() => {
        const p = project.current!;
        if (!p.upToDate(name))
          p.prepare(name).then(
            () => setDepError(null),
            (e: Error) => (log(e.message), setDepError(e.message)),
          );
      }, 800);
    },
    [client, ready, project, read, ws, editor, log, askGoals, showChecked],
  );

  // (step by step, the goals stay where the checking is)
  const onCursor = useCallback(
    (p: Position) => {
      cursor.current = p;
      if (stepRef.current) return;
      window.clearTimeout(goalsTimer.current);
      goalsTimer.current = window.setTimeout(askGoals, 150);
    },
    [askGoals],
  );

  // Step by step, moves the point checked up to (the cursor following it,
  // but to the cursor); else the cursor, the goals following it
  const move = useCallback(
    (where: Move, p: Position = cursor.current) => {
      const text = read(activeRef.current);
      const list = sentences(text);
      const step = stepRef.current;
      const o = offsetAt(text, p);
      const from = step ? checkedTo.current : o;
      const to =
        where === "next"
          ? (list.find((s) => s.end > from)?.end ?? from)
          : where === "previous"
            ? (list.filter((s) => s.end < from).pop()?.end ?? 0)
            : where === "cursor"
              ? upTo(list, o)
              : where === "start"
                ? 0
                : (list.at(-1)?.end ?? 0);
      if (step) return checkUpTo(to, where !== "cursor");
      if (where !== "cursor") editor.current?.goTo(positionAt(text, to), false);
      else askGoals();
    },
    [read, checkUpTo, askGoals, editor],
  );

  // The cursor on the next problem, or the previous one
  const problem = useCallback(
    (p: Position, forward: boolean) => {
      const ds = diagnosticsRef.current.filter((d) => d.severity <= 2);
      if (ds.length === 0) return;
      const key = (q: Position) => q.line * 1e6 + q.character;
      const sorted = [...ds].sort((a, b) => key(a.range.start) - key(b.range.start));
      const k = key(p);
      const d = forward
        ? (sorted.find((d) => key(d.range.start) > k) ?? sorted[0])
        : (sorted.filter((d) => key(d.range.start) < k).pop() ?? sorted[sorted.length - 1]);
      editor.current?.goTo(d.range);
    },
    [editor],
  );

  const keys = useMemo(
    () => ({
      [navKey("ArrowDown")]: (p: Position) => move("next", p),
      [navKey("ArrowUp")]: (p: Position) => move("previous", p),
      [navKey("ArrowRight")]: (p: Position) => move("cursor", p),
      [navKey("Home")]: (p: Position) => move("start", p),
      [navKey("End")]: (p: Position) => move("end", p),
      "Alt-Enter": (p: Position) => move("cursor", p),
      "Ctrl-Enter": (p: Position) => move("cursor", p),
      "Alt-n": (p: Position) => move("next", p),
      "Alt-p": (p: Position) => move("previous", p),
      F8: (p: Position) => problem(p, true),
      "Shift-F8": (p: Position) => problem(p, false),
    }),
    [move, problem],
  );
  // (the focus out of the editor and of the fields, on the page)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const run = keys[keyName(e)];
      if (!run || e.defaultPrevented || (e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      run(cursor.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys]);

  const changeMode = useCallback(
    (step: boolean) => {
      setStepByStep(step);
      stepRef.current = step;
      setStopped(null);
      localStorage.setItem("rocq-web:check", step ? "step" : "all");
      const c = client.current;
      if (!c || !ready.current) return;
      c.configure(step);
      const name = activeRef.current;
      const text = read(name);
      if (step) {
        // checked up to the cursor
        checkUpTo(upTo(sentences(text), offsetAt(text, cursor.current)), false);
      } else {
        editor.current?.setChecked(null);
        editor.current?.setProcessing([]);
        // checks it all again
        c.change(workerUri(name), text, ++version.current);
      }
    },
    [client, ready, read, editor, checkUpTo],
  );

  const printingOptions = useCallback(async () => {
    const c = client.current;
    if (!c || !ready.current || !isRocq(activeRef.current)) return [];
    return c.printingOptions(workerUri(activeRef.current), version.current, cursor.current).catch(() => []);
  }, [client, ready]);
  // The flags set (those left out: as the document sets them)
  const setPrinting = useCallback(
    async (next: Record<string, boolean>) => {
      const old = printingRef.current;
      printingRef.current = next;
      setPrintingState(next);
      localStorage.setItem("rocq-web:printing", JSON.stringify(next));
      const c = client.current;
      if (!c || !ready.current || !isRocq(activeRef.current)) return;
      const uri = workerUri(activeRef.current);
      const dropped = Object.keys(old).some((f) => !(f in next));
      try {
        if (dropped) await c.resetPrintingOptions(uri);
        for (const [f, v] of Object.entries(next)) if (dropped || old[f] !== v) await c.setPrintingOption(uri, f, v);
      } catch (e) {
        log((e as Error).message);
      }
      askGoals();
    },
    [client, ready, askGoals, log],
  );

  const setDiffs = useCallback(
    (on: boolean) => {
      setDiffsState(on);
      localStorage.setItem("rocq-web:diffs", on ? "1" : "0");
      wantBefore.current = on || peek;
      if (on) askGoals();
    },
    [peek, askGoals],
  );

  const goalsRef = useRef(goals);
  goalsRef.current = goals;
  const proofsRef = useRef(proofs);
  proofsRef.current = proofs;
  // A hypothesis of the goals shown, in the proof they are of (vsrocq knows
  // only the global names)
  const hypothesisAt = useCallback(
    (p: Position): Hover | null => {
      const now = goalsRef.current?.now;
      if (!now?.range || !now.goals) return null;
      const key = (q: Position) => q.line * 1e6 + q.character;
      const proof = proofsRef.current.find((b) => key(b.statement.range.start) <= key(p) && key(p) <= key(b.range.end));
      if (!proof || key(now.range.start) < key(proof.statement.range.start) || key(now.range.end) > key(proof.range.end)) return null;
      const text = read(activeRef.current);
      const o = offsetAt(text, p);
      const head = /[\w']*$/.exec(text.slice(0, o))![0];
      const name = head + /^[\w']*/.exec(text.slice(o))![0];
      if (!name) return null;
      for (const g of now.goals.goals)
        for (const h of g.hyps)
          if (h.names.includes(name)) return { contents: `${name}${h.def ? ` := ${flat(h.def)}` : ""} : ${flat(h.ty)}` };
      return null;
    },
    [read],
  );
  const hover = useCallback(
    async (p: Position) => {
      if (!ready.current || !client.current || !isRocq(activeRef.current)) return null;
      return hypothesisAt(p) ?? client.current.hover(workerUri(activeRef.current), p);
    },
    [client, ready, hypothesisAt],
  );
  const complete = useCallback(
    async (p: Position): Promise<CompletionItem[]> => {
      if (!ready.current || !client.current || !isRocq(activeRef.current)) return [];
      const r = await client.current.completion(workerUri(activeRef.current), p);
      return Array.isArray(r) ? r : (r?.items ?? []);
    },
    [client, ready],
  );

  return {
    goals,
    diagnostics,
    symbols,
    proofs,
    depError,
    produced,
    listProduced,
    stepByStep,
    changeMode,
    stopped,
    diffs,
    setDiffs,
    printing,
    printingOptions,
    setPrinting,
    move,
    onChange,
    onCursor,
    keys,
    hover,
    complete,
    // the document's version and the cursor (queries at the cursor)
    version,
    cursor,
  };
}

export type Document = ReturnType<typeof useDocument>;
