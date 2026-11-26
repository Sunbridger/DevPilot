import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";

const KEY = "devpilot.theme";
const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

let theme: Theme = read();

function read(): Theme {
  const value = localStorage.getItem(KEY);
  return value === "light" || value === "dark" || value === "system"
    ? value
    : "light";
}

function apply(): void {
  const dark = theme === "dark" || (theme === "system" && media.matches);
  document.documentElement.classList.toggle("dark", dark);
}

apply();
media.addEventListener("change", () => {
  if (theme === "system") apply();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setTheme(next: Theme): void {
  theme = next;
  localStorage.setItem(KEY, next);
  apply();
  for (const listener of listeners) listener();
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => theme,
    () => theme,
  );
  return [value, setTheme];
}

export function isDark(): boolean {
  return document.documentElement.classList.contains("dark");
}
