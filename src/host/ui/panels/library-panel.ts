/**
 * host/ui/panels/library-panel.ts — Library panel (spec 04 UI): browse the
 * saved documents / shapes / animation presets, run every spec-04 operation
 * through {@link LibraryService}, import/export library files, insert the
 * built-in shape presets, and apply the built-in animation presets (T-B2).
 *
 * The panel owns NO model logic: it renders `service.search(...)` and
 * forwards clicks to the service, so the store's `change` events (via
 * `service.subscribe`) drive every re-render. The tab bar, the search input
 * and the status line are built ONCE and kept across renders (typing keeps
 * focus); only the dynamic sections (primary action, list, presets grid) are
 * rebuilt.
 *
 * Strict TypeScript. No `any`.
 */

import type { LibraryItem, LibraryItemKind } from '../../../shared/library.js';
import { ANIMATION_PRESETS } from '../../../shared/animation-presets.js';
import { SHAPE_PRESETS } from '../../../shared/shape-presets.js';
import {
  animationPresetThumbnail,
  toSvgDataUrl,
  type LibraryService,
} from '../../library/library-service.js';
import { downloadJson, slugify } from '../download.js';
import { errorMessage } from '../../../shared/errors.js';

export interface LibraryPanelOptions {
  container: HTMLElement;
}

/** The three library tabs. */
type LibraryTab = 'documents' | 'shapes' | 'presets';

/** Item kind shown by each tab. */
const TAB_KIND: Readonly<Record<LibraryTab, LibraryItemKind>> = {
  documents: 'document',
  shapes: 'shape',
  presets: 'animation-preset',
};

/** Row actions available per item kind (spec-04 function table + ticket 025 'update'). */
type ItemAction =
  'open' | 'insert' | 'apply' | 'update' | 'rename' | 'duplicate' | 'export' | 'delete';

const ACTIONS: Readonly<Record<LibraryItemKind, readonly ItemAction[]>> = {
  document: ['open', 'insert', 'update', 'rename', 'duplicate', 'export', 'delete'],
  shape: ['insert', 'rename', 'duplicate', 'export', 'delete'],
  'animation-preset': ['apply', 'rename', 'duplicate', 'export', 'delete'],
};

/** Acción visible en la tarjeta; el resto va al menú ⋯ (T-V7). */
const VISIBLE_ACTION: Readonly<Record<LibraryItemKind, ItemAction>> = {
  document: 'insert', // DECISIÓN #7 = A: 'insert'
  shape: 'insert',
  'animation-preset': 'apply',
};

const ACTION_LABELS: Readonly<Record<ItemAction, string>> = {
  open: 'Open',
  insert: 'Insert',
  apply: 'Apply',
  update: 'Update',
  rename: 'Rename',
  duplicate: 'Duplicate',
  export: 'Export',
  delete: 'Delete',
};

/** Empty-list message per tab (shown when the search query is empty). */
const EMPTY_TEXT: Readonly<Record<LibraryTab, string>> = {
  documents: 'No saved documents yet. Use "Save current document…" to add one.',
  shapes: 'No saved shapes yet. Select elements and save them as a shape.',
  presets: 'No animation presets yet. Select an animated element and save a preset.',
};

/** Read a file into text via FileReader (async in jsdom as in browsers). */
function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        resolve(result);
      } else {
        reject(new Error('Could not read the file as text.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onabort = () => reject(new Error('Reading the file was cancelled.'));
    reader.readAsText(file);
  });
}

export class LibraryPanel {
  private readonly root: HTMLElement;
  private readonly tabButtons: HTMLButtonElement[] = [];
  private readonly actionRow: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly presetsSection: HTMLElement;
  private readonly presetsGrid: HTMLElement;
  private readonly presetsHeading: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly fileInput: HTMLInputElement;
  private readonly exportSelectedBtn: HTMLButtonElement;

  private activeTab: LibraryTab = 'documents';
  private query = '';
  /** Ids checked via the row checkboxes (source of truth for re-renders). */
  private readonly selectedIds = new Set<string>();

  constructor(
    options: LibraryPanelOptions,
    private readonly service: LibraryService,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'vs-lib-panel';
    this.root.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px;
      min-width: 200px;
    `;

    // Tab bar.
    const tabs = document.createElement('div');
    tabs.id = 'vs-lib-tabs';
    tabs.style.cssText = 'display: flex; gap: 6px;';
    tabs.setAttribute('role', 'tablist');
    (Object.keys(TAB_KIND) as LibraryTab[]).forEach((tab) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'vs-subtab';
      button.setAttribute('role', 'tab');
      button.dataset.tab = tab;
      button.textContent =
        tab === 'documents' ? 'Documents' : tab === 'shapes' ? 'Shapes' : 'Presets';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.activeTab = tab;
        this.render();
      });
      this.tabButtons.push(button);
      tabs.appendChild(button);
    });
    this.root.appendChild(tabs);

    // Search input (persistent: typing must keep focus across re-renders).
    this.searchInput = document.createElement('input');
    this.searchInput.id = 'vs-lib-search';
    this.searchInput.type = 'search';
    this.searchInput.placeholder = 'Search by name…';
    this.searchInput.style.cssText =
      'padding: 6px 8px; font-size: 13px; border: 1px solid #cbd5e1; ' +
      'border-radius: 6px; background: #ffffff; color: #0f172a;';
    this.searchInput.addEventListener('input', () => {
      this.query = this.searchInput.value;
      this.render();
    });
    this.root.appendChild(this.searchInput);

    // Primary action row (rebuilt per tab).
    this.actionRow = document.createElement('div');
    this.actionRow.style.cssText = 'display: flex; gap: 6px;';
    this.root.appendChild(this.actionRow);

    // Saved items list.
    this.listEl = document.createElement('div');
    this.listEl.id = 'vs-lib-list';
    this.listEl.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';
    this.root.appendChild(this.listEl);

    // Built-in presets (shapes + presets tabs only, BELOW the saved list).
    this.presetsSection = document.createElement('div');
    this.presetsSection.style.cssText =
      'display: flex; flex-direction: column; gap: 6px; border-top: 1px solid #cbd5e1; padding-top: 8px;';
    const presetsHeading = document.createElement('h4');
    presetsHeading.textContent = 'Built-in presets';
    presetsHeading.className = 'vs-section-title';
    this.presetsHeading = presetsHeading;
    this.presetsSection.appendChild(presetsHeading);
    this.presetsGrid = document.createElement('div');
    this.presetsGrid.id = 'vs-lib-presets-grid';
    this.presetsGrid.style.cssText =
      'display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px;';
    this.presetsSection.appendChild(this.presetsGrid);
    this.root.appendChild(this.presetsSection);

    // Status line.
    this.statusEl = document.createElement('div');
    this.statusEl.id = 'vs-lib-status';
    this.statusEl.style.cssText = 'font-size: 12px; color: #475569; min-height: 16px;';
    this.root.appendChild(this.statusEl);

    // Footer: import + export-all, plus the hidden file input.
    const footer = document.createElement('div');
    footer.style.cssText = 'display: flex; gap: 6px;';
    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.id = 'vs-lib-import';
    importBtn.textContent = 'Import…';
    importBtn.className = 'vs-btn';
    const exportAllBtn = document.createElement('button');
    exportAllBtn.type = 'button';
    exportAllBtn.id = 'vs-lib-export-all';
    exportAllBtn.textContent = 'Export library';
    exportAllBtn.className = 'vs-btn';
    const exportSelectedBtn = document.createElement('button');
    exportSelectedBtn.type = 'button';
    exportSelectedBtn.id = 'vs-lib-export-selected';
    exportSelectedBtn.textContent = 'Export selected (0)';
    exportSelectedBtn.disabled = true;
    exportSelectedBtn.className = 'vs-btn';
    this.exportSelectedBtn = exportSelectedBtn;
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.id = 'vs-lib-file';
    this.fileInput.accept = '.json,application/json';
    this.fileInput.style.display = 'none';
    importBtn.addEventListener('click', (event) => {
      event.preventDefault();
      this.fileInput.click();
    });
    exportAllBtn.addEventListener('click', (event) => {
      event.preventDefault();
      this.runGuarded(() => this.exportAll(), 'Export failed');
    });
    exportSelectedBtn.addEventListener('click', (event) => {
      event.preventDefault();
      if (this.selectedIds.size === 0) return;
      this.runGuarded(() => this.exportSelected(), 'Export failed');
    });
    this.fileInput.addEventListener('change', () => this.onFilePicked());
    footer.appendChild(importBtn);
    footer.appendChild(exportAllBtn);
    footer.appendChild(exportSelectedBtn);
    this.root.appendChild(footer);
    this.root.appendChild(this.fileInput);

    options.container.appendChild(this.root);

    service.subscribe(() => this.render());
    this.render();
  }

  /** Public re-render (used after the async store init resolves). */
  refresh(): void {
    this.render();
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                          */
  /* ------------------------------------------------------------------ */

  /** Rebuild the dynamic sections (tab state and search value are kept). */
  private render(): void {
    for (const button of this.tabButtons) {
      button.setAttribute('aria-selected', String(button.dataset.tab === this.activeTab));
    }

    this.actionRow.replaceChildren();
    this.actionRow.appendChild(this.buildPrimaryAction());

    this.renderList();

    if (this.activeTab === 'shapes') {
      this.presetsSection.style.display = '';
      this.presetsHeading.textContent = 'Built-in presets';
      this.renderPresets();
    } else if (this.activeTab === 'presets') {
      this.presetsSection.style.display = '';
      this.presetsHeading.textContent = 'Built-in animation presets';
      this.renderAnimationPresets();
    } else {
      this.presetsSection.style.display = 'none';
      this.presetsGrid.replaceChildren();
    }

    this.updateExportSelected();
  }

  /** The tab's primary action button (save-document / save-shape / save-preset). */
  private buildPrimaryAction(): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.cssText =
      'flex: 1 1 auto; padding: 7px 10px; font-size: 13px; font-weight: 600; ' +
      'border: 1px solid #2563eb; border-radius: 6px; background: #eff6ff; ' +
      'color: #0f172a; cursor: pointer;';
    if (this.activeTab === 'documents') {
      button.id = 'vs-lib-save-doc';
      button.textContent = 'Save current document…';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.runGuarded(() => this.saveDocument(), 'Save failed');
      });
    } else if (this.activeTab === 'shapes') {
      button.id = 'vs-lib-save-shape';
      button.textContent = 'Save selection as shape…';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.runGuarded(() => this.saveShape(), 'Save failed');
      });
    } else {
      button.id = 'vs-lib-save-preset';
      button.textContent = 'Save animation preset…';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.runGuarded(() => this.savePreset(), 'Save failed');
      });
    }
    return button;
  }

  /** Rebuild the saved-items list for the active tab and search query. */
  private renderList(): void {
    this.listEl.replaceChildren();
    const items = this.service.search(this.query, TAB_KIND[this.activeTab]);
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.id = 'vs-lib-empty';
      empty.textContent =
        this.query.trim() === '' ? EMPTY_TEXT[this.activeTab] : 'No items match your search.';
      empty.style.cssText = 'color: #64748b; font-size: 13px; font-style: italic;';
      this.listEl.appendChild(empty);
      return;
    }
    for (const item of items) {
      this.listEl.appendChild(this.buildItem(item));
    }
  }

  /** One saved-item row: thumbnail, name, timestamp, action buttons. */
  private buildItem(item: LibraryItem): HTMLElement {
    const row = document.createElement('div');
    row.setAttribute('data-lib-id', item.id);
    row.setAttribute('data-lib-kind', item.kind);
    row.style.cssText =
      'display: flex; gap: 8px; padding: 8px; border: 1px solid #cbd5e1; ' +
      'border-radius: 6px; background: #ffffff; align-items: flex-start; ' +
      'position: relative;';

    // Selection checkbox (multi-export). It is its own element — clicking it
    // never reaches the row's action buttons — and the set is the source of
    // truth, so re-renders rebuild the checked state from `selectedIds`.
    const select = document.createElement('input');
    select.type = 'checkbox';
    select.setAttribute('data-lib-select', '');
    select.checked = this.selectedIds.has(item.id);
    select.title = 'Select for export';
    select.style.cssText = 'flex-shrink: 0; margin-top: 2px; cursor: pointer;';
    select.addEventListener('change', () => {
      if (select.checked) {
        this.selectedIds.add(item.id);
      } else {
        this.selectedIds.delete(item.id);
      }
      this.updateExportSelected();
    });

    const thumb = document.createElement('img');
    thumb.src = item.thumbnail;
    thumb.alt = item.name;
    thumb.style.cssText =
      'width: 48px; height: 48px; object-fit: contain; border: 1px solid #cbd5e1; flex-shrink: 0;';

    const body = document.createElement('div');
    body.style.cssText =
      'flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px;';

    const meta = document.createElement('div');
    meta.style.cssText = 'display: flex; flex-direction: column; gap: 2px;';
    const nameEl = document.createElement('div');
    nameEl.textContent = item.name;
    nameEl.style.cssText =
      'font-size: 13px; font-weight: 700; color: #0f172a; overflow-wrap: anywhere;';
    const dateEl = document.createElement('div');
    dateEl.textContent = new Date(item.updatedAt).toLocaleString();
    dateEl.style.cssText = 'font-size: 11px; color: #64748b;';
    meta.appendChild(nameEl);
    meta.appendChild(dateEl);
    body.appendChild(meta);

    const buttons = document.createElement('div');
    buttons.style.cssText = 'display: flex; flex-wrap: wrap; gap: 4px;';

    // 3a. Acción visible de la tarjeta (DECISIÓN #7 = A → 'insert' en documentos).
    const visibleAction = VISIBLE_ACTION[item.kind];
    const visible = document.createElement('button');
    visible.type = 'button';
    visible.className = 'vs-btn';
    visible.setAttribute('data-action', visibleAction);
    visible.textContent = ACTION_LABELS[visibleAction];
    visible.addEventListener('click', (event) => {
      event.preventDefault();
      this.runGuarded(() => this.runAction(visibleAction, item), 'Action failed');
    });

    // 3b. Trigger ⋯ del menú.
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'vs-btn vs-menu-trigger';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.title = 'More actions';
    trigger.textContent = '⋯';

    // 3c. Menú con el resto de acciones (DENTRO de la fila: contrato de tests).
    const menu = document.createElement('div');
    menu.className = 'vs-menu';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    for (const action of ACTIONS[item.kind].filter((a) => a !== visibleAction)) {
      const mi = document.createElement('button');
      mi.type = 'button';
      mi.className = action === 'delete' ? 'vs-menu-item vs-menu-item--danger' : 'vs-menu-item';
      mi.setAttribute('role', 'menuitem');
      mi.setAttribute('data-action', action);
      mi.textContent = ACTION_LABELS[action];
      mi.addEventListener('click', (event) => {
        event.preventDefault();
        closeMenu();
        this.runGuarded(() => this.runAction(action, item), 'Action failed');
      });
      menu.appendChild(mi);
    }

    // 3d. Toggle y cierre (listeners documentales emparejados: sin fugas).
    let menuOpen = false;
    const closeMenu = (): void => {
      if (!menuOpen) return;
      menuOpen = false;
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onDocPointer, true);
      document.removeEventListener('keydown', onDocKey, true);
    };
    const onDocPointer = (e: Event): void => {
      if (!menu.contains(e.target as Node) && e.target !== trigger) closeMenu();
    };
    const onDocKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeMenu();
    };
    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      menuOpen = !menuOpen;
      menu.hidden = !menuOpen;
      trigger.setAttribute('aria-expanded', String(menuOpen));
      if (menuOpen) {
        document.addEventListener('pointerdown', onDocPointer, true);
        document.addEventListener('keydown', onDocKey, true);
      } else {
        closeMenu();
      }
    });

    // 3e. Orden: [visible, trigger, menu] dentro del div de acciones.
    buttons.appendChild(visible);
    buttons.appendChild(trigger);
    buttons.appendChild(menu);
    body.appendChild(buttons);

    row.appendChild(select);
    row.appendChild(thumb);
    row.appendChild(body);
    return row;
  }

  /** Rebuild the built-in preset grid (filtered by the search query). */
  private renderPresets(): void {
    this.presetsGrid.replaceChildren();
    const needle = this.query.trim().toLowerCase();
    for (const preset of SHAPE_PRESETS) {
      if (
        needle !== '' &&
        !preset.name.toLowerCase().includes(needle) &&
        !preset.category.toLowerCase().includes(needle)
      ) {
        continue;
      }
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.setAttribute('data-preset-id', preset.id);
      cell.style.cssText =
        'display: flex; flex-direction: column; align-items: center; gap: 4px; ' +
        'padding: 6px; border: 1px solid #cbd5e1; border-radius: 6px; ' +
        'background: #ffffff; cursor: pointer;';
      const img = document.createElement('img');
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preset.svg)}`;
      img.alt = preset.name;
      img.style.cssText = 'width: 72px; height: 72px; object-fit: contain;';
      const caption = document.createElement('span');
      caption.textContent = preset.name;
      caption.style.cssText = 'font-size: 11px; color: #0f172a; text-align: center;';
      cell.appendChild(img);
      cell.appendChild(caption);
      cell.addEventListener('click', (event) => {
        event.preventDefault();
        this.insertPreset(preset.id, preset.name);
      });
      this.presetsGrid.appendChild(cell);
    }
  }

  /**
   * Rebuild the built-in ANIMATION preset grid (presets tab, filtered by the
   * search query) — T-B2 counterpart of {@link renderPresets}: same cell
   * layout, but each cell applies the catalog entry to the selected element
   * instead of inserting geometry. Cells carry `data-anim-preset-id` so they
   * never collide with the shape grid's `data-preset-id` contract.
   */
  private renderAnimationPresets(): void {
    this.presetsGrid.replaceChildren();
    const needle = this.query.trim().toLowerCase();
    for (const preset of ANIMATION_PRESETS) {
      if (
        needle !== '' &&
        !preset.name.toLowerCase().includes(needle) &&
        !preset.category.toLowerCase().includes(needle)
      ) {
        continue;
      }
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.setAttribute('data-anim-preset-id', preset.id);
      cell.style.cssText =
        'display: flex; flex-direction: column; align-items: center; gap: 4px; ' +
        'padding: 6px; border: 1px solid #cbd5e1; border-radius: 6px; ' +
        'background: #ffffff; cursor: pointer;';
      const img = document.createElement('img');
      img.src = toSvgDataUrl(animationPresetThumbnail(preset.name));
      img.alt = preset.name;
      img.style.cssText = 'width: 72px; height: 72px; object-fit: contain;';
      const caption = document.createElement('span');
      caption.textContent = preset.name;
      caption.style.cssText = 'font-size: 11px; color: #0f172a; text-align: center;';
      cell.appendChild(img);
      cell.appendChild(caption);
      cell.addEventListener('click', (event) => {
        event.preventDefault();
        this.applyBuiltinPreset(preset.id, preset.name);
      });
      this.presetsGrid.appendChild(cell);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                            */
  /* ------------------------------------------------------------------ */

  /** Show (or clear, with an empty message) the status line. */
  private setStatus(message: string): void {
    this.statusEl.textContent = message;
  }

  /**
   * Run an async panel task so it can NEVER reject unhandled: synchronous
   * throws and promise rejections both land on the status line as
   * `<failurePrefix>: <message>`. Success paths are untouched.
   */
  private runGuarded(task: () => Promise<void>, failurePrefix: string): void {
    try {
      void task().catch((err: unknown) => {
        this.setStatus(`${failurePrefix}: ${errorMessage(err)}`);
      });
    } catch (err) {
      this.setStatus(`${failurePrefix}: ${errorMessage(err)}`);
    }
  }

  /** Refresh the footer's export-selected label and enabled state. */
  private updateExportSelected(): void {
    const count = this.selectedIds.size;
    this.exportSelectedBtn.textContent = `Export selected (${count})`;
    this.exportSelectedBtn.disabled = count === 0;
  }

  /** Row action dispatcher — clears the status, then runs the action. */
  private async runAction(action: ItemAction, item: LibraryItem): Promise<void> {
    this.setStatus('');
    switch (action) {
      case 'open': {
        if (this.service.openItem(item.id)) {
          this.setStatus(`Opened "${item.name}"`);
        } else {
          this.setStatus('Could not open that item.');
        }
        break;
      }
      case 'insert': {
        const ids = this.service.insertItem(item.id);
        this.setStatus(`Inserted ${ids.length} element(s).`);
        break;
      }
      case 'apply': {
        if (this.service.applyAnimationPreset(item.id)) {
          this.setStatus('Preset applied to the selected element.');
        } else {
          this.setStatus('Select a target element first.');
        }
        break;
      }
      case 'rename': {
        const name = window.prompt('Rename library item:', item.name);
        if (name === null) break;
        const updated = await this.service.rename(item.id, name);
        this.setStatus(`Renamed to "${updated !== null ? updated.name : name.trim()}"`);
        break;
      }
      case 'duplicate': {
        const copy = await this.service.duplicate(item.id);
        this.setStatus(`Duplicated as "${copy !== null ? copy.name : ''}".`);
        break;
      }
      case 'update': {
        const confirmed = window.confirm(
          `Overwrite "${item.name}" with the current document? ` +
            'The saved version will be replaced and cannot be undone.',
        );
        if (!confirmed) break;
        const updated = await this.service.updateCurrentDocument(item.id);
        this.setStatus(
          updated !== null
            ? `Updated "${updated.name}" with the current document.`
            : 'Could not update that item.',
        );
        break;
      }
      case 'delete': {
        const confirmed = window.confirm(
          `Delete "${item.name}" from the library? This cannot be undone.`,
        );
        if (!confirmed) break;
        await this.service.remove(item.id);
        this.setStatus(`Deleted "${item.name}".`);
        break;
      }
      case 'export': {
        const file = await this.service.exportItems([item.id]);
        downloadJson(file, `${slugify(item.name, 'library')}.library.json`);
        break;
      }
    }
  }

  /** "Save current document…" (documents tab). */
  private async saveDocument(): Promise<void> {
    this.setStatus('');
    const name = window.prompt('Save to library as:', this.service.defaultDocumentName());
    if (name === null) return;
    const item = await this.service.saveCurrentDocument(name.trim() || undefined);
    this.setStatus(`Saved to library: "${item.name}"`);
  }

  /** "Save selection as shape…" (shapes tab). */
  private async saveShape(): Promise<void> {
    this.setStatus('');
    const name = window.prompt('Save selection as shape:', 'Shape');
    if (name === null) return;
    const effective = name.trim() || 'Shape';
    const item = await this.service.saveSelectionAsShape(effective);
    if (item === null) {
      this.setStatus('Select one or more elements first.');
      return;
    }
    this.setStatus(`Saved shape: "${effective}"`);
  }

  /** "Save animation preset…" (presets tab). */
  private async savePreset(): Promise<void> {
    this.setStatus('');
    const name = window.prompt('Save animation preset:', 'Preset');
    if (name === null) return;
    const effective = name.trim() || 'Preset';
    const item = await this.service.saveAnimationPreset(effective);
    if (item === null) {
      this.setStatus('Select an element with animations first.');
      return;
    }
    this.setStatus(`Saved preset: "${effective}"`);
  }

  /** Insert a built-in shape preset into the current document. */
  private insertPreset(presetId: string, name: string): void {
    this.setStatus('');
    let ids: string[];
    try {
      ids = this.service.insertShapePreset(presetId);
    } catch (err) {
      // insertSvg parses the preset markup and throws on invalid SVG.
      this.setStatus(`Could not insert preset: ${errorMessage(err)}`);
      return;
    }
    this.setStatus(ids.length > 0 ? `Inserted preset "${name}"` : 'Preset not found');
  }

  /** Apply a built-in animation preset (T-B2) to the selected element. */
  private applyBuiltinPreset(presetId: string, name: string): void {
    this.setStatus('');
    if (this.service.applyBuiltinAnimationPreset(presetId)) {
      this.setStatus(`Applied built-in preset "${name}"`);
    } else {
      this.setStatus('Select a target element first.');
    }
  }

  /** Export the whole library. */
  private async exportAll(): Promise<void> {
    this.setStatus('');
    const file = await this.service.exportItems();
    downloadJson(file, 'vector-studio-library.json');
    this.setStatus(`Exported ${file.items.length} item(s).`);
  }

  /** Export the checked items as one selection file, then clear the selection. */
  private async exportSelected(): Promise<void> {
    const count = this.selectedIds.size;
    this.setStatus('');
    const file = await this.service.exportItems([...this.selectedIds]);
    downloadJson(file, 'vector-studio-selection.json');
    this.setStatus(`Exported ${count} item(s).`);
    this.selectedIds.clear();
    this.render();
  }

  /* ------------------------------------------------------------------ */
  /* Import                                                             */
  /* ------------------------------------------------------------------ */

  /** Handle the hidden file input's change event. */
  private onFilePicked(): void {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file) return;
    this.runGuarded(() => this.importPickedFile(file), 'Import failed');
  }

  /** Read + parse + import a picked library file, reporting the outcome. */
  private async importPickedFile(file: File): Promise<void> {
    this.setStatus('');
    let text: string;
    try {
      text = await readFileAsText(file);
    } catch {
      this.setStatus('That file is not a valid library file.');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.setStatus('That file is not a valid library file.');
      return;
    }
    const result = await this.service.importFile(parsed);
    if (result.ok) {
      this.setStatus(
        `Imported ${result.imported.length} item(s).` +
          (result.renamed > 0 ? ` ${result.renamed} renamed to avoid name clashes.` : ''),
      );
    } else {
      this.setStatus(result.error);
    }
  }
}
