// The examples of public/examples (index.json) and the tutorials of the
// Rocq Platform docs: files in a folder named after them (its modules
// ID.*), opened apart from the user's files from the menu, or written from
// a link (?example=ID, those of public/examples).
import type { DiskFile } from "./disk";
import { latestCommit } from "./library";
import { listFiles, readFile, writeFile } from "./storage";

export type Example = { id: string; title: string; description: string; files: string[]; base: string };

const local = `${import.meta.env.BASE_URL}examples/`;

export async function examples(): Promise<Example[]> {
  const r = await fetch(`${local}index.json`);
  if (!r.ok) return [];
  const list: Omit<Example, "base">[] = await r.json();
  return list.map((e) => ({ ...e, base: `${local}${e.id}/` }));
}

export const platformDocs = { owner: "rocq-prover", repo: "platform-docs", folder: "src" };

export async function platformDocsExamples(): Promise<{ commit: string; examples: Example[] }> {
  const { owner, repo, folder } = platformDocs;
  const commit = await latestCommit(owner, repo);
  const at = `${owner}/${repo}@${commit}`;
  const r = await fetch(`https://data.jsdelivr.com/v1/packages/gh/${at}?structure=flat`);
  if (!r.ok) throw new Error(`${at}: HTTP ${r.status}`);
  const { files }: { files: { name: string }[] } = await r.json();
  const paths = files
    .map((f) => f.name.replace(/^\//, ""))
    .filter((p) => p.startsWith(`${folder}/`) && p.endsWith(".v"))
    .sort();
  const list = await Promise.all(
    paths.map(async (path) => {
      const base = `https://cdn.jsdelivr.net/gh/${at}/${path.slice(0, path.lastIndexOf("/") + 1)}`;
      const file = path.slice(path.lastIndexOf("/") + 1);
      const r = await fetch(base + file);
      if (!r.ok) throw new Error(`${at}/${path}: HTTP ${r.status}`);
      const parts = path.split("/");
      const id = `${parts[parts.length - 2]}_${file.replace(/\.v$/, "")}`;
      return { id, files: [file], base, ...heading(await r.text(), file) };
    }),
  );
  return { commit, examples: list };
}

function heading(text: string, file: string) {
  const title = /^\(\*\*\s*\*\s*(.+?)\s*$/m.exec(text)?.[1] ?? file;
  const summary = /\*\*\*\s*Summary:?\s*\n([\s\S]*?)(?:\n\s*\n|\*\))/.exec(text)?.[1] ?? "";
  const plain = summary.replace(/\[([^\]]*)\]/g, "$1").replace(/\s+/g, " ").trim();
  return { title, description: /^.*?\.(?=\s+[A-Z]|$)/.exec(plain)?.[0] ?? plain };
}

// An example's files in DIR/ (ID/, or ID_2/... when ID/ has other texts in
// it)
export async function exampleFiles(e: Example): Promise<DiskFile[]> {
  const texts = await Promise.all(
    e.files.map(async (f) => {
      const r = await fetch(`${e.base}${f}`);
      if (!r.ok) throw new Error(`${e.id}/${f}: HTTP ${r.status}`);
      return [f, await r.text()] as const;
    }),
  );
  const mine = new Set(listFiles());
  const differs = (dir: string) => texts.some(([f, t]) => mine.has(`${dir}/${f}`) && readFile(`${dir}/${f}`) !== t);
  let dir = e.id;
  for (let i = 2; differs(dir); i++) dir = `${e.id}_${i}`;
  return texts.map(([f, text]) => ({ path: `${dir}/${f}`, text }));
}

// Writes an example's files (before the page starts: a link): their paths
export async function loadExample(e: Example): Promise<string[]> {
  const files = await exampleFiles(e);
  for (const { path, text } of files) writeFile(path, text);
  return files.map((f) => f.path);
}
