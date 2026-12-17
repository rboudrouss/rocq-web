// Rocq's syntax, roughly: comments, strings, vernacular keywords, tactics,
// and the markup of coqdoc's comments (** ... *): titles, [code], _emphasis_,
// lists, [[ code ]] and << verbatim >> blocks.
import { StreamLanguage, type StreamParser, type StringStream, syntaxHighlighting } from "@codemirror/language";
import { tagHighlighter, tags } from "@lezer/highlight";
import { coqdoc } from "./coqdoc";

const vernac = new Set(
  ("Theorem Lemma Remark Fact Corollary Proposition Definition Fixpoint CoFixpoint Inductive CoInductive " +
    "Record Structure Class Instance Example Let Variable Variables Hypothesis Hypotheses Axiom Parameter " +
    "Notation Infix Section End Module Import Export Require From Open Close Scope Set Unset Check Print " +
    "Eval Compute Search About Locate Proof Qed Defined Admitted Abort Goal Ltac Ltac2 Arguments Implicit " +
    "Type Types Hint Declare Canonical Coercion Context Program Opaque Transparent Local Global").split(" "),
);
const keywords = new Set(
  "forall exists fun match with end as in return if then else let fix cofix struct Prop Set Type SProp".split(" "),
);
const tactics = new Set(
  ("intro intros apply exact refine rewrite simpl unfold induction destruct case elim split left right " +
    "exists reflexivity symmetry transitivity assumption auto eauto trivial lia ring field congruence " +
    "firstorder tauto inversion injection discriminate subst assert pose set remember generalize revert " +
    "clear specialize constructor econstructor eapply cbn cbv lazy vm_compute compute now by done move have").split(
    " ",
  ),
);

type State = {
  comment: number;
  doc: boolean;
  lineStart: boolean;
  heading: number;
  code: number;
  block: "" | "code" | "verbatim";
};

function docToken(stream: StringStream, state: State): string | null {
  if (state.block) {
    if (stream.match(state.block === "code" ? /^\s*\]\]\]?/ : /^\s*>>/)) {
      state.block = "";
      return "meta";
    }
    stream.skipToEnd();
    return "monospace";
  }
  if (state.lineStart && stream.eatSpace()) return null;
  const lineStart = state.lineStart;
  state.lineStart = false;
  const heading = state.heading ? `heading${state.heading} ` : "";
  if (stream.match("*)")) {
    if (--state.comment > 0) return `${heading}docComment`;
    Object.assign(state, { doc: false, heading: 0, code: 0 });
    return "meta";
  }
  if (stream.match("(*")) {
    state.comment++;
    return `${heading}docComment`;
  }
  if (lineStart && state.code === 0) {
    const stars = stream.match(/^\*{1,4}(?=\s)/) as RegExpMatchArray | null;
    if (stars) {
      state.heading = stars[0].length;
      return "meta";
    }
    if (stream.match(/^-{4,}\s*$/)) return "contentSeparator";
    if (stream.match(/^-(?=\s)/)) return "list";
    if (stream.match(/^\[\[\[?\s*$/)) {
      state.block = "code";
      return "meta";
    }
    if (stream.match(/^<<\s*$/)) {
      state.block = "verbatim";
      return "meta";
    }
  }
  if (state.code > 0 || stream.peek() === "[") {
    const c = stream.next();
    if (c === "[") return state.code++ === 0 ? `${heading}meta` : `${heading}monospace`;
    if (c === "]") return --state.code === 0 ? `${heading}meta` : `${heading}monospace`;
    stream.backUp(1);
    if (stream.eatSpace()) return `${heading}monospace`;
    const w = stream.match(/^[A-Za-z_][A-Za-z0-9_']*/) as RegExpMatchArray | null;
    if (w) return `${heading}monospace${vernac.has(w[0]) || keywords.has(w[0]) ? " keyword" : ""}`;
    stream.next();
    stream.eatWhile(/[^[\]A-Za-z_*(\s]/);
    return `${heading}monospace`;
  }
  if (stream.peek() === "_" && /^$|[\s(]/.test(stream.string.charAt(stream.pos - 1)) && stream.match(/^_[^_\s](?:[^_]*[^_\s])?_(?![A-Za-z0-9_])/))
    return `${heading}docComment emphasis`;
  stream.next();
  stream.eatWhile(/[^[*(_]/);
  return `${heading}docComment`;
}

const parser: StreamParser<State> = {
  languageData: { wordChars: "'" },
  startState: () => ({ comment: 0, doc: false, lineStart: true, heading: 0, code: 0, block: "" }),
  token(stream, state) {
    if (stream.sol()) Object.assign(state, { lineStart: true, heading: 0 });
    if (state.doc) return docToken(stream, state);
    if (state.comment > 0) {
      while (!stream.eol()) {
        if (stream.match("(*")) state.comment++;
        else if (stream.match("*)")) {
          if (--state.comment === 0) break;
        } else stream.next();
      }
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (stream.match(/^\(\*\*(?=\s|$)/)) {
      Object.assign(state, { comment: 1, doc: true, lineStart: true });
      return "meta";
    }
    if (stream.match("(*")) {
      state.comment = 1;
      return "comment";
    }
    if (stream.match(/^"([^"]|"")*"/)) return "string";
    if (stream.match(/^[0-9]+/)) return "number";
    const w = stream.match(/^[A-Za-z_][A-Za-z0-9_']*/) as RegExpMatchArray | null;
    if (w) {
      const word = w[0];
      if (vernac.has(word)) return "keyword";
      if (keywords.has(word)) return "keyword";
      if (tactics.has(word)) return "variableName.special";
      return null;
    }
    stream.next();
    return null;
  },
};

export const rocq = [
  StreamLanguage.define(parser),
  syntaxHighlighting(
    tagHighlighter([
      { tag: tags.docComment, class: "cm-doc" },
      { tag: tags.heading1, class: "cm-doc-h1" },
      { tag: tags.heading2, class: "cm-doc-h2" },
      { tag: tags.heading3, class: "cm-doc-h3" },
      { tag: tags.heading4, class: "cm-doc-h4" },
      { tag: tags.monospace, class: "cm-doc-code" },
      { tag: tags.emphasis, class: "cm-doc-em" },
      { tag: tags.list, class: "cm-doc-list" },
      { tag: tags.contentSeparator, class: "cm-doc-rule" },
      { tag: tags.meta, class: "cm-doc-mark" },
    ]),
  ),
  coqdoc,
];
