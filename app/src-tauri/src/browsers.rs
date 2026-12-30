//! Navegadores instalados y apertura de links con uno en particular (y un perfil, en los
//! basados en Chromium). Solo en macOS: en Linux se usa siempre el predeterminado (xdg-open).

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Le pregunta a Launch Services qué apps abren links https: son los navegadores instalados.
const LIST_SCRIPT: &str = r#"ObjC.import("AppKit");
const urls = $.NSWorkspace.sharedWorkspace.URLsForApplicationsToOpenURL($.NSURL.URLWithString("https://example.com"));
const out = [];
for (let i = 0; i < urls.count; i++) out.push(urls.objectAtIndex(i).path.js);
out.join("\n");"#;

/// Carpeta de datos (dentro de ~/Library/Application Support) de los navegadores con perfiles.
const CHROMIUM_DATA: [(&str, &str); 6] = [
    ("Google Chrome", "Google/Chrome"),
    ("Google Chrome Beta", "Google/Chrome Beta"),
    ("Brave Browser", "BraveSoftware/Brave-Browser"),
    ("Microsoft Edge", "Microsoft Edge"),
    ("Vivaldi", "Vivaldi"),
    ("Chromium", "Chromium"),
];

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

/// Los perfiles del navegador, como los nombró el usuario ("Default" → «Trabajo»).
fn profiles(name: &str) -> Vec<Value> {
    let Some((_, dir)) = CHROMIUM_DATA.iter().find(|(n, _)| *n == name) else {
        return vec![];
    };
    let file = home().join("Library/Application Support").join(dir).join("Local State");
    let Some(state) = std::fs::read_to_string(file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else {
        return vec![];
    };
    let Some(cache) = state["profile"]["info_cache"].as_object() else {
        return vec![];
    };
    let mut out: Vec<(String, String)> = cache
        .iter()
        .map(|(dir, info)| (dir.clone(), info["name"].as_str().unwrap_or(dir).to_string()))
        .collect();
    out.sort_by_key(|(_, label)| label.to_lowercase());
    out.into_iter().map(|(dir, label)| json!({ "dir": dir, "label": label })).collect()
}

/// Navegadores instalados, con sus perfiles. Vacío en Linux o si no se pudo consultar.
pub fn list() -> Vec<Value> {
    if !cfg!(target_os = "macos") {
        return vec![];
    }
    let Ok(output) = Command::new("osascript").args(["-l", "JavaScript", "-e", LIST_SCRIPT]).output() else {
        return vec![];
    };
    let user_apps = home().join("Applications");
    let mut seen = Vec::new();
    let mut out = Vec::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let path = Path::new(line.trim());
        // Solo los instalados de verdad: quedan afuera los Chromium de Playwright y similares.
        let installed = path.starts_with("/Applications") || path.starts_with("/System") || path.starts_with(&user_apps);
        let Some(name) = path.file_stem().map(|n| n.to_string_lossy().into_owned()) else {
            continue;
        };
        if !installed || name == "rollerterm" || seen.contains(&name) {
            continue;
        }
        // Safari vive en un volumen del sistema; su ruta de siempre es más prolija y también anda.
        let app_path = if name == "Safari" { "/Applications/Safari.app".to_string() } else { path.to_string_lossy().into_owned() };
        out.push(json!({ "name": name, "appPath": app_path, "profiles": profiles(&name) }));
        seen.push(name);
    }
    out.sort_by_key(|b| b["name"].as_str().unwrap_or_default().to_lowercase());
    out
}

/// Abre un link http(s) con el navegador de `choice` ({ appPath, profile }); sin appPath, con el
/// predeterminado del sistema.
pub fn open(url: &str, choice: &Value) {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return;
    }
    let app = choice["appPath"].as_str().filter(|p| !p.is_empty());
    let (Some(app), true) = (app, cfg!(target_os = "macos")) else {
        return crate::util::open_external(url);
    };
    let mut cmd = Command::new("open");
    match choice["profile"].as_str().filter(|p| !p.is_empty()) {
        // Con -n los argumentos llegan aunque el navegador ya esté abierto: él mismo le pasa el
        // link a la ventana de ese perfil y no queda una segunda instancia.
        Some(profile) => cmd.args(["-na", app, "--args", &format!("--profile-directory={profile}"), url]),
        None => cmd.args(["-a", app, url]),
    };
    // Si ese navegador ya no está, que el link se abra igual.
    match cmd.status() {
        Ok(status) if status.success() => {}
        _ => crate::util::open_external(url),
    }
}
