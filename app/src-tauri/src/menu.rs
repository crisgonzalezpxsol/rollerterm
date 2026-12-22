// Menú nativo de macOS, el mismo de la versión Electron (buildMenu en main.ts). Sin él no
// andan Cmd+C / Cmd+V en los campos de texto. Cada opción propia le manda a la ventana
// el comando como evento "menu". En Linux no hay barra de menú: los atajos los escucha
// la ventana (tauri-api.ts).

use serde_json::Value;
use tauri::menu::{AboutMetadata, CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager};

/// Paneles de arriba que se pueden ocultar desde el menú Ventana: (clave en settings.panels, texto).
const PANELS: [(&str, &str); 3] = [("agenda", "Agenda"), ("tickets", "Tickets"), ("mail", "Correo")];

/// Las casillas de los paneles, para tenerlas al día con la configuración.
struct PanelChecks(Vec<(&'static str, CheckMenuItem<tauri::Wry>)>);

/// La ventana avisa qué paneles se ven (al arrancar, al cambiarlos, al importar la configuración).
#[tauri::command]
pub fn menu_panels(app: AppHandle, panels: Value) {
    let Some(checks) = app.try_state::<PanelChecks>() else { return }; // sin menú nativo (Linux)
    for (key, check) in &checks.0 {
        let _ = check.set_checked(panels.get(*key).and_then(Value::as_bool).unwrap_or(true));
    }
}

/// Prefijo de las opciones propias, para no confundirlas con las del sistema.
const PREFIX: &str = "rt:";

fn item(app: &AppHandle, cmd: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<tauri::Wry>> {
    MenuItem::with_id(app, format!("{PREFIX}{cmd}"), label, true, accel)
}

fn submenu(app: &AppHandle, label: &str, items: &[(&str, &str, Option<&str>)]) -> tauri::Result<Submenu<tauri::Wry>> {
    let mut b = SubmenuBuilder::new(app, label);
    for (cmd, text, accel) in items {
        b = if cmd.is_empty() { b.separator() } else { b.item(&item(app, cmd, text, *accel)?) };
    }
    b.build()
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let about = AboutMetadata {
        name: Some("rollerterm".into()),
        version: Some(app.package_info().version.to_string()),
        copyright: Some("© 2026 Cristian Nazareno".into()),
        credits: Some("Desarrollado por Cristian Nazareno\nwww.cristianngonzalez.com".into()),
        authors: Some(vec!["Cristian Nazareno".into()]),
        website: Some("https://www.cristianngonzalez.com".into()),
        website_label: Some("www.cristianngonzalez.com".into()),
        ..Default::default()
    };
    let app_menu = SubmenuBuilder::new(app, "rollerterm")
        .item(&PredefinedMenuItem::about(app, Some("Acerca de rollerterm"), Some(about))?)
        .separator()
        .item(&item(app, "open-settings", "Configuración…", Some("CmdOrCtrl+,"))?)
        .item(&item(app, "export-config", "Exportar configuración…", None)?)
        .item(&item(app, "import-config", "Importar configuración…", None)?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        // Salir propio (no el del sistema) para guardar las carpetas de las pestañas antes.
        .item(&MenuItem::with_id(app, "quit", "Salir de rollerterm", true, Some("CmdOrCtrl+Q"))?)
        .build()?;

    let mut tabs: Vec<(String, String, Option<String>)> = vec![
        ("new-tab".into(), "Nueva pestaña…".into(), Some("CmdOrCtrl+T".into())),
        ("new-tab-here".into(), "Nueva terminal".into(), Some("CmdOrCtrl+N".into())),
        ("rename-tab".into(), "Renombrar pestaña".into(), Some("CmdOrCtrl+Shift+R".into())),
        ("close-tab".into(), "Cerrar pestaña".into(), Some("CmdOrCtrl+W".into())),
        (String::new(), String::new(), None),
        ("next-tab".into(), "Pestaña siguiente".into(), Some("CmdOrCtrl+Shift+]".into())),
        ("prev-tab".into(), "Pestaña anterior".into(), Some("CmdOrCtrl+Shift+[".into())),
        (String::new(), String::new(), None),
        ("toggle-terminal-max".into(), "Agrandar / restaurar la terminal".into(), Some("CmdOrCtrl+Shift+Enter".into())),
        (String::new(), String::new(), None),
    ];
    for i in 1..=9 {
        tabs.push((format!("goto-tab:{}", i - 1), format!("Ir a la pestaña {i}"), Some(format!("CmdOrCtrl+{i}"))));
    }
    let tabs: Vec<(&str, &str, Option<&str>)> = tabs.iter().map(|(c, t, a)| (c.as_str(), t.as_str(), a.as_deref())).collect();

    let edit = SubmenuBuilder::new(app, "Edición")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "Ver")
        .item(&item(app, "font-bigger", "Agrandar el texto", Some("CmdOrCtrl+="))?)
        .item(&item(app, "font-smaller", "Achicar el texto", Some("CmdOrCtrl+-"))?)
        .item(&item(app, "font-reset", "Tamaño de texto normal", Some("CmdOrCtrl+0"))?)
        .separator()
        .fullscreen()
        .build()?;
    let panels = app.state::<crate::store::Store>().settings()["panels"].clone();
    let mut checks = Vec::new();
    for (key, label) in PANELS {
        let on = panels.get(key).and_then(Value::as_bool).unwrap_or(true);
        checks.push((key, CheckMenuItem::with_id(app, format!("{PREFIX}toggle-panel:{key}"), label, true, on, None::<&str>)?));
    }
    let mut window = SubmenuBuilder::new(app, "Ventana").minimize().maximize().separator();
    for (_, check) in &checks {
        window = window.item(check);
    }
    let window = window.separator().close_window().build()?;
    app.manage(PanelChecks(checks));

    let menu = Menu::with_items(
        app,
        &[
            &app_menu,
            &submenu(app, "Archivo", &[("open-markdown", "Abrir Markdown…", Some("CmdOrCtrl+O"))])?,
            &submenu(app, "Pestañas", &tabs)?,
            &submenu(
                app,
                "Pomodoro",
                &[("pomodoro-toggle", "Iniciar / pausar", Some("CmdOrCtrl+Shift+P")), ("pomodoro-reset", "Reiniciar", None)],
            )?,
            &submenu(app, "Notas", &[("toggle-notes", "Mostrar / ocultar notas", Some("CmdOrCtrl+Shift+N"))])?,
            &submenu(app, "Asistente", &[("toggle-assistant", "Mostrar / ocultar el chat", Some("CmdOrCtrl+Shift+K"))])?,
            &submenu(app, "Sonido", &[("toggle-mute", "Silenciar / activar sonidos y avisos", Some("CmdOrCtrl+Shift+M"))])?,
            &edit,
            &view,
            &window,
        ],
    )?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if id == "quit" {
            crate::quit_saving(app.app_handle());
        } else if let Some(cmd) = id.strip_prefix(PREFIX) {
            let _ = app.emit("menu", cmd);
        }
    });
    Ok(())
}
