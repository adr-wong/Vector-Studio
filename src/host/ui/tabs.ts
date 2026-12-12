/**
 * src/host/ui/tabs.ts — small tab-bar helper (UI redesign T2).
 *
 * Pure DOM construction reusing the tab-bar pattern of library-panel.ts
 * (one button per tab, the active one highlighted, click → callback). Used by
 * the shell for the `Canvas | Preview` workspace tabs and the
 * `Attributes | References | Library` dock tabs. No ids are assigned here —
 * buttons carry `data-tab` (same convention as `vs-lib-tabs`).
 *
 * Strict TypeScript. No `any`.
 */

export interface TabSpec<T extends string> {
  /** Tab id — also written to the button's `data-tab`. */
  id: T;
  /** Visible label. */
  label: string;
}

export interface TabBarOptions<T extends string> {
  /** The tabs, left to right. */
  tabs: readonly TabSpec<T>[];
  /** Initially active tab. */
  active: T;
  /** Called on user click only (never for the initial state). */
  onChange: (id: T) => void;
  /** Optional accessible name for the bar. */
  label?: string;
}

/**
 * Build a horizontal tab bar. The caller appends the returned element to its
 * container; clicking a tab highlights it and fires `onChange`.
 */
export function createTabBar<T extends string>(options: TabBarOptions<T>): HTMLDivElement {
  const element = document.createElement('div');
  element.className = 'vs-tablist';
  element.setAttribute('role', 'tablist');
  if (options.label) {
    element.setAttribute('aria-label', options.label);
  }

  const entries: Array<{ id: T; button: HTMLButtonElement }> = [];
  let current = options.active;

  const applyActive = (id: T): void => {
    current = id;
    for (const entry of entries) {
      const active = entry.id === id;
      entry.button.setAttribute('aria-selected', String(active));
    }
  };

  for (const tab of options.tabs) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'vs-tab';
    button.setAttribute('role', 'tab');
    button.dataset.tab = tab.id;
    button.textContent = tab.label;
    button.addEventListener('click', () => {
      if (current === tab.id) return;
      applyActive(tab.id);
      options.onChange(tab.id);
    });
    entries.push({ id: tab.id, button });
    element.appendChild(button);
  }

  applyActive(options.active);
  return element;
}
