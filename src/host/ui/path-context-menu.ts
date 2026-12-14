/**
 * host/ui/path-context-menu.ts — Right-click menu over a path node/segment
 * (ticket 050, hito D1a).
 *
 * Two layers, on purpose:
 *
 * - **Pure spec** — `buildPathMenuSpec(target, model)` decides WHAT the menu
 *   shows: the categories (node / segment / path, separated), the labels, the
 *   `title` tooltips (the SVG command that will be written + the documented
 *   shortcut, ticket 050 acceptance) and which entries are disabled. It never
 *   mutates anything and is unit-tested without a DOM.
 * - **DOM shell** — `PathContextMenu` mounts the resulting `.vs-menu` panel at
 *   the cursor (clamped to the viewport — the ticket 039/042 "menu off
 *   screen" lesson), and unmounts it (element + every listener) on ALL close
 *   paths: action, Escape, outside pointer, scroll/wheel, a right click inside
 *   the menu, or an explicit `close()` from the caller (selection change).
 *
 * This module never touches the document, the history or the selection: it
 * only reports which `PathMenuAction` was picked, and the canvas runs the
 * matching path-op inside its discrete transaction. Styling reuses the repo
 * menu tokens (`.vs-menu`, `.vs-menu-item`, `.vs-section-title` from
 * layout.ts) plus the small `.vs-menu-*` additions documented there.
 *
 * Strict TypeScript. No `any`.
 */

import type { PathModel } from '../../shared/geometry/path-model.js';
import type { Point } from '../../shared/geometry/points.js';
import { convertNode } from '../../shared/geometry/path-ops.js';

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

/** Actions the menu can request — the canvas maps each one to a path-op. */
export type PathMenuAction =
  | 'convert-corner'
  | 'convert-smooth'
  | 'convert-symmetric'
  | 'break-tangent'
  | 'realign-tangent'
  | 'add-node'
  | 'delete-node'
  | 'insert-point'
  | 'split-segment'
  | 'toggle-closed'
  | 'reverse-path';

/** What the right click landed on — the D1a routing contract. */
export interface PathContextMenuTarget {
  /** A TANGENT handle counts as its node (ticket 050 D1a). */
  kind: 'node' | 'segment';
  elementId: string;
  /** Node index when `kind === 'node'`, segment index when `'segment'`. */
  index: number;
  /** Document coordinates of the click — feeds `insertNodeOnSegment`. */
  docPoint: Point;
}

/** What the spec needs from the target (element id and point are action data). */
export type PathMenuTargetInfo = Pick<PathContextMenuTarget, 'kind' | 'index'>;

/** One enabled/disabled entry carrying its SVG-command tooltip. */
export interface PathMenuItemSpec {
  action: PathMenuAction;
  label: string;
  tooltip: string;
  enabled: boolean;
}

/** One rendered row of the menu. */
export type PathMenuEntry =
  | ({ kind: 'item' } & PathMenuItemSpec)
  | {
      kind: 'submenu';
      label: string;
      tooltip: string;
      enabled: boolean;
      items: PathMenuItemSpec[];
    }
  | { kind: 'hint'; label: string; tooltip: string };

/** A menu category (the ticket's "submenús por categoría"). */
export interface PathMenuSection {
  id: 'node' | 'segment' | 'path';
  heading: string;
  entries: PathMenuEntry[];
}

/** Options of {@link PathContextMenu.open}. */
export interface PathContextMenuOpenOptions {
  /** Cursor position in CLIENT coordinates — the menu opens there. */
  clientX: number;
  clientY: number;
  target: PathContextMenuTarget;
  model: PathModel;
  /** Invoked AFTER the menu closed itself, with the picked action. */
  onAction: (action: PathMenuAction) => void;
}

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

/** Classes of the mounted panel: the shared `.vs-menu` look + the context variant. */
export const PATH_CONTEXT_MENU_CLASS = 'vs-menu vs-menu--context';

/** Selector for the mounted panel (tests + diagnostics). */
export const PATH_CONTEXT_MENU_SELECTOR = '.vs-menu.vs-menu--context';

/** Screen margin the menu keeps from every viewport edge when clamping. */
export const VIEWPORT_MARGIN = 8;

/** Gap between a submenu and its parent row. */
const SUBMENU_GAP = 4;

/** Documented `Escape` shortcut shown as the menu's footer hint (ticket 050 D1a). */
export const PATH_MENU_HINT = {
  label: 'Escape — deseleccionar nodo',
  tooltip: 'Escape — deselecciona el nodo activo (solo estado visual)',
} as const;

/* ------------------------------------------------------------------ */
/* Pure spec                                                          */
/* ------------------------------------------------------------------ */

/** Keep a point inside the viewport: never closer than `margin` to any edge. */
export function clampToViewport(
  x: number,
  y: number,
  width: number,
  height: number,
  viewport: { width: number; height: number },
  margin = VIEWPORT_MARGIN,
): { left: number; top: number } {
  const left = Math.min(Math.max(margin, x), Math.max(margin, viewport.width - width - margin));
  const top = Math.min(Math.max(margin, y), Math.max(margin, viewport.height - height - margin));
  return { left, top };
}

/**
 * Build the menu contents for a right click on `target` over `model`.
 *
 * Categories are always the same for a given target kind — a node menu never
 * offers segment operations and vice versa — while the PATH category is
 * always present (close/open + reverse are path-wide). `enabled: false` is
 * reserved for the operations path-ops provably reject (an arc-adjacent node,
 * an arc segment, the implied `Z` edge of a closed path, or a node with no
 * stored segment after it); every other entry stays clickable and lets the
 * executor swallow the `null` with ZERO history entries (B3 rule).
 */
export function buildPathMenuSpec(target: PathMenuTargetInfo, model: PathModel): PathMenuSection[] {
  const sections: PathMenuSection[] =
    target.kind === 'node'
      ? [buildNodeSection(target.index, model)]
      : [buildSegmentSection(target.index, model)];
  sections.push(buildPathSection(model));
  return sections;
}

/** The "Nodo" category (target = node or tangent handle). */
function buildNodeSection(index: number, model: PathModel): PathMenuSection {
  // `convertNode` rejects out-of-range indices and arc-adjacent nodes (arcs
  // keep raw parameters instead of handles) — exactly the entries that would
  // otherwise come back `null` at execution time.
  const canConvert = convertNode(model, index, 'corner') !== null;
  const nextSegment = index >= 0 && index < model.segments.length ? model.segments[index] : null;
  const canAdd = nextSegment !== null && nextSegment.kind !== 'arc';

  const convertItems: PathMenuItemSpec[] = [
    {
      action: 'convert-corner',
      label: 'Esquina',
      tooltip: 'Convertir a esquina (1) — tangentes in/out independientes',
      enabled: canConvert,
    },
    {
      action: 'convert-smooth',
      label: 'Suave',
      tooltip: 'Convertir a suave (2) — alinea in/out (salen curvas C en el d)',
      enabled: canConvert,
    },
    {
      action: 'convert-symmetric',
      label: 'Simétrico',
      tooltip: 'Convertir a simétrico (3) — colineales e iguales longitudes (C en el d)',
      enabled: canConvert,
    },
  ];

  return {
    id: 'node',
    heading: 'Nodo',
    entries: [
      {
        kind: 'submenu',
        label: 'Convertir a ▸',
        tooltip: 'Convertir a — cambia la clase de continuidad del nodo (1 / 2 / 3)',
        enabled: canConvert,
        items: convertItems,
      },
      {
        kind: 'item',
        action: 'break-tangent',
        label: 'Romper tangente',
        tooltip: 'Romper tangente — independiza in/out (esquina; el d conserva sus C)',
        enabled: canConvert,
      },
      {
        kind: 'item',
        action: 'realign-tangent',
        label: 'Realinear tangente',
        tooltip: 'Realinear tangente — colinea in/out opuestos (suave, C en el d)',
        enabled: canConvert,
      },
      {
        kind: 'item',
        action: 'add-node',
        label: 'Añadir nodo',
        tooltip: 'Añadir nodo (A) — punto medio del segmento siguiente (L→L L, C→C C)',
        enabled: canAdd,
      },
      {
        // Always enabled: a rejected delete (minimum node count / adjacent
        // arc) costs ZERO entries — the B3 contract, mirrored here.
        kind: 'item',
        action: 'delete-node',
        label: 'Eliminar nodo',
        tooltip: 'Eliminar nodo (Supr) — re-conecta sus vecinos',
        enabled: true,
      },
    ],
  };
}

/** The "Segmento" category (target = a stored segment or the implied `Z` edge). */
function buildSegmentSection(index: number, model: PathModel): PathMenuSection {
  const segment = index >= 0 && index < model.segments.length ? model.segments[index] : null;
  // The implied closing edge stores no segment and an arc keeps raw
  // parameters: `insertNodeAtT` / `insertNodeOnSegment` reject both, so the
  // two entries are shown disabled instead of silently doing nothing.
  const splittable = segment !== null && segment.kind !== 'arc';

  return {
    id: 'segment',
    heading: 'Segmento',
    entries: [
      {
        kind: 'item',
        action: 'insert-point',
        label: 'Insertar punto en el clic',
        tooltip: 'Insertar punto en el clic — parte el segmento en el punto pulsado (L/C → dos)',
        enabled: splittable,
      },
      {
        kind: 'item',
        action: 'split-segment',
        label: 'Dividir en dos',
        tooltip: 'Dividir en dos (D) — parte el segmento por la mitad (L→L L, C→C C)',
        enabled: splittable,
      },
    ],
  };
}

/** The "Path" category — always present, whatever the target is. */
function buildPathSection(model: PathModel): PathMenuSection {
  return {
    id: 'path',
    heading: 'Path',
    entries: [
      {
        kind: 'item',
        action: 'toggle-closed',
        label: model.closed ? 'Abrir path' : 'Cerrar path',
        tooltip: model.closed
          ? 'Abrir path (O) — retira el cierre Z del d'
          : 'Cerrar path (O) — añade el cierre Z al d',
        enabled: true,
      },
      {
        kind: 'item',
        action: 'reverse-path',
        label: 'Revertir dirección',
        tooltip: 'Revertir dirección (R) — invierte nodos y controles (los A cambian de sweep)',
        enabled: true,
      },
      { kind: 'hint', label: PATH_MENU_HINT.label, tooltip: PATH_MENU_HINT.tooltip },
    ],
  };
}

/* ------------------------------------------------------------------ */
/* DOM shell                                                          */
/* ------------------------------------------------------------------ */

/**
 * The mounted context menu: mount at the cursor → run one action → unmount.
 * A single instance lives on the canvas; `open` always starts by closing any
 * previous panel, so at most one menu (and one set of listeners) exists.
 */
export class PathContextMenu {
  private root: HTMLDivElement | null = null;
  /** Listener teardowns of the OPEN panel — drained by `close`. */
  private readonly disposers: Array<() => void> = [];

  /** Whether a panel is currently mounted. */
  isOpen(): boolean {
    return this.root !== null;
  }

  /** Mount the menu at `(clientX, clientY)`, clamped to the viewport. */
  open(options: PathContextMenuOpenOptions): void {
    this.close();

    const root = document.createElement('div');
    root.className = PATH_CONTEXT_MENU_CLASS;
    root.setAttribute('role', 'menu');
    root.setAttribute('data-path-menu', options.target.kind);

    let firstSection = true;
    for (const section of buildPathMenuSpec(options.target, options.model)) {
      if (!firstSection) root.appendChild(createSeparator());
      firstSection = false;

      const heading = document.createElement('div');
      heading.className = 'vs-section-title vs-menu-heading';
      heading.textContent = section.heading;
      root.appendChild(heading);

      for (const entry of section.entries) {
        if (entry.kind === 'hint') {
          root.appendChild(createSeparator());
          root.appendChild(createHint(entry));
        } else if (entry.kind === 'item') {
          root.appendChild(this.createItem(entry, options.onAction));
        } else {
          root.appendChild(this.createSubmenu(entry, options.onAction));
        }
      }
    }

    document.body.appendChild(root);
    this.root = root;

    // Position AFTER mounting so the browser can measure the panel; the
    // clamp keeps it fully on screen at any cursor position (ticket 039/042).
    root.style.position = 'fixed';
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const position = clampToViewport(
      options.clientX,
      options.clientY,
      root.offsetWidth,
      root.offsetHeight,
      viewport,
    );
    root.style.left = `${position.left}px`;
    root.style.top = `${position.top}px`;

    this.attachCloseListeners(root);
  }

  /** Unmount the panel and drop every listener it installed (idempotent). */
  close(): void {
    if (this.root === null) return;
    const root = this.root;
    this.root = null;
    for (const dispose of this.disposers.splice(0)) dispose();
    root.remove();
  }

  /** One flat item row: label, `title` tooltip, `data-action` contract, click → act. */
  private createItem(
    spec: PathMenuItemSpec,
    onAction: (action: PathMenuAction) => void,
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'vs-menu-item';
    button.setAttribute('role', 'menuitem');
    button.setAttribute('data-action', spec.action);
    button.textContent = spec.label;
    button.title = spec.tooltip;
    button.disabled = !spec.enabled;
    button.addEventListener('click', () => {
      if (button.disabled) return;
      // Close BEFORE acting: the action may repaint the canvas, and the menu
      // must never outlive the operation it triggered.
      this.close();
      onAction(spec.action);
    });
    return button;
  }

  /** The "Convertir a ▸" row plus its flyout (opened on hover/focus/click). */
  private createSubmenu(
    spec: Extract<PathMenuEntry, { kind: 'submenu' }>,
    onAction: (action: PathMenuAction) => void,
  ): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'vs-menu-sub-wrap';

    const parent = document.createElement('button');
    parent.type = 'button';
    parent.className = 'vs-menu-item vs-menu-item--submenu';
    parent.setAttribute('role', 'menuitem');
    parent.setAttribute('aria-haspopup', 'menu');
    parent.setAttribute('aria-expanded', 'false');
    parent.textContent = spec.label;
    parent.title = spec.tooltip;
    parent.disabled = !spec.enabled;

    const sub = document.createElement('div');
    sub.className = 'vs-menu vs-menu-sub';
    sub.setAttribute('role', 'menu');
    sub.hidden = true;
    for (const item of spec.items) sub.appendChild(this.createItem(item, onAction));

    const setOpen = (open: boolean): void => {
      sub.hidden = !open;
      parent.setAttribute('aria-expanded', String(open));
      // Measure only once visible: a hidden panel reports a zero size.
      if (open) this.positionSubmenu(sub, parent);
    };

    parent.addEventListener('click', () => {
      if (parent.disabled) return;
      setOpen(sub.hidden);
    });
    parent.addEventListener('mouseenter', () => {
      if (!parent.disabled) setOpen(true);
    });
    parent.addEventListener('focus', () => {
      if (!parent.disabled) setOpen(true);
    });
    // Leaving the WHOLE row (parent + flyout) closes the flyout.
    wrap.addEventListener('mouseleave', () => setOpen(false));

    wrap.appendChild(parent);
    wrap.appendChild(sub);
    return wrap;
  }

  /** Park an open flyout right of its parent, flipping/flipping up on overflow. */
  private positionSubmenu(sub: HTMLDivElement, parent: HTMLElement): void {
    const rect = parent.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const width = sub.offsetWidth;
    const height = sub.offsetHeight;

    const preferred = rect.right + SUBMENU_GAP;
    const left =
      preferred + width + VIEWPORT_MARGIN <= viewport.width
        ? preferred
        : Math.max(VIEWPORT_MARGIN, rect.left - SUBMENU_GAP - width);
    const { top } = clampToViewport(left, rect.top, width, height, viewport);

    sub.style.position = 'fixed';
    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
  }

  /** Every close trigger of the open panel, paired with its disposer. */
  private attachCloseListeners(root: HTMLDivElement): void {
    const onPointerDown = (event: Event): void => {
      const target = event.target;
      if (target instanceof Node && root.contains(target)) return;
      this.close();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') this.close();
    };
    const onViewportChange = (): void => this.close();
    const onRootContextMenu = (event: MouseEvent): void => {
      // A right click INSIDE the panel: no native menu, just close it.
      event.preventDefault();
      this.close();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    // Capture: a scroll of ANY ancestor (the dock scrolls) closes the menu.
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('wheel', onViewportChange, { passive: true });
    root.addEventListener('contextmenu', onRootContextMenu);

    this.disposers.push(
      () => document.removeEventListener('pointerdown', onPointerDown, true),
      () => document.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('scroll', onViewportChange, true),
      () => window.removeEventListener('wheel', onViewportChange),
      () => root.removeEventListener('contextmenu', onRootContextMenu),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Row factories (module-private)                                     */
/* ------------------------------------------------------------------ */

/** Hairline between two categories / before the shortcut hint. */
function createSeparator(): HTMLDivElement {
  const separator = document.createElement('div');
  separator.className = 'vs-menu-separator';
  separator.setAttribute('role', 'separator');
  return separator;
}

/** Non-interactive footer row documenting a shortcut (ticket 050 D1a). */
function createHint(entry: Extract<PathMenuEntry, { kind: 'hint' }>): HTMLDivElement {
  const hint = document.createElement('div');
  hint.className = 'vs-menu-hint';
  hint.setAttribute('role', 'note');
  hint.textContent = entry.label;
  hint.title = entry.tooltip;
  return hint;
}
