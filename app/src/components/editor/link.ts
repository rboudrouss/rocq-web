// Ctrl (⌘) held over a name whose definition can be shown: underlined, the
// pointer a hand.
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { Position } from "../../lib/lsp";

type Span = { from: number; to: number };

const setLink = StateEffect.define<Span | null>();

const link = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    if (tr.docChanged) deco = Decoration.none;
    for (const e of tr.effects)
      if (e.is(setLink))
        deco = e.value ? Decoration.set([Decoration.mark({ class: "cm-link" }).range(e.value.from, e.value.to)]) : Decoration.none;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function ctrlLink(has: () => ((p: Position) => Promise<boolean>) | undefined) {
  const plugin = ViewPlugin.define((view) => {
    let mouse: { x: number; y: number } | null = null;
    let word: Span | null = null;
    let timer: number | undefined;
    const known = new Map<string, boolean>();

    let shown: Span | null = null;
    const show = (w: Span | null) => {
      if (w === shown) return;
      shown = w;
      view.dispatch({ effects: setLink.of(w) });
    };
    const clear = () => {
      window.clearTimeout(timer);
      word = null;
      show(null);
    };
    const wordAt = (pos: number) => {
      const line = view.state.doc.lineAt(pos);
      const t = line.text;
      let a = pos - line.from;
      let b = a;
      while (a > 0 && /[\w.']/.test(t[a - 1])) a--;
      while (b < t.length && /[\w']/.test(t[b])) b++;
      while (t[a] === ".") a++;
      return /^[A-Za-z_]/.test(t.slice(a, b)) ? { from: line.from + a, to: line.from + b } : null;
    };
    const look = () => {
      const ask = has();
      const pos = mouse && view.posAtCoords(mouse, false);
      const w = pos != null && ask ? wordAt(pos) : null;
      if (!w || !ask) return clear();
      if (word && word.from === w.from && word.to === w.to) return;
      word = w;
      const key = view.state.sliceDoc(w.from, w.to) + "@" + w.from;
      const line = view.state.doc.lineAt(w.from);
      const at: Position = { line: line.number - 1, character: w.to - line.from - 1 };
      window.clearTimeout(timer);
      if (known.has(key)) return show(known.get(key) ? w : null);
      show(null);
      timer = window.setTimeout(async () => {
        const yes = await ask(at).catch(() => false);
        known.set(key, yes);
        if (word === w) show(yes ? w : null);
      }, 80);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Control" && e.key !== "Meta") return;
      if (e.type === "keydown") look();
      else clear();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", clear);
    return {
      update(u: ViewUpdate) {
        if (u.docChanged) {
          known.clear();
          word = shown = null;
        }
      },
      destroy() {
        window.clearTimeout(timer);
        window.removeEventListener("keydown", key);
        window.removeEventListener("keyup", key);
        window.removeEventListener("blur", clear);
      },
      move(e: MouseEvent) {
        mouse = { x: e.clientX, y: e.clientY };
        if (e.ctrlKey || e.metaKey) look();
        else if (word) clear();
      },
      leave() {
        mouse = null;
        clear();
      },
    };
  });
  return [
    link,
    plugin,
    EditorView.domEventHandlers({
      mousemove: (e, v) => v.plugin(plugin)?.move(e),
      mouseleave: (_e, v) => v.plugin(plugin)?.leave(),
    }),
  ];
}
