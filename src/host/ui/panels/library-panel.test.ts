/**
 * src/host/ui/panels/library-panel.test.ts — Phase 4 library panel UI: shell
 * render, tab switching, search, every row/primary action (save doc / shape /
 * preset, open, insert, apply, update, rename, duplicate, delete), the
 * built-in shape preset grid, export (single + selected + all) and import
 * (valid + invalid JSON).
 *
 * Real stack throughout: MemoryLibraryBackend → LibraryStore → DocumentGraph →
 * Selection → LibraryService → LibraryPanel (no service mocks), with only the
 * browser edges stubbed: window.prompt / window.confirm, URL.createObjectURL /
 * revokeObjectURL, the anchor click, and the file input's `files`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryLibraryBackend } from '../../persistence/library-storage.js';
import { LibraryStore } from '../../persistence/library-store.js';
import { DocumentGraph } from '../../scene-graph/graph.js';
import { Selection } from '../../scene-graph/selection.js';
import { LibraryService } from '../../library/library-service.js';
import { LibraryPanel } from './library-panel.js';
import type { LibraryFile } from '../../../shared/library.js';

/** jsdom has no URL.createObjectURL — captured originals for afterEach. */
const ORIGINAL_CREATE_OBJECT_URL = URL.createObjectURL;
const ORIGINAL_REVOKE_OBJECT_URL = URL.revokeObjectURL;

describe('LibraryPanel', () => {
  let graph: DocumentGraph;
  let selection: Selection;
  let service: LibraryService;
  let panel: LibraryPanel;
  let container: HTMLDivElement;

  /** Blob URLs created since the test started (one per download click). */
  let createdUrls: string[];
  /** `download` attribute read from each mocked anchor click, in order. */
  let clickedDownloads: string[];

  beforeEach(async () => {
    const store = new LibraryStore(new MemoryLibraryBackend());
    await store.init();

    graph = new DocumentGraph();
    graph.createDocument();
    selection = new Selection();
    service = new LibraryService(store, graph, selection);

    container = document.createElement('div');
    document.body.appendChild(container);
    panel = new LibraryPanel({ container }, service);

    // Browser-edge stubs shared by every test.
    createdUrls = [];
    clickedDownloads = [];
    URL.createObjectURL = () => {
      const url = `blob:test-${createdUrls.length}`;
      createdUrls.push(url);
      return url;
    };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownloads.push(this.download);
    });
  });

  afterEach(() => {
    URL.createObjectURL = ORIGINAL_CREATE_OBJECT_URL;
    URL.revokeObjectURL = ORIGINAL_REVOKE_OBJECT_URL;
    vi.restoreAllMocks();
    container.remove();
  });

  /* ------------------------------------------------------------------ */
  /* Helpers                                                            */
  /* ------------------------------------------------------------------ */

  function q<T extends Element>(selector: string): T {
    const node = container.querySelector<T>(selector);
    if (node === null) throw new Error(`Missing element: ${selector}`);
    return node;
  }

  /** Saved-item rows currently rendered in the list. */
  function rows(): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>('[data-lib-id]'));
  }

  /** Display name of a row (the thumbnail's alt text mirrors the name). */
  function rowName(row: HTMLElement): string {
    return row.querySelector('img')?.alt ?? '';
  }

  /** The row's action button (`data-action`). */
  function rowButton(row: HTMLElement, action: string): HTMLButtonElement {
    const button = row.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (button === null) throw new Error(`Row has no action "${action}"`);
    return button;
  }

  function clickTab(tab: 'documents' | 'shapes' | 'presets'): void {
    q<HTMLButtonElement>(`#vs-lib-tabs [data-tab="${tab}"]`).click();
  }

  function statusText(): string {
    return q<HTMLElement>('#vs-lib-status').textContent ?? '';
  }

  /** Simulate the user picking a file in the hidden import input. */
  function pickLibraryFile(json: string): void {
    const input = q<HTMLInputElement>('#vs-lib-file');
    Object.defineProperty(input, 'files', {
      value: [new File([json], 'lib.json', { type: 'application/json' })],
      configurable: true,
    });
    input.dispatchEvent(new Event('change'));
  }

  /* ------------------------------------------------------------------ */
  /* 1. Initial render                                                  */
  /* ------------------------------------------------------------------ */

  it('renders the shell: 3 tabs, search, save-doc action, empty state', () => {
    expect(container.querySelector('#vs-lib-panel')).not.toBeNull();
    // T-V6: el dock es el panel; ya no se repite el título de la pestaña.
    expect(container.querySelector('#vs-lib-panel h3')).toBeNull();

    const tabs = container.querySelectorAll('#vs-lib-tabs button');
    expect(tabs.length).toBe(3);
    expect(Array.from(tabs).map((b) => b.textContent)).toEqual(['Documents', 'Shapes', 'Presets']);

    expect(container.querySelector('#vs-lib-search')).not.toBeNull();
    expect(container.querySelector('#vs-lib-save-doc')).not.toBeNull();
    expect(container.querySelector('#vs-lib-import')).not.toBeNull();
    expect(container.querySelector('#vs-lib-export-all')).not.toBeNull();
    expect(container.querySelector('#vs-lib-status')).not.toBeNull();

    const list = q<HTMLElement>('#vs-lib-list');
    expect(list.textContent).toContain('No saved documents');

    // refresh() re-renders in place (no duplicated roots).
    panel.refresh();
    expect(container.querySelectorAll('#vs-lib-panel').length).toBe(1);
    expect(container.querySelectorAll('#vs-lib-list').length).toBe(1);
  });

  /* ------------------------------------------------------------------ */
  /* 2. Tab switching                                                   */
  /* ------------------------------------------------------------------ */

  it('switches tabs: shapes shows save-shape + built-in grid, presets shows save-preset', () => {
    clickTab('shapes');
    expect(container.querySelector('#vs-lib-save-shape')).not.toBeNull();
    expect(container.querySelector('#vs-lib-save-doc')).toBeNull();

    const cells = container.querySelectorAll('#vs-lib-presets-grid [data-preset-id]');
    expect(cells.length).toBeGreaterThanOrEqual(16);
    for (const cell of cells) {
      expect(cell.getAttribute('data-preset-id')).toBeTruthy();
      const img = cell.querySelector('img');
      expect(img).not.toBeNull();
      expect(img?.getAttribute('src')?.startsWith('data:image/svg+xml')).toBe(true);
    }

    clickTab('presets');
    expect(container.querySelector('#vs-lib-save-preset')).not.toBeNull();
    expect(container.querySelector('#vs-lib-save-shape')).toBeNull();
    expect(container.querySelector('#vs-lib-save-doc')).toBeNull();
  });

  /* ------------------------------------------------------------------ */
  /* 3. Save current document                                           */
  /* ------------------------------------------------------------------ */

  it('saves the current document through the prompt', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('My Doc');
    q<HTMLButtonElement>('#vs-lib-save-doc').click();

    await vi.waitFor(() => expect(rows().length).toBe(1));
    const row = rows()[0];
    expect(row.getAttribute('data-lib-kind')).toBe('document');
    expect(rowName(row)).toBe('My Doc');
    expect(row.querySelector('img')?.getAttribute('src')?.startsWith('data:')).toBe(true);
    await vi.waitFor(() => expect(statusText()).toContain('Saved to library: "My Doc"'));
  });

  /* ------------------------------------------------------------------ */
  /* 4. Search                                                          */
  /* ------------------------------------------------------------------ */

  it('filters the list with the search query and restores it when cleared', async () => {
    await service.saveCurrentDocument('Alpha');
    await service.saveCurrentDocument('Beta');
    expect(rows().length).toBe(2);

    const input = q<HTMLInputElement>('#vs-lib-search');
    input.value = 'alp';
    input.dispatchEvent(new Event('input'));
    expect(rows().length).toBe(1);
    expect(rowName(rows()[0])).toBe('Alpha');

    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(rows().length).toBe(2);
    const names = rows().map(rowName);
    expect(names).toContain('Alpha');
    expect(names).toContain('Beta');
  });

  /* ------------------------------------------------------------------ */
  /* 5. Rename                                                          */
  /* ------------------------------------------------------------------ */

  it('renames an item through the prompt', async () => {
    await service.saveCurrentDocument('Old Name');
    vi.spyOn(window, 'prompt').mockReturnValue('New Name');

    rowButton(rows()[0], 'rename').click();

    await vi.waitFor(() => expect(rowName(rows()[0])).toBe('New Name'));
    await vi.waitFor(() => expect(statusText()).toContain('Renamed to "New Name"'));
  });

  /* ------------------------------------------------------------------ */
  /* 6. Duplicate                                                       */
  /* ------------------------------------------------------------------ */

  it('duplicates an item as "<name> (2)"', async () => {
    // Fixed clock → identical timestamps → name-ascending tie-break keeps the
    // original first and the copy second (deterministic ordering).
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    await service.saveCurrentDocument('Solo');
    expect(rows().length).toBe(1);

    rowButton(rows()[0], 'duplicate').click();

    await vi.waitFor(() => expect(rows().length).toBe(2));
    expect(rowName(rows()[1])).toBe('Solo (2)');
    await vi.waitFor(() => expect(statusText()).toContain('Duplicated as "Solo (2)"'));
  });

  /* ------------------------------------------------------------------ */
  /* 7. Delete                                                          */
  /* ------------------------------------------------------------------ */

  it('deletes only after confirmation', async () => {
    await service.saveCurrentDocument('Doomed');
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    rowButton(rows()[0], 'delete').click();
    expect(rows().length).toBe(1);
    expect(statusText()).not.toContain('Deleted');

    confirmSpy.mockReturnValue(true);
    rowButton(rows()[0], 'delete').click();
    await vi.waitFor(() => expect(rows().length).toBe(0));
    await vi.waitFor(() => expect(statusText()).toContain('Deleted "Doomed"'));
  });

  /* ------------------------------------------------------------------ */
  /* 7b. Update / overwrite (ticket 025)                                */
  /* ------------------------------------------------------------------ */

  it('updates a saved document only after confirmation', async () => {
    graph.addElement('rect');
    await service.saveCurrentDocument('Doc');
    const id = rows()[0].getAttribute('data-lib-id');
    if (id === null) throw new Error('row has no data-lib-id');

    // Declined confirmation → nothing overwritten, no status.
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    rowButton(rows()[0], 'update').click();
    expect(statusText()).not.toContain('Updated');
    const before = service.get(id);
    if (before?.kind !== 'document') throw new Error('expected a document item');
    expect(before.content.elements).toHaveLength(1);

    // Confirmed → the saved item now mirrors the edited working document.
    confirmSpy.mockReturnValue(true);
    graph.addElement('ellipse');
    rowButton(rows()[0], 'update').click();

    await vi.waitFor(() => expect(statusText()).toContain('Updated "Doc"'));
    const stored = service.get(id);
    if (stored?.kind !== 'document') throw new Error('expected a document item');
    expect(stored.content.elements).toHaveLength(2);
    expect(rows().length).toBe(1); // same item, no duplicate created
  });

  /* ------------------------------------------------------------------ */
  /* 8. Insert a saved document                                         */
  /* ------------------------------------------------------------------ */

  it('inserts a saved document into the current document', async () => {
    graph.addElement('rect');
    await service.saveCurrentDocument('WithRect');
    const before = graph.getDocument().elements.length;
    expect(before).toBe(1);

    rowButton(rows()[0], 'insert').click();

    expect(graph.getDocument().elements.length).toBe(before + 1);
    expect(statusText()).toContain('Inserted 1');
  });

  /* ------------------------------------------------------------------ */
  /* 9. Open a saved document                                           */
  /* ------------------------------------------------------------------ */

  it('opens a saved document, replacing the current one', async () => {
    graph.addElement('rect');
    graph.addElement('ellipse');
    await service.saveCurrentDocument('TwoEls');
    graph.clearDocument();
    expect(graph.getDocument().elements.length).toBe(0);

    rowButton(rows()[0], 'open').click();

    expect(graph.getDocument().elements.length).toBe(2);
    expect(statusText()).toContain('Opened');
  });

  /* ------------------------------------------------------------------ */
  /* 10. Built-in shape preset                                          */
  /* ------------------------------------------------------------------ */

  it('inserts a built-in shape preset from the grid', () => {
    clickTab('shapes');
    const cell = q<HTMLElement>('#vs-lib-presets-grid [data-preset-id]');
    const before = graph.getDocument().elements.length;

    cell.click();

    expect(graph.getDocument().elements.length).toBeGreaterThanOrEqual(before + 1);
    expect(statusText()).toContain('Inserted preset');
  });

  it('filters the built-in grid down to the 4 path templates (ticket 050 D2)', () => {
    clickTab('shapes');
    const search = q<HTMLInputElement>('#vs-lib-search');
    search.value = 'path';
    search.dispatchEvent(new Event('input'));

    const cells = Array.from(container.querySelectorAll('#vs-lib-presets-grid [data-preset-id]'));
    expect(cells.map((cell) => cell.getAttribute('data-preset-id'))).toEqual([
      'path-rounded-rect',
      'path-star',
      'path-heart',
      'path-arrow',
    ]);
    // Preview = the SAME preset.svg the insert flow parses (ticket 024/028).
    for (const cell of cells) {
      const src = cell.querySelector('img')?.getAttribute('src') ?? '';
      expect(src.startsWith('data:image/svg+xml')).toBe(true);
    }
  });

  /* ------------------------------------------------------------------ */
  /* 10b. Built-in animation preset (plan T-B2)                          */
  /* ------------------------------------------------------------------ */

  it('applies the built-in Vaivén preset from the presets grid', () => {
    const target = graph.addElement('rect');
    selection.select(target.id);
    clickTab('presets');

    const cell = q<HTMLElement>('#vs-lib-presets-grid [data-anim-preset-id="vaiven"]');
    cell.click();

    const applied = graph.getAnimations(target.id);
    expect(applied).toHaveLength(1);
    expect(applied[0].type).toBe('rotate');
    expect(applied[0].timing.alternate).toBe(true);
    expect(applied[0].timing.repeat).toBe('infinite');
    expect(statusText()).toContain('Applied built-in preset "Vaivén"');

    // The shape grid contract is untouched: no shape cells on this tab.
    expect(container.querySelectorAll('#vs-lib-presets-grid [data-preset-id]').length).toBe(0);
  });

  it('reports a missing target when applying a built-in preset with no selection', () => {
    clickTab('presets');
    const cell = q<HTMLElement>('#vs-lib-presets-grid [data-anim-preset-id="vaiven"]');

    cell.click();

    expect(statusText()).toContain('Select a target element first');
  });

  /* ------------------------------------------------------------------ */
  /* 11. Save selection as shape + insert                               */
  /* ------------------------------------------------------------------ */

  it('saves the selection as a shape and re-inserts it with identical geometry', async () => {
    const rect = graph.addElement('rect');
    graph.restyleElement(rect.id, { x: 12, y: 34, width: 56, height: 78 });
    selection.select(rect.id);

    clickTab('shapes');
    vi.spyOn(window, 'prompt').mockReturnValue('Duo');
    q<HTMLButtonElement>('#vs-lib-save-shape').click();

    await vi.waitFor(() => expect(rows().length).toBe(1));
    expect(rowName(rows()[0])).toBe('Duo');
    await vi.waitFor(() => expect(statusText()).toContain('Saved shape: "Duo"'));

    // Insert into a blank document: the geometry must come back unchanged.
    graph.createDocument();
    expect(graph.getDocument().elements.length).toBe(0);
    rowButton(rows()[0], 'insert').click();

    const elements = graph.getDocument().elements;
    expect(elements.length).toBe(1);
    expect(elements[0].properties.x).toBe(12);
    expect(elements[0].properties.y).toBe(34);
    expect(elements[0].properties.width).toBe(56);
    expect(elements[0].properties.height).toBe(78);
  });

  /* ------------------------------------------------------------------ */
  /* 12. Save animation preset + apply                                  */
  /* ------------------------------------------------------------------ */

  it('saves an animation preset and applies it to another element', async () => {
    const a = graph.addElement('rect');
    const b = graph.addElement('ellipse');
    const added = graph.addAnimation(a.id, {
      type: 'opacity',
      from: 0,
      to: 1,
      timing: { durationMs: 1000, delayMs: 0, repeat: 1, easing: 'ease' },
    });
    expect(added).not.toBeNull();
    selection.select(a.id);

    clickTab('presets');
    vi.spyOn(window, 'prompt').mockReturnValue('Fade');
    q<HTMLButtonElement>('#vs-lib-save-preset').click();

    await vi.waitFor(() => expect(rows().length).toBe(1));
    expect(rowName(rows()[0])).toBe('Fade');
    await vi.waitFor(() => expect(statusText()).toContain('Saved preset: "Fade"'));

    selection.select(b.id);
    rowButton(rows()[0], 'apply').click();

    expect(graph.getAnimations(b.id).length).toBe(1);
    expect(statusText()).toContain('applied');
  });

  /* ------------------------------------------------------------------ */
  /* 13. Export single + all                                            */
  /* ------------------------------------------------------------------ */

  it('exports one item and the whole library with the right filenames', async () => {
    await service.saveCurrentDocument('My Doc');

    rowButton(rows()[0], 'export').click();
    await vi.waitFor(() => expect(clickedDownloads.length).toBe(1));
    expect(createdUrls.length).toBe(1);
    expect(clickedDownloads[0].endsWith('.library.json')).toBe(true);

    q<HTMLButtonElement>('#vs-lib-export-all').click();
    await vi.waitFor(() => expect(clickedDownloads.length).toBe(2));
    expect(createdUrls.length).toBe(2);
    expect(clickedDownloads[1]).toBe('vector-studio-library.json');
    await vi.waitFor(() => expect(statusText()).toContain('Exported 1 item(s)'));
  });

  /* ------------------------------------------------------------------ */
  /* 14. Import (valid + invalid JSON)                                  */
  /* ------------------------------------------------------------------ */

  it('imports a valid library file and rejects malformed JSON', async () => {
    const file: LibraryFile = {
      format: 'vector-studio-library',
      version: 1,
      exportedAt: 1_700_000_000_000,
      items: [
        {
          id: 'imported-doc',
          name: 'Imported Doc',
          kind: 'document',
          createdAt: 1,
          updatedAt: 2,
          thumbnail:
            'data:image/svg+xml;charset=utf-8,%3Csvg xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E',
          content: {
            id: 'doc_imported',
            width: 400,
            height: 300,
            elements: [],
            referenceImages: [],
            metadata: { title: 'Imported', created: 1, modified: 2 },
          },
        },
      ],
    };

    pickLibraryFile(JSON.stringify(file));
    await vi.waitFor(() => expect(rows().length).toBe(1));
    expect(rowName(rows()[0])).toBe('Imported Doc');
    await vi.waitFor(() => expect(statusText()).toContain('Imported 1'));

    // Malformed JSON: status reports it, the list is untouched.
    pickLibraryFile('{oops');
    await vi.waitFor(() => expect(statusText()).toContain('not a valid library file'));
    expect(rows().length).toBe(1);
    expect(rowName(rows()[0])).toBe('Imported Doc');
  });

  /* ------------------------------------------------------------------ */
  /* 15. Save shape with an empty selection                             */
  /* ------------------------------------------------------------------ */

  it('reports an empty selection when saving a shape', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('Nothing');
    clickTab('shapes');

    q<HTMLButtonElement>('#vs-lib-save-shape').click();

    await vi.waitFor(() => expect(statusText()).toContain('Select one or more elements'));
    expect(rows().length).toBe(0);
  });

  /* ------------------------------------------------------------------ */
  /* 16. Export selected (multi-select checkboxes)                       */
  /* ------------------------------------------------------------------ */

  it('exports the checked items as one selection file and clears the selection', async () => {
    await service.saveCurrentDocument('One');
    await service.saveCurrentDocument('Two');
    expect(rows().length).toBe(2);

    const exportSelectedBtn = q<HTMLButtonElement>('#vs-lib-export-selected');
    expect(exportSelectedBtn.textContent).toBe('Export selected (0)');
    expect(exportSelectedBtn.disabled).toBe(true);

    const checkboxes = (): HTMLInputElement[] =>
      Array.from(container.querySelectorAll<HTMLInputElement>('[data-lib-select]'));
    expect(checkboxes().length).toBe(2);

    // Checking updates label + enabled state WITHOUT triggering row actions
    // (the checkbox is its own element — no row-level click handler fires).
    checkboxes()[0].click();
    checkboxes()[1].click();
    expect(exportSelectedBtn.textContent).toBe('Export selected (2)');
    expect(exportSelectedBtn.disabled).toBe(false);
    expect(clickedDownloads).toHaveLength(0);
    expect(statusText()).toBe('');

    exportSelectedBtn.click();
    await vi.waitFor(() => expect(clickedDownloads.length).toBe(1));
    expect(createdUrls.length).toBe(1);
    expect(clickedDownloads[0]).toBe('vector-studio-selection.json');
    await vi.waitFor(() => expect(statusText()).toContain('Exported 2'));

    // Selection cleared → button back to (0)/disabled, checkboxes unchecked.
    expect(exportSelectedBtn.disabled).toBe(true);
    expect(exportSelectedBtn.textContent).toBe('Export selected (0)');
    expect(checkboxes().every((box) => !box.checked)).toBe(true);

    // Unchecking one of two → label "(1)".
    checkboxes()[0].click();
    checkboxes()[1].click();
    expect(exportSelectedBtn.textContent).toBe('Export selected (2)');
    checkboxes()[1].click();
    expect(exportSelectedBtn.textContent).toBe('Export selected (1)');
    expect(exportSelectedBtn.disabled).toBe(false);
  });
});
