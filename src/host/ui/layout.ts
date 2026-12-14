/**
 * layout.ts — the editor's layout shell (header + workspace tabs + main area
 * + right dock).
 *
 * Pure DOM construction: builds the structure app.ts wires afterwards. No
 * wiring and no behavior — callers append their buttons, tab bars and panels
 * to the returned refs. Existing ids (`vs-status`) are part of the contract
 * with the UI redesign (must not change here).
 */

export interface LayoutShell {
  shell: HTMLDivElement;
  header: HTMLElement;
  status: HTMLDivElement;
  /** Host for the `Canvas | Preview` bar (app.ts mounts it). */
  mainTabsHost: HTMLDivElement;
  /** Main area — canvas pane (toolbar strip + canvas) or full-area preview. */
  canvasPane: HTMLDivElement;
  /** Horizontal strip above the canvas; ToolPanel mounts here (Option A). */
  toolbarContainer: HTMLDivElement;
  canvasContainer: HTMLDivElement;
  previewPane: HTMLDivElement;
  previewContainer: HTMLDivElement;
  /** Right dock (~320px): header (tabs + collapse toggle) + one visible pane. */
  dock: HTMLDivElement;
  dockHeader: HTMLDivElement;
  /** Host for the `Layers | Attributes | References | Library` bar (app.ts mounts it). */
  dockTabsHost: HTMLDivElement;
  dockBody: HTMLDivElement;
  /** Layers pane (layers & naming T-L2) — FIRST dock pane. */
  layersPane: HTMLDivElement;
  attributesPane: HTMLDivElement;
  referencesPane: HTMLDivElement;
  libraryPane: HTMLDivElement;
}

/**
 * T4 responsive rules (plan/ui-redesign.md → "Responsive rules").
 *
 * The dock's width/position are owned by CSS (JS only flips the
 * `vs-dock-collapsed` class), so media queries can override them. Under 960px
 * the dock is taken OUT of the flex flow (absolute drawer) — collapsed and
 * expanded alike — so toggling it never changes the workspace width.
 */
const RESPONSIVE_CSS = `
  :root {
    --vs-surface: #ffffff; --vs-panel: #f8fafc; --vs-canvas-bg: #e2e8f0;
    --vs-border: #e2e8f0;  --vs-border-strong: #cbd5e1;
    --vs-text: #0f172a;    --vs-muted: #64748b;   --vs-chrome: #0f172a;
    --vs-accent: #2563eb;  --vs-accent-soft: #eff6ff; --vs-danger: #dc2626;
    --vs-radius: 6px;      --vs-radius-lg: 10px;
  }
  body { margin: 0; } /* default 8px UA margin: header inset + 100vh overflow scroll */
  button { font: 500 13px system-ui, sans-serif; } /* T-V2: botones peso 500, 13px */
  #vs-dock { width: 320px; } /* >=1280 */
  /* Narrow band. The plan table says 960–1279; the edge is +1px so a
     1280-wide window (T4 smoke) also gets the ~300px dock — with classic
     scrollbars a 1280 window lays out at 1265 anyway. */
  @media (max-width: 1280px) { #vs-dock { width: 300px; } }
  #vs-dock.vs-dock-collapsed { width: auto; } /* only the toggle strip */
  @media (max-width: 959px) {
    #vs-dock {
      position: absolute; top: 0; right: 0; z-index: 30;
      background: #ffffff; border-left: 1px solid #e2e8f0;
      box-shadow: -6px 0 18px rgba(15, 23, 42, 0.25);
    }
    /* Collapsed: floating ▶ toggle only — no full-height hit area over the canvas. */
    #vs-dock.vs-dock-collapsed {
      bottom: auto; background: transparent; border-left: none; box-shadow: none;
    }
    /* Expanded: full-height overlay drawer on top of the main area. */
    #vs-dock:not(.vs-dock-collapsed) { bottom: 0; }
  }
  /* T-V3 (ticket 032): variantes .vs-btn — verbatim del brief (plan/ui-visual-layer). */
  .vs-btn { height: 28px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--vs-radius); background: transparent; color: var(--vs-text); font: 500 13px system-ui, sans-serif; cursor: pointer; }
  .vs-btn:hover:not(:disabled) { background: #f1f5f9; }
  .vs-btn:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
  .vs-btn:disabled { color: #94a3b8; cursor: not-allowed; }
  .vs-btn--outline { border-color: var(--vs-border-strong); background: #fff; }
  .vs-btn--primary { background: var(--vs-accent); color: #fff; }
  .vs-btn--primary:hover:not(:disabled) { background: #1d4ed8; }
  .vs-btn--danger:hover:not(:disabled) { background: #fef2f2; color: var(--vs-danger); }
  header .vs-btn--outline { background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.18); color: #fff; }
  /* DECISIÓN #2 = Opción A (header coherente): danger legible sobre cabecera oscura. */
  header .vs-btn--danger { color: rgba(255,255,255,.85); background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.18); }
  header .vs-btn--danger:hover:not(:disabled) { background: rgba(220,38,38,.20); color: #fca5a5; }
  /* T-V4 (ticket 033): la tira pasa a ser la toolbar (fondo + borde inferior
     en vez de la tarjeta gris), botones ghost con icono y etiqueta
     accesible oculta, y el popover del trigger "Align ▾" (DECISIÓN #4 = A). */
  #vs-toolbar { background: var(--vs-surface); border-bottom: 1px solid var(--vs-border); }
  .vs-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  .vs-align-wrap { position: relative; display: flex; }
  .vs-popover { position: absolute; top: 100%; left: 0; margin-top: 4px; z-index: 40; min-width: 208px; padding: 8px; display: flex; flex-direction: column; gap: 6px; background: var(--vs-surface); border: 1px solid var(--vs-border-strong); border-radius: var(--vs-radius); box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18); }
  .vs-popover[hidden] { display: none; }
  /* T-V5 (ticket 034): la hoja = página blanca con borde y sombra suave (DECISIÓN #5 = S1). */
  .vs-page { stroke: var(--vs-border-strong); stroke-width: 1; filter: drop-shadow(0 1px 2px rgba(15,23,42,.10)); }
  /* T-V6 (ticket 035): el dock es el panel; pestañas texto+subrayado en AMBAS
     barras (DECISIÓN #6 = A) y cabeceras de sección 11px mayúsculas. */
  #vs-dock { background: var(--vs-surface); border-left: 1px solid var(--vs-border); }
  .vs-tablist { display: flex; gap: 8px; align-items: center; }
  .vs-tab { display: inline-flex; align-items: center; height: 28px; padding: 0 8px; border: none; border-bottom: 2px solid transparent; background: transparent; color: var(--vs-muted); font: 500 13px system-ui, sans-serif; cursor: pointer; }
  .vs-tab:hover { color: var(--vs-text); }
  .vs-tab[aria-selected='true'] { color: var(--vs-text); font-weight: 600; border-bottom-color: var(--vs-accent); }
  .vs-tab:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
  .vs-subtab { padding: 4px 8px; border: none; background: transparent; color: var(--vs-muted); font: 500 11px system-ui, sans-serif; cursor: pointer; }
  .vs-subtab[aria-selected='true'] { color: var(--vs-accent); }
  .vs-subtab:focus-visible { outline: 2px solid var(--vs-accent); outline-offset: 1px; }
  .vs-section-title { margin: 0; font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.05em; color: var(--vs-muted); }
  /* T-V3 Paso 3.3 (ticket 032): CSS del menú ⋯ — verbatim de la spec
     (plan/ui-visual-tasks-spec.md, L194–199). Olvido de ejecución de T-V3,
     remediado junto a T-V7. */
  .vs-menu { position: absolute; z-index: 40; min-width: 160px; padding: 4px; display: flex; flex-direction: column; background: var(--vs-surface); border: 1px solid var(--vs-border-strong); border-radius: var(--vs-radius); box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18); }
  .vs-menu[hidden] { display: none; }
  .vs-menu-item { padding: 6px 8px; border: none; background: transparent; color: var(--vs-text); font: 500 13px system-ui, sans-serif; text-align: left; cursor: pointer; border-radius: var(--vs-radius); }
  .vs-menu-item:hover { background: #f1f5f9; }
  .vs-menu-item--danger { color: var(--vs-danger); }
  .vs-menu-item--danger:hover { background: #fef2f2; }
  /* T-V7 (ticket 036) Paso 4: trigger ⋯ cuadrado y centrado. */
  .vs-menu-trigger { width: 28px; height: 28px; padding: 0; justify-content: center; }
  /* T050 D1a: menú contextual del canvas (nodo/segmento de path) — mismos
     tokens que .vs-menu/.vs-popover; el panel se monta con position fixed
     en el cursor y se clampa al viewport (lección tickets 039/042). */
  .vs-menu--context { position: fixed; z-index: 60; }
  .vs-menu-heading { padding: 6px 8px 2px; }
  .vs-menu-separator { border-top: 1px solid var(--vs-border); margin: 4px 0; }
  .vs-menu-sub-wrap { position: relative; }
  .vs-menu-sub { z-index: 61; }
  .vs-menu-item:disabled { color: #94a3b8; cursor: not-allowed; background: transparent; }
  .vs-menu-hint { padding: 6px 8px; font: 500 11px system-ui, sans-serif; color: var(--vs-muted); }
`;

/** Inject the stylesheet once (idempotent — createLayoutShell may be called again). */
function injectResponsiveStyles(): void {
  if (document.getElementById('vs-responsive-css')) return;
  const style = document.createElement('style');
  style.id = 'vs-responsive-css';
  style.textContent = RESPONSIVE_CSS;
  document.head.appendChild(style);
}

/** One dock pane (a panel host filling the dock body). */
function createDockPane(id: string): HTMLDivElement {
  const pane = document.createElement('div');
  pane.id = id;
  pane.style.cssText = `
    flex: 1 1 auto; display: flex; flex-direction: column; gap: 10px;
    min-height: 0; overflow-y: auto;
  `;
  return pane;
}

/** Construct the layout shell (does NOT attach it to the document). */
export function createLayoutShell(): LayoutShell {
  injectResponsiveStyles();

  const shell = document.createElement('div');
  shell.style.cssText = `
    display: flex;
    flex-direction: column;
    height: 100vh;
    font-family: system-ui, -apple-system, sans-serif;
    color: #0f172a;
  `;

  const header = document.createElement('header');
  header.style.cssText = `
    padding: 12px 16px; background: #0f172a; color: #ffffff;
    display: flex; align-items: center; gap: 12px; border-bottom: 1px solid #334155;
  `;
  const appTitle = document.createElement('div');
  appTitle.textContent = 'Vector Studio';
  appTitle.style.cssText = 'font-weight: 700; font-size: 18px; letter-spacing: 0.05em;';
  const status = document.createElement('div');
  status.id = 'vs-status';
  status.style.cssText = 'margin-left: auto; font-size: 12px; color: #94a3b8;';
  header.appendChild(appTitle);
  header.appendChild(status);
  shell.appendChild(header);

  // Workspace tabs (Canvas | Preview) — app.ts mounts the bar here.
  const mainTabsHost = document.createElement('div');
  mainTabsHost.id = 'vs-main-tabs';
  mainTabsHost.style.cssText = 'display: flex; gap: 6px; padding: 10px 12px 0 12px;';
  shell.appendChild(mainTabsHost);

  // `position: relative` makes this the containing block for the <960px
  // absolute drawer (#vs-dock) — the drawer overlays this row only.
  const body = document.createElement('div');
  body.style.cssText = `
    position: relative; display: flex; flex: 1; overflow: hidden;
    padding: 12px;
  `;

  // Main area: exactly one of canvas/preview pane is visible (app.ts toggles).
  const mainArea = document.createElement('div');
  mainArea.style.cssText = `
    flex: 1 1 0; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  `;

  // Canvas pane: horizontal toolbar strip + the SVG canvas.
  const canvasPane = document.createElement('div');
  canvasPane.id = 'vs-canvas-pane';
  canvasPane.style.cssText = `
    flex: 1 1 0; display: flex; flex-direction: column; min-height: 0;
  `;
  const toolbarContainer = document.createElement('div');
  toolbarContainer.id = 'vs-toolbar';
  // T-V4 (ticket 033): NO `overflow-x: auto` on this box. Any non-visible
  // overflow makes the UA compute `overflow-y: auto` as well, and that
  // CLIPPED the `Align ▾` popover (absolute inside `.vs-align-wrap`) to a
  // 1px sliver with a scrollbar inside the 1-row strip. The strip never
  // scrolls horizontally anyway (T-V4 acceptance: `scrollWidth ≤
  // clientWidth`), so the popover floats over the canvas on its own
  // (`.vs-popover`, z-index 40) without pushing or resizing anything —
  // it is out of flow, so the shell/canvas keep their exact size.
  toolbarContainer.style.cssText = `
    display: flex; gap: 8px; align-items: flex-start; flex-shrink: 0;
    min-width: 0;
  `;
  const canvasContainer = document.createElement('div');
  canvasContainer.style.cssText = 'flex: 1 1 0; min-height: 0; min-width: 0;';
  canvasPane.appendChild(toolbarContainer);
  canvasPane.appendChild(canvasContainer);

  // Preview pane: full-area SVG preview (Preview keeps its own controls).
  const previewPane = document.createElement('div');
  previewPane.id = 'vs-preview-pane';
  previewPane.style.cssText = `
    flex: 1 1 0; display: flex; flex-direction: column; min-height: 0;
  `;
  const previewContainer = document.createElement('div');
  previewContainer.style.cssText = 'flex: 1 1 0; min-height: 0; min-width: 0;';
  previewPane.appendChild(previewContainer);

  mainArea.appendChild(canvasPane);
  mainArea.appendChild(previewPane);

  // Right dock: ONE panel at a time, full height, collapsible (no 60/40 split).
  // Width/position come from the responsive stylesheet (T4) — no inline width,
  // otherwise the media queries could never override it.
  const dock = document.createElement('div');
  dock.id = 'vs-dock';
  dock.style.cssText = `
    display: flex; flex-direction: column; flex-shrink: 0;
    min-height: 0; overflow: hidden;
  `;

  const dockHeader = document.createElement('div');
  dockHeader.id = 'vs-dock-header';
  dockHeader.style.cssText = 'display: flex; align-items: center; gap: 6px; flex-shrink: 0;';

  const dockTabsHost = document.createElement('div');
  dockTabsHost.id = 'vs-dock-tabs';
  dockTabsHost.style.cssText = `
    display: flex; gap: 6px; flex: 1 1 auto; min-width: 0; overflow-x: auto;
  `;
  dockHeader.appendChild(dockTabsHost);
  // app.ts appends the collapse toggle button after the tabs.

  const dockBody = document.createElement('div');
  dockBody.id = 'vs-dock-body';
  dockBody.style.cssText = `
    flex: 1 1 auto; display: flex; flex-direction: column;
    min-height: 0; overflow: hidden;
  `;
  // T-L2: `layers` comes FIRST in the dock (plan/layers-and-naming.md B1:
  // `Layers | Attributes | References | Library`). Pane order only defines
  // DOM position — visibility is owned by app.ts `showDockTab`.
  const layersPane = createDockPane('vs-dock-layers');
  const attributesPane = createDockPane('vs-dock-attributes');
  const referencesPane = createDockPane('vs-dock-references');
  const libraryPane = createDockPane('vs-dock-library');
  dockBody.appendChild(layersPane);
  dockBody.appendChild(attributesPane);
  dockBody.appendChild(referencesPane);
  dockBody.appendChild(libraryPane);

  dock.appendChild(dockHeader);
  dock.appendChild(dockBody);

  body.appendChild(mainArea);
  body.appendChild(dock);
  shell.appendChild(body);

  return {
    shell,
    header,
    status,
    mainTabsHost,
    canvasPane,
    toolbarContainer,
    canvasContainer,
    previewPane,
    previewContainer,
    dock,
    dockHeader,
    dockTabsHost,
    dockBody,
    layersPane,
    attributesPane,
    referencesPane,
    libraryPane,
  };
}
