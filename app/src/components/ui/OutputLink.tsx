import "./ui.css";

export function OutputLink({ path, view }: { path: string; view?: (path: string) => void }) {
  return (
    <p className="muted output-link">
      Output written to{" "}
      <button onClick={() => view?.(path)} title="Show it">
        {path}
      </button>
    </p>
  );
}
