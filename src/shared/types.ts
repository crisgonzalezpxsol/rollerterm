/** Una pestaña tal como se guarda entre sesiones. */
export interface SavedTab {
  id: string;
  name: string;
  /** Directorio en el que estaba la shell al cerrar la app ("" = home). */
  cwd: string;
  /** Sector en el que está; null o ausente = suelta (arriba de los sectores). */
  sectorId?: string | null;
  /** Etiqueta de estado que se ve en la pestaña; null o ausente = sin etiqueta. */
  status?: TabStatus | null;
}

/** En qué anda el trabajo de una pestaña. */
export type TabStatus = "working" | "deploy-testing" | "deploy-prod";

/** Un grupo de pestañas de la columna lateral ("Tickets", "En espera", "Leer luego"). */
export interface TabSector {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface Session {
  tabs: SavedTab[];
  activeId: string | null;
  /** Ausente en sesiones viejas: se crean los sectores de ejemplo. */
  sectors?: TabSector[];
}

/** Comandos que el menú (proceso main) le manda a la ventana. */
export type MenuCommand =
  | "new-tab"
  | "new-tab-here"
  | "close-tab"
  | "rename-tab"
  | "next-tab"
  | "prev-tab"
  | "pomodoro-toggle"
  | "pomodoro-reset"
  | "open-settings"
  | "toggle-notes"
  | "open-markdown"
  | "toggle-mute"
  | "toggle-assistant"
  | "toggle-terminal-max"
  | "export-config"
  | "import-config"
  | "font-bigger"
  | "font-smaller"
  | "font-reset"
  | `toggle-panel:${PanelKey}`
  | `goto-tab:${number}`;

/** Paneles de arriba que se pueden ocultar (menú Ventana). */
export type PanelKey = "agenda" | "tickets" | "mail";

/** API que el preload expone a la ventana como `window.rollerterm`. */
export interface RollertermApi {
  createPty(id: string, cwd: string, cols: number, rows: number): Promise<void>;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  kill(id: string): void;
  getCwd(id: string): Promise<string | null>;
  /** Selector nativo de carpetas; null si se cancela. */
  pickFolder(defaultPath?: string): Promise<string | null>;
  /**
   * Lee un archivo Markdown para mostrarlo. Sin `path` pregunta cuál (null si se cancela);
   * una ruta relativa se resuelve contra `cwd`. Falla si no existe o no es un .md.
   */
  openMarkdown(path?: string, cwd?: string): Promise<MarkdownFile | null>;
  loadSession(): Promise<Session | null>;
  saveSession(session: Session): Promise<void>;
  onData(cb: (id: string, data: string) => void): void;
  onExit(cb: (id: string, exitCode: number) => void): void;
  onMenu(cb: (cmd: MenuCommand) => void): void;
  getCalendar(): Promise<CalendarState>;
  refreshCalendar(): void;
  onCalendar(cb: (state: CalendarState) => void): void;
  getMail(): Promise<MailState>;
  refreshMail(): void;
  summarizeMail(): void;
  setMailLists(vip: string[], blocked: string[]): void;
  onMail(cb: (state: MailState) => void): void;
  /** Hilos que llegaron desde la última sincronización (para notificar). */
  onNewMail(cb: (threads: MailThread[]) => void): void;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  listBrowsers(): Promise<BrowserInfo[]>;
  /** Abre una página de prueba con el navegador configurado. */
  testBrowser(): void;
  /** Abre un link http(s): con el navegador configurado o, si viene `browser`, con ese. */
  openUrl(url: string, browser?: Pick<BrowserChoice, "appPath" | "profile">): void;
  getProd(): Promise<ProdState>;
  refreshProd(): void;
  onProd(cb: (state: ProdState) => void): void;
  listRailwayProjects(): Promise<RailwayProject[]>;
  getUsage(): Promise<UsageState>;
  refreshUsage(): void;
  onUsage(cb: (state: UsageState) => void): void;
  getTickets(): Promise<TicketsState>;
  refreshTickets(): void;
  /** El hilo completo de un ticket. */
  viewTicket(numero: number): Promise<TicketView>;
  /** Comenta, cambia el estado o el dueño; devuelve el ticket ya actualizado. */
  ticketAction(numero: number, action: TicketAction): Promise<TicketView>;
  onTickets(cb: (state: TicketsState) => void): void;
  /** Servidores MCP por stdio configurados en Claude Code (para elegir el de tickets). */
  listMcpServers(): Promise<string[]>;
  listNotes(): Promise<Note[]>;
  saveNote(note: Note): Promise<void>;
  deleteNote(id: string): Promise<void>;
  /** Pendientes y los avisados en la última semana. */
  listReminders(): Promise<Reminder[]>;
  addReminder(when: string, text: string, noteId?: string): Promise<Reminder>;
  removeReminder(id: string): Promise<boolean>;
  onRemindersChanged(cb: () => void): void;
  /** Guarda todo en un archivo .json que elige el usuario; null si canceló. */
  exportConfig(ui: Record<string, string>): Promise<string | null>;
  /** Pide un archivo, confirma y aplica lo de main; null si canceló o no era válido. */
  importConfig(): Promise<ConfigImportResult | null>;
  /** Las conversaciones del asistente (la de la jornada primero). */
  chatList(): Promise<Conversation[]>;
  chatNew(): Promise<Conversation>;
  chatRename(convId: string, title: string): Promise<void>;
  chatDelete(convId: string): Promise<void>;
  chatHistory(convId: string): Promise<ChatMessage[]>;
  chatSend(convId: string, text: string): Promise<void>;
  chatStop(convId: string): void;
  chatApprove(id: string, approved: boolean): void;
  onChat(cb: (event: ChatStreamEvent) => void): void;
  /** Avisa que las notas cambiaron desde afuera del panel (por ejemplo, las creó el asistente). */
  onNotesChanged(cb: () => void): void;
  /** Un recordatorio que acaba de sonar. */
  onReminder(cb: (reminder: Reminder) => void): void;
}

/** Un evento de Google Calendar tal como lo devuelve Claude Code. */
export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO 8601 con offset. */
  start: string;
  end: string;
  /** Link de videollamada (Meet/Zoom/Teams) o null. */
  meetUrl: string | null;
  declined: boolean;
}

/** Estado de un conector de claude.ai (Google Calendar, Gmail) visto a través de Claude Code. */
export type ConnectorStatus =
  | "loading" //        primera sincronización en curso
  | "connected" //      el conector respondió
  | "disconnected" //   el conector existe pero pide autenticación o falló
  | "not-configured" // la cuenta de Claude no tiene el conector
  | "no-claude" //      no se encontró el CLI de Claude Code
  | "error"; //         cualquier otra falla (sin login, sin red, timeout…)

export interface CalendarState {
  status: ConnectorStatus;
  /** Últimos eventos conocidos: se conservan si una sincronización falla. */
  events: CalendarEvent[];
  lastSync: number | null;
  message: string | null;
  /** Detalle técnico del último fallo, para copiar. */
  detail: string | null;
  syncing: boolean;
}

/** Un hilo de la bandeja de entrada, con los datos de su mensaje más reciente. */
export interface MailThread {
  threadId: string;
  fromEmail: string;
  fromName: string;
  subject: string;
  snippet: string;
  /** ISO 8601. */
  date: string;
  /** Link para abrir el hilo en Gmail. */
  viewUrl: string;
  /** true si tiene algún mensaje sin leer. */
  unread: boolean;
}

export interface MailSummaryItem {
  threadId: string;
  from: string;
  subject: string;
  /** De qué se trata, en una o dos oraciones. */
  gist: string;
  /** true si piden algo o esperan una respuesta. */
  needsAction: boolean;
  viewUrl: string;
}

export interface MailSummary {
  createdAt: number;
  /** Desde cuándo se miraron los correos. */
  since: number;
  overview: string;
  items: MailSummaryItem[];
}

export interface MailState {
  status: ConnectorStatus;
  message: string | null;
  /** Detalle técnico del último fallo (de la sincronización o del resumen), para copiar. */
  detail: string | null;
  syncing: boolean;
  summarizing: boolean;
  lastSync: number | null;
  threads: MailThread[];
  /** Direcciones o dominios importantes: se destacan y se resumen. */
  vip: string[];
  /** Direcciones o dominios bloqueados: se excluyen de todo. */
  blocked: string[];
  summary: MailSummary | null;
  summaryError: string | null;
}

/** Con qué navegador se abren los links (Unirme, correos, links de la terminal). */
export interface BrowserChoice {
  /** Ruta del .app; null = el navegador predeterminado del sistema. */
  appPath: string | null;
  /** Carpeta del perfil en navegadores basados en Chromium ("Default", "Profile 1"); null = el último usado. */
  profile: string | null;
  /** Preguntar en cada link con cuál abrirlo, en vez de usar siempre el de arriba. */
  ask: boolean;
}

export interface PomodoroSound {
  /** Tictac de reloj mientras corre. */
  ticking: boolean;
  /** Timbre al cambiar de fase. */
  bell: boolean;
  /** 0 a 1. */
  volume: number;
}

export interface RailwaySettings {
  enabled: boolean;
  /** IDs de proyectos a vigilar; null = todos los que tengan entorno "production". */
  projects: string[] | null;
}

export interface Settings {
  browser: BrowserChoice;
  pomodoro: PomodoroSound;
  railway: RailwaySettings;
  tickets: TicketsSettings;
  /** Silencio: sin sonidos ni notificaciones (todo lo demás sigue igual). */
  muted: boolean;
  /** El asistente lee sus respuestas en voz alta. */
  speak: boolean;
  assistant: AssistantSettings;
  terminal: TerminalSettings;
  /** Qué paneles de arriba se ven. */
  panels: Record<PanelKey, boolean>;
  /** Colores de toda la app. */
  theme: ThemeKey;
}

/** "default" es el índigo de siempre. */
export type ThemeKey = "default" | "contrast" | "xmas" | "freestyle";

/** Carpetas para abrir pestañas nuevas. */
export interface TerminalSettings {
  /** Rutas guardadas; la primera es la de por defecto. */
  paths: string[];
  /** Últimas carpetas elegidas, la más nueva primero. */
  recent: string[];
  /** Tamaño del texto de la terminal, en px. */
  fontSize: number;
}

export interface BrowserInfo {
  name: string;
  appPath: string;
  /** Solo para navegadores con perfiles detectables (Chrome, Brave, Edge…). */
  profiles: { dir: string; label: string }[];
}

/** Salud de un servicio de producción en Railway. */
export type ServiceHealth =
  | "ok" //       corriendo (o durmiendo, en servicios serverless)
  | "deploying" // construyendo o desplegando
  | "degraded" //  el último deploy falló, pero sigue corriendo una versión anterior
  | "down"; //     crasheado, o sin ninguna versión corriendo

export interface ProdService {
  projectId: string;
  projectName: string;
  environmentId: string;
  serviceId: string;
  serviceName: string;
  health: ServiceHealth;
  /** Estado crudo de Railway del último deploy (SUCCESS, FAILED, CRASHED, BUILDING…). */
  status: string;
  /** Cuándo se creó el último deploy (ISO). */
  since: string | null;
  url: string;
  /** De dónde despliega (servicios conectados a GitHub); null en bases de datos e imágenes. */
  repo: string | null;
  branch: string | null;
  /** Commit completo del último deploy. */
  commit: string | null;
  /** Primera línea del mensaje del commit del último deploy. */
  commitMessage: string | null;
  /** Quién lanzó el último deploy (nombre en Railway, o el autor del commit en GitHub). */
  author: string | null;
  /** Railway lleva más de 3 h sin desplegar lo último (aunque el servicio siga andando). */
  stale: StaleDeploy | null;
}

/**
 * Lo que Railway no desplegó: un commit de la rama que no generó ningún deploy (ni siquiera
 * uno salteado por watch paths), o un deploy trabado en cola o construyendo.
 */
export interface StaleDeploy {
  kind: "missing" | "stuck";
  /** "PXSOL/pxsol-agencias". */
  repo: string | null;
  branch: string | null;
  /** Hash corto del commit sin desplegar (o del deploy trabado). */
  commit: string | null;
  /** Primera línea del mensaje del commit. */
  message: string | null;
  /** Desde cuándo está pendiente (ISO): el push del commit o el inicio del deploy trabado. */
  since: string;
}

export interface ProdState {
  /** "loading" | "ok": se pudo consultar; los demás explican por qué no. */
  status: "loading" | "ok" | "disabled" | "no-cli" | "logged-out" | "error";
  message: string | null;
  checking: boolean;
  lastCheck: number | null;
  services: ProdService[];
}

/** Tokens y costo estimado (USD a precio de API) de un período de Claude Code. */
export interface UsageTotals {
  cost: number;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  /** Respuestas del modelo. */
  messages: number;
}

/** Ventana de 5 h como las del plan de Claude. */
export interface UsageBlock {
  start: number;
  end: number;
  totals: UsageTotals;
}

export interface UsageRow {
  name: string;
  cost: number;
  tokens: number;
}

export interface UsageState {
  status: "loading" | "ok" | "error";
  lastCheck: number | null;
  today: UsageTotals;
  /** Últimos 7 días. */
  week: UsageTotals;
  /** La ventana de 5 h en curso; null si no hubo uso en las últimas 5 h. */
  block: UsageBlock | null;
  /** De hoy, de mayor a menor costo. */
  models: UsageRow[];
  projects: UsageRow[];
}

export interface RailwayProject {
  id: string;
  name: string;
  /** Cantidad de servicios del proyecto. */
  services: number;
}

export type TicketStatus = "OPEN" | "IN_PROGRESS" | "WAITING" | "CLOSED";
export type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

/** Un ticket de soporte de Pxsol Agencias, tal como lo lista su MCP. */
export interface Ticket {
  numero: number;
  numeroEnNexus: number | null;
  asunto: string;
  estado: TicketStatus;
  prioridad: TicketPriority;
  agencia: string | null;
  atiende: string | null;
  comentarios: number;
  /** ISO. */
  creadoEl: string;
  slaVencido: boolean;
  /** true si está asignado a quien usa la app. */
  mine: boolean;
}

export interface TicketsState {
  status: "loading" | "ok" | "disabled" | "not-configured" | "error";
  message: string | null;
  checking: boolean;
  lastCheck: number | null;
  /** Tickets sin cerrar. */
  tickets: Ticket[];
  /** Base de la web de Agencias, para abrir cada ticket ("https://testing.pxsolagencias.com"). */
  webUrl: string | null;
  /** "producción" o el subdominio ("testing"), para que se note contra qué entorno se mira. */
  environment: string | null;
}

/** El hilo completo de un ticket (`ver_ticket`). */
export interface TicketDetail {
  numero: number;
  numeroEnNexus: number | null;
  asunto: string;
  descripcion: string | null;
  estado: TicketStatus;
  prioridad: TicketPriority;
  categoria: string | null;
  tipo: string | null;
  agencia: string | null;
  abiertoPor: string | null;
  atiende: string | null;
  atiendeEmail: string | null;
  /** ISO. */
  creadoEl: string;
  venceEl: string | null;
  slaVencido: boolean;
  comentarios: { rol: string; autor: string; cuando: string; texto: string }[];
  /** La forma exacta depende del servidor: se muestra lo que traiga (nombre y link). */
  adjuntos: Record<string, unknown>[];
  diagnostico: { pantalla?: string; erroresDeConsola?: unknown[]; llamadasFallidas?: unknown[] } | null;
}

/** Lo que el panel de detalle necesita además del ticket: tu correo y la web. */
export interface TicketView {
  ticket: TicketDetail;
  me: string | null;
  webUrl: string | null;
}

export type TicketAction =
  | { type: "comment"; texto: string }
  | { type: "status"; estado: TicketStatus }
  | { type: "assign"; email: string | null };

export interface TicketsSettings {
  enabled: boolean;
  /** Nombre del servidor MCP en ~/.claude.json; null = el primero que parezca de tickets. */
  server: string | null;
}

/** Un archivo Markdown leído para el visor. */
export interface MarkdownFile {
  /** Ruta absoluta. */
  path: string;
  name: string;
  text: string;
}

/** Una nota del panel lateral. El título es su primera línea. */
export interface Note {
  id: string;
  text: string;
  /** De qué cliente es (agencia, hotel…): agrupa las notas en su historial. */
  client?: string;
  tags?: string[];
  /** Pestaña de terminal a la que está asociada (el id de SavedTab). */
  tabId?: string;
  /** Nombre de esa pestaña la última vez que se guardó, por si después se cierra. */
  tabName?: string;
  createdAt: number;
  updatedAt: number;
}

// ---------- asistente (chat con Claude Code) ----------

/** Un mensaje del historial del chat. */
export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "event";
  text: string;
  at: number;
  /** Herramientas que usó Claude para responder (solo en role "assistant"). */
  tools?: string[];
  /** Si la respuesta terminó con error (cortada, sin sesión, etc.). */
  error?: boolean;
}

/** Algo que Claude quiere hacer y que necesita el OK del usuario. */
export interface ApprovalRequest {
  id: string;
  tool: string;
  /** Descripción en castellano de lo que va a pasar. */
  summary: string;
  input: Record<string, unknown>;
}

/**
 * Una conversación del asistente. La «Jornada» (daily) retoma una sesión de Claude por día;
 * las demás son hilos aparte que siguen siempre la misma sesión. Pueden responder a la vez.
 */
export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  daily: boolean;
  /** Respondiendo ahora. */
  busy: boolean;
}

/** Eventos de una respuesta en curso, para pintarla mientras llega. Todos dicen de qué conversación son. */
export type ChatStreamEvent = { convId: string } & (
  | { type: "start"; messageId: string }
  | { type: "text"; messageId: string; delta: string }
  | { type: "tool"; messageId: string; label: string }
  | { type: "approval"; request: ApprovalRequest }
  | { type: "approval-done"; id: string; approved: boolean }
  | { type: "done"; message: ChatMessage }
  | { type: "event"; message: ChatMessage }
  /** Cambió la lista (nueva, renombrada, borrada, empezó o terminó de responder). */
  | { type: "conversations"; list: Conversation[] }
);

export interface Reminder {
  id: string;
  /** ISO. */
  when: string;
  text: string;
  done: boolean;
  /** Nota de la que salió (se ve en su sección de recordatorios y el aviso la abre). */
  noteId?: string;
}

export interface AssistantSettings {
  /** Alias de modelo de Claude Code: "sonnet", "opus", "haiku". */
  model: string;
  /** Nombre de la voz de macOS con la que lee; null = la mejor en español que haya. */
  voice: string | null;
  /** Velocidad de lectura (1 = normal). */
  rate: number;
}

// ---------- exportar / importar la configuración ----------

/** El archivo de configuración: todo lo que se puede configurar, en un solo JSON. */
export interface ConfigBundle {
  app: "rollerterm";
  version: 1;
  exportedAt: string;
  settings: Settings;
  /** Direcciones de correo importantes (★) y bloqueadas (ocultas). */
  mail: { vip: string[]; blocked: string[] };
  notes: Note[];
  /** Solo los que todavía no avisaron. */
  reminders: Reminder[];
  /** Pestañas (nombre, carpeta, etiqueta) y sectores. */
  session: Session | null;
  /** Preferencias de la ventana: anchos de paneles, solapa elegida… */
  ui: Record<string, string>;
}

/** Lo que el import le devuelve a la ventana para que lo aplique sin reiniciar. */
export interface ConfigImportResult {
  settings: Settings;
  session: Session | null;
  ui: Record<string, string>;
}
