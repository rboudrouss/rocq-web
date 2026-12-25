// The examples (public/examples) and the tutorials of the Rocq Platform
// docs, copied into a folder of the workspace
import { useEffect, useRef, useState } from "react";
import { type Example, examples, platformDocs, platformDocsExamples } from "../../lib/examples";

function List({ list, open, single }: { list: Example[]; open: (e: Example) => void; single: boolean }) {
  return (
    <ul>
      {list.filter((e) => !single || e.files.length === 1).map((e) => (
        <li key={e.id}>
          <button onClick={() => open(e)} title={e.files.join(", ")}>
            <b>{e.title}</b>
            <div>{e.description}</div>
          </button>
        </li>
      ))}
    </ul>
  );
}

type Docs = { commit: string; examples: Example[] } | { error: string };

export function ExamplesPanel({
  visible,
  open,
  log,
  single = false,
}: {
  visible: boolean;
  open: (e: Example) => void;
  log: (m: string) => void;
  // (a phone) the examples of one file only
  single?: boolean;
}) {
  const [list, setList] = useState<Example[] | null>(null);
  const [docs, setDocs] = useState<Docs | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    examples().then(setList, (e: Error) => (log(`examples: ${e.message}`), setList([])));
  }, [log]);
  useEffect(() => {
    if (!visible || asked.current) return;
    asked.current = true;
    platformDocsExamples().then(setDocs, (e: Error) => setDocs({ error: e.message }));
  }, [visible]);
  const repository = `https://github.com/${platformDocs.owner}/${platformDocs.repo}`;
  return (
    <div className="examples">
      <p className="muted">An example opens apart from your files. Editing it adds it to them.</p>
      {list === null && <p className="muted">Loading…</p>}
      {list && <List list={list} open={open} single={single} />}
      <h3>
        <a href={repository} target="_blank" rel="noreferrer">
          Rocq Platform docs
        </a>
      </h3>
      {docs === null && <p className="muted">Loading…</p>}
      {docs && "error" in docs && <p className="muted">{docs.error}</p>}
      {docs && "commit" in docs && (
        <>
          <p className="muted">
            At{" "}
            <a href={`${repository}/commit/${docs.commit}`} target="_blank" rel="noreferrer">
              <code>{docs.commit.slice(0, 8)}</code>
            </a>
          </p>
          <List list={docs.examples} open={open} single={single} />
        </>
      )}
    </div>
  );
}
