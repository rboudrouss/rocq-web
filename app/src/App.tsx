// The page: the header, the panels on the left (chosen by the activity
// bar), the editor, the goals and the panels on the right. On a phone, the
// panels on the left over the page (the header's button), the editor over
// the goals, the moves between them; the keyboard open, the goals on a line
// over it. The state is in the hooks (hooks/), the views in the components
// (components/).
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HelpPopover } from "./components/dialogs/HelpPopover";
import { type ShareStart, ShareDialog } from "./components/dialogs/ShareDialog";
import { Editor, type EditorHandle } from "./components/editor/Editor";
import { ReadOnlyView } from "./components/editor/ReadOnlyView";
import { FilesPanel } from "./components/files/FilesPanel";
import { Goals } from "./components/goals/Goals";
import { ActivityBar, type PanelId } from "./components/layout/ActivityBar";
import { Banner } from "./components/layout/Banner";
import { Header } from "./components/layout/Header";
import { KeyboardBar } from "./components/layout/KeyboardBar";
import { StepBar } from "./components/layout/StepBar";
import { AboutPanel } from "./components/panels/AboutPanel";
import { ExamplesPanel } from "./components/panels/ExamplesPanel";
import { LibrarySearchPanel } from "./components/panels/LibrarySearchPanel";
import { LogPanel } from "./components/panels/LogPanel";
import { OutlinePanel } from "./components/panels/OutlinePanel";
import { PackagesPanel } from "./components/panels/PackagesPanel";
import { ProblemsPanel } from "./components/panels/ProblemsPanel";
import { QueryPanel } from "./components/panels/QueryPanel";
import { Tabs } from "./components/panels/Tabs";
import { useDocument } from "./hooks/useDocument";
import { useLibraries } from "./hooks/useLibraries";
import { useLog } from "./hooks/useLog";
import { useKeyboard, useMobile } from "./hooks/useMobile";
import { useNavigation } from "./hooks/useNavigation";
import { openedSpecs, useOpenLink } from "./hooks/useOpenLink";
import { usePersistentState } from "./hooks/usePersistentState";
import { useQueries } from "./hooks/useQueries";
import { useRocqBuilds } from "./hooks/useRocqBuilds";
import { useRocqSession } from "./hooks/useRocqSession";
import { useWorkspace } from "./hooks/useWorkspace";
import { pickBuild } from "./lib/detect";
import { saveBlob, saveZip } from "./lib/download";
import { navLabel } from "./lib/keys";
import { type Example, exampleFiles } from "./lib/examples";
import { linkedLibraries, shareUrl } from "./lib/share";
import { keepTemporary, withoutLink } from "./lib/keep";
import { basename, embedded, fromLink, isRocq, temporary } from "./lib/storage";
import { offsetAt, redirectedTo, sentences } from "./lib/sentences";
import { root, workerDir } from "./lib/workspaces";

const compatWarning =
  "This browser runs the compatibility build of Rocq (no WebAssembly JSPI or memory64), slower and limited to 4 GB of memory. Chrome or Edge 137 and later run the full build.";

// (a temporary session kept, what it told the page loaded again)
const keptMessage = sessionStorage.getItem("rocq-web:kept");
sessionStorage.removeItem("rocq-web:kept");

export function App() {
  const [build] = useState(pickBuild);
  const { lines, log } = useLog();
  const ws = useWorkspace(log);
  const session = useRocqSession({ build, ws, log });
  const builds = useRocqBuilds(build);
  const unavailable = useMemo(() => {
    if (build !== "latest" || !builds) return [];
    const here = new Set(builds.latest.map((p) => p.name));
    return builds.stable.filter((p) => !here.has(p.name));
  }, [build, builds]);
  const editor = useRef<EditorHandle>(null);
  const mobile = useMobile();
  const doc = useDocument({ session, ws, editor, log, peek: mobile });
  const nav = useNavigation({ session, ws, doc, editor, packages: session.packages, log });
  const queries = useQueries({ session, ws, doc });
  const libs = useLibraries(ws, log);
  const opened = useOpenLink(ws, log);

  const [panel, setPanel] = usePersistentState<PanelId | null>("panel", "files");
  // (files in the URL: the Files panel shows them; libraries: the Packages
  // panel, being added)
  useEffect(() => {
    if (embedded) return;
    if (openedSpecs.length || location.hash.startsWith("#files=")) setPanel("files");
    else if (linkedLibraries.length) setPanel("packages");
  }, [setPanel]);
  const keyboard = useKeyboard(mobile);
  // (a phone) the panels shown, over the page; the editor's part of the height
  const [drawer, setDrawer] = useState(false);
  const [split, setSplit] = usePersistentState("split", 0.55);
  const main = useRef<HTMLElement>(null);
  // (a phone: one file, no Files panel)
  const shown = mobile ? (panel && panel !== "files" ? panel : "outline") : panel;
  // (a phone) the panels closed once they did their work
  const closing =
    <A extends unknown[]>(f: (...a: A) => void) =>
    (...a: A) => {
      setDrawer(false);
      f(...a);
    };
  const [help, setHelp] = useState(false);
  // (the Packages panel's form focused: the Files panel's "Add a library")
  const [focusAdd, setFocusAdd] = useState(0);
  const addLibrary = () => {
    setPanel("packages");
    setFocusAdd((n) => n + 1);
  };
  // A library's folder: its first file opened in the Files panel
  const showFolder = (folder: string) => {
    setPanel("files");
    const first = ws.files.find((f) => f.startsWith(`${folder}/`) && f.endsWith(".v"));
    if (first) ws.select(first);
  };
  // (the Share dialog, open)
  const [sharing, setSharing] = useState<ShareStart | null>(null);
  // (the compatibility build: told once, in the log too)
  const [compatSeen, setCompatSeen] = usePersistentState("compat-warning", false);
  useEffect(() => {
    if (build === "compat") log(compatWarning);
  }, [build, log]);
  const active = ws.active;
  useEffect(() => setDrawer(false), [active, nav.readOnly]);

  // A temporary session (a link, ?temp): told in the header, its changes
  // lost when the page closes unless kept (lib/keep.ts), the page then
  // loaded again without the link, what was kept told there
  const leaving = useRef(false);
  const { edited } = ws;
  useEffect(() => {
    if (!temporary || embedded) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (edited() && !leaving.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edited]);
  // (another link pasted in the address bar: only its # changes, opened as
  // this one)
  useEffect(() => {
    if (embedded) return;
    const reopen = () => /^#(share|files)=/.test(location.hash) && location.reload();
    window.addEventListener("hashchange", reopen);
    return () => window.removeEventListener("hashchange", reopen);
  }, []);
  const keep = () => {
    ws.flush();
    try {
      const { kept, told } = keepTemporary(active, {
        libraries: libs.libraries.map(({ folder, source, pinned }) => ({ folder, source, ...(pinned && { pinned }) })),
        opened: opened.openedFolders,
      });
      const files = `${kept} file${kept === 1 ? "" : "s"}`;
      sessionStorage.setItem("rocq-web:kept", [`Kept ${files} in this browser`, ...told].join(". "));
    } catch (e) {
      sessionStorage.setItem("rocq-web:kept", `Not all the files were kept (${(e as Error).message})`);
    }
    leaving.current = true;
    location.replace(withoutLink());
  };
  const sessionFiles = ws.files;
  const tops = new Set(sessionFiles.map((f) => f.split("/")[0]));
  const zipName = tops.size === 1 && sessionFiles[0].includes("/") ? `${[...tops][0]}.zip` : "rocq-web.zip";
  const download = () => {
    ws.flush();
    if (sessionFiles.length === 1) saveBlob(new Blob([ws.read(sessionFiles[0])], { type: "text/plain" }), basename(sessionFiles[0]));
    else saveZip(sessionFiles.map((f) => [f, ws.read(f)]), zipName);
  };
  const temporaryActions = {
    keep,
    download,
    downloads: sessionFiles.length === 1 ? basename(sessionFiles[0]) : `as ${zipName}`,
    leave: () => {
      if (edited() && !confirm("Go back to your files? The changes made in this session will be lost.")) return;
      leaving.current = true;
      location.replace(withoutLink());
    },
    fromLink,
  };
  const [kept, setKept] = useState(keptMessage);

  // (the current file, with the libraries it requires; a library alone)
  const share = () => setSharing({ file: true, libraries: libs.requiredBy(active, ws.read(active)) });
  const shareLibrary = (source: string) => setSharing({ file: false, libraries: [source] });
  const closeShare = useCallback(() => setSharing(null), []);
  // The page with this file, not embedded
  const openFull = async () => {
    const text = ws.read(active);
    const page = new URL(location.pathname, location.href).href;
    const shared = { active, files: [[active, text]] as [string, string][] };
    window.open(await shareUrl(shared, libs.requiredBy(active, text), page), "_blank", "noopener");
  };
  const openExample = async (e: Example) => {
    try {
      ws.openExample(await exampleFiles(e));
    } catch (err) {
      log((err as Error).message);
    }
  };
  const downloadProduced = useCallback(
    async (path: string) => {
      const data = await session.client.current?.readFile(`/workspace/${path}`).catch(() => null);
      if (data) saveBlob(new Blob([data as Uint8Array<ArrayBuffer>]), path.split("/").pop()!);
    },
    [session.client],
  );
  const insertLine = (line: string) => {
    nav.closeReadOnly();
    editor.current?.insertLine(line);
  };

  const problemsBadge = doc.depError || doc.diagnostics.some((d) => d.severity === 1);
  const hint = doc.stepByStep
    ? mobile
      ? "Nothing checked yet. ↓ checks the next sentence, a line's number up to it."
      : `Nothing checked yet. ${navLabel("ArrowDown")} checks the next sentence, ${navLabel("ArrowRight")} up to the cursor.`
    : undefined;
  const written = (sentence: string) => {
    const file = redirectedTo(sentence);
    const inWorkspace = `${workerDir(root)}/`;
    const path = file?.startsWith(inWorkspace) ? file.slice(inWorkspace.length) : file?.replace(/^(\.\/)+/, "");
    return path && doc.produced.some(([p]) => p === path) ? path : null;
  };
  const range = doc.goals?.now?.range;
  const sentence = useMemo(() => {
    if (!range) return "";
    const text = ws.read(active);
    return text.slice(offsetAt(text, range.start), offsetAt(text, range.end));
  }, [range, active, ws]);
  const goals = (
    <div className="goals" data-testid="goals">
      <Goals
        result={doc.goals?.now ?? null}
        before={doc.goals?.before ?? null}
        diffs={doc.diffs}
        setDiffs={doc.setDiffs}
        printing={{ flags: doc.printing, options: doc.printingOptions, set: doc.setPrinting }}
        hint={hint}
        error={doc.stopped}
        output={written(sentence)}
        viewOutput={nav.viewProduced}
      />
    </div>
  );
  const problems = <ProblemsPanel diagnostics={doc.diagnostics} goTo={nav.goTo} depError={doc.depError} />;
  const problemsLabel = (
    <>
      Problems
      {problemsBadge && <span className="badge"> •</span>}
    </>
  );
  const query = <QueryPanel results={queries.results} run={queries.run} output={written} viewOutput={nav.viewProduced} />;
  const logPanel = <LogPanel lines={lines} />;
  return (
    <div className={["app", embedded && "embed", mobile && "mobile", keyboard && "keyboard"].filter(Boolean).join(" ")}>
      <Header
        build={build}
        builds={builds}
        status={session.status}
        fetching={session.fetching}
        file={active}
        stepByStep={doc.stepByStep}
        changeMode={doc.changeMode}
        move={doc.move}
        embedded={embedded}
        restart={session.restart}
        share={share}
        openFull={openFull}
        help={() => setHelp(!help)}
        temporary={temporary && !embedded ? temporaryActions : undefined}
        mobile={mobile}
        panels={embedded ? undefined : () => setDrawer(!drawer)}
      />
      {help && <HelpPopover close={() => setHelp(false)} />}
      {build === "compat" && !compatSeen && !embedded && (
        <Banner kind="warning" close={() => setCompatSeen(true)}>
          {compatWarning}
        </Banner>
      )}
      {kept && (
        <Banner close={() => setKept(null)}>
          {kept}
        </Banner>
      )}
      {embedded && (libs.progress || libs.error) && (
        <Banner kind={libs.error ? "warning" : undefined}>{libs.error ?? `${libs.progress}…`}</Banner>
      )}
      {(opened.progress || opened.error || opened.notice) && (
        <Banner kind={opened.progress ? undefined : "warning"} close={opened.progress ? undefined : opened.dismiss}>
          {opened.progress ? `${opened.progress}…` : (opened.error ?? opened.notice)}
        </Banner>
      )}
      {libs.notice && (
        <Banner kind="warning" close={libs.dismissNotice}>
          {libs.notice}
        </Banner>
      )}
      {sharing && <ShareDialog start={sharing} ws={ws} libs={libs} opened={opened.openedFolders} log={log} close={closeShare} />}
      <main
        ref={main}
        className={panel && !embedded && !mobile ? "with-sidebar" : ""}
        style={mobile ? ({ "--split": `${split * 100}%` } as CSSProperties) : undefined}
      >
        {!embedded && !mobile && <ActivityBar shown={panel} show={setPanel} themeToggle />}
        <aside className="left" hidden={embedded || (mobile ? !drawer : panel === null)}>
          {mobile && <ActivityBar shown={shown} show={(p) => p && setPanel(p)} omit={["files"]} />}
          {!mobile && (
            <div className="sidebar" hidden={shown !== "files"}>
              <FilesPanel
                ws={ws}
                produced={doc.produced}
                viewProduced={nav.viewProduced}
                downloadProduced={downloadProduced}
                log={log}
                libs={libs}
                addLibrary={addLibrary}
              />
            </div>
          )}
          <div className="sidebar" hidden={shown !== "outline"}>
            <OutlinePanel symbols={doc.symbols} proofs={doc.proofs} goTo={closing(nav.goTo)} />
          </div>
          <div className="sidebar" hidden={shown !== "search"}>
            <LibrarySearchPanel
              url={`${session.assets}search.tsv`}
              open={closing((d) => {
                const at = { line: d.line - 1, character: 0 };
                nav.showLocation({ path: d.path }, { start: at, end: at }, d.name);
              })}
            />
          </div>
          <div className="sidebar" hidden={shown !== "packages"}>
            <PackagesPanel
              packages={session.packages}
              unavailable={unavailable}
              libs={libs}
              insert={closing(insertLine)}
              showFolder={showFolder}
              shareLibrary={shareLibrary}
              focusAdd={focusAdd}
            />
          </div>
          <div className="sidebar" hidden={shown !== "examples"}>
            <ExamplesPanel visible={shown === "examples"} open={closing(openExample)} log={log} single={mobile} />
          </div>
          <div className="sidebar" hidden={shown !== "about"}>
            <AboutPanel packages={session.packages} build={build} />
          </div>
        </aside>
        {mobile && drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
        <section className="center">
          <div className="editor-wrap" hidden={nav.readOnly !== null}>
            {ws.apart.includes(active) && (
              <div className="library-bar example-bar">
                <span className="muted">An example, not in your files. Editing it adds it to them.</span>
                <button onClick={ws.keepExample}>Add to files</button>
              </div>
            )}
            <Editor
              key={active}
              ref={editor}
              initial={ws.read(active)}
              plain={!isRocq(active)}
              at={nav.pendingGoTo.current ?? undefined}
              onChange={doc.onChange}
              onCursor={doc.onCursor}
              hover={doc.hover}
              complete={doc.complete}
              definition={nav.definition}
              hasDefinition={nav.hasDefinition}
              keys={doc.keys}
              lineClick={mobile ? (p) => doc.move("cursor", p) : undefined}
              focusOnGoTo={!mobile}
            />
          </div>
          {nav.readOnly && <ReadOnlyView file={nav.readOnly} back={nav.closeReadOnly} backTo={active} />}
        </section>
        {mobile && !keyboard && <StepBar move={doc.move} main={main} split={setSplit} />}
        <aside className="right">
          {mobile ? (
            <Tabs
              tabs={[
                ["Goals", goals],
                ["Problems", problems, problemsLabel],
                ["Query", query],
                ["Log", logPanel],
              ]}
            />
          ) : (
            <>
              <h2>Goals</h2>
              {goals}
              <Tabs
                tabs={[
                  ["Problems", problems, problemsLabel],
                  ["Query", query],
                  ["Log", logPanel],
                ]}
              />
            </>
          )}
        </aside>
        {mobile && keyboard && (
          <KeyboardBar
            result={doc.goals?.now ?? null}
            before={doc.goals?.before ?? null}
            error={doc.stopped}
            hint={doc.stepByStep ? "Nothing checked yet" : "Move the cursor into a proof"}
            move={doc.move}
            insert={(t) => editor.current?.insert(t)}
          />
        )}
      </main>
    </div>
  );
}
