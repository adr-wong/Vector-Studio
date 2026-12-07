/**
 * src/host/persistence/storage.test.ts — LocalStorage adapter (autosave / restore).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  saveDocument,
  loadDocument,
  saveSettings,
  loadSettings,
  isLocalStorageAvailable,
} from './storage.js';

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
        { id: 'e1', type: 'rect', visible: true, locked: false, zIndex: 0, properties: { x: 10, y: 20, width: 50, height: 40, fill: '#4f46e5' } },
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
});
