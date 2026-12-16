// coqdoc's comments (** ... *) as pages between the code: the lines of a
// comment on lines of its own in a block, its marks ((** *), the stars of
// titles, [ ], _ _) and the indentation its lines share hidden unless the
// selection is in it.
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Line, type Range, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";

type Span = { from: number; to: number; indent: number };

export function docComments(text: string): Span[] {
  const out: Span[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (text[i] === '"') {
      i++;
      while (i < n)
        if (text[i] !== '"') i++;
        else if (text[i + 1] === '"') i += 2;
        else break;
      i++;
    } else if (text[i] === "(" && text[i + 1] === "*") {
      const from = i;
      const doc = text[i + 2] === "*" && (i + 3 >= n || /\s/.test(text[i + 3]));
      let depth = 1;
      i += 2;
      while (i < n && depth > 0)
        if (text[i] === "(" && text[i + 1] === "*") (depth++, (i += 2));
        else if (text[i] === "*" && text[i + 1] === ")") (depth--, (i += 2));
        else i++;
      if (doc) out.push({ from, to: i, indent: indent(text.slice(from, i)) });
    } else i++;
  }
  return out;
}

const indent = (comment: string) =>
  Math.min(
    ...comment
      .split("\n")
      .slice(1)
      .filter((l) => l.trim() !== "" && !l.trimStart().startsWith("*)"))
      .map((l) => l.length - l.trimStart().length),
  );

const blank = (doc: Text, from: number, to: number) => doc.sliceString(from, to).trim() === "";

const comments = StateField.define<Span[]>({
  create: (s) => docComments(s.doc.toString()),
  update: (v, tr) => (tr.docChanged ? docComments(tr.state.doc.toString()) : v),
});

const blocks = (state: EditorState) => {
  const doc = state.doc;
  const decos: Range<Decoration>[] = [];
  for (const c of state.field(comments)) {
    const first = doc.lineAt(c.from);
    const last = doc.lineAt(c.to);
    if (!blank(doc, first.from, c.from) || !blank(doc, c.to, last.to)) continue;
    let fence: RegExp | null = null;
    for (let l = first.number; l <= last.number; l++) {
      const t = doc.line(l).text.trim();
      const opens = !fence && /^(\[\[\[?|<<)$/.test(t);
      if (opens) fence = t === "<<" ? /^>>/ : /^\]\]/;
      const cls = [
        "cm-doc-block",
        l === first.number && "cm-doc-first",
        l === last.number && "cm-doc-last",
        fence && "cm-doc-pre",
      ];
      if (!opens && fence?.test(t)) fence = null;
      decos.push(Decoration.line({ class: cls.filter(Boolean).join(" ") }).range(doc.line(l).from));
    }
  }
  return Decoration.set(decos);
};

const blockField = StateField.define<DecorationSet>({
  create: blocks,
  update: (v, tr) => (tr.docChanged ? blocks(tr.state) : v),
  provide: (f) => EditorView.decorations.from(f),
});

class Bullet extends WidgetType {
  eq = () => true;
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-doc-list";
    s.textContent = "•";
    return s;
  }
}

const hidden = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Bullet() });
const rule = Decoration.mark({ class: "cm-doc-hr" });

function marks(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const spans = state.field(comments);
  const sel = state.selection.ranges;
  const at = (pos: number) => {
    let lo = 0;
    let hi = spans.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (spans[m].to <= pos) lo = m + 1;
      else if (spans[m].from > pos) hi = m - 1;
      else return spans[m];
    }
    return null;
  };
  const shown = (c: Span) => sel.some((s) => s.to >= c.from && s.from <= c.to);
  const space = (pos: number) => /[ \t]/.test(doc.sliceString(pos, pos + 1));
  const decos: Range<Decoration>[] = [];
  // (the end of the indentation hidden on the line)
  const indented = (line: Line, c: Span) => {
    let e = line.from;
    if (line.from > c.from) while (e < line.from + c.indent && e < line.to && space(e)) e++;
    return e;
  };
  for (const { from, to } of view.visibleRanges)
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      const c = at(line.from);
      if (c && !shown(c) && indented(line, c) > line.from) decos.push(hidden.range(line.from, indented(line, c)));
      pos = line.to + 1;
    }
  const tree = syntaxTree(state);
  for (const { from, to } of view.visibleRanges)
    tree.iterate({
      from,
      to,
      enter(n) {
        const kinds = n.type.name.split("_");
        const c = at(n.from);
        if (!c || shown(c)) return;
        const line = doc.lineAt(n.from);
        if (kinds.includes("emphasis")) {
          decos.push(hidden.range(n.from, n.from + 1), hidden.range(n.to - 1, n.to));
        } else if (kinds.includes("list")) {
          decos.push(bullet.range(n.from, n.to));
        } else if (kinds.includes("contentSeparator")) {
          decos.push(rule.range(n.from, n.to));
        } else if (kinds.includes("meta")) {
          const t = doc.sliceString(n.from, n.to);
          let a = n.from;
          let b = n.to;
          if (t === "*)") while (a > indented(line, c) && space(a - 1)) a--;
          else if (t !== "[" && t !== "]") while (b < line.to && space(b)) b++;
          decos.push(hidden.range(a, b));
        }
      },
    });
  return Decoration.set(decos, true);
}

const markPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = marks(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state))
        this.decorations = marks(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

export const coqdoc = [comments, blockField, markPlugin];
