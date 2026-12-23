// Light or dark: the user's choice (the activity bar's button), else the system's
import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

const key = "rocq-web:theme";
const system = () => window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<(t: Theme) => void>();

export function theme(): Theme {
  const t = localStorage.getItem(key);
  return t === "light" || t === "dark" ? t : system().matches ? "dark" : "light";
}

function apply() {
  const t = theme();
  document.documentElement.dataset.theme = t;
  for (const f of listeners) f(t);
}

export function initTheme() {
  apply();
  system().addEventListener("change", apply);
}

export function onTheme(f: (t: Theme) => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export function useTheme(): [Theme, () => void] {
  const [t, set] = useState(theme);
  useEffect(() => onTheme(set), []);
  const toggle = () => {
    localStorage.setItem(key, t === "dark" ? "light" : "dark");
    apply();
  };
  return [t, toggle];
}
