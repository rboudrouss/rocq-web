import { useState } from "react";
import type { DocumentSymbol, Position, ProofBlock, Range } from "../../lib/lsp";

// Outline: vsrocq's document symbols, the proofs not done marked

const kinds: Record<number, string> = { 2: "module", 5: "class", 6: "method", 12: "function", 13: "variable", 23: "struct" };

type Problem = "error" | "admitted" | "aborted" | "unfinished";
const told: Record<Problem, string> = {
  error: "Rocq failed in its proof",
  admitted: "Admitted",
  aborted: "Aborted",
  unfinished: "Its proof is not finished",
};

function flatten(symbols: DocumentSymbol[], depth = 0): [DocumentSymbol, number][] {
  return symbols.flatMap((s) => [[s, depth] as [DocumentSymbol, number], ...flatten(s.children ?? [], depth + 1)]);
}

const key = (p: Position) => p.line * 1e6 + p.character;
const inside = (p: Position, r: Range) => key(r.start) <= key(p) && key(p) <= key(r.end);

function problem(p: ProofBlock): Problem | null {
  if (p.steps.some((s) => s.checkingError)) return "error";
  if (p.qedType === "Axiom") return "admitted";
  if (p.qedType === "Drop") return "aborted";
  if (!p.qedType) return "unfinished";
  return null;
}

export function OutlinePanel({ symbols, proofs, goTo }: { symbols: DocumentSymbol[]; proofs: ProofBlock[]; goTo: (r: Range) => void }) {
  const [filter, setFilter] = useState("");
  const shown = flatten(symbols).filter(([s]) => s.name.toLowerCase().includes(filter.toLowerCase()));
  const problemOf = (s: DocumentSymbol) => {
    const p = proofs.find((p) => inside((s.selectionRange ?? s.range).start, p.statement.range));
    return p ? problem(p) : null;
  };
  const counts = new Map<Problem, number>();
  for (const p of proofs) {
    const q = problem(p);
    if (q) counts.set(q, (counts.get(q) ?? 0) + 1);
  }
  return (
    <div className="outline">
      <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {counts.size > 0 && (
        <p className="muted proofs-summary">
          {[...counts].map(([q, n]) => `${n} ${q}`).join(" · ")}
        </p>
      )}
      {shown.length === 0 && <p className="muted">No definitions.</p>}
      <ul>
        {shown.map(([s, depth], i) => {
          const q = problemOf(s);
          return (
            <li key={i} style={{ paddingLeft: `${depth}rem` }}>
              <button onClick={() => goTo(s.selectionRange ?? s.range)}>
                <span className={`kind kind-${s.kind}`}>{s.detail || kinds[s.kind] || ""}</span> {s.name}
                {q && (
                  <span className={`proof-mark proof-${q}`} title={told[q]}>
                    {" "}
                    {q}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
