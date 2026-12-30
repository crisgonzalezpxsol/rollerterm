import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { Terminal, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import type { MenuCommand, PanelKey, Session, RollertermApi, Settings, TabSector, TabStatus, Ticket } from "../shared/types";
import { mountAgenda } from "./agenda";
import { mountAssistant } from "./assistant";
import { showContextMenu, type MenuItem } from "./context-menu";
import { mountTicketView } from "./ticket-view";
import { mountLinks } from "./links";
import { mountMail } from "./mail";
import { mountMarkdownView } from "./md-view";
import { mountNotes, type TabNote } from "./notes";
import { notify, setMuted } from "./notify";
import { setVoicePrefs } from "./speech";
import { baseName, mountPathPicker } from "./path-picker";
import { mountPomodoro } from "./pomodoro";
import { ICON } from "./icons";
import { mountProd } from "./prod";
import { mountSettings } from "./settings";
import { applyStoredTheme, applyTheme } from "./theme";
import { mountTickets } from "./tickets";
import { mountUsage } from "./usage";
import { CLOSE_KEY, NEW_KEY } from "./keys";

declare global {
  interface Window {
    rollerterm: RollertermApi;
  }
}

const api = window.rollerterm;

interface Tab {
  id: string;
  name: string;
  cwd: string;
  term: Terminal;
  fit: FitAddon;
  pane: HTMLDivElement;
  tabEl: HTMLDivElement;
  labelEl: HTMLSpanElement;
  /** Sector de la columna lateral; null = suelta. */
  sectorId: string | null;
  status: TabStatus | null;
  statusEl: HTMLSpanElement;
  /** false cuando la shell terminó: la pestaña queda con su nombre y Enter la reabre. */
  alive: boolean;
  /** Claude Code en esta pestaña: trabajando, o terminó y todavía no se miró. */
  claude: "busy" | "done" | null;
  claudeEl: HTMLSpanElement;
  /** Cuántas notas tiene asociadas; un clic las lista. */
  notesEl: HTMLSpanElement;
}

const tabsEl = document.getElementById("tabs") as HTMLDivElement;
const panesEl = document.getElementById("panes") as HTMLDivElement;
const newTabBtn = document.getElementById("new-tab") as HTMLButtonElement;
newTabBtn.title = `Nueva pestaña: elegí la carpeta (${NEW_KEY})`;
// Configuración local para lo que se lee a cada rato (sonido del pomodoro); se actualiza
// al arrancar y con cada cambio en la ventana de configuración.
let settings: Settings | null = null;
const muteBtn = document.getElementById("toggle-mute") as HTMLButtonElement;
function applySettings(s: Settings) {
  settings = s;
  setMuted(s.muted);
  setVoicePrefs(s.assistant.voice, s.assistant.rate);
  muteBtn.innerHTML = s.muted ? ICON.bellOff : ICON.bell;
  muteBtn.classList.toggle("on", s.muted);
  applyPanels(s.panels);
  applyFontSize(s.terminal.fontSize);
  setTheme(applyTheme(s.theme).terminal);
  muteBtn.title = s.muted ? "Silenciado: sin sonidos ni avisos. Clic para activar (⌘⇧M)" : "Silenciar sonidos y avisos (⌘⇧M)";
}
/** Colores de la terminal según el tema; las pestañas nuevas nacen con estos. */
let termTheme = applyStoredTheme().terminal;
function setTheme(theme: typeof termTheme) {
  if (theme === termTheme) return;
  termTheme = theme;
  for (const tab of tabs) tab.term.options.theme = theme;
}
const DEFAULT_FONT_SIZE = 13;
const fontSize = () => settings?.terminal.fontSize ?? DEFAULT_FONT_SIZE;
/** Cambia el tamaño del texto en todas las pestañas y reajusta filas y columnas. */
function applyFontSize(size: number) {
  for (const tab of tabs) {
    if (tab.term.options.fontSize === size) continue;
    tab.term.options.fontSize = size;
    if (tab === active) tab.fit.fit();
  }
}
const FONT_MIN = 9;
const FONT_MAX = 24;
/** ⌘+ / ⌘− / ⌘0: cambia y guarda el tamaño (el mismo de Configuración → Terminal). */
async function changeFontSize(delta: number | null) {
  if (!settings) return;
  const next = delta === null ? DEFAULT_FONT_SIZE : Math.min(FONT_MAX, Math.max(FONT_MIN, fontSize() + delta));
  if (next === settings.terminal.fontSize) return;
  applySettings(await api.setSettings({ terminal: { ...settings.terminal, fontSize: next } }));
}
// Paneles de arriba que se ven (menú Ventana). Ocultarlos no corta la sincronización.
const PANEL_KEYS: PanelKey[] = ["agenda", "tickets", "mail"];
function applyPanels(panels: Settings["panels"] | undefined) {
  for (const k of PANEL_KEYS) document.body.classList.toggle(`hide-${k}`, panels?.[k] === false);
  layoutFolded();
}

// Paneles plegados: solo la cabecera, pero siguen sincronizando y avisando (ocultarlos, no).
let folded: Partial<Record<PanelKey, boolean>> = {};
try {
  folded = JSON.parse(localStorage.getItem("panel-folded") ?? "{}");
} catch {
  // sin almacenamiento local: todos desplegados
}
/** Reparte el alto: una columna toda plegada queda como franja y la otra usa el resto. */
function layoutFolded() {
  // Tickets también se oculta solo si está apagado en Configuración.
  const shown = (k: PanelKey) => settings?.panels?.[k] !== false && !document.getElementById(k)?.hidden;
  const flat = (k: PanelKey) => !shown(k) || !!folded[k];
  for (const k of PANEL_KEYS) {
    const el = document.getElementById(k);
    el?.classList.toggle("folded", !!folded[k]);
    const btn = el?.querySelector<HTMLButtonElement>(".panel-fold");
    if (btn) {
      btn.textContent = folded[k] ? "▸" : "▾";
      btn.title = folded[k] ? "Desplegar" : "Plegar: queda solo esta barra y sigue actualizándose";
    }
  }
  const visible = PANEL_KEYS.filter(shown);
  const leftFlat = flat("agenda") && flat("tickets") && (shown("agenda") || shown("tickets"));
  const mailFlat = shown("mail") && !!folded.mail;
  const allFlat = visible.length > 0 && visible.every((k) => folded[k]);
  const topEl = document.getElementById("top")!; // el const de más abajo todavía no existe al arrancar
  topEl.classList.toggle("left-folded", leftFlat);
  topEl.classList.toggle("mail-folded", mailFlat);
  topEl.classList.toggle("all-folded", allFlat);
}
function toggleFold(key: PanelKey) {
  folded = { ...folded, [key]: !folded[key] };
  try {
    localStorage.setItem("panel-folded", JSON.stringify(folded));
  } catch {
    // no importa si no se puede recordar
  }
  layoutFolded();
}
async function togglePanel(key: PanelKey) {
  if (!settings) return;
  const panels = { ...settings.panels };
  panels[key] = !panels[key];
  applySettings(await api.setSettings({ panels }));
}
api.getSettings().then(applySettings);
mountLinks(api, () => settings);
async function toggleMute() {
  if (settings) applySettings(await api.setSettings({ muted: !settings.muted }));
}
muteBtn.addEventListener("click", () => void toggleMute());
const pomodoro = mountPomodoro(
  document.getElementById("pomodoro") as HTMLDivElement,
  () => settings?.pomodoro ?? { ticking: true, bell: true, volume: 0.6 },
);
mountAgenda(document.getElementById("agenda") as HTMLElement, api);
mountMail(document.getElementById("mail") as HTMLElement, api);
const ticketView = mountTicketView(api, { onClose: () => active?.term.focus() });
const mdView = mountMarkdownView(api, { onClose: () => active?.term.focus() });
mountTickets(document.getElementById("tickets") as HTMLElement, api, {
  open: (t) => ticketView.open(t),
  openInTerminal: (t) => void openTicketTerminal(t),
});
/** Las notas asociadas a cada pestaña (por id), la más reciente primero. */
let tabNotes = new Map<string, TabNote[]>();
const notesPanel = mountNotes(api, {
  onClose: () => active?.term.focus(),
  tabs: () => visualOrder().map(({ id, name }) => ({ id, name })),
  onTabNotes(byTab) {
    tabNotes = byTab;
    for (const tab of tabs) renderTabNotes(tab);
  },
});
// Un panel lateral a la vez: abrir el chat cierra las notas y al revés.
const assistantPanel = mountAssistant(api, { onOpen: () => notesPanel.close(), onClose: () => active?.term.focus() });
const toggleNotes = () => {
  if (!notesPanel.isOpen) assistantPanel.close();
  notesPanel.toggle();
};
document.getElementById("toggle-notes")!.innerHTML = ICON.note;
document.getElementById("open-settings")!.innerHTML = ICON.gear;
document.getElementById("toggle-notes")!.addEventListener("click", toggleNotes);
document.getElementById("toggle-assistant")!.addEventListener("click", () => assistantPanel.toggle());
const settingsPanel = mountSettings(api, {
  onClose: () => active?.term.focus(),
  onChange: applySettings,
  onExport: () => exportConfig(),
  onImport: () => importConfig(),
});
document.getElementById("open-settings")!.addEventListener("click", () => void settingsPanel.open());
mountProd(document.getElementById("prod") as HTMLElement, api, () => void settingsPanel.open("railway"));
mountUsage(document.getElementById("usage") as HTMLElement, api);
const pathPicker = mountPathPicker(api, { settings: () => settings, onChange: applySettings });
for (const key of PANEL_KEYS) {
  const head = document.querySelector<HTMLElement>(`#${key} .panel-head`)!;
  const btn = document.createElement("button");
  btn.className = "panel-fold";
  btn.addEventListener("click", () => toggleFold(key));
  head.prepend(btn);
  // Clic en el título también pliega / despliega.
  head.querySelector("h2")!.addEventListener("click", () => toggleFold(key));
}
new MutationObserver(layoutFolded).observe(document.getElementById("tickets")!, { attributeFilter: ["hidden"] });

let tabs: Tab[] = [];
let active: Tab | null = null;
let sectors: TabSector[] = [];
let counter = 0;

// ---------- persistencia ----------

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const session: Session = {
      tabs: tabs.map(({ id, name, cwd, sectorId, status }) => ({ id, name, cwd, sectorId, status })),
      activeId: active?.id ?? null,
      sectors,
    };
    api.saveSession(session).catch((err) => console.error("[saveSession]", err));
  }, 300);
}

// ---------- ciclo de vida de una pestaña ----------

function startShell(tab: Tab) {
  tab.alive = true;
  tab.tabEl.classList.remove("ended");
  return api.createPty(tab.id, tab.cwd, tab.term.cols, tab.term.rows);
}

function createTab(opts: { id?: string; name?: string; cwd?: string; sectorId?: string | null; status?: TabStatus | null } = {}, focus = true): Tab {
  counter += 1;
  const id = opts.id ?? crypto.randomUUID();

  const pane = document.createElement("div");
  pane.className = "pane";
  panesEl.appendChild(pane);

  const term = new Terminal({
    fontFamily: 'Menlo, "SF Mono", Monaco, monospace',
    fontSize: fontSize(),
    cursorBlink: true,
    scrollback: 10000,
    macOptionIsMeta: true,
    // Links OSC 8 (los que imprime Claude Code, por ejemplo). Sin esto xterm pide confirmación y
    // abre con window.open() vacío, que en la app no hace nada. open_url sólo acepta http(s).
    linkHandler: { activate: (_e, uri) => window.open(uri), allowNonHttpProtocols: false },
    theme: termTheme,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri)));
  term.registerLinkProvider({ provideLinks: (y, done) => done(markdownLinks(term, y, (path) => void openMarkdownFrom(id, path))) });
  term.open(pane);

  const tabEl = document.createElement("div");
  tabEl.className = "tab";
  tabEl.draggable = true;
  const labelEl = document.createElement("span");
  labelEl.className = "label";
  // Segunda línea: la carpeta, para distinguir pestañas con nombres parecidos.
  const pathEl = document.createElement("span");
  pathEl.className = "path";
  // Las marcas LRM evitan que "~" y "/" se acomoden al revés por el direction: rtl del CSS.
  pathEl.textContent = `\u200e${shortPath(opts.cwd ?? "") || "~"}\u200e`;
  // Etiqueta de estado (en proceso, deployando…): un clic la cambia.
  const statusEl = document.createElement("span");
  statusEl.className = "tab-status";
  const textEl = document.createElement("div");
  textEl.className = "text";
  textEl.append(labelEl, statusEl, pathEl);
  const closeBtn = document.createElement("button");
  closeBtn.className = "close";
  closeBtn.textContent = "×";
  closeBtn.title = `Cerrar (${CLOSE_KEY})`;
  const claudeEl = document.createElement("span");
  claudeEl.className = "tab-claude";
  const notesEl = document.createElement("span");
  notesEl.className = "tab-notes";
  tabEl.append(textEl, notesEl, claudeEl, closeBtn);

  // Un sector que ya no existe (se borró en otra sesión) deja la pestaña suelta.
  const sectorId = sectors.some((x) => x.id === opts.sectorId) ? opts.sectorId! : null;
  const tab: Tab = { id, name: opts.name ?? `Terminal ${counter}`, cwd: opts.cwd ?? "", term, fit, pane, tabEl, labelEl, sectorId, status: null, statusEl, alive: false, claude: null, claudeEl, notesEl };
  renderTabNotes(tab);
  setName(tab, tab.name);
  setStatus(tab, opts.status && opts.status in TAB_STATUS ? opts.status : null, false);
  tabs.push(tab);
  renderTabList();

  term.onData((data) => {
    if (tab.alive) api.write(tab.id, data);
    else if (data === "\r") {
      term.reset();
      startShell(tab).catch((err) => console.error("[startShell]", err));
    }
  });
  term.onResize(({ cols, rows }) => api.resize(tab.id, cols, rows));
  // Claude Code anuncia su estado en el título: "◐ Tarea" mientras trabaja, "✳ Tarea" al terminar.
  term.onTitleChange((title) => {
    if (CLAUDE_BUSY.test(title)) setClaude(tab, "busy");
    else if (tab.claude === "busy") {
      if (title.startsWith("✳")) claudeFinished(tab, title.slice(1).trim());
      else setClaude(tab, null); // se cerró Claude y la shell retomó el título
    }
  });

  tabEl.addEventListener("mousedown", (e) => {
    if (e.button === 1) closeTab(tab); // clic con la rueda cierra, como en el navegador
    else if (e.target !== closeBtn) activate(tab);
  });
  labelEl.addEventListener("dblclick", () => startRename(tab));
  tabEl.addEventListener("contextmenu", (e) => showContextMenu(e, tabMenu(tab)));
  statusEl.addEventListener("mousedown", (e) => e.stopPropagation());
  statusEl.addEventListener("click", (e) => showContextMenu(e, statusItems(tab)));
  notesEl.addEventListener("mousedown", (e) => e.stopPropagation());
  notesEl.addEventListener("click", (e) => showContextMenu(e, notesItems(tab)));
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    closeTab(tab);
  });
  wireDrag(tab);

  // La shell se crea después de medir la pestaña, para que arranque con el tamaño real.
  activate(tab, focus);
  startShell(tab).catch((err) => console.error("[startShell]", err));
  scheduleSave();
  return tab;
}

function activate(tab: Tab, focus = true) {
  if (active && active !== tab) {
    active.pane.classList.remove("active");
    active.tabEl.classList.remove("active");
  }
  active = tab;
  if (tab.claude === "done") setClaude(tab, null);
  const sector = sectors.find((x) => x.id === tab.sectorId);
  if (sector?.collapsed) {
    sector.collapsed = false;
    renderTabList();
  }
  tab.pane.classList.add("active");
  tab.tabEl.classList.add("active");
  tab.tabEl.scrollIntoView({ block: "nearest", inline: "nearest" });
  document.title = tab.name;
  tab.fit.fit();
  if (focus) tab.term.focus();
  scheduleSave();
}

// ---------- archivos Markdown ----------

/** Rutas a un .md en la salida de la terminal: «README.md», «docs/plan.md», «~/notas/x.md»… */
const MD_PATH = /(?:~\/|\.{1,2}\/|\/)?[\w@+\-.]+(?:\/[\w@+\-.]+)*\.(?:md|markdown|mdx)\b/gi;

/** Las rutas a archivos Markdown de una línea de la terminal, como links que abren el visor. */
function markdownLinks(term: Terminal, y: number, open: (path: string) => void): ILink[] | undefined {
  const line = term.buffer.active.getLine(y - 1);
  if (!line) return undefined;
  // El texto y, por cada carácter, su columna (un emoji ocupa dos columnas y más de un carácter).
  let text = "";
  const cols: number[] = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || " ";
    for (let k = 0; k < chars.length; k++) cols.push(x);
    text += chars;
  }
  const links: ILink[] = [];
  for (const m of text.matchAll(MD_PATH)) {
    // Si es parte de una URL, ese link ya lo maneja el navegador.
    const path = m[0];
    if (text.slice(text.lastIndexOf(" ", m.index) + 1, m.index + path.length).includes("://")) continue;
    links.push({
      range: { start: { x: cols[m.index] + 1, y }, end: { x: cols[m.index + path.length - 1] + 1, y } },
      text: path,
      decorations: { underline: true, pointerCursor: true },
      activate: () => open(path),
    });
  }
  return links.length ? links : undefined;
}

/** Abre el visor con una ruta impresa en esa pestaña (relativa a donde está su shell ahora). */
async function openMarkdownFrom(tabId: string, path: string) {
  const tab = tabs.find((t) => t.id === tabId);
  const cwd = (await api.getCwd(tabId).catch(() => null)) ?? tab?.cwd;
  await mdView.open(path, cwd || undefined);
}

/** ⌘O: elegir un Markdown, empezando en la carpeta de la pestaña activa. */
async function pickMarkdown() {
  const cwd = active ? ((await api.getCwd(active.id).catch(() => null)) ?? active.cwd) : "";
  await mdView.open(undefined, cwd || undefined);
}

/** Spinner del título de Claude Code (◐◓◑◒ y, en versiones anteriores, braille). */
const CLAUDE_BUSY = /^[\u25d0-\u25d3\u2800-\u28ff] /;

function setClaude(tab: Tab, state: Tab["claude"]) {
  if (tab.claude === state) return;
  const wasDone = tab.claude === "done";
  tab.claude = state;
  if (state) tab.tabEl.dataset.claude = state;
  else delete tab.tabEl.dataset.claude;
  tab.claudeEl.textContent = state === "done" ? "✳ Listo" : state === "busy" ? "✳" : "";
  tab.claudeEl.title = state === "done" ? "Claude terminó" : state === "busy" ? "Claude está trabajando" : "";
  // Si la pestaña está en un sector plegado, el sector también lo muestra.
  if (tab.sectorId && (wasDone || state === "done")) renderTabList();
}

function claudeFinished(tab: Tab, task: string) {
  // Si la estás mirando, no hace falta avisar.
  if (tab === active && document.hasFocus()) {
    setClaude(tab, null);
    return;
  }
  setClaude(tab, "done");
  if (!document.hasFocus()) {
    notify("✳ Claude terminó", task && task !== "Claude Code" ? `${tab.name} · ${task}` : tab.name, () => {
      window.focus();
      activate(tab);
    });
  }
}

// Volver a la ventana cuenta como haber visto la pestaña activa.
window.addEventListener("focus", () => {
  if (active?.claude === "done") setClaude(active, null);
});

function closeTab(tab: Tab) {
  const order = visualOrder();
  const idx = order.indexOf(tab);
  api.kill(tab.id);
  tab.term.dispose();
  tab.pane.remove();
  tab.tabEl.remove();
  tabs.splice(tabs.indexOf(tab), 1);
  renderTabList();
  if (tabs.length === 0) {
    active = null;
    createDefaultTab();
    return;
  }
  // La que queda al lado en la columna (no la que sigue en el orden de creación).
  order.splice(idx, 1);
  if (active === tab) activate(order[Math.min(idx, order.length - 1)]);
  scheduleSave();
}

/** /Users/fulano/x → ~/x */
function shortPath(path: string) {
  return path.replace(/^\/Users\/[^/]+/, "~");
}

function setName(tab: Tab, name: string) {
  tab.name = name;
  tab.labelEl.textContent = name;
  tab.tabEl.title = tab.cwd ? `${name}\n${shortPath(tab.cwd)}` : name;
  if (active === tab) document.title = name;
}

/** Pestaña nueva en la carpeta que se elija (rutas guardadas, recientes o el explorador). */
async function newTab() {
  const cwd = await pathPicker.pick();
  if (cwd) createTab({ cwd, name: baseName(cwd) });
  else active?.term.focus();
}

/** Pestaña para trabajar un ticket: se llama "#381 Asunto" y va al sector de tickets si lo hay. */
async function openTicketTerminal(t: Pick<Ticket, "numero" | "asunto">) {
  const existing = tabs.find((x) => new RegExp(`^#?${t.numero}\\b`).test(x.name));
  if (existing) return activate(existing);
  const cwd = await pathPicker.pick();
  if (!cwd) return active?.term.focus();
  const sector = sectors.find((x) => /ticket/i.test(x.name));
  createTab({ cwd, name: `#${t.numero} ${t.asunto}`.trim(), sectorId: sector?.id ?? null });
}

/** Sin preguntar: en la carpeta y el sector de la pestaña activa (o la ruta por defecto). */
function newTabHere() {
  if (!active?.cwd) return createDefaultTab();
  createTab({ cwd: active.cwd, name: baseName(active.cwd), sectorId: active.sectorId });
}

/** Sin preguntar: en la ruta por defecto (la primera guardada) o en el home. */
function createDefaultTab() {
  const cwd = pathPicker.defaultPath;
  createTab(cwd ? { cwd, name: baseName(cwd) } : {});
}

// ---------- agrandar la terminal hacia arriba ----------

const topEl = document.getElementById("top") as HTMLDivElement;
const terminalsEl = document.getElementById("terminals") as HTMLElement;
const splitter = document.getElementById("splitter") as HTMLDivElement;
const maxBtn = document.getElementById("toggle-max") as HTMLButtonElement;
const MIN_TERMINAL = 120;
/** Fracción del alto que ocupan las terminales; 1 = paneles de arriba ocultos. */
let terminalShare = 0.5;
/** El tamaño de antes de agrandar, para restaurarlo. */
let restoreShare = 0.5;
try {
  terminalShare = Number(localStorage.getItem("terminal-share")) || 0.5;
  restoreShare = Number(localStorage.getItem("terminal-restore")) || 0.5;
} catch {
  // sin almacenamiento local: mitad y mitad
}

function applyShare(share: number) {
  terminalShare = Math.min(1, Math.max(0.1, share));
  const max = terminalShare >= 0.98;
  topEl.hidden = max;
  // Por cien: si los factores suman menos de 1 (paneles ocultos o plegados, y la terminal sola
  // con 0,6) flex reparte solo esa fracción del alto y queda un hueco debajo de la terminal.
  topEl.style.flex = `${(1 - terminalShare) * 100} 1 0`;
  terminalsEl.style.flex = `${terminalShare * 100} 1 0`;
  maxBtn.textContent = max ? "⤓" : "⤒";
  maxBtn.title = max ? "Restaurar los paneles de arriba (⌘⇧Enter)" : "Agrandar la terminal hacia arriba (⌘⇧Enter)";
  try {
    localStorage.setItem("terminal-share", String(terminalShare));
    localStorage.setItem("terminal-restore", String(restoreShare));
  } catch {
    // no importa si no se puede recordar
  }
}

function toggleMax() {
  if (terminalShare >= 0.98) applyShare(restoreShare >= 0.98 ? 0.5 : restoreShare);
  else {
    restoreShare = terminalShare;
    applyShare(1);
  }
  active?.term.focus();
}

splitter.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  splitter.setPointerCapture(e.pointerId);
  splitter.classList.add("dragging");
  // Donde empieza la zona de paneles (debajo de la barra de título), aunque estén ocultos.
  const area = document.getElementById("titlebar")!.getBoundingClientRect().bottom;
  const onMove = (ev: PointerEvent) => {
    const total = window.innerHeight - area;
    const height = Math.max(MIN_TERMINAL, window.innerHeight - ev.clientY);
    // Arrastrar casi hasta arriba es agrandar del todo.
    applyShare(ev.clientY - area < 40 ? 1 : height / total);
  };
  const onUp = () => {
    splitter.classList.remove("dragging");
    splitter.removeEventListener("pointermove", onMove);
    splitter.removeEventListener("pointerup", onUp);
    if (terminalShare < 0.98) restoreShare = terminalShare;
    applyShare(terminalShare);
  };
  splitter.addEventListener("pointermove", onMove);
  splitter.addEventListener("pointerup", onUp);
});
splitter.addEventListener("dblclick", toggleMax);
maxBtn.addEventListener("click", toggleMax);
applyShare(terminalShare);

// ---------- ancho de la columna de pestañas ----------

const tabbarEl = document.getElementById("tabbar") as HTMLElement;
const tabbarResizer = document.getElementById("tabbar-resizer") as HTMLDivElement;
const TABBAR_DEFAULT = 230;
function applyTabbarWidth(width: number) {
  const w = Math.round(Math.min(480, Math.max(150, width)));
  tabbarEl.style.width = `${w}px`;
  try {
    localStorage.setItem("tabbar-width", String(w));
  } catch {
    // no importa si no se puede recordar
  }
}
try {
  applyTabbarWidth(Number(localStorage.getItem("tabbar-width")) || TABBAR_DEFAULT);
} catch {
  applyTabbarWidth(TABBAR_DEFAULT);
}
tabbarResizer.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  tabbarResizer.setPointerCapture(e.pointerId);
  tabbarResizer.classList.add("dragging");
  const left = tabbarEl.getBoundingClientRect().left;
  const onMove = (ev: PointerEvent) => applyTabbarWidth(ev.clientX - left);
  const onUp = () => {
    tabbarResizer.classList.remove("dragging");
    tabbarResizer.removeEventListener("pointermove", onMove);
    tabbarResizer.removeEventListener("pointerup", onUp);
  };
  tabbarResizer.addEventListener("pointermove", onMove);
  tabbarResizer.addEventListener("pointerup", onUp);
});
tabbarResizer.addEventListener("dblclick", () => applyTabbarWidth(TABBAR_DEFAULT));

// ---------- renombrar ----------

function startRename(tab: Tab) {
  if (tab.tabEl.querySelector("input")) return;
  const input = document.createElement("input");
  input.value = tab.name;
  tab.labelEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    input.replaceWith(tab.labelEl);
    if (commit && value) {
      setName(tab, value);
      scheduleSave();
    }
    tab.term.focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
    e.stopPropagation();
  });
  input.addEventListener("blur", () => finish(true));
}

// ---------- sectores (grupos de pestañas) ----------

const DEFAULT_SECTORS = ["Tickets", "En espera", "Leer luego"];

/** Las pestañas en el orden en que se ven: primero las sueltas, después cada sector. */
function visualOrder(): Tab[] {
  return [null, ...sectors.map((x) => x.id)].flatMap((id) => tabs.filter((t) => t.sectorId === id));
}

/** Rearma la columna con los nodos de siempre (moverlos no reinicia nada). */
function renderTabList() {
  const loose = document.createElement("div");
  loose.className = "tab-group loose";
  wireDropZone(loose, null);
  loose.append(...tabs.filter((t) => t.sectorId === null).map((t) => t.tabEl));

  const blocks = sectors.map((sector) => {
    const block = document.createElement("section");
    block.className = "sector";
    block.classList.toggle("collapsed", sector.collapsed);
    const members = tabs.filter((t) => t.sectorId === sector.id);
    block.classList.toggle("claude-done", members.some((t) => t.claude === "done"));
    const head = document.createElement("div");
    head.className = "sector-head";
    head.title = "Clic: plegar / desplegar · doble clic: renombrar · clic derecho: más opciones";
    const chevron = document.createElement("span");
    chevron.className = "sector-chevron";
    chevron.textContent = "›";
    const name = document.createElement("span");
    name.className = "sector-name";
    name.textContent = sector.name;
    const count = document.createElement("span");
    count.className = "sector-count";
    count.textContent = members.length ? String(members.length) : "";
    head.append(chevron, name, count);
    head.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      sector.collapsed = !sector.collapsed;
      renderTabList();
      scheduleSave();
    });
    name.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      renameSector(sector, name);
    });
    head.addEventListener("contextmenu", (e) => showContextMenu(e, sectorMenu(sector, name)));
    wireDropZone(head, sector.id);
    const list = document.createElement("div");
    list.className = "tab-group";
    wireDropZone(list, sector.id);
    if (!members.length) {
      const empty = document.createElement("div");
      empty.className = "sector-empty";
      empty.textContent = "Arrastrá pestañas acá";
      list.append(empty);
    }
    list.append(...members.map((t) => t.tabEl));
    block.append(head, list);
    return { block, name, sector };
  });

  const add = document.createElement("button");
  add.className = "sector-add";
  add.textContent = "+ Nuevo sector";
  add.title = "Un grupo para apartar pestañas: tickets, en espera, para leer luego…";
  add.addEventListener("click", () => newSector());
  tabsEl.replaceChildren(loose, ...blocks.map((b) => b.block), add);
  return blocks;
}

function moveToSector(tab: Tab, sectorId: string | null) {
  if (tab.sectorId === sectorId) return;
  tab.sectorId = sectorId;
  // Al final del sector nuevo.
  tabs.splice(tabs.indexOf(tab), 1);
  tabs.push(tab);
  renderTabList();
  scheduleSave();
}

/** Crea un sector y deja el nombre listo para escribir; si viene una pestaña, la mueve ahí. */
function newSector(tab?: Tab) {
  const sector: TabSector = { id: crypto.randomUUID(), name: "Sector nuevo", collapsed: false };
  sectors.push(sector);
  if (tab) tab.sectorId = sector.id;
  const block = renderTabList().find((b) => b.sector === sector);
  scheduleSave();
  if (block) renameSector(sector, block.name);
}

function renameSector(sector: TabSector, nameEl: HTMLElement) {
  const input = document.createElement("input");
  input.value = sector.name;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (commit && value) sector.name = value;
    renderTabList();
    scheduleSave();
    active?.term.focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
    e.stopPropagation();
  });
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("blur", () => finish(true));
}

function deleteSector(sector: TabSector) {
  const members = tabs.filter((t) => t.sectorId === sector.id);
  if (members.length && !confirm(`¿Borrar el sector «${sector.name}»? Sus ${members.length} pestañas quedan sueltas, no se cierran.`)) return;
  for (const t of members) t.sectorId = null;
  sectors = sectors.filter((x) => x !== sector);
  renderTabList();
  scheduleSave();
}

function moveSector(sector: TabSector, delta: number) {
  const i = sectors.indexOf(sector);
  const j = i + delta;
  if (j < 0 || j >= sectors.length) return;
  sectors.splice(i, 1);
  sectors.splice(j, 0, sector);
  renderTabList();
  scheduleSave();
}

function sectorMenu(sector: TabSector, nameEl: HTMLElement): MenuItem[] {
  const i = sectors.indexOf(sector);
  return [
    { label: "Renombrar", action: () => renameSector(sector, nameEl) },
    { label: sector.collapsed ? "Desplegar" : "Plegar", action: () => ((sector.collapsed = !sector.collapsed), renderTabList(), scheduleSave()) },
    { label: "Subir", action: () => moveSector(sector, -1), disabled: i === 0 },
    { label: "Bajar", action: () => moveSector(sector, 1), disabled: i === sectors.length - 1 },
    "-",
    { label: "Nuevo sector", action: () => newSector() },
    { label: "Borrar sector", action: () => deleteSector(sector), danger: true },
  ];
}

// ---------- etiquetas de estado ----------

const TAB_STATUS: Record<TabStatus, { label: string; menu: string }> = {
  working: { label: "En proceso", menu: "🔵 En proceso" },
  "deploy-testing": { label: "Deploy testing", menu: "🟡 Deployando a testing" },
  "deploy-prod": { label: "Deploy producción", menu: "🔴 Deployando a producción" },
};

function setStatus(tab: Tab, status: TabStatus | null, save = true) {
  tab.status = status;
  if (status) tab.tabEl.dataset.status = status;
  else delete tab.tabEl.dataset.status;
  tab.statusEl.textContent = status ? TAB_STATUS[status].label : "";
  tab.statusEl.title = status ? "Cambiar la etiqueta" : "";
  if (save) scheduleSave();
}

// ---------- notas de la pestaña ----------

/** El contador de notas de la pestaña; ámbar si alguna tiene tareas sin hacer. */
function renderTabNotes(tab: Tab) {
  const mine = tabNotes.get(tab.id) ?? [];
  const pending = mine.reduce((acc, n) => acc + n.pending, 0);
  tab.notesEl.hidden = !mine.length;
  tab.notesEl.classList.toggle("pending", pending > 0);
  tab.notesEl.innerHTML = mine.length ? `${ICON.note}${mine.length}` : "";
  tab.notesEl.title = mine.length
    ? [`${mine.length} ${mine.length === 1 ? "nota" : "notas"}${pending ? ` · ${pending} ${pending === 1 ? "tarea pendiente" : "tareas pendientes"}` : ""}`, ...mine.map((n) => `• ${n.title}`)].join("\n")
    : "";
}

/** Abrir algo en las notas desde una pestaña: un panel lateral a la vez. */
function inNotes(run: () => Promise<void>) {
  if (!notesPanel.isOpen) assistantPanel.close();
  void run();
}

/** Vistazo rápido: las notas de la pestaña, y cada una se abre con un clic. */
function notesItems(tab: Tab): MenuItem[] {
  const mine = tabNotes.get(tab.id) ?? [];
  const cut = (s: string) => (s.length > 48 ? `${s.slice(0, 47)}…` : s);
  return [
    { header: mine.length ? `Notas de «${cut(tab.name)}»` : "Notas" },
    ...mine.map((n): MenuItem => ({ label: `${cut(n.title)}${n.pending ? `  ·  ${n.pending} pend.` : ""}`, action: () => inNotes(() => notesPanel.openNote(n.id)) })),
    { label: "Nueva nota de esta pestaña", action: () => inNotes(() => notesPanel.newForTab(tab.id)) },
    ...(mine.length > 1 ? [{ label: "Ver todas en el panel", action: () => inNotes(() => notesPanel.showTab(tab.id)) }] : []),
  ];
}

function statusItems(tab: Tab): MenuItem[] {
  return [
    { header: "Etiqueta" },
    ...(Object.keys(TAB_STATUS) as TabStatus[]).map((s): MenuItem => ({ label: TAB_STATUS[s].menu, action: () => setStatus(tab, s), checked: tab.status === s })),
    { label: "Sin etiqueta", action: () => setStatus(tab, null), checked: tab.status === null },
  ];
}

function tabMenu(tab: Tab): MenuItem[] {
  return [
    { label: "Renombrar", action: () => startRename(tab) },
    "-",
    ...statusItems(tab),
    "-",
    ...notesItems(tab),
    "-",
    { header: "Mover a" },
    { label: "Sin sector", action: () => moveToSector(tab, null), checked: tab.sectorId === null },
    ...sectors.map((x): MenuItem => ({ label: x.name, action: () => moveToSector(tab, x.id), checked: tab.sectorId === x.id })),
    { label: "Sector nuevo…", action: () => newSector(tab) },
    "-",
    { label: "Cerrar", action: () => closeTab(tab), danger: true },
  ];
}

// ---------- reordenar arrastrando ----------

let dragging: Tab | null = null;
function wireDrag(tab: Tab) {
  const el = tab.tabEl;
  el.addEventListener("dragstart", (e) => {
    // WebKit no arranca el arrastre si no hay datos.
    e.dataTransfer?.setData("text/plain", tab.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    dragging = tab;
    tabsEl.classList.add("dragging");
  });
  el.addEventListener("dragend", () => {
    dragging = null;
    tabsEl.classList.remove("dragging");
  });
  el.addEventListener("dragover", (e) => {
    if (!dragging || dragging === tab) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.add("drag-over");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drag-over"));
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove("drag-over");
    if (!dragging || dragging === tab) return;
    // Queda arriba de la pestaña donde se soltó, en su mismo sector.
    dragging.sectorId = tab.sectorId;
    tabs.splice(tabs.indexOf(dragging), 1);
    tabs.splice(tabs.indexOf(tab), 0, dragging);
    renderTabList();
    scheduleSave();
  });
}

/** Soltar en un sector (encabezado o hueco) o en la zona de sueltas manda la pestaña al final. */
function wireDropZone(el: HTMLElement, sectorId: string | null) {
  el.addEventListener("dragover", (e) => {
    if (!dragging) return;
    e.preventDefault();
    el.classList.add("drop-target");
  });
  el.addEventListener("dragleave", (e) => {
    if (!el.contains(e.relatedTarget as Node)) el.classList.remove("drop-target");
  });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    el.classList.remove("drop-target");
    if (!dragging) return;
    const tab = dragging;
    tab.sectorId = sectorId;
    tabs.splice(tabs.indexOf(tab), 1);
    tabs.push(tab);
    renderTabList();
    scheduleSave();
  });
}

// ---------- eventos globales ----------

api.onData((id, data) => tabs.find((t) => t.id === id)?.term.write(data));

api.onExit((id, code) => {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  tab.alive = false;
  tab.tabEl.classList.add("ended");
  tab.term.write(`\r\n\x1b[2m[proceso terminado (código ${code}) — Enter para reabrir, ${CLOSE_KEY} para cerrar]\x1b[0m\r\n`);
});

api.onMenu((cmd: MenuCommand) => {
  const order = visualOrder();
  const idx = active ? order.indexOf(active) : -1;
  // Con el foco en el chat, ⌘T abre una conversación nueva y no una terminal.
  if (cmd === "new-tab" && assistantPanel.hasFocus) assistantPanel.newConversation();
  else if (cmd === "new-tab") void newTab();
  else if (cmd === "new-tab-here") newTabHere();
  else if (cmd === "open-markdown") void pickMarkdown();
  // Con un Markdown a la vista, ⌘W cierra el visor y no la pestaña de atrás.
  else if (cmd === "close-tab" && mdView.isOpen) mdView.close();
  // Con las notas abiertas, ⌘W las cierra en vez de cerrar la pestaña de la terminal.
  else if (cmd === "close-tab" && notesPanel.isOpen) notesPanel.close();
  else if (cmd === "close-tab" && assistantPanel.isOpen) assistantPanel.close();
  else if (cmd === "toggle-notes") toggleNotes();
  else if (cmd === "toggle-assistant") assistantPanel.toggle();
  else if (cmd === "toggle-mute") void toggleMute();
  else if (cmd === "toggle-terminal-max") toggleMax();
  else if (cmd.startsWith("toggle-panel:")) void togglePanel(cmd.slice("toggle-panel:".length) as PanelKey);
  else if (cmd === "close-tab" && active) closeTab(active);
  else if (cmd === "rename-tab" && active) startRename(active);
  else if (cmd === "next-tab" && order.length) activate(order[(idx + 1) % order.length]);
  else if (cmd === "pomodoro-toggle") pomodoro.toggle();
  else if (cmd === "pomodoro-reset") pomodoro.reset();
  else if (cmd === "open-settings") void settingsPanel.open();
  else if (cmd === "export-config") void exportConfig();
  else if (cmd === "import-config") void importConfig();
  else if (cmd === "font-bigger") void changeFontSize(1);
  else if (cmd === "font-smaller") void changeFontSize(-1);
  else if (cmd === "font-reset") void changeFontSize(null);
  else if (cmd === "prev-tab" && order.length) activate(order[(idx - 1 + order.length) % order.length]);
  else if (cmd.startsWith("goto-tab:")) {
    const n = Number(cmd.split(":")[1]);
    // ⌘9 va a la última, como en el navegador.
    const target = n === 8 ? order[order.length - 1] : order[n];
    if (target) activate(target);
  }
});

newTabBtn.addEventListener("click", () => void newTab());
tabsEl.addEventListener("dblclick", (e) => {
  const el = e.target as HTMLElement;
  if (el === tabsEl || el.classList.contains("loose")) void newTab(); // doble clic en el hueco de la lista abre una pestaña
});

new ResizeObserver(() => active?.fit.fit()).observe(panesEl);

// ---------- exportar / importar la configuración ----------

/** Todo lo que la ventana guarda en localStorage (anchos de paneles, solapa de tickets…). */
function uiPrefs(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      out[key] = localStorage.getItem(key) ?? "";
    }
  } catch {
    // sin localStorage no hay preferencias de ventana que llevar
  }
  return out;
}

async function exportConfig(): Promise<boolean> {
  // Que el archivo lleve las pestañas tal como están ahora.
  clearTimeout(saveTimer);
  await api.saveSession({ tabs: tabs.map(({ id, name, cwd, sectorId, status }) => ({ id, name, cwd, sectorId, status })), activeId: active?.id ?? null, sectors });
  return (await api.exportConfig(uiPrefs())) !== null;
}

/** Aplica lo importado sin reiniciar: ajustes, preferencias y las pestañas que falten. */
async function importConfig(): Promise<boolean> {
  const result = await api.importConfig();
  if (!result) return false;
  applySettings(result.settings);
  try {
    for (const [key, value] of Object.entries(result.ui)) localStorage.setItem(key, String(value));
  } catch {
    // las preferencias de ventana son lo de menos
  }
  const s = result.session;
  if (s) {
    for (const sector of s.sectors ?? []) if (!sectors.some((x) => x.id === sector.id)) sectors.push(sector);
    // Las pestañas nuevas arrancan sin robarle el foco a la actual.
    for (const t of s.tabs) if (!tabs.some((x) => x.id === t.id)) createTab(t, false);
    if (active) activate(active);
    renderTabList();
    scheduleSave();
  }
  return true;
}

// ---------- arranque: restaurar la sesión anterior ----------

async function boot() {
  const session = await api.loadSession().catch(() => null);
  // La ruta por defecto sale de la configuración: esperarla antes de la primera pestaña.
  if (!settings) applySettings(await api.getSettings());
  sectors = session?.sectors ?? DEFAULT_SECTORS.map((name) => ({ id: crypto.randomUUID(), name, collapsed: false }));
  renderTabList();
  if (!session?.tabs.length) {
    createDefaultTab();
    return;
  }
  for (const t of session.tabs) createTab(t, false);
  const target = tabs.find((t) => t.id === session.activeId) ?? tabs[0];
  activate(target);
}

boot();
