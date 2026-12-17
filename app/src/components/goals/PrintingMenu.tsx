// Rocq's Printing flags (Set Printing All...) for the goals, queries and
// hovers, without changing the document: those set by the user first.
import { useEffect, useRef, useState } from "react";
import type { PrintingOption } from "../../lib/lsp";

export function PrintingMenu({ printing, options, set }: {
  printing: Record<string, boolean>;
  options: () => Promise<PrintingOption[]>;
  set: (printing: Record<string, boolean>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PrintingOption[] | null>(null);
  const [filter, setFilter] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const count = Object.keys(printing).length;
  const change = (flag: string, value: boolean | null) => {
    const next = { ...printing };
    if (value === null) delete next[flag];
    else next[flag] = value;
    set(next);
  };
  useEffect(() => {
    if (!open) return;
    let live = true;
    options().then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, [open, options, printing]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => menu.current?.contains(e.target as Node) || setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const shown = (list ?? [])
    .map((o) => (o.name in printing ? { ...o, value: printing[o.name], overridden: true } : o))
    .filter((o) => o.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => Number(b.overridden) - Number(a.overridden) || a.name.localeCompare(b.name));
  return (
    <div className="printing" ref={menu}>
      <button className="printing-toggle muted" onClick={() => setOpen(!open)} title="Rocq's Printing flags, for this page">
        Printing{count > 0 && ` (${count})`} ▾
      </button>
      {open && (
        <div className="printing-menu" data-testid="printing">
          <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
          {list === null ? (
            <p className="muted">…</p>
          ) : (
            <ul>
              {shown.map((o) => (
                <li key={o.name} className={o.overridden ? "overridden" : undefined}>
                  <label>
                    <input type="checkbox" checked={o.value} onChange={(e) => change(o.name, e.target.checked)} /> {o.name}
                  </label>
                  {o.overridden && (
                    <button className="unset" onClick={() => change(o.name, null)} title="As the document sets it">
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {count > 0 && (
            <button className="reset" onClick={() => set({})}>
              Reset
            </button>
          )}
        </div>
      )}
    </div>
  );
}
