// Rocq's diagnostics in the editor: underlined, marked in the gutter (from
// the diagnostics as they follow the edits: one whose text is deleted is
// gone from both), their quick fixes in a menu (Ctrl+., or the lightbulb
// in the gutter of the cursor's line), VS Code's way.
import { type Diagnostic as CmDiagnostic, forEachDiagnostic } from "@codemirror/lint";
import { type EditorState, Prec, RangeSet, StateEffect, StateField, type Text } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { isMac } from "../../lib/keys";
import type { Diagnostic, Position } from "../../lib/lsp";

const severities = ["error", "error", "warning", "info", "hint"] as const;
const rank = { error: 0, warning: 1, info: 2, hint: 3 };
export const quickFixKey = isMac ? "⌘." : "Ctrl+.";

// A fix: [text] in place of [length] characters at [start] from the
// diagnostic's start (which follows the edits)
type Fix = { name: string; start: number; length: number; text: string };
const fixesOf = new WeakMap<CmDiagnostic, Fix[]>();

type Item = { name: string; from: number; to: number; text: string };
type Menu = { pos: number; items: Item[]; selected: number } | { pos: number; items: null };

const openMenu = StateEffect.define<Menu | null>();
const select = StateEffect.define<number>();

const menu = StateField.define<Menu | null>({
  create: () => null,
  update(m, tr) {
    if (m && (tr.docChanged || tr.selection)) m = null;
    for (const e of tr.effects) {
      if (e.is(openMenu)) m = e.value;
      else if (e.is(select) && m?.items) m = { ...m, selected: (e.value + m.items.length) % m.items.length };
    }
    return m;
  },
  provide: (f) => showTooltip.from(f, (m) => (m ? menuTooltip(m) : null)),
});

function menuTooltip(m: Menu): Tooltip {
  return {
    pos: m.pos,
    above: false,
    create: (view) => {
      const dom = document.createElement("div");
      dom.className = "cm-quickfix";
      const render = (m: Menu) => {
        dom.replaceChildren();
        if (!m.items) {
          dom.append(Object.assign(document.createElement("div"), { className: "cm-quickfix-none", textContent: "No quick fixes available" }));
          return;
        }
        const list = document.createElement("ul");
        list.setAttribute("role", "listbox");
        m.items.forEach((item, i) => {
          const li = document.createElement("li");
          li.setAttribute("role", "option");
          li.setAttribute("aria-selected", String(i === m.selected));
          li.textContent = item.name;
          li.onmousemove = () => {
            const now = view.state.field(menu);
            if (now?.items && now.selected !== i) view.dispatch({ effects: select.of(i) });
          };
          li.onmousedown = (e) => {
            e.preventDefault();
            apply(view, item);
          };
          list.append(li);
        });
        dom.append(list);
      };
      render(m);
      return {
        dom,
        update: (u) => {
          const now = u.state.field(menu);
          if (now && now !== u.startState.field(menu)) render(now);
        },
      };
    },
  };
}

function apply(view: EditorView, item: Item) {
  view.dispatch({ changes: { from: item.from, to: item.to, insert: item.text }, effects: openMenu.of(null), userEvent: "input.quickfix" });
  view.focus();
}

// The fixes of the diagnostics at [pos] (else on its line)
function fixesAt(state: EditorState, pos: number): Item[] {
  const line = state.doc.lineAt(pos);
  const at: Item[] = [];
  const near: Item[] = [];
  forEachDiagnostic(state, (d, from, to) => {
    const fixes = fixesOf.get(d);
    if (!fixes) return;
    const items = fixes.map((f) => ({ name: f.name, from: from + f.start, to: from + f.start + f.length, text: f.text }));
    if (from <= pos && pos <= to) at.push(...items);
    else if (from <= line.to && to >= line.from) near.push(...items);
  });
  return at.length ? at : near;
}

function quickFix(view: EditorView, pos = view.state.selection.main.head) {
  const items = fixesAt(view.state, pos);
  view.dispatch({ effects: openMenu.of(items.length ? { pos, items, selected: 0 } : { pos, items: null }) });
  if (!items.length) setTimeout(() => view.state.field(menu)?.items === null && view.dispatch({ effects: openMenu.of(null) }), 1500);
  return true;
}

const menuKeys = Prec.highest(
  keymap.of([
    { key: "Mod-.", run: (v) => quickFix(v) },
    { key: "ArrowDown", run: (v) => move(v, 1) },
    { key: "ArrowUp", run: (v) => move(v, -1) },
    { key: "Enter", run: (v) => choose(v) },
    { key: "Tab", run: (v) => choose(v) },
    { key: "Escape", run: (v) => (v.state.field(menu) ? (v.dispatch({ effects: openMenu.of(null) }), true) : false) },
  ]),
);

function move(view: EditorView, by: number) {
  const m = view.state.field(menu);
  if (!m?.items) return false;
  view.dispatch({ effects: select.of(m.selected + by) });
  return true;
}

function choose(view: EditorView) {
  const m = view.state.field(menu);
  if (!m?.items) return false;
  apply(view, m.items[m.selected]);
  return true;
}

// (lucide's lightbulb)
const lightbulb =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>';

class ProblemMarker extends GutterMarker {
  constructor(
    readonly severity: string,
    readonly messages: string,
    readonly fixable: boolean,
  ) {
    super();
  }
  eq(o: ProblemMarker) {
    return o.severity === this.severity && o.messages === this.messages && o.fixable === this.fixable;
  }
  toDOM() {
    const dom = document.createElement("div");
    dom.className = `cm-problem cm-problem-${this.severity}${this.fixable ? " cm-problem-fix" : ""}`;
    dom.title = this.fixable ? `${this.messages}\n\nQuick fix: ${quickFixKey}` : this.messages;
    if (this.fixable) dom.innerHTML = lightbulb;
    return dom;
  }
}

// The markers of the lines with diagnostics: the worst one's, a lightbulb
// on the cursor's line when it has fixes
function markers(state: EditorState) {
  const lines = new Map<number, { severity: CmDiagnostic["severity"]; messages: string[] }>();
  forEachDiagnostic(state, (d, from) => {
    const start = state.doc.lineAt(from).from;
    const l = lines.get(start);
    if (!l) lines.set(start, { severity: d.severity, messages: [d.message] });
    else {
      l.messages.push(d.message);
      if (rank[d.severity] < rank[l.severity]) l.severity = d.severity;
    }
  });
  const cursor = state.doc.lineAt(state.selection.main.head);
  const fixable = fixesAt(state, state.selection.main.head).length > 0;
  return RangeSet.of(
    [...lines]
      .sort(([a], [b]) => a - b)
      .map(([start, l]) => new ProblemMarker(l.severity, l.messages.join("\n\n"), fixable && start === cursor.from).range(start)),
  );
}

const problemGutter = gutter({
  class: "cm-gutter-problems",
  markers: (view) => markers(view.state),
  domEventHandlers: {
    mousedown: (view, line, e) => {
      if (!(e.target as Element).closest?.(".cm-problem-fix")) return false;
      quickFix(view, view.state.selection.main.head);
      e.preventDefault();
      return true;
    },
  },
});

export const problems = [menu, menuKeys, problemGutter];

const offset = (doc: Text, p: Position) => {
  const line = doc.line(Math.min(p.line + 1, doc.lines));
  return Math.min(line.from + p.character, line.to);
};

// The hover of a diagnostic with fixes: its message, then the link to them
function withFixLink(d: CmDiagnostic) {
  return (view: EditorView) => {
    const dom = document.createElement("span");
    dom.append(d.message);
    const link = document.createElement("div");
    link.className = "cm-quickfix-link";
    const a = Object.assign(document.createElement("button"), { type: "button", textContent: "Quick Fix…" });
    a.onmousedown = (e) => {
      e.preventDefault();
      let at = -1;
      forEachDiagnostic(view.state, (x, from) => x === d && (at = from));
      if (at < 0) return;
      view.dispatch({ selection: { anchor: at } });
      view.focus();
      quickFix(view, at);
    };
    link.append(a, Object.assign(document.createElement("kbd"), { textContent: quickFixKey }));
    dom.append(link);
    return dom;
  };
}

// vsrocq's diagnostics as CodeMirror's (code "quickfix-replace": its fixes
// in data)
export function toCm(doc: Text, ds: Diagnostic[]): CmDiagnostic[] {
  return ds.map((d) => {
    const from = offset(doc, d.range.start);
    const fixes: Fix[] = (d.code === "quickfix-replace" ? (d.data ?? []) : []).map((f) => {
      const start = offset(doc, f.range.start);
      return { name: `Replace with ${f.text}`, start: start - from, length: offset(doc, f.range.end) - start, text: f.text };
    });
    const cm: CmDiagnostic = {
      from,
      to: Math.max(offset(doc, d.range.end), from),
      severity: severities[d.severity] ?? "info",
      message: d.message,
    };
    if (fixes.length) {
      fixesOf.set(cm, fixes);
      cm.renderMessage = withFixLink(cm);
    }
    return cm;
  });
}
