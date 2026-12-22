// Visor de archivos Markdown (⌘O o un clic en una ruta .md de la terminal): el documento ya
// formateado, con tablas, tareas, citas y código. Los links a otros .md se abren acá mismo.
// Se arma con nodos del DOM a partir de los tokens de marked (nunca con innerHTML: el
// archivo puede traer HTML y scripts, y acá se muestran como texto).
import { marked, type Token, type Tokens } from "marked";
import type { MarkdownFile, RollertermApi } from "../shared/types";

export interface MarkdownViewer {
  /** Sin ruta, pregunta qué archivo abrir. Una ruta relativa se resuelve contra `cwd`. */
  open(path?: string, cwd?: string): Promise<void>;
  close(): void;
  readonly isOpen: boolean;
}

const MD_FILE = /\.(md|markdown|mdx)$/i;

/** «Mi título» → «mi-título», como los anclas de GitHub. */
const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};

export function mountMarkdownView(api: RollertermApi, hooks: { onClose: () => void }): MarkdownViewer {
  const dialog = el("dialog");
  dialog.id = "mdview";
  dialog.innerHTML = `
    <header>
      <button class="mv-back" title="Volver al documento anterior" hidden>‹</button>
      <h2 class="mv-name"></h2>
      <span class="mv-path"></span>
      <button class="mv-btn mv-reload" title="Volver a leer el archivo">↻ Recargar</button>
      <button class="mv-btn mv-copy" title="Copiar la ruta del archivo">Copiar ruta</button>
      <button class="mv-close" title="Cerrar (Esc)">×</button>
    </header>
    <div class="mv-scroll" tabindex="0"><article class="mv-doc"></article></div>`;
  document.body.append(dialog);

  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector(sel) as T;
  const nameEl = $<HTMLHeadingElement>(".mv-name");
  const pathEl = $<HTMLSpanElement>(".mv-path");
  const backBtn = $<HTMLButtonElement>(".mv-back");
  const copyBtn = $<HTMLButtonElement>(".mv-copy");
  const scrollEl = $<HTMLDivElement>(".mv-scroll");
  const docEl = $<HTMLElement>(".mv-doc");

  let current: MarkdownFile | null = null;
  /** Documentos desde los que se llegó a este siguiendo links. */
  let trail: string[] = [];

  const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

  // ---------- tokens de marked → DOM ----------

  function inline(tokens: Token[] | undefined, parent: HTMLElement) {
    for (const t of tokens ?? []) {
      if (t.type === "text" || t.type === "escape") {
        if ("tokens" in t && t.tokens?.length) inline(t.tokens, parent);
        else parent.append(t.text);
      } else if (t.type === "strong" || t.type === "em" || t.type === "del") {
        const e = el(t.type);
        inline(t.tokens, e);
        parent.append(e);
      } else if (t.type === "codespan") {
        const c = el("code");
        c.textContent = t.text;
        parent.append(c);
      } else if (t.type === "br") parent.append(el("br"));
      else if (t.type === "link") parent.append(link(t as Tokens.Link));
      else if (t.type === "image") {
        const img = el("span", "mv-img");
        img.textContent = `🖼 ${t.text || t.href}`;
        img.title = t.href;
        parent.append(img);
      } else if (t.type === "html") {
        // HTML crudo: solo el salto de línea se interpreta; el resto se ve como texto.
        if (/^<br\s*\/?>$/i.test(t.text.trim())) parent.append(el("br"));
        else parent.append(t.text);
      } else if (t.type !== "checkbox") parent.append(t.raw);
    }
  }

  function link(t: Tokens.Link): HTMLAnchorElement {
    const a = el("a");
    inline(t.tokens, a);
    const href = t.href;
    a.title = href;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      if (/^https?:\/\//i.test(href)) return void window.open(href);
      const [file, anchor] = href.split("#");
      if (!file) return goTo(anchor);
      let target = file;
      try {
        target = decodeURIComponent(file);
      } catch {
        // se usa tal cual
      }
      if (MD_FILE.test(target) && current && !/^[a-z][\w+.-]*:/i.test(target)) void show(target, dirOf(current.path), true);
    });
    return a;
  }

  /** Baja hasta el título de ese ancla. */
  function goTo(anchor: string | undefined) {
    if (!anchor) return;
    const want = slug(decodeURIComponent(anchor));
    [...docEl.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].find((h) => h.dataset.slug === want)?.scrollIntoView({ block: "start" });
  }

  function block(tokens: Token[], parent: HTMLElement) {
    for (const t of tokens) {
      if (t.type === "space" || t.type === "def" || t.type === "checkbox") continue;
      if (t.type === "heading") {
        const h = el(`h${Math.min(6, t.depth)}` as "h1");
        inline(t.tokens, h);
        h.dataset.slug = slug(h.textContent ?? "");
        parent.append(h);
      } else if (t.type === "paragraph") {
        const p = el("p");
        inline(t.tokens, p);
        parent.append(p);
      } else if (t.type === "text") {
        // Texto suelto dentro de un ítem de lista.
        if ("tokens" in t && t.tokens?.length) inline(t.tokens, parent);
        else parent.append(t.text);
      } else if (t.type === "code") {
        const pre = el("pre");
        const code = el("code");
        code.textContent = t.text;
        if (t.lang) pre.dataset.lang = t.lang;
        pre.append(code);
        parent.append(pre);
      } else if (t.type === "blockquote") {
        const q = el("blockquote");
        block(t.tokens ?? [], q);
        parent.append(q);
      } else if (t.type === "hr") parent.append(el("hr"));
      else if (t.type === "list") {
        const list = t as Tokens.List;
        const l = el(list.ordered ? "ol" : "ul");
        if (list.ordered && typeof list.start === "number" && list.start !== 1) (l as HTMLOListElement).start = list.start;
        for (const item of list.items) {
          const li = el("li");
          if (item.task) {
            li.className = "mv-task";
            const box = el("input");
            box.type = "checkbox";
            box.checked = !!item.checked;
            box.disabled = true;
            li.append(box);
            li.classList.toggle("done", !!item.checked);
          }
          block(item.tokens, li);
          l.append(li);
        }
        parent.append(l);
      } else if (t.type === "table") {
        const table = t as Tokens.Table;
        const wrap = el("div", "mv-table");
        const tb = el("table");
        const row = (cells: Tokens.TableCell[], tag: "th" | "td") => {
          const tr = el("tr");
          for (const c of cells) {
            const cell = el(tag);
            if (c.align) cell.style.textAlign = c.align;
            inline(c.tokens, cell);
            tr.append(cell);
          }
          return tr;
        };
        const head = el("thead");
        head.append(row(table.header, "th"));
        const body = el("tbody");
        body.append(...table.rows.map((r) => row(r, "td")));
        tb.append(head, body);
        wrap.append(tb);
        parent.append(wrap);
      } else if (t.type === "html") {
        // Un bloque de HTML se muestra como texto (los comentarios, no).
        const raw = t.text.trim();
        if (!raw || /^<!--[\s\S]*-->$/.test(raw)) continue;
        const pre = el("pre", "mv-html");
        pre.textContent = raw;
        parent.append(pre);
      } else if ("tokens" in t && t.tokens) {
        const p = el("p");
        inline(t.tokens, p);
        parent.append(p);
      } else parent.append(t.raw);
    }
  }

  // ---------- abrir y pintar ----------

  function paint(file: MarkdownFile, keepScroll = false) {
    const top = scrollEl.scrollTop;
    current = file;
    nameEl.textContent = file.name;
    pathEl.textContent = file.path.replace(/^\/(Users|home)\/[^/]+/, "~");
    pathEl.title = file.path;
    backBtn.hidden = !trail.length;
    docEl.classList.remove("mv-error");
    docEl.replaceChildren();
    // El encabezado YAML (--- … ---) de algunos documentos se muestra aparte, como código.
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(file.text);
    if (front) {
      const pre = el("pre", "mv-front");
      pre.textContent = front[1];
      docEl.append(pre);
    }
    const body = front ? file.text.slice(front[0].length) : file.text;
    if (body.trim()) block(marked.lexer(body, { gfm: true }), docEl);
    else if (!front) {
      const empty = el("p", "mv-empty");
      empty.textContent = "El archivo está vacío.";
      docEl.append(empty);
    }
    if (!dialog.open) dialog.showModal();
    scrollEl.scrollTop = keepScroll ? top : 0;
    scrollEl.focus();
  }

  function fail(err: unknown, path?: string) {
    const msg = err instanceof Error ? err.message : String(err);
    // Con un documento a la vista, el error no lo tapa.
    if (dialog.open && current) {
      copyBtn.textContent = msg;
      setTimeout(() => (copyBtn.textContent = "Copiar ruta"), 3500);
      return;
    }
    current = null;
    nameEl.textContent = "No se pudo abrir";
    pathEl.textContent = path ?? "";
    backBtn.hidden = true;
    docEl.classList.add("mv-error");
    docEl.textContent = msg;
    if (!dialog.open) dialog.showModal();
  }

  /** `follow`: se llegó por un link del documento actual, que queda para «volver». */
  async function show(path: string | undefined, cwd: string | undefined, follow = false) {
    try {
      const file = await api.openMarkdown(path, cwd);
      if (!file) return; // canceló el selector
      if (follow && current && current.path !== file.path) trail.push(current.path);
      else if (!follow) trail = [];
      paint(file);
    } catch (err) {
      fail(err, path);
    }
  }

  backBtn.addEventListener("click", () => {
    const prev = trail.pop();
    if (!prev) return;
    void api.openMarkdown(prev).then((file) => file && paint(file), (err) => fail(err, prev));
  });
  $<HTMLButtonElement>(".mv-reload").addEventListener("click", () => {
    if (!current) return;
    const path = current.path;
    void api.openMarkdown(path).then((file) => file && paint(file, true), (err) => fail(err, path));
  });
  copyBtn.addEventListener("click", () => {
    if (!current) return;
    void navigator.clipboard.writeText(current.path).then(() => {
      copyBtn.textContent = "Copiada ✓";
      setTimeout(() => (copyBtn.textContent = "Copiar ruta"), 1500);
    });
  });
  $<HTMLButtonElement>(".mv-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    current = null;
    trail = [];
    docEl.replaceChildren();
    hooks.onClose();
  });

  return {
    open: (path, cwd) => show(path, cwd),
    close: () => dialog.close(),
    get isOpen() {
      return dialog.open;
    },
  };
}
