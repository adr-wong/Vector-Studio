/**
 * src/host/persistence/storage.test.ts — LocalStorage adapter (autosave / restore).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  saveDocument,
  loadDocument,
  saveSettings,
  loadSettings,
  isLocalStorageAvailable,
} from './storage.js';
import type { Settings } from './storage.js';

describe('storage (LocalStorage)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('is available in jsdom', () => {
    expect(isLocalStorageAvailable()).toBe(true);
  });

  it('saves and loads a document (autosave/restore)', () => {
    const doc = {
      id: 'doc-1',
      width: 800,
      height: 600,
      elements: [
        {
          id: 'e1',
          type: 'rect',
          visible: true,
          locked: false,
          zIndex: 0,
          properties: { x: 10, y: 20, width: 50, height: 40, fill: '#4f46e5' },
        },
      ],
      referenceImages: [],
      metadata: { title: 'T', created: 1, modified: 2 },
    };
    expect(saveDocument(doc)).toBe(true);
    const loaded = loadDocument();
    expect(loaded).not.toBeNull();
    expect(loaded!.id).toBe('doc-1');
    expect(loaded!.elements.length).toBe(1);
    expect(loaded!.elements[0].properties.fill).toBe('#4f46e5');
  });

  it('loadDocument returns null when nothing stored', () => {
    expect(loadDocument()).toBeNull();
  });

  it('saveDocument returns false when the store rejects the write (quota exceeded)', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key: string) => {
      // The availability probe keeps working; only real writes hit the quota.
      if (key === '__vs_ls_test__') return;
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    try {
      const doc = {
        id: 'doc-big',
        width: 800,
        height: 600,
        elements: [],
        referenceImages: [
          {
            id: 'r1',
            src: 'data:image/png;base64,AAAA',
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            opacity: 0.5,
            visible: true,
            locked: false,
            zIndex: -1,
          },
        ],
        metadata: { title: 'T', created: 1, modified: 2 },
      };
      expect(saveDocument(doc)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('saves and loads settings', () => {
    expect(saveSettings({ zoom: 1.5, panX: 10, panY: 20 })).toBe(true);
    const s = loadSettings();
    expect(s.zoom).toBe(1.5);
    expect(s.panX).toBe(10);
    expect(s.panY).toBe(20);
  });

  it('loadSettings returns defaults when nothing stored', () => {
    const s = loadSettings();
    expect(s.zoom).toBe(1);
    expect(s.panX).toBe(0);
    expect(s.panY).toBe(0);
  });

  it('loadSettings fills defaults for the new UI fields when an old save lacks them', () => {
    // A pre-redesign save only carries zoom/panX/panY.
    const legacySettings: Settings = { zoom: 2, panX: 5, panY: 7 };
    expect(saveSettings(legacySettings)).toBe(true);
    const s = loadSettings();
    // Old values keep loading unchanged…
    expect(s.zoom).toBe(2);
    expect(s.panX).toBe(5);
    expect(s.panY).toBe(7);
    // …and the new fields fall back to their defaults.
    expect(s.mainTab).toBe('canvas');
    expect(s.dockTab).toBe('attributes');
    expect(s.dockExpanded).toBe(true);
  });

  it('roundtrips the new tab/dock fields (save → load preserves them)', () => {
    const settings: Settings = {
      zoom: 1.5,
      panX: 10,
      panY: 20,
      mainTab: 'preview',
      dockTab: 'library',
      dockExpanded: false,
    };
    expect(saveSettings(settings)).toBe(true);
    const s = loadSettings();
    expect(s.mainTab).toBe('preview');
    expect(s.dockTab).toBe('library');
    expect(s.dockExpanded).toBe(false);
    expect(s.zoom).toBe(1.5);
    expect(s.panX).toBe(10);
    expect(s.panY).toBe(20);
  });

  it('roundtrips the layers dock tab (T-L2)', () => {
    // plan/layers-and-naming.md §5 T-L2: 'layers' is a valid DockTab value.
    expect(saveSettings({ zoom: 1, panX: 0, panY: 0, dockTab: 'layers' })).toBe(true);
    expect(loadSettings().dockTab).toBe('layers');
  });
});
