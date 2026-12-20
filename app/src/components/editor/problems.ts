// Rocq's diagnostics in the editor: underlined and marked in the gutter,
// both from the diagnostics as they follow the edits (one whose text is
// deleted is gone from both).
import { type Diagnostic as CmDiagnostic, forEachDiagnostic } from "@codemirror/lint";
import { type EditorState, RangeSet, type Text } from "@codemirror/state";
import { type EditorView, GutterMarker, gutter } from "@codemirror/view";
import type { Diagnostic, Position } from "../../lib/lsp";

const severities = ["error", "error", "warning", "info", "hint"] as const;
const rank = { error: 0, warning: 1, info: 2, hint: 3 };

class ProblemMarker extends GutterMarker {
  constructor(
    readonly severity: string,
    readonly messages: string,
  ) {
    super();
  }
  eq(o: ProblemMarker) {
    return o.severity === this.severity && o.messages === this.messages;
  }
  toDOM() {
    const dom = document.createElement("div");
    dom.className = `cm-problem cm-problem-${this.severity}`;
    dom.title = this.messages;
    return dom;
  }
}

// The markers of the lines with diagnostics: the worst one's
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
  return RangeSet.of(
    [...lines].sort(([a], [b]) => a - b).map(([start, l]) => new ProblemMarker(l.severity, l.messages.join("\n\n")).range(start)),
  );
}

export const problems = gutter({ class: "cm-gutter-problems", markers: (view) => markers(view.state) });

const offset = (doc: Text, p: Position) => {
  const line = doc.line(Math.min(p.line + 1, doc.lines));
  return Math.min(line.from + p.character, line.to);
};

// vsrocq's diagnostics as CodeMirror's (code "quickfix-replace": its fixes
// in data)
export function toCm(doc: Text, ds: Diagnostic[]): CmDiagnostic[] {
  return ds.map((d) => {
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
}
