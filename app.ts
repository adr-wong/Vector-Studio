/**
 * app.ts — Composition root. Wires host (scene graph, UI, preview, export) with
 * persistence (LocalStorage adapter). Strict TypeScript. No `any`.
 */

import { DocumentGraph } from './src/host/scene-graph/graph.js';
import { Selection, type SelectionChangeDetail } from './src/host/scene-graph/selection.js';
import { CanvasRenderer } from './src/host/ui/canvas.js';
import { ToolPanel } from './src/host/ui/panels/tool-panel.js';
import { PropertyInspector } from './src/host/ui/panels/property-inspector.js';
import { ReferencePanel } from './src/host/ui/panels/reference-panel.js';
import { LayersPanel } from './src/host/ui/panels/layers-panel.js';
import { LibraryPanel } from './src/host/ui/panels/library-panel.js';
import { Preview } from './src/host/ui/preview.js';
import { SvgExporter } from './src/host/ui/export.js';
import { ExportDialog } from './src/host/ui/panels/export-dialog.js';
import { LocalStorageAdapter } from './src/host/persistence/adapter.js';
import { LibraryStore } from './src/host/persistence/library-store.js';
import { createDefaultLibraryBackend } from './src/host/persistence/library-storage.js';
import { LibraryService } from './src/host/library/library-service.js';
import { createLayoutShell } from './src/host/ui/layout.js';
import { createTabBar } from './src/host/ui/tabs.js';
import type { DockTab, MainTab } from './src/host/persistence/storage.js';
import { errorMessage } from './src/shared/errors.js';

/** Mount the full editor into #app. */
export function initApp(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('No #app element found in index.html');
  }

  // Layout shell (structure built by src/host/ui/layout.ts).
  // Redesigned shell: workspace tabs (Canvas|Preview) over the main area, and
  // a right dock with one visible panel at a time (Layers/Attributes/
  // References/Library). All existing ids are unchanged — only containers moved.
  const {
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
  } = createLayoutShell();
  appRoot.appendChild(shell);

  // Core model.
  const persistence = new LocalStorageAdapter();
  const graph = new DocumentGraph();
  const selection = new Selection();

  selection.addEventListener('change', (evt: Event) => {
    const e = evt as CustomEvent<SelectionChangeDetail>;
    graph.dispatchEvent(
      new CustomEvent('selectionchange', {
        detail: { id: e.detail?.id, referenceId: e.detail?.referenceId },
      }),
    );
  });

  // Restore last document or create blank.
  const restored = persistence.loadDocument();
  if (restored) {
    graph.setDocument(restored);
  } else {
    graph.createDocument();
  }

  // Restore settings (mutated directly when tabs/dock toggle → saved at once).
  let settings = persistence.loadSettings();

  // UI.
  const canvas = new CanvasRenderer(
    {
      container: canvasContainer,
      width: graph.getDocument().width,
      height: graph.getDocument().height,
    },
    graph,
    selection,
  );
  // T-V5: el fit de página completa con margen se ejecuta AL FINAL del arranque
  // (ver abajo) — aquí el pane aún no tiene su tamaño final.

  const preview = new Preview({ container: previewContainer }, graph);

  // Panels: ToolPanel in the horizontal toolbar strip above the canvas
  // (Option A home; its orientation styles live in tool-panel.ts, scoped to
  // #vs-toolbar), the rest one per dock tab.
  // B2 (T-S3): the Polygon button starts the click-by-click drawing mode on
  // the canvas instead of inserting the default hexagon.
  // B3 fase 1 (T-S5): the Path button does the same with straight segments
  // (M/L/Z) — same engine, different geometry committed on close.
  // B2 (T-S4): switching to another add tool deactivates an active session.
  new ToolPanel(
    {
      container: toolbarContainer,
      onStartPolygonDraw: () => canvas.startPolygonDraw(),
      onStartPathDraw: () => canvas.startPathDraw(),
      onToolChange: () => {
        if (canvas.getDrawMode() !== 'select') canvas.cancelDraw();
      },
    },
    graph,
    selection,
  );
  new ReferencePanel({ container: referencesPane }, graph, selection);
  new PropertyInspector({ container: attributesPane }, graph, selection);
  // T-L2 (plan/layers-and-naming.md B1): first dock tab — z-descending list
  // of shapes + reference images with two-way selection sync.
  new LayersPanel({ container: layersPane }, graph, selection);

  // Library (spec 04): store → service → panel; refresh once async init lands.
  const libraryStore = new LibraryStore(createDefaultLibraryBackend());
  const libraryService = new LibraryService(libraryStore, graph, selection);
  const libraryPanel = new LibraryPanel({ container: libraryPane }, libraryService);
  void libraryStore
    .init()
    .then(() => libraryPanel.refresh())
    .catch((err: unknown) => {
      // The panel stays empty, but the failure must not be silent.
      status.textContent = `Library failed to load: ${errorMessage(err)}`;
    });

  // ── UI redesign T2: workspace tabs + right dock ────────────────────────────
  // Tab/dock switches save Settings immediately (the graph `change` listener
  // below must not be the only save path — plan/ui-redesign.md, persistence).
  const persistSettings = (): void => {
    persistence.saveSettings({
      ...settings,
      zoom: canvas.getZoom(),
      panX: canvas.getPanX(),
      panY: canvas.getPanY(),
    });
  };

  // Runtime guards: storage is typed, but the JSON on disk may be legacy/corrupt.
  const activeMainTab: MainTab = settings.mainTab === 'preview' ? 'preview' : 'canvas';
  // T-L2: `'layers'` added to the guard — without it a saved Layers tab
  // would silently fall back to Attributes (plan/layers-and-naming.md §6).
  const activeDockTab: DockTab =
    settings.dockTab === 'layers' ||
    settings.dockTab === 'references' ||
    settings.dockTab === 'library'
      ? settings.dockTab
      : 'attributes';
  // T4 default semantics: `dockExpanded` defaults to `true`, so a stored
  // `true`/absent value means "no decision saved" (an explicit `true` is
  // indistinguishable from the default) → under 960px the dock starts
  // collapsed IN MEMORY ONLY. An explicit saved `false` is honored at every
  // width. Only a real toggle writes Settings, so a wide-viewport preference
  // is never overwritten by a narrow visit.
  const activeDockExpanded = settings.dockExpanded === false ? false : window.innerWidth >= 960;

  // Live visual state — can differ from the persisted value right after the
  // narrow-viewport override above, so the toggle reads THIS (otherwise its
  // first click would be a no-op).
  let dockExpandedNow = activeDockExpanded;

  const showMainTab = (tab: MainTab): void => {
    canvasPane.style.display = tab === 'canvas' ? 'flex' : 'none';
    previewPane.style.display = tab === 'preview' ? 'flex' : 'none';
  };

  // T3 activation hooks: a hidden pane (display:none) lays out at 0×0, so
  // re-fit/re-render right after showing it — Preview's fit() re-maps the
  // SVG onto the measured area, Canvas's refresh() re-runs its existing
  // render path (hit-testing then reads a valid getScreenCTM()).
  const activateMainTab = (tab: MainTab): void => {
    showMainTab(tab);
    if (tab === 'preview') {
      preview.fit();
    } else {
      canvas.refresh();
    }
  };

  const showDockTab = (tab: DockTab): void => {
    layersPane.style.display = tab === 'layers' ? 'flex' : 'none';
    attributesPane.style.display = tab === 'attributes' ? 'flex' : 'none';
    referencesPane.style.display = tab === 'references' ? 'flex' : 'none';
    libraryPane.style.display = tab === 'library' ? 'flex' : 'none';
  };

  const applyDockExpanded = (expanded: boolean): void => {
    dockBody.style.display = expanded ? 'flex' : 'none';
    dockTabsHost.style.display = expanded ? 'flex' : 'none';
    // No inline width here: CSS (layout.ts media queries) owns the dock's
    // width/position — JS only flips the class so the ≤1280px / <960px
    // rules (incl. the overlay drawer) can apply.
    dock.classList.toggle('vs-dock-collapsed', !expanded);
  };

  const mainTabBar = createTabBar<MainTab>({
    tabs: [
      { id: 'canvas', label: 'Canvas' },
      { id: 'preview', label: 'Preview' },
    ],
    active: activeMainTab,
    label: 'Workspace',
    onChange: (tab) => {
      activateMainTab(tab);
      settings = { ...settings, mainTab: tab };
      persistSettings();
    },
  });
  mainTabsHost.appendChild(mainTabBar);

  const dockTabBar = createTabBar<DockTab>({
    // T-L2: `Layers` FIRST (plan/layers-and-naming.md B1 — supersedes the
    // "4th tab at the end" note in tickets/022 and plan/ui-redesign.md).
    tabs: [
      { id: 'layers', label: 'Layers' },
      { id: 'attributes', label: 'Attributes' },
      { id: 'references', label: 'References' },
      { id: 'library', label: 'Library' },
    ],
    active: activeDockTab,
    label: 'Dock',
    onChange: (tab) => {
      showDockTab(tab);
      settings = { ...settings, dockTab: tab };
      persistSettings();
    },
  });
  dockTabsHost.appendChild(dockTabBar);

  // Dock collapse toggle (in the dock header, persisted).
  const dockToggle = document.createElement('button');
  dockToggle.type = 'button';
  dockToggle.id = 'vs-dock-toggle';
  dockToggle.style.cssText = `
    padding: 4px 8px; font-size: 13px; border: 1px solid #cbd5e1;
    border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer;
    flex-shrink: 0;
  `;
  const renderDockToggle = (expanded: boolean): void => {
    dockToggle.textContent = expanded ? '◀' : '▶';
    dockToggle.title = expanded ? 'Collapse dock' : 'Expand dock';
    dockToggle.setAttribute('aria-expanded', String(expanded));
  };
  dockToggle.addEventListener('click', () => {
    dockExpandedNow = !dockExpandedNow;
    settings = { ...settings, dockExpanded: dockExpandedNow };
    applyDockExpanded(dockExpandedNow);
    renderDockToggle(dockExpandedNow);
    persistSettings();
  });
  dockHeader.appendChild(dockToggle);

  // Apply the persisted state once at startup (same activation hooks).
  activateMainTab(activeMainTab);
  showDockTab(activeDockTab);
  applyDockExpanded(activeDockExpanded);
  renderDockToggle(activeDockExpanded);

  const exporter = new SvgExporter(graph);

  // Wire selection -> inspector/title.
  graph.addEventListener('selectionchange', (evt: Event) => {
    const e = evt as CustomEvent<SelectionChangeDetail>;
    const id = e.detail?.id;
    const refId = e.detail?.referenceId;
    const el = id ? graph.getElement(id) : undefined;
    if (el) {
      status.textContent = `Selected: ${el.type} (${el.id})`;
    } else if (refId) {
      status.textContent = `Selected: reference image (${refId})`;
    } else {
      status.textContent = 'Nothing selected';
    }
  });

  // Wire change -> autosave + preview + status.
  graph.addEventListener('change', () => {
    const saved = persistence.saveDocument(graph.getDocument());
    // Settings now also carry the tab/dock state → persist the whole snapshot
    // (zoom/pan refreshed from the canvas) so a reload restores every field.
    persistSettings();
    const doc = graph.getDocument();
    const hist = graph.getHistory();
    // A failed save (e.g. QuotaExceededError from a full localStorage) must
    // not be silent: the in-memory doc keeps working, but a reload would lose
    // it. Overwrite the status line with a clear warning; the next successful
    // save restores the normal status (so the warning self-clears).
    status.textContent = saved
      ? `Document: ${doc.metadata.title} · undo:${hist.undo} redo:${hist.redo}`
      : '⚠ Could not autosave (storage full) — export your work';
  });

  // Export dialog button in header (Phase 5 T4): opens the multi-format export
  // dialog. T-V3 (ticket 032) collapsed the header to a single `Export…`
  // button — the former direct `Export SVG` quick-path button was removed
  // (decision #1 = Rama A; empty-doc guard and default SVG format live in the
  // dialog, see src/host/ui/panels/export-dialog.ts).
  const exportDialog = new ExportDialog({ graph });
  const exportDialogBtn = document.createElement('button');
  exportDialogBtn.type = 'button';
  exportDialogBtn.id = 'vs-export-dialog-btn';
  exportDialogBtn.textContent = 'Export…';
  exportDialogBtn.className = 'vs-btn vs-btn--primary';
  exportDialogBtn.addEventListener('click', () => exportDialog.open(exportDialogBtn));

  // Save to library button in header (before Export…).
  const saveToLibraryBtn = document.createElement('button');
  saveToLibraryBtn.type = 'button';
  saveToLibraryBtn.id = 'vs-save-to-library';
  saveToLibraryBtn.textContent = 'Save to library';
  saveToLibraryBtn.className = 'vs-btn vs-btn--outline';
  saveToLibraryBtn.addEventListener('click', () => {
    const name = window.prompt('Save to library as:', libraryService.defaultDocumentName());
    if (name === null) return;
    void libraryService
      .saveCurrentDocument(name.trim() || undefined)
      .then((item) => {
        status.textContent = `Saved to library: "${item.name}"`;
      })
      .catch((err: unknown) => {
        status.textContent = `Could not save to library: ${errorMessage(err)}`;
      });
  });
  header.appendChild(saveToLibraryBtn);
  header.appendChild(exportDialogBtn);

  // Clear canvas button in header (destructive action).
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.textContent = 'Borrar todo';
  clearBtn.className = 'vs-btn vs-btn--danger';
  clearBtn.addEventListener('click', () => {
    const confirmed = window.confirm(
      '¿Borrar todos los elementos del canvas? Esta acción no se puede deshacer...',
    );
    if (!confirmed) return;
    graph.clearDocument();
    selection.clear();
    status.textContent = 'Canvas borrado';
  });
  header.appendChild(clearBtn);

  // Keyboard shortcuts: undo/redo/delete.
  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.isContentEditable
    ) {
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        graph.undo();
      }
      if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) {
        e.preventDefault();
        graph.redo();
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        // T-S4 (plan §6): while a draw session is active the session keys own
        // Supr — the canvas listener drops the LAST draft vertex and consumes
        // the key first; the selection is NEVER deleted from here.
        if (canvas.getDrawMode() !== 'select') return;
        const ids = selection.idsSnapshot;
        if (ids.length > 0) {
          // Whole-selection delete (Phase 4.6 A4): one transaction → one undo.
          graph.beginTransaction();
          for (const id of ids) {
            graph.removeElement(id);
          }
          graph.commitTransaction();
          selection.clear();
        } else if (selection.selectedReferenceId) {
          graph.removeReferenceImage(selection.selectedReferenceId);
          selection.clear();
        }
      }
    }
  });

  // T-V5 (Paso 4): al abrir, fit de la página completa con margen de 24px.
  // Se invoca AQUÍ, tras `activateMainTab`/`applyDockExpanded` y tras montar la
  // toolbar y los botones del header: antes de esto el pane aún estaba a media
  // altura (preview en el mismo flujo flex y toolbar vacía) y el rect del svg
  // medía 1022×343 en vez de 1022×616 → el zoom se calculaba contra un layout
  // inestable (margen real 43px en vez de 24). El zoom/pan persistido ya no se
  // restaura; Settings.zoom/panX/panY siguen guardándose — contrato de
  // storage.ts intacto. (Sin fit en resize ni cambios de tab: solo "al abrir".)
  canvas.fitToPage(24);

  // Expose for debugging / console.
  const vsDebug = {
    graph,
    selection,
    canvas,
    preview,
    exporter,
    persistence,
    library: libraryService,
    libraryStore,
    libraryPanel,
  };
  (window as unknown as { __vs: typeof vsDebug }).__vs = vsDebug;
}
