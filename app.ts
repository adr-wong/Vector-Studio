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
import { LocalStorageAdapter } from './src/host/persistence/adapter.js';
import { LibraryStore } from './src/host/persistence/library-store.js';
import { createDefaultLibraryBackend } from './src/host/persistence/library-storage.js';
import { LibraryService } from './src/host/library/library-service.js';

/** Mount the full editor into #app. */
export function initApp(): void {
  const appRoot = document.getElementById('app');
  if (!appRoot) {
    throw new Error('No #app element found in index.html');
  }

  // Layout shell.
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

  const body = document.createElement('div');
  body.style.cssText = `
    display: flex; flex: 1; overflow: hidden; gap: 12px; padding: 12px;
  `;

  // Left: canvas.
  const left = document.createElement('div');
  left.style.cssText = `flex: 1 1 0; display: flex; flex-direction: column; gap: 10px; min-width: 300px; min-height: 0;`;
  const canvasLabel = document.createElement('div');
  canvasLabel.textContent = 'Canvas';
  canvasLabel.style.cssText =
    'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
  const canvasContainer = document.createElement('div');
  canvasContainer.style.cssText = 'flex: 1 1 0; height: 100%;';
  left.appendChild(canvasLabel);
  left.appendChild(canvasContainer);

  // Center: preview.
  const center = document.createElement('div');
  center.style.cssText = `flex: 1 1 0; display: flex; flex-direction: column; gap: 10px; min-width: 300px; min-height: 0;`;
  const previewLabel = document.createElement('div');
  previewLabel.textContent = 'Preview';
  previewLabel.style.cssText =
    'font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;';
  const previewContainer = document.createElement('div');
  previewContainer.style.cssText = 'flex: 1 1 0; height: 100%;';
  center.appendChild(previewLabel);
  center.appendChild(previewContainer);

  // Right: panels.
  const right = document.createElement('div');
  right.style.cssText = `display: flex; flex-direction: column; gap: 10px; width: 300px; flex-shrink: 0; min-height: 0; overflow: hidden;`;
  const toolsContainer = document.createElement('div');
  toolsContainer.style.cssText = `display: flex; flex-direction: column; gap: 8px; max-height: 60%; overflow-y: auto; min-height: 0;`;
  const propsContainer = document.createElement('div');
  propsContainer.style.cssText = `flex: 1 1 auto; overflow-y: auto; min-height: 0;`;
  right.appendChild(toolsContainer);
  right.appendChild(propsContainer);

  body.appendChild(left);
  body.appendChild(center);
  body.appendChild(right);
  shell.appendChild(body);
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
      status.textContent = `Library failed to load: ${err instanceof Error ? err.message : String(err)}`;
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
    exporter.download({ filename: `${graph.getDocument().metadata.title}.svg` });
    status.textContent = 'Exported SVG';
    setTimeout(() => {
      const doc = graph.getDocument();
      const hist = graph.getHistory();
      status.textContent = `Document: ${doc.metadata.title} · undo:${hist.undo} redo:${hist.redo}`;
    }, 1500);
  });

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
        status.textContent = `Could not save to library: ${err instanceof Error ? err.message : String(err)}`;
      });
  });
  header.appendChild(saveToLibraryBtn);
  header.appendChild(exportBtn);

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
        const id = selection.primary;
        if (id) {
          graph.removeElement(id);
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
