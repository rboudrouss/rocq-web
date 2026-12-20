// Find and replace, VS Code's widget: over the editor's top right corner,
// the matches counted, the one after the cursor selected as you type; Alt+C,
// Alt+W, Alt+R for case, whole words, regular expressions; Ctrl+H with
// replace.
import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchKeymap,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { type EditorView, keymap, type Panel, runScopeHandlers } from "@codemirror/view";
import { ArrowDown, ArrowUp, CaseSensitive, ChevronDown, ChevronRight, Regex, Replace, ReplaceAll, WholeWord, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { isMac } from "../../lib/keys";

const mod = isMac ? "⌘" : "Ctrl+";
const alt = isMac ? "⌥" : "Alt+";

// whether the replace row is shown; focus: incremented by Ctrl+H
const toggleReplace = StateEffect.define<{ shown: boolean; focus?: boolean }>();
const replaceRow = StateField.define({
  create: () => ({ shown: false, focus: 0 }),
  update(v, tr) {
    for (const e of tr.effects) if (e.is(toggleReplace)) v = { shown: e.value.shown, focus: v.focus + (e.value.focus ? 1 : 0) };
    return v;
  },
});

const LIMIT = 9999;

function count(state: EditorState, query: SearchQuery) {
  if (!query.valid) return { total: 0, current: 0 };
  const { from, to } = state.selection.main;
  let total = 0;
  let current = 0;
  const cursor = query.getCursor(state);
  for (let r = cursor.next(); !r.done && total <= LIMIT; r = cursor.next()) {
    total++;
    if (r.value.from === from && r.value.to === to) current = total;
  }
  return { total, current };
}

// The first match from the cursor on, else from the start
function reveal(view: EditorView, query: SearchQuery) {
  if (!query.valid) return;
  let r = query.getCursor(view.state, view.state.selection.main.from).next();
  if (r.done) r = query.getCursor(view.state).next();
  if (!r.done) view.dispatch({ selection: { anchor: r.value.from, head: r.value.to }, scrollIntoView: true, userEvent: "select.search" });
}

function Toggle({ on, title, onClick, children }: { on: boolean; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={on ? "on" : ""} aria-pressed={on} title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </button>
  );
}

function Action({ title, disabled, onClick, children }: { title: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {children}
    </button>
  );
}

function FindWidget({ view, state }: { view: EditorView; state: EditorState }) {
  const query = getSearchQuery(state);
  const row = state.field(replaceRow);
  const { total, current } = useMemo(() => count(state, query), [state, query]);
  const replaceInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (row.focus) replaceInput.current?.select();
  }, [row.focus]);

  const set = (spec: Partial<ConstructorParameters<typeof SearchQuery>[0]>, find = true) => {
    const { search, caseSensitive, regexp, wholeWord, replace, literal } = query;
    const q = new SearchQuery({ search, caseSensitive, regexp, wholeWord, replace, literal, ...spec });
    view.dispatch({ effects: setSearchQuery.of(q) });
    if (find) reveal(view, q);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const toggle = { KeyC: { caseSensitive: !query.caseSensitive }, KeyW: { wholeWord: !query.wholeWord }, KeyR: { regexp: !query.regexp } }[e.code];
      if (toggle) {
        e.preventDefault();
        return set(toggle);
      }
    }
    if (runScopeHandlers(view, e.nativeEvent, "search-panel")) e.preventDefault();
  };

  const status = !query.search ? "" : total === 0 ? "No results" : `${current || "?"} of ${total > LIMIT ? `${LIMIT}+` : total}`;

  return (
    <div className="cm-find-widget" onKeyDown={onKeyDown}>
      <button
        type="button"
        className="cm-find-toggle"
        title={`Toggle Replace (${mod}H)`}
        aria-label="Toggle Replace"
        aria-expanded={row.shown}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => view.dispatch({ effects: toggleReplace.of({ shown: !row.shown }) })}
      >
        {row.shown ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      <div className="cm-find-rows">
        <div className="cm-find-row">
          <div className={`cm-find-field${query.search && !query.valid ? " invalid" : ""}`}>
            <input
              main-field="true"
              name="search"
              placeholder="Find"
              aria-label="Find"
              autoComplete="off"
              spellCheck={false}
              value={query.search}
              onChange={(e) => set({ search: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                (e.shiftKey ? findPrevious : findNext)(view);
              }}
            />
            <Toggle on={query.caseSensitive} title={`Match Case (${alt}C)`} onClick={() => set({ caseSensitive: !query.caseSensitive })}>
              <CaseSensitive size={16} />
            </Toggle>
            <Toggle on={query.wholeWord} title={`Match Whole Word (${alt}W)`} onClick={() => set({ wholeWord: !query.wholeWord })}>
              <WholeWord size={16} />
            </Toggle>
            <Toggle on={query.regexp} title={`Use Regular Expression (${alt}R)`} onClick={() => set({ regexp: !query.regexp })}>
              <Regex size={16} />
            </Toggle>
          </div>
          <span className={`cm-find-count${query.search && total === 0 ? " none" : ""}`} aria-live="polite">
            {status}
          </span>
          <Action title="Previous Match (Shift+Enter)" disabled={!total} onClick={() => findPrevious(view)}>
            <ArrowUp size={16} />
          </Action>
          <Action title="Next Match (Enter)" disabled={!total} onClick={() => findNext(view)}>
            <ArrowDown size={16} />
          </Action>
          <Action title="Close (Escape)" onClick={() => closeSearchPanel(view)}>
            <X size={16} />
          </Action>
        </div>
        {row.shown && (
          <div className="cm-find-row">
            <div className="cm-find-field">
              <input
                ref={replaceInput}
                name="replace"
                placeholder="Replace"
                aria-label="Replace"
                autoComplete="off"
                spellCheck={false}
                value={query.replace}
                onChange={(e) => set({ replace: e.target.value }, false)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  (e.ctrlKey && e.altKey ? replaceAll : replaceNext)(view);
                }}
              />
            </div>
            <Action title="Replace (Enter)" disabled={!total} onClick={() => replaceNext(view)}>
              <Replace size={16} />
            </Action>
            <Action title={`Replace All (${mod}${alt}Enter)`} disabled={!total} onClick={() => replaceAll(view)}>
              <ReplaceAll size={16} />
            </Action>
          </div>
        )}
      </div>
    </div>
  );
}

function createPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-find";
  const root = createRoot(dom);
  const render = (state: EditorState) => root.render(<FindWidget view={view} state={state} />);
  // (there for CodeMirror to focus its field once open)
  flushSync(() => render(view.state));
  return {
    dom,
    top: true,
    mount: () => dom.querySelector<HTMLInputElement>("[main-field]")?.select(),
    update: (u) => {
      if (u.docChanged || u.selectionSet || u.transactions.some((t) => t.effects.length)) render(u.state);
    },
    destroy: () => setTimeout(() => root.unmount()),
  };
}

const openReplace = (view: EditorView) => {
  openSearchPanel(view);
  view.dispatch({ effects: toggleReplace.of({ shown: true, focus: true }) });
  return true;
};

export const find = [
  search({ top: true, createPanel }),
  replaceRow,
  keymap.of([{ key: "Mod-h", run: openReplace, scope: "editor search-panel", preventDefault: true }, ...searchKeymap]),
];
