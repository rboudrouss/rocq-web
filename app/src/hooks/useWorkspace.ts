// The user's files (lib/storage.ts) as React state: the files, folders
// and workspaces (found from them), the file open in the editor, the texts being edited
// (saved after a pause), and the operations of the files' panel. Each
// change of a file is reported to a mirror (the worker's copy of the
// files: hooks/useRocqSession.ts). An example opened from the Examples
// panel stays apart from the user's files until it is changed or kept.
import { useCallback, useMemo, useRef, useState } from "react";
import { type DiskFile, forgetOnDisk, movedOnDisk, placed as placedPath, saveToDisk } from "../lib/disk";
import {
  activeFile,
  apartFiles,
  dirname,
  inUserFiles,
  isApart,
  isProject,
  isRocq,
  keepApart,
  listFiles,
  listFolders,
  readFile,
  removeFile,
  setActiveFile,
  setApart,
  setFolders,
  validName,
  within,
  writeFile,
} from "../lib/storage";
import { generatedProject, root, sameList, workspacesIn } from "../lib/workspaces";

export type Mirror = {
  // a file written (null: removed)
  write: (path: string, text: string | null) => void;
  // the workspaces changed (added, removed, renamed)
  workspacesChanged: () => void;
};

// A path moved from [from] to [to] (a folder: what is under it too)
const moved = (path: string, from: string, to: string) =>
  path === from ? to : path.startsWith(from + "/") ? to + path.slice(from.length) : path;


export function useWorkspace(log: (message: string) => void) {
  const [files, setFiles] = useState(listFiles);
  const [folders, setFolderList] = useState(listFolders);
  const [workspaces, setWorkspaceList] = useState(() => workspacesIn(files, folders, readFile));
  const [active, setActive] = useState(() => activeFile(files));
  const [apart, setApartList] = useState<string[]>([]);
  // (for the callbacks of the worker and of Rocq)
  const state = useRef({ files, folders, workspaces, active });
  state.current = { files, folders, workspaces, active };
  const texts = useRef(new Map<string, string>());
  const mirror = useRef<Mirror | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  // (whether the user changed the files: a temporary session's, lost when
  // the page closes)
  const changed = useRef(false);

  const read = useCallback((name: string) => texts.current.get(name) ?? readFile(name), []);

  // The texts being edited, saved (to the browser, to their file on disk,
  // to the worker)
  // The workspaces found again from the files (the root's project file
  // decides which folders it binds)
  const findWorkspaces = useCallback((fs: string[], ds: string[]) => {
    const ws = workspacesIn(fs, ds, readFile);
    if (sameList(ws, state.current.workspaces)) return;
    setWorkspaceList(ws);
    state.current.workspaces = ws;
    mirror.current?.workspacesChanged();
  }, []);

  const flush = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const rootProject = [...texts.current.keys()].some((n) => isProject(n) && !n.includes("/"));
    for (const [name, text] of texts.current) {
      writeFile(name, text);
      saveToDisk(name, text).catch((e: Error) => log(`${name} was not saved to disk (${e.message})`));
      mirror.current?.write(name, text);
    }
    texts.current.clear();
    if (rootProject) findWorkspaces(state.current.files, listFolders());
  }, [findWorkspaces, log]);

  const keepExample = useCallback(() => {
    if (apartFiles().length === 0) return;
    const folder = apartFiles()[0].split("/")[0];
    keepApart();
    setApartList([]);
    log(`${folder}/ added to your files`);
  }, [log]);
  // (a change in the folder of the example apart keeps it)
  const keepIfIn = useCallback(
    (path: string) => {
      if (apartFiles().some((f) => within(path, f.split("/")[0]))) keepExample();
    },
    [keepExample],
  );

  const edit = useCallback(
    (name: string, text: string) => {
      if (isApart(name)) keepExample();
      changed.current = true;
      texts.current.set(name, text);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(flush, 500);
    },
    [flush, keepExample],
  );

  const refresh = useCallback(() => {
    const fs = listFiles();
    const ds = listFolders();
    setFiles(fs);
    setFolderList(ds);
    state.current.files = fs;
    findWorkspaces(fs, ds);
    return fs;
  }, [findWorkspaces]);

  const select = useCallback(
    (name: string) => {
      if (name === state.current.active) return;
      flush();
      state.current.active = name;
      setActive(name);
      setActiveFile(name);
    },
    [flush],
  );

  const write = (name: string, text: string) => {
    writeFile(name, text);
    mirror.current?.write(name, text);
  };

  const createFile = useCallback(
    (path: string, text = "") => {
      keepIfIn(path);
      changed.current = true;
      write(path, text);
      refresh();
      select(path);
    },
    [keepIfIn, refresh, select],
  );

  const createFolder = useCallback(
    (path: string) => {
      keepIfIn(path);
      changed.current = true;
      setFolders([...listFolders(), path]);
      refresh();
    },
    [keepIfIn, refresh],
  );

  // A file or a folder renamed or moved (a file of the same path replaced)
  const move = useCallback(
    (from: string, to: string) => {
      changed.current = true;
      if (from === to || within(to, from)) return;
      if (apartFiles().some((f) => within(f, from))) keepExample();
      keepIfIn(to);
      flush();
      for (const f of listFiles())
        if (within(f, from) && from !== root) {
          const t = moved(f, from, to);
          write(t, readFile(f));
          removeFile(f);
          mirror.current?.write(f, null);
          movedOnDisk(f, t);
        }
      setFolders(listFolders().map((d) => moved(d, from, to)));
      const fs = refresh();
      const a = moved(state.current.active, from, to);
      if (a !== state.current.active) {
        state.current.active = a;
        setActive(a);
        setActiveFile(a);
      }
      if (!fs.includes(state.current.active)) select(fs.find(isRocq) ?? fs[0]);
    },
    [flush, keepExample, keepIfIn, refresh, select],
  );

  // A file, or a folder and what is in it (byUser: a change of the user's)
  const remove = useCallback(
    (path: string, byUser = true) => {
      if (byUser) changed.current = true;
      for (const f of listFiles())
        if (within(f, path)) {
          texts.current.delete(f);
          removeFile(f);
          forgetOnDisk(f);
          mirror.current?.write(f, null);
        }
      setFolders(listFolders().filter((d) => !within(d, path)));
      setApartList(apartFiles());
      const fs = refresh();
      if (!fs.includes(state.current.active)) {
        const next = fs.find(isRocq) ?? fs[0];
        state.current.active = next;
        setActive(next);
        setActiveFile(next);
      }
    },
    [refresh],
  );

  // Files from disk, under the folder [into] (the root: ""). Files that
  // differ from those of the same path replace them once confirmed. The
  // first Rocq file is opened (unless select: false). The paths written.
  const importFiles = useCallback(
    (found: DiskFile[], into: string, options: { select?: boolean } = {}) => {
      const placed = found
        .map(({ path, text }) => ({ path: placedPath(path, into), text }))
        .filter(({ path }) => validName(path));
      if (placed.length === 0) {
        log("nothing to import, no Rocq files (.v) nor project files");
        return [];
      }
      const mine = new Set(listFiles());
      const replaced = placed.filter(({ path, text }) => mine.has(path) && read(path) !== text).map(({ path }) => path);
      if (replaced.length && !confirm(`Replace ${replaced.length} files (${replaced.slice(0, 5).join(", ")})?`)) return [];
      for (const { path } of placed) keepIfIn(path);
      flush();
      for (const { path, text } of placed) write(path, text);
      refresh();
      log(`imported ${placed.length} files${into ? ` into ${into}` : ""}`);
      const first = placed.find(({ path }) => isRocq(path));
      if (first && (options.select ?? true)) select(first.path);
      return placed.map(({ path }) => path);
    },
    [flush, keepIfIn, log, read, refresh, select],
  );

  // An example's files, apart from the user's (the previous example apart
  // dropped), or opened among them when they are there already
  const openExample = useCallback(
    (found: DiskFile[]) => {
      flush();
      const first = found.find(({ path }) => isRocq(path))?.path ?? found[0]?.path;
      if (!first) return;
      const old = apartFiles();
      const there = found.every(({ path, text }) => !isApart(path) && inUserFiles(path) && readFile(path) === text);
      setApart(there ? [] : found);
      for (const f of old) if (!found.some(({ path }) => path === f)) mirror.current?.write(f, inUserFiles(f) ? readFile(f) : null);
      if (!there) for (const { path, text } of found) mirror.current?.write(path, text);
      setApartList(apartFiles());
      refresh();
      select(first);
    },
    [flush, refresh, select],
  );

  // A workspace's project file, written from the generated one to change it
  const customizeProject = useCallback(
    (dir: string) => {
      const path = dir ? `${dir}/_RocqProject` : "_RocqProject";
      keepIfIn(path);
      changed.current = true;
      const files = listFiles();
      if (!files.includes(path)) write(path, generatedProject(dir, files, state.current.workspaces, read));
      refresh();
      select(path);
    },
    [keepIfIn, read, refresh, select],
  );

  const edited = useCallback(() => changed.current, []);

  // All the folders: those of the files, and the empty ones
  const allFolders = useMemo(() => {
    const out = new Set(folders);
    for (const f of files) for (let d = dirname(f); d; d = dirname(d)) out.add(d);
    return [...out].sort();
  }, [files, folders]);

  return {
    files,
    folders: allFolders,
    workspaces,
    active,
    read,
    edit,
    flush,
    select,
    refresh,
    createFile,
    createFolder,
    move,
    remove,
    importFiles,
    openExample,
    apart,
    keepExample,
    customizeProject,
    edited,
    // (current, for callbacks outside of React's renders)
    current: state,
    setMirror: (m: Mirror | null) => (mirror.current = m),
  };
}

export type Workspace = ReturnType<typeof useWorkspace>;
