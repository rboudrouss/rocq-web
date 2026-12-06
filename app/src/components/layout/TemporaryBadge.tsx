// The header's sign of a temporary session (a link, ?temp): clicked, what
// it means and its ways out: its files kept in the user's (lib/keep.ts),
// downloaded, or left for the user's own
import { Download, FolderInput, Hourglass, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type TemporaryActions = {
  keep: () => void;
  download: () => void;
  // (what download saves: a file's name, or "a zip")
  downloads: string;
  leave: () => void;
  fromLink: boolean;
};

export function TemporaryBadge({ actions, compact }: { actions: TemporaryActions; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <span ref={root} className="temporary">
      <button
        className="temporary-badge"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Temporary session"
        title="Nothing is saved in this browser"
      >
        <Hourglass size={13} />
        {!compact && " Temporary session"}
      </button>
      {open && (
        <div className="temporary-popover" role="dialog" aria-label="Temporary session">
          <p>
            {actions.fromLink && "Opened from a link. "}Nothing is saved in this browser, and closing the page loses the
            changes. Your own files are not touched.
          </p>
          <div className="temporary-actions">
            <button className="keep" onClick={actions.keep} title="Copy these files beside your own, and open them">
              <FolderInput size={14} />
              <span>
                Keep a copy <span className="muted">in my files</span>
              </span>
            </button>
            <button
              onClick={() => {
                actions.download();
                setOpen(false);
              }}
            >
              <Download size={14} />
              <span>
                Download {actions.downloads} <span className="muted">nothing kept in this browser</span>
              </span>
            </button>
            <button onClick={actions.leave} title="Leave this session and reopen your own files as you left them">
              <Undo2 size={14} />
              <span>Back to my files</span>
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
