// Íconos propios de la barra de título: SVG planos de un solo color, que toman el `color` del
// botón (currentColor), así siguen al tema y al estado (hover, silenciado, fase del pomodoro).

const svg = (body: string) =>
  `<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICON = {
  /** Pomodoro: un tomate con su cabito. */
  tomato: svg(
    `<path d="M12 7.5c-4.6 0-8 2.8-8 6.6S7.4 21 12 21s8-3.1 8-6.9-3.4-6.6-8-6.6z"/><path d="M12 7.5c-1.1-1.7-2.7-2.3-4.6-1.9M12 7.5c1.1-1.7 2.7-2.3 4.6-1.9M12 7.5V3.5"/>`,
  ),
  /** Notas: una hoja con un lápiz. */
  note: svg(
    `<path d="M19.5 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2h4.5"/><path d="M17.4 3.6a1.85 1.85 0 0 1 2.6 2.6l-7.9 7.9-3.4.8.8-3.4z"/>`,
  ),
  /** Sonidos y avisos activos. */
  bell: svg(`<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/>`),
  /** Silenciado: la campana tachada. */
  bellOff: svg(
    `<path d="M18 14.5V11a6 6 0 0 0-9.3-5M6.3 8.6A6 6 0 0 0 6 11v5.5l-1.5 2H16"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/><path d="M4 4l16 16"/>`,
  ),
  /** Configuración: un engranaje. */
  gear: svg(
    `<circle cx="12" cy="12" r="6.2"/><circle cx="12" cy="12" r="2.4"/><path stroke-width="2.8" stroke-linecap="butt" d="M12 2.6v3.2M12 18.2v3.2M2.6 12h3.2M18.2 12h3.2M5.35 5.35l2.27 2.27M16.38 16.38l2.27 2.27M5.35 18.65l2.27-2.27M16.38 7.62l2.27-2.27"/>`,
  ),
  /** Pomodoro en pausa. */
  pause: svg(`<path stroke-width="2.6" d="M9 6.5v11M15 6.5v11"/>`),
} as const;
