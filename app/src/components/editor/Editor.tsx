// CodeMirror: the document, its diagnostics, the part checked (step by step)
// and the part being checked.
import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { codeFolding, defaultHighlightStyle, foldGutter, foldKeymap, foldService, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic as CmDiagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState, StateEffect, StateField, type Text } from "@codemirror/state";
import { highlightSelectionMatches } from "@codemirror/search";
import { Decoration, EditorView, highlightActiveLine, hoverTooltip, keymap, lineNumbers } from "@codemirror/view";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { CompletionItem, Diagnostic, Hover, Position, Range } from "../../lib/lsp";
import { oneDark } from "@codemirror/theme-one-dark";
import { rocq } from "../../lib/rocq-syntax";
import { find } from "./find";
import { ctrlLink } from "./link";
import { type Theme, onTheme, theme } from "../../lib/theme";
import { unicode } from "../../lib/unicode";

// the system's dark mode, when the editor is created
const colors = (t: Theme) => (t === "dark" ? oneDark : syntaxHighlighting(defaultHighlightStyle));
const themed = new Compartment();

export type EditorHandle = {
  setDiagnostics: (d: Diagnostic[]) => void;
  setProcessing: (r: Range[]) => void;
  // The text checked, up to [p] (null: not shown)
  setChecked: (p: Position | null) => void;
  // What can be folded (sections, modules, proofs)
  setFolds: (r: Range[]) => void;
  // Selects a range (its start when [r] is a position) and shows it (in
  // the middle of the editor, or scrolled just enough: center false)
  goTo: (r: Range | Position, center?: boolean) => void;
  // Inserts a line before the cursor's
  insertLine: (text: string) => void;
  // Types [text] at the cursor (over the selection)
  insert: (text: string) => void;
};

type Props = {
  initial: string;
  // the range selected and shown when the editor is created
  at?: Range;
  readOnly?: boolean;
  // (a file that is not Rocq's: no Rocq highlighting)
  plain?: boolean;
  onChange?: (text: string) => void;
  onCursor?: (p: Position) => void;
  hover?: (p: Position) => Promise<Hover | null>;
  complete?: (p: Position) => Promise<CompletionItem[]>;
  // F12 or Ctrl+click
  definition?: (p: Position) => void;
  hasDefinition?: (p: Position) => Promise<boolean>;
  // A click on a line's number, the end of the line given (the cursor put
  // there, without the focus)
  lineClick?: (p: Position) => void;
  // (false: goTo moves the cursor without focusing the editor, unless it
  // has the focus: on a phone, that opens the keyboard)
  focusOnGoTo?: boolean;
  // commands of keys (CodeMirror's names: "Alt-Enter"), the cursor's
  // position given
  keys?: Record<string, (p: Position) => void>;
};

const offset = (doc: Text, p: Position) => {
  const line = doc.line(Math.min(p.line + 1, doc.lines));
  return Math.min(line.from + p.character, line.to);
};

// The text not checked yet
const setProcessingEffect = StateEffect.define<Range[]>();
const processing = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setProcessingEffect)) {
        const doc = tr.state.doc;
        deco = Decoration.set(
          e.value
            .map((r) => [offset(doc, r.start), offset(doc, r.end)])
            .filter(([a, b]) => a < b)
            .map(([a, b]) => Decoration.mark({ class: "cm-processing" }).range(a, b)),
          true,
        );
      }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// The text checked when Rocq checks step by step
const setCheckedEffect = StateEffect.define<Position | null>();
const checked = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setCheckedEffect)) {
        const to = e.value ? offset(tr.state.doc, e.value) : 0;
        deco = to > 0 ? Decoration.set([Decoration.mark({ class: "cm-checked" }).range(0, to)]) : Decoration.none;
      }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// [from, to): folded from the end of from's line
const setFoldsEffect = StateEffect.define<Range[]>();
const folds = StateField.define<[number, number][]>({
  create: () => [],
  update(fs, tr) {
    fs = tr.docChanged ? fs.map(([a, b]) => [tr.changes.mapPos(a), tr.changes.mapPos(b)]) : fs;
    for (const e of tr.effects)
      if (e.is(setFoldsEffect)) fs = e.value.map((r) => [offset(tr.state.doc, r.start), offset(tr.state.doc, r.end)]);
    return fs;
  },
});
const foldable = foldService.of((state, lineStart, lineEnd) => {
  let found: { from: number; to: number } | null = null;
  for (const [a, b] of state.field(folds))
    if (a >= lineStart && a <= lineEnd && b > lineEnd && (!found || b > found.to)) found = { from: lineEnd, to: b };
  return found;
});

const position = (doc: Text, pos: number): Position => {
  const line = doc.lineAt(pos);
  return { line: line.number - 1, character: pos - line.from };
};

const severities = ["error", "error", "warning", "info", "hint"] as const;

export const Editor = forwardRef<EditorHandle, Props>(function Editor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef(props);
  callbacks.current = props;

  // vsrocq's completions (identifiers), and after a backslash unicode
  // symbols (\to)
  const complete = async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const symbol = ctx.matchBefore(/\\[A-Za-z0-9_^<>=-]*/);
    if (symbol)
      return {
        from: symbol.from,
        options: Object.entries(unicode).map(([name, s]) => ({ label: `\\${name}`, detail: s, apply: s })),
      };
    const word = ctx.matchBefore(/[A-Za-z0-9_'.]*/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    const items = (await callbacks.current.complete?.(position(ctx.state.doc, ctx.pos))) ?? [];
    if (items.length === 0) return null;
    return {
      from: word.from,
      options: items.map((i) => ({
        label: i.label,
        detail: i.labelDetails?.detail,
        apply: i.textEdit?.newText ?? i.insertText ?? i.label,
      })),
    };
  };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: callbacks.current.initial,
        extensions: [
          lineNumbers({
            domEventHandlers: {
              mousedown: (v, line, e) => {
                if (!callbacks.current.lineClick) return false;
                const end = v.state.doc.lineAt(line.from).to;
                v.dispatch({ selection: { anchor: end } });
                callbacks.current.lineClick(position(v.state.doc, end));
                e.preventDefault();
                return true;
              },
            },
          }),
          // (long lines wrapped: the editor's column is narrow next to the panels)
          EditorView.lineWrapping,
          history(),
          highlightActiveLine(),
          highlightSelectionMatches({ highlightWordAroundCursor: true, wholeWords: true }),
          keymap.of([
            ...Object.keys(callbacks.current.keys ?? {}).map((key) => ({
              key,
              preventDefault: true,
              run: (v: EditorView) => {
                callbacks.current.keys?.[key]?.(position(v.state.doc, v.state.selection.main.head));
                return true;
              },
            })),
            {
              key: "F12",
              run: (v) => {
                callbacks.current.definition?.(position(v.state.doc, v.state.selection.main.head));
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            ...foldKeymap,
          ]),
          EditorView.domEventHandlers({
            mousedown: (e, v) => {
              if (!(e.ctrlKey || e.metaKey) || !callbacks.current.definition) return false;
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
              if (pos == null) return false;
              callbacks.current.definition(position(v.state.doc, pos));
              e.preventDefault();
              return true;
            },
          }),
          ctrlLink(() => callbacks.current.hasDefinition),
          EditorState.readOnly.of(!!callbacks.current.readOnly),
          themed.of(colors(theme())),
          callbacks.current.plain ? [] : rocq,
          lintGutter(),
          find,
          folds,
          foldable,
          codeFolding(),
          foldGutter({ foldingChanged: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setFoldsEffect))) }),
          // (the part being checked shown over the part checked: inside it)
          processing,
          checked,
          autocompletion({ override: [complete] }),
          hoverTooltip(async (v, pos) => {
            const h = await callbacks.current.hover?.(position(v.state.doc, pos));
            if (!h) return null;
            const text = typeof h.contents === "string" ? h.contents : h.contents.value;
            if (!text.trim()) return null;
            return {
              pos,
              create: () => {
                const dom = document.createElement("pre");
                dom.className = "hover";
                dom.textContent = text.replace(/```\w*\n?/g, "");
                return { dom };
              },
            };
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) callbacks.current.onChange?.(u.state.doc.toString());
            if (u.docChanged || u.selectionSet) {
              callbacks.current.onCursor?.(position(u.state.doc, u.state.selection.main.head));
            }
          }),
        ],
      }),
    });
    view.current = v;
    const at = callbacks.current.at;
    if (at) {
      const from = offset(v.state.doc, at.start);
      v.dispatch({
        selection: { anchor: from, head: offset(v.state.doc, at.end) },
        effects: EditorView.scrollIntoView(from, { y: "center" }),
      });
    }
    // for tests (tests/*.mjs)
    if (!callbacks.current.readOnly) (window as unknown as { rocqView: EditorView }).rocqView = v;
    const off = onTheme((t) => v.dispatch({ effects: themed.reconfigure(colors(t)) }));
    return () => {
      off();
      v.destroy();
    };
    // the initial text only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    setDiagnostics(ds) {
      const v = view.current;
      if (!v) return;
      const doc = v.state.doc;
      const cm: CmDiagnostic[] = ds.map((d) => {
        const from = offset(doc, d.range.start);
        const fixes = d.code === "quickfix-replace" ? (d.data ?? []) : [];
        return {
          from,
          to: Math.max(offset(doc, d.range.end), from),
          severity: severities[d.severity] ?? "info",
          message: d.message,
          // (the fix's place from the diagnostic's, which follows the edits)
          actions: fixes.map((f) => {
            const start = offset(doc, f.range.start) - from;
            const length = offset(doc, f.range.end) - offset(doc, f.range.start);
            return {
              name: `Replace with ${f.text}`,
              apply: (v: EditorView, at: number) => v.dispatch({ changes: { from: at + start, to: at + start + length, insert: f.text } }),
            };
          }),
        };
      });
      v.dispatch(setDiagnostics(v.state, cm));
    },
    setProcessing(rs) {
      view.current?.dispatch({ effects: setProcessingEffect.of(rs) });
    },
    setChecked(p) {
      view.current?.dispatch({ effects: setCheckedEffect.of(p) });
    },
    setFolds(r) {
      view.current?.dispatch({ effects: setFoldsEffect.of(r) });
    },
    goTo(r, center = true) {
      const v = view.current;
      if (!v) return;
      const range = "start" in r ? r : { start: r, end: r };
      const from = offset(v.state.doc, range.start);
      const to = offset(v.state.doc, range.end);
      v.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: center ? "center" : "nearest" }) });
      if (callbacks.current.focusOnGoTo !== false || v.hasFocus) v.focus();
    },
    insertLine(text) {
      const v = view.current;
      if (!v) return;
      const line = v.state.doc.lineAt(v.state.selection.main.head);
      v.dispatch({ changes: { from: line.from, insert: text + "\n" } });
      v.focus();
    },
    insert(text) {
      const v = view.current;
      if (!v) return;
      v.dispatch(v.state.replaceSelection(text), { scrollIntoView: true });
      v.focus();
    },
  }));

  return <div className="editor" ref={host} />;
});
