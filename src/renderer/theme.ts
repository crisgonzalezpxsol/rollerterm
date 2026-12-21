// Temas de la app (Configuración → Tema). Los colores de la interfaz están en styles.css, bajo
// :root[data-theme=…]; acá van los de la terminal, que xterm no toma del CSS.
import type { ITheme } from "@xterm/xterm";
import type { ThemeKey } from "../shared/types";

export interface ThemeInfo {
  key: ThemeKey;
  label: string;
  /** Muestra en Configuración: fondo, barra y tres colores. */
  swatch: { bg: string; bar: string; dots: [string, string, string] };
  terminal: ITheme;
}

export const THEMES: ThemeInfo[] = [
  {
    key: "default",
    label: "Índigo",
    swatch: { bg: "#13112b", bar: "#1c1840", dots: ["#7c5cff", "#3ee8ff", "#ff3d9a"] },
    terminal: {
      background: "#13112b",
      foreground: "#e0def4",
      cursor: "#c4b5ff",
      cursorAccent: "#13112b",
      selectionBackground: "#7c5cff55",
    },
  },
  {
    key: "contrast",
    label: "Alto contraste",
    swatch: { bg: "#000000", bar: "#0a0a0a", dots: ["#ffd60a", "#ffffff", "#5ce1ff"] },
    terminal: {
      background: "#000000",
      foreground: "#ffffff",
      cursor: "#ffd60a",
      cursorAccent: "#000000",
      selectionBackground: "#ffd60a",
      selectionForeground: "#000000",
      // Los oscuros de la paleta por defecto (azul, negro brillante) casi no se leen sobre negro.
      black: "#000000",
      red: "#ff6b6b",
      green: "#5af78e",
      yellow: "#ffd60a",
      blue: "#6fb3ff",
      magenta: "#ff8bff",
      cyan: "#5ce1ff",
      white: "#ffffff",
      brightBlack: "#b0b0b0",
      brightRed: "#ff9a9a",
      brightGreen: "#9dffbb",
      brightYellow: "#ffe566",
      brightBlue: "#a5d0ff",
      brightMagenta: "#ffb8ff",
      brightCyan: "#a3f0ff",
      brightWhite: "#ffffff",
    },
  },
  {
    key: "xmas",
    label: "Navideño",
    swatch: { bg: "#0c1d15", bar: "#13291d", dots: ["#d8413a", "#f2c56b", "#3fbf6f"] },
    terminal: {
      background: "#0c1d15",
      foreground: "#f1ece0",
      cursor: "#f2c56b",
      cursorAccent: "#0c1d15",
      selectionBackground: "#d8413a66",
    },
  },
];

const KEY = "theme";

export function themeInfo(key: ThemeKey | undefined): ThemeInfo {
  return THEMES.find((t) => t.key === key) ?? THEMES[0];
}

/** Pinta la interfaz y recuerda el tema para el próximo arranque (ver applyStoredTheme). */
export function applyTheme(key: ThemeKey | undefined): ThemeInfo {
  const info = themeInfo(key);
  if (info.key === "default") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = info.key;
  try {
    localStorage.setItem(KEY, info.key);
  } catch {
    // no importa si no se puede recordar
  }
  return info;
}

/** Al arrancar, antes de que lleguen los ajustes: evita un parpadeo con los colores por defecto. */
export function applyStoredTheme(): ThemeInfo {
  let key: string | null = null;
  try {
    key = localStorage.getItem(KEY);
  } catch {
    // sin almacenamiento local: el de siempre
  }
  return applyTheme((key ?? undefined) as ThemeKey | undefined);
}
