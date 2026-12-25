// The icons on the left: which panel the sidebar shows, a click on the
// one shown closing it
import { BookOpen, Files, Info, ListTree, Moon, Package, Search, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { useTheme } from "../../lib/theme";
import "./layout.css";

export type PanelId = "files" | "outline" | "search" | "packages" | "examples" | "about";

export const panels: { id: PanelId; title: string; icon: ReactNode }[] = [
  { id: "files", title: "Files", icon: <Files size={20} /> },
  { id: "outline", title: "Outline", icon: <ListTree size={20} /> },
  { id: "search", title: "Search", icon: <Search size={20} /> },
  { id: "packages", title: "Packages and libraries", icon: <Package size={20} /> },
  { id: "examples", title: "Examples", icon: <BookOpen size={20} /> },
  { id: "about", title: "About rocq-web", icon: <Info size={20} /> },
];

export function ActivityBar({
  shown,
  show,
  badges = {},
  themeToggle = false,
  omit = [],
}: {
  shown: PanelId | null;
  show: (p: PanelId | null) => void;
  badges?: Partial<Record<PanelId, ReactNode>>;
  themeToggle?: boolean;
  omit?: PanelId[];
}) {
  const [theme, toggleTheme] = useTheme();
  const other = theme === "dark" ? "Light mode" : "Dark mode";
  const button = (p: (typeof panels)[number]) => (
    <button
      key={p.id}
      className={shown === p.id ? "on" : ""}
      title={shown === p.id ? `${p.title} (click to close)` : p.title}
      aria-label={p.title}
      aria-pressed={shown === p.id}
      onClick={() => show(shown === p.id ? null : p.id)}
    >
      {p.icon}
      {badges[p.id] !== undefined && <span className="activity-badge">{badges[p.id]}</span>}
    </button>
  );
  const top = panels.filter((p) => !omit.includes(p.id) && !(themeToggle && p.id === "about"));
  return (
    <nav className="activity" aria-label="Panels">
      {top.map(button)}
      {themeToggle && (
        <>
          <span className="activity-spacer" />
          <button onClick={toggleTheme} title={other} aria-label={other}>
            {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          {button(panels.find((p) => p.id === "about")!)}
        </>
      )}
    </nav>
  );
}
