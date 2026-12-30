// Todos los links de la app pasan por window.open(). Con «Preguntar con cuál abrir cada link»
// activado (Configuración → Navegador), en vez de abrirse solos muestran un menú con los
// navegadores instalados y sus perfiles.
import type { BrowserInfo, RollertermApi, Settings } from "../shared/types";
import { showContextMenu, type MenuItem } from "./context-menu";

export function mountLinks(api: RollertermApi, settings: () => Settings | null): void {
  let browsers: BrowserInfo[] = [];
  const refresh = () => void api.listBrowsers().then((list) => (browsers = list));
  refresh();

  // El menú sale donde se hizo clic. Si el link no vino de un clic reciente (una notificación),
  // sale arriba al centro.
  let last = { x: 0, y: 0, at: 0 };
  document.addEventListener("mousedown", (e) => (last = { x: e.clientX, y: e.clientY, at: Date.now() }), true);

  function choose(url: string, chosen: Settings["browser"]): void {
    const items: MenuItem[] = [{ header: `Abrir ${hostOf(url)} con` }];
    for (const b of browsers) {
      // Con un solo perfil no hay nada que elegir: alcanza con el navegador.
      const profiles = b.profiles.length > 1 ? b.profiles : [null];
      for (const p of profiles) {
        items.push({
          label: p ? `${b.name} · ${p.label}` : b.name,
          checked: chosen.appPath === b.appPath && (!p || chosen.profile === p.dir),
          action: () => api.openUrl(url, { appPath: b.appPath, profile: p?.dir ?? null }),
        });
      }
    }
    items.push("-", { label: "Copiar link", action: () => void navigator.clipboard.writeText(url) });
    const recent = Date.now() - last.at < 1500;
    const at = recent ? { clientX: last.x, clientY: last.y } : { clientX: window.innerWidth / 2 - 100, clientY: 80 };
    showContextMenu(new MouseEvent("click", at), items);
    refresh(); // para la próxima: pudo instalarse un navegador o crearse un perfil
  }

  window.open = ((target?: string | URL) => {
    if (!target) return null;
    const url = String(target);
    const browser = settings()?.browser;
    if (browser?.ask && browsers.length && /^https?:\/\//i.test(url)) choose(url, browser);
    else api.openUrl(url);
    return null;
  }) as typeof window.open;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "el link";
  }
}
