// Theme choice: System (the default), Light or Dark, saved in localStorage "disklens.theme". index.html
// applies it before the first paint; this keeps it up to date. <html data-theme> is "light" or "dark".

export type ThemeChoice = "system" | "light" | "dark";
export const THEME_KEY = "disklens.theme";

export const parseTheme = (v: string | null | undefined): ThemeChoice => (v === "light" || v === "dark" ? v : "system");

export const resolveTheme = (c: ThemeChoice, systemDark: boolean): "light" | "dark" =>
  c === "dark" || (c === "system" && systemDark) ? "dark" : "light";

export function loadTheme(): ThemeChoice {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

export function applyTheme(c: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, c);
  } catch {
    // Private mode: the choice just isn't remembered.
  }
  document.documentElement.dataset.theme = resolveTheme(c, matchMedia("(prefers-color-scheme: dark)").matches);
}

/** A remembered per-viewer choice (sidebar collapsed, last Root, sort). */
export function remembered<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function remember(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered.
  }
}
