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
import { LibraryPanel } from './src/host/ui/panels/library-panel.js';
import { Preview } from './src/host/ui/preview.js';
import { SvgExporter } from './src/host/ui/export.js';
import { ExportDialog, EMPTY_DOCUMENT_MESSAGE } from './src/host/ui/panels/export-dialog.js';
import { LocalStorageAdapter } from './src/host/persistence/adapter.js';
import { LibraryStore } from './src/host/persistence/library-store.js';
import { createDefaultLibraryBackend } from './src/host/persistence/library-storage.js';
import { LibraryService } from './src/host/library/library-service.js';
import { createLayoutShell } from './src/host/ui/layout.js';
import { errorMessage } from './src/shared/errors.js';

/** Mount the full editor into #app. */
export function initApp(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('No #app element found in index.html');
  }

  // Layout shell (structure built by src/host/ui/layout.ts — identical DOM).
  const {
    shell,
    header,
    status,
    canvasContainer,
    previewContainer,
    toolsContainer,
    propsContainer,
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

  // Restore settings.
  const settings = persistence.loadSettings();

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
  canvas.setZoom(settings.zoom);
  canvas.setPan(settings.panX, settings.panY);

  const preview = new Preview({ container: previewContainer }, graph);

  new ToolPanel({ container: toolsContainer }, graph, selection);
  new ReferencePanel({ container: toolsContainer }, graph, selection);
  new PropertyInspector({ container: propsContainer }, graph, selection);

  // Library (spec 04): store → service → panel; refresh once async init lands.
  const libraryStore = new LibraryStore(createDefaultLibraryBackend());
  const libraryService = new LibraryService(libraryStore, graph, selection);
  const libraryPanel = new LibraryPanel({ container: toolsContainer }, libraryService);
  void libraryStore
    .init()
    .then(() => libraryPanel.refresh())
    .catch((err: unknown) => {
      // The panel stays empty, but the failure must not be silent.
      status.textContent = `Library failed to load: ${errorMessage(err)}`;
    });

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
    persistence.saveSettings({
      zoom: canvas.getZoom(),
      panX: canvas.getPanX(),
      panY: canvas.getPanY(),
    });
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

  // Export button in header.
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.textContent = 'Export SVG';
  exportBtn.style.cssText = `
    padding: 6px 12px; font-size: 13px; border: 1px solid #334155;
    border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer; margin-left: 10px;
  `;
  exportBtn.addEventListener('click', () => {
    // Empty document → clear message and NO download (spec 09: "empty document
    // → clear message instead of a corrupt file"). This direct button used to
    // download a blank SVG unconditionally — the `Export…` dialog had the
    // guard, the quick path did not (bug B2, Phase 5). Same rule as the
    // dialog: visible elements count; reference images never export here, so
    // they don't count either.
    const currentDoc = graph.getDocument();
    if (!currentDoc.elements.some((element) => element.visible)) {
      status.textContent = EMPTY_DOCUMENT_MESSAGE;
      return;
    }
    exporter.download({ filename: `${currentDoc.metadata.title}.svg` });
    status.textContent = 'Exported SVG';
    setTimeout(() => {
      const doc = graph.getDocument();
      const hist = graph.getHistory();
      status.textContent = `Document: ${doc.metadata.title} · undo:${hist.undo} redo:${hist.redo}`;
    }, 1500);
  });

  // Export dialog button in header (Phase 5 T4): opens the multi-format export
  // dialog. The direct `Export SVG` button above is kept as-is — quick-path
  // decision recorded in src/host/ui/panels/export-dialog.ts (plan/phase-05).
  const exportDialog = new ExportDialog({ graph });
  const exportDialogBtn = document.createElement('button');
  exportDialogBtn.type = 'button';
  exportDialogBtn.id = 'vs-export-dialog-btn';
  exportDialogBtn.textContent = 'Export…';
  exportDialogBtn.style.cssText = `
    padding: 6px 12px; font-size: 13px; border: 1px solid #334155;
    border-radius: 6px; background: #ffffff; color: #0f172a; cursor: pointer; margin-left: 10px;
  `;
  exportDialogBtn.addEventListener('click', () => exportDialog.open(exportDialogBtn));

  // Save to library button in header (before Export SVG).
  const saveToLibraryBtn = document.createElement('button');
  saveToLibraryBtn.type = 'button';
  saveToLibraryBtn.id = 'vs-save-to-library';
  saveToLibraryBtn.textContent = 'Save to library';
  saveToLibraryBtn.style.cssText = `
    padding: 6px 12px; font-size: 13px; border: 1px solid #2563eb;
    border-radius: 6px; background: #eff6ff; color: #0f172a; cursor: pointer; margin-left: 10px;
  `;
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
  header.appendChild(exportBtn);
  header.appendChild(exportDialogBtn);

  // Clear canvas button in header (destructive action).
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.textContent = 'Borrar todo';
  clearBtn.style.cssText = `
    padding: 6px 12px; font-size: 13px; border: 1px solid #ef4444;
    border-radius: 6px; background: #fef2f2; color: #991b1b; cursor: pointer; margin-left: 10px;
  `;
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
