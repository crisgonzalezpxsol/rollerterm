// rollerterm sobre Tauri: la interfaz es la misma de src/renderer/ y este proceso
// reemplaza a src/main/ de Electron, módulo por módulo.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assistant;
mod bridge;
mod browsers;
mod calendar;
mod claude_runner;
mod config_io;
mod mail;
mod mcp_client;
mod mcp_server;
mod menu;
mod notify;
mod pty;
mod railway;
mod reminders;
mod rt_tools;
mod shell_env;
mod store;
mod sysmon;
mod tickets;
mod usage;
mod util;

use assistant::Assistant;
use calendar::{CalendarState, CalendarSync};
use reminders::{Reminder, Reminders};
use claude_runner::ClaudeRunner;
use mail::{MailState, MailSync};
use pty::Ptys;
use railway::{ProdState, RailwayMonitor};
use tickets::{TicketsMonitor, TicketsState};
use usage::{ClaudeUsage, UsageState};
use serde_json::{Map, Value};
use std::sync::Arc;
use store::Store;
use bridge::Bridge;
use tauri::{Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use util::Activity;

/// Selector nativo de carpetas; None si se cancela. Es async para no trabar la ventana.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, default_path: Option<String>) -> Option<String> {
    let mut dialog = app.dialog().file().set_title("Abrir terminal en…");
    if let Some(p) = default_path.filter(|p| !p.is_empty()) {
        dialog = dialog.set_directory(p);
    }
    dialog.blocking_pick_folder()?.into_path().ok().map(|p| p.to_string_lossy().into_owned())
}

/// Extensiones que el visor acepta: lo que llega puede ser una ruta impresa en la terminal.
const MARKDOWN_EXT: [&str; 3] = ["md", "markdown", "mdx"];
const MARKDOWN_MAX_BYTES: u64 = 2 * 1024 * 1024;

/// Lee un Markdown para verlo en la ventana. Sin `path` pregunta cuál (None si se cancela);
/// una ruta relativa se resuelve contra `cwd` (o el home) y «~/» contra el home.
#[tauri::command]
async fn markdown_open(app: tauri::AppHandle, path: Option<String>, cwd: Option<String>) -> Result<Option<Value>, String> {
    use std::path::PathBuf;
    let home = PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()));
    let cwd = cwd.filter(|c| !c.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.clone());
    let file = match path.filter(|p| !p.is_empty()) {
        Some(p) => {
            let p = match p.strip_prefix("~/") {
                Some(rest) => home.join(rest),
                None => PathBuf::from(&p),
            };
            if p.is_absolute() { p } else { cwd.join(p) }
        }
        None => {
            let dialog = app.dialog().file().set_title("Abrir Markdown").add_filter("Markdown", &MARKDOWN_EXT).set_directory(&cwd);
            match dialog.blocking_pick_file().and_then(|p| p.into_path().ok()) {
                Some(p) => p,
                None => return Ok(None),
            }
        }
    };
    let file = file.canonicalize().map_err(|_| format!("No existe el archivo {}", file.display()))?;
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !MARKDOWN_EXT.contains(&ext.as_str()) {
        return Err(format!("{} no es un archivo Markdown", file.display()));
    }
    let meta = std::fs::metadata(&file).map_err(|e| format!("No se pudo leer {}: {e}", file.display()))?;
    if !meta.is_file() {
        return Err(format!("{} no es un archivo", file.display()));
    }
    if meta.len() > MARKDOWN_MAX_BYTES {
        return Err(format!("{} pesa más de 2 MB: es demasiado grande para el visor", file.display()));
    }
    let text = std::fs::read_to_string(&file).map_err(|e| format!("No se pudo leer {}: {e}", file.display()))?;
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some(serde_json::json!({ "path": file.to_string_lossy(), "name": name, "text": text })))
}

/// Abre un link http(s) (los de la terminal, Unirme, correos…) con el navegador configurado o,
/// si viene `browser`, con ese (cuando se elige en el momento).
#[tauri::command]
async fn open_url(app: tauri::AppHandle, url: String, browser: Option<Value>) {
    let choice = browser.unwrap_or_else(|| app.state::<Store>().settings()["browser"].clone());
    browsers::open(&url, &choice);
}

/// Errores de la ventana a la consola (en WebKitGTK no hay devtools en release).
#[tauri::command]
fn js_log(message: String) {
    eprintln!("[ventana] {message}");
}

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

/// Salir desde el menú de macOS (Cmd+Q): guarda las carpetas de las pestañas, como al cerrar la ventana.
pub(crate) fn quit_saving(app: &tauri::AppHandle) {
    save_with_current_cwds(app);
    app.state::<Ptys>().kill_all();
    app.exit(0);
}

// ---------- agenda y correo ----------

#[tauri::command]
fn calendar_get(cal: State<'_, Arc<CalendarSync>>) -> CalendarState {
    cal.current()
}

#[tauri::command]
fn calendar_refresh(cal: State<'_, Arc<CalendarSync>>) {
    cal.spawn_sync();
}

#[tauri::command]
fn mail_get(mail: State<'_, Arc<MailSync>>) -> MailState {
    mail.current()
}

#[tauri::command]
fn mail_refresh(mail: State<'_, Arc<MailSync>>) {
    mail.spawn_sync();
}

#[tauri::command]
fn mail_summarize(mail: State<'_, Arc<MailSync>>) {
    mail.spawn_summarize();
}

#[tauri::command]
fn mail_lists(mail: State<'_, Arc<MailSync>>, vip: Vec<String>, blocked: Vec<String>) {
    mail.set_lists(vip, blocked);
}

// ---------- configuración ----------

#[tauri::command]
fn settings_set(app: tauri::AppHandle, patch: Map<String, Value>) -> Result<Value, String> {
    let railway = patch.contains_key("railway");
    let tickets = patch.contains_key("tickets");
    let before = app.state::<Store>().settings()["panels"].clone();
    let next = app.state::<Store>().update_settings(patch)?;
    // Un panel que vuelve a verse sincroniza enseguida: mientras estuvo oculto no se actualizó.
    let shown = |key: &str| before[key] == false && next["panels"][key] != false;
    if shown("agenda") {
        app.state::<Arc<CalendarSync>>().spawn_sync();
    }
    if shown("mail") {
        app.state::<Arc<MailSync>>().spawn_sync();
    }
    // Cambiar qué se vigila se refleja en el indicador sin esperar al próximo ciclo.
    if railway {
        app.state::<Arc<RailwayMonitor>>().spawn_check();
    }
    if tickets || shown("tickets") {
        app.state::<Arc<TicketsMonitor>>().spawn_check();
    }
    Ok(next)
}

/// Navegadores instalados para abrir los links (vacío en Linux: ahí va siempre el predeterminado).
#[tauri::command]
async fn list_browsers() -> Vec<Value> {
    browsers::list()
}

// ---------- tickets, Railway y uso de Claude ----------

#[tauri::command]
fn tickets_get(t: State<'_, Arc<TicketsMonitor>>) -> TicketsState {
    t.current()
}

#[tauri::command]
fn tickets_refresh(t: State<'_, Arc<TicketsMonitor>>) {
    t.spawn_check();
}

/// El hilo completo de un ticket; con `action`, la aplica antes (comentar, estado, dueño).
#[tauri::command]
async fn tickets_view(t: State<'_, Arc<TicketsMonitor>>, numero: u64, action: Option<Value>) -> Result<Value, String> {
    t.inner().clone().view(numero, action).await
}

/// Servidores MCP por stdio configurados en Claude Code (para elegir el de tickets).
#[tauri::command]
fn tickets_servers() -> Vec<String> {
    mcp_client::list_servers().into_iter().map(|s| s.name).collect()
}

#[tauri::command]
fn prod_get(p: State<'_, Arc<RailwayMonitor>>) -> ProdState {
    p.current()
}

#[tauri::command]
fn prod_refresh(p: State<'_, Arc<RailwayMonitor>>) {
    p.spawn_check();
}

#[tauri::command]
async fn prod_projects(p: State<'_, Arc<RailwayMonitor>>) -> Result<Vec<Value>, String> {
    Ok(p.list_projects().await.unwrap_or_default())
}

#[tauri::command]
fn usage_get(u: State<'_, Arc<ClaudeUsage>>) -> UsageState {
    u.current()
}

#[tauri::command]
fn usage_refresh(u: State<'_, Arc<ClaudeUsage>>) {
    u.spawn_check();
}

// ---------- recordatorios ----------

#[tauri::command]
fn reminders_list(r: State<'_, Arc<Reminders>>) -> Vec<Reminder> {
    r.all()
}

#[tauri::command]
fn reminders_add(r: State<'_, Arc<Reminders>>, when: String, text: String, note_id: Option<String>) -> Result<Reminder, String> {
    r.add(&when, &text, note_id)
}

#[tauri::command]
fn reminders_remove(r: State<'_, Arc<Reminders>>, id: String) -> bool {
    r.remove(&id)
}

// ---------- asistente ----------

#[tauri::command]
fn chat_list(a: State<'_, Arc<Assistant>>) -> Vec<Value> {
    a.list()
}

#[tauri::command]
fn chat_new(a: State<'_, Arc<Assistant>>) -> Value {
    a.create()
}

#[tauri::command]
fn chat_rename(a: State<'_, Arc<Assistant>>, conv_id: String, title: String) {
    a.rename(&conv_id, &title);
}

#[tauri::command]
fn chat_delete(a: State<'_, Arc<Assistant>>, conv_id: String) -> Result<(), String> {
    a.remove(&conv_id)
}

#[tauri::command]
fn chat_history(a: State<'_, Arc<Assistant>>, conv_id: String) -> Vec<Value> {
    a.history(&conv_id)
}

/// Igual que en Electron, la promesa se resuelve cuando termina la respuesta.
#[tauri::command]
async fn chat_send(a: State<'_, Arc<Assistant>>, conv_id: String, text: String) -> Result<(), String> {
    a.inner().clone().send(conv_id, text).await
}

#[tauri::command]
fn chat_stop(a: State<'_, Arc<Assistant>>, conv_id: String) {
    a.stop(&conv_id);
}

#[tauri::command]
fn chat_approve(a: State<'_, Arc<Assistant>>, id: String, approved: bool) {
    a.approve(&id, approved);
}

/// Al cerrar, guarda en qué directorio quedó cada shell para reabrirla ahí.
fn save_with_current_cwds(app: &tauri::AppHandle) {
    let store = app.state::<Store>();
    let ptys = app.state::<Ptys>();
    let Some(mut session) = store.last_session.lock().unwrap().clone() else { return };
    if let Some(tabs) = session.get_mut("tabs").and_then(Value::as_array_mut) {
        for tab in tabs {
            let id = tab.get("id").and_then(Value::as_str).map(str::to_owned);
            if let Some(cwd) = id.and_then(|id| ptys.cwd(&id)) {
                tab["cwd"] = Value::String(cwd);
            }
        }
    }
    if let Err(e) = store.write("session.json", &session) {
        eprintln!("[save_with_current_cwds] {e}");
    }
}

fn main() {
    // Claude Code lanza este mismo binario como servidor MCP del asistente.
    if std::env::args().any(|a| a == "--mcp") {
        mcp_server::run();
        return;
    }
    let store = Store::open();
    let dir = store.dir.clone();
    let activity = Arc::new(Activity::new());
    let claude = Arc::new(ClaudeRunner::new(dir.clone()));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Ptys::default())
        .manage(sysmon::SysMon::default())
        .manage(store)
        .manage(activity.clone())
        .setup(move |app| {
            let handle = app.handle().clone();
            if cfg!(target_os = "macos") {
                menu::install(&handle)?;
            }
            let calendar = CalendarSync::new(claude.clone(), handle.clone());
            let mail = MailSync::new(&dir, claude.clone(), activity.clone(), handle.clone());
            calendar.start();
            mail.start();

            let bridge = Bridge::start();
            let h = handle.clone();
            let assistant = Assistant::new(
                dir.join("asistente"),
                claude.clone(),
                bridge.clone(),
                handle.clone(),
                move || h.state::<Store>().settings()["assistant"]["model"].as_str().unwrap_or("sonnet").to_string(),
                {
                    let h = handle.clone();
                    move || tickets::resolve_server(&h.state::<Store>().settings()["tickets"]).map(|s| s.name)
                },
            );
            assistant.start()?;
            let (h, a) = (handle.clone(), assistant.clone());
            let h2 = handle.clone();
            let reminders = Reminders::new(
                &dir,
                move |r| {
                    let _ = h.emit("reminder:fire", &r);
                    a.add_event(&format!("⏰ Recordatorio: {}", r.text));
                },
                move || {
                    let _ = h2.emit("reminders:changed", ());
                },
            );
            reminders.start();
            let h = handle.clone();
            let tickets = TicketsMonitor::new(move || h.state::<Store>().settings()["tickets"].clone(), handle.clone());
            let h = handle.clone();
            let prod = RailwayMonitor::new(move || h.state::<Store>().settings()["railway"].clone(), handle.clone());
            let usage = ClaudeUsage::new(handle.clone());
            tickets.start();
            prod.start();
            usage.start();
            rt_tools::register(
                &bridge,
                handle.clone(),
                reminders.clone(),
                calendar.clone(),
                mail.clone(),
                tickets.clone(),
                prod.clone(),
            );

            app.manage(tickets);
            app.manage(prod);
            app.manage(usage);

            app.manage(calendar);
            app.manage(mail);
            app.manage(assistant);
            app.manage(reminders);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty::pty_create,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::pty_cwd,
            store::session_load,
            store::session_save,
            store::settings_get,
            settings_set,
            menu::menu_panels,
            list_browsers,
            tickets_get,
            tickets_refresh,
            tickets_view,
            tickets_servers,
            prod_get,
            prod_refresh,
            prod_projects,
            usage_get,
            usage_refresh,
            config_io::config_export,
            config_io::config_import,
            store::notes_list,
            store::notes_save,
            store::notes_delete,
            calendar_get,
            calendar_refresh,
            mail_get,
            mail_refresh,
            mail_summarize,
            mail_lists,
            notify::notify,
            reminders_list,
            reminders_add,
            reminders_remove,
            chat_list,
            chat_new,
            chat_rename,
            chat_delete,
            chat_history,
            chat_send,
            chat_stop,
            chat_approve,
            sysmon::sys_stats,
            pick_folder,
            markdown_open,
            open_url,
            js_log,
            quit,
        ])
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(focused) => {
                let app = window.app_handle();
                app.state::<Arc<Activity>>().set_focused(*focused);
                if *focused {
                    if let Some(mail) = app.try_state::<Arc<MailSync>>() {
                        mail.sync_if_stale();
                    }
                }
            }
            WindowEvent::CloseRequested { .. } => {
                let app = window.app_handle();
                save_with_current_cwds(app);
                app.state::<Ptys>().kill_all();
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar rollerterm-tauri");
}
