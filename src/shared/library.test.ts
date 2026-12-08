/**
 * src/shared/library.test.ts — Library model helpers tests (spec 04).
 */

import { describe, it, expect } from 'vitest';
import {
  resolveDuplicateName,
  validateLibraryFile,
  LIBRARY_FILE_FORMAT,
  LIBRARY_FILE_VERSION,
} from './library.js';
import type { LibraryFile, LibraryItem } from './library.js';
import type { Animation, Document, Element } from './model.js';

const THUMBNAIL = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';

const DOCUMENT_CONTENT: Document = {
  id: 'doc-1',
  width: 800,
  height: 600,
  elements: [],
  referenceImages: [],
  metadata: { title: 'Untitled', created: 1, modified: 2 },
};

const SHAPE_ELEMENT: Element = {
  id: 'el-1',
  type: 'rect',
  visible: true,
  locked: false,
  zIndex: 0,
  properties: { x: 10, y: 10, width: 40, height: 30, fill: '#4f46e5' },
};

const ANIMATION: Animation = {
  id: 'an-1',
  type: 'rotate',
  from: 0,
  to: 360,
  timing: { durationMs: 800, delayMs: 0, repeat: 1, easing: 'linear' },
};

function makeItem(kind: string, content: unknown): Record<string, unknown> {
  return {
    id: 'item-1',
    name: 'Test Item',
    kind,
    createdAt: 1000,
    updatedAt: 2000,
    thumbnail: THUMBNAIL,
    content,
  };
}

function makeEnvelope(items: unknown[]): Record<string, unknown> {
  return {
    format: LIBRARY_FILE_FORMAT,
    version: LIBRARY_FILE_VERSION,
    exportedAt: 3000,
    items,
  };
}

function documentFile(): LibraryFile {
  return {
    format: LIBRARY_FILE_FORMAT,
    version: LIBRARY_FILE_VERSION,
    exportedAt: 3000,
    items: [
      {
        id: 'lib-doc',
        name: 'My Poster',
        kind: 'document',
        createdAt: 1000,
        updatedAt: 2000,
        thumbnail: THUMBNAIL,
        content: DOCUMENT_CONTENT,
      },
    ],
  };
}

function shapeFile(): LibraryFile {
  return {
    format: LIBRARY_FILE_FORMAT,
    version: LIBRARY_FILE_VERSION,
    exportedAt: 3000,
    items: [
      {
        id: 'lib-shape',
        name: 'Corner Ornament',
        kind: 'shape',
        createdAt: 1000,
        updatedAt: 2000,
        thumbnail: THUMBNAIL,
        content: { width: 120, height: 120, elements: [SHAPE_ELEMENT] },
      },
    ],
  };
}

function animationFile(): LibraryFile {
  return {
    format: LIBRARY_FILE_FORMAT,
    version: LIBRARY_FILE_VERSION,
    exportedAt: 3000,
    items: [
      {
        id: 'lib-anim',
        name: 'Spin Once',
        kind: 'animation-preset',
        createdAt: 1000,
        updatedAt: 2000,
        thumbnail: THUMBNAIL,
        content: { animations: [ANIMATION] },
      },
    ],
  };
}

describe('resolveDuplicateName', () => {
  it('returns the candidate unchanged when there is no conflict', () => {
    expect(resolveDuplicateName(['Logo', 'Badge'], 'Icon')).toBe('Icon');
  });

  it('appends " (2)" on the first conflict', () => {
    expect(resolveDuplicateName(['Logo'], 'Logo')).toBe('Logo (2)');
  });

  it('picks the first free suffix after multiple conflicts', () => {
    expect(resolveDuplicateName(['Logo', 'Logo (2)'], 'Logo')).toBe('Logo (3)');
    expect(
      resolveDuplicateName(['Logo', 'Logo (2)', 'Logo (3)'], 'Logo'),
    ).toBe('Logo (4)');
  });

  it('uses "Untitled" when the candidate trims to empty', () => {
    expect(resolveDuplicateName([], '')).toBe('Untitled');
    expect(resolveDuplicateName(['Untitled'], '   ')).toBe('Untitled (2)');
  });

  it('matches case-sensitively', () => {
    expect(resolveDuplicateName(['logo'], 'Logo')).toBe('Logo');
    expect(resolveDuplicateName(['Logo'], 'logo')).toBe('logo');
  });

  it('trims surrounding whitespace before matching', () => {
    expect(resolveDuplicateName(['Logo'], '  Logo  ')).toBe('Logo (2)');
    expect(resolveDuplicateName([], '  Badge  ')).toBe('Badge');
  });
});

describe('validateLibraryFile', () => {
  it('accepts a valid document envelope and round-trips it', () => {
    const file = documentFile();
    const result = validateLibraryFile(file);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.file).toEqual(file);
  });

  it('accepts a valid shape envelope and round-trips it', () => {
    const file = shapeFile();
    const result = validateLibraryFile(file);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.file).toEqual(file);
  });

  it('accepts a valid animation-preset envelope and round-trips it', () => {
    const file = animationFile();
    const result = validateLibraryFile(file);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.file).toEqual(file);
  });

  it('rejects an envelope with a missing format', () => {
    const result = validateLibraryFile({
      version: LIBRARY_FILE_VERSION,
      exportedAt: 3000,
      items: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('rejects an envelope with the wrong version', () => {
    const result = validateLibraryFile({
      format: LIBRARY_FILE_FORMAT,
      version: 2,
      exportedAt: 3000,
      items: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('rejects an envelope whose items is not an array', () => {
    const result = validateLibraryFile(makeEnvelope('not-an-array'));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('rejects an item with an unknown kind', () => {
    const result = validateLibraryFile(
      makeEnvelope([makeItem('component', { width: 1, height: 1, elements: [] })]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('rejects a document item whose content.elements is not an array', () => {
    const result = validateLibraryFile(
      makeEnvelope([
        makeItem('document', { width: 800, height: 600, elements: 'nope' }),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('rejects a non-object input', () => {
    const result = validateLibraryFile('vector-studio-library');
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('rejects a thumbnail that is not a data: URL', () => {
    const item = makeItem('shape', { width: 10, height: 10, elements: [] });
    item.thumbnail = 'https://example.com/thumb.svg';
    const result = validateLibraryFile(makeEnvelope([item]));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error).toContain('thumbnail');
    expect(result.error).toContain('data:');
  });

  it('rejects a document item whose content has no metadata', () => {
    const result = validateLibraryFile(
      makeEnvelope([
        makeItem('document', {
          id: 'doc-1',
          width: 800,
          height: 600,
          elements: [],
          referenceImages: [],
        }),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error).toContain('metadata');
  });

  it('rejects a document element with an unknown type', () => {
    const result = validateLibraryFile(
      makeEnvelope([
        makeItem('document', {
          id: 'doc-1',
          width: 800,
          height: 600,
          referenceImages: [],
          metadata: { title: 'Poster', created: 1, modified: 2 },
          elements: [{ ...SHAPE_ELEMENT, type: 'blob' }],
        }),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error).toContain('type');
  });

  it('rejects an animation with a bad easing', () => {
    const result = validateLibraryFile(
      makeEnvelope([
        makeItem('animation-preset', {
          animations: [
            { ...ANIMATION, timing: { ...ANIMATION.timing, easing: 'bouncy' } },
          ],
        }),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error).toContain('easing');
  });
});

describe('library envelope constants', () => {
  it('exposes the format marker and version the validator expects', () => {
    expect(LIBRARY_FILE_FORMAT).toBe('vector-studio-library');
    expect(LIBRARY_FILE_VERSION).toBe(1);
  });

  it('validates an envelope assembled from a mixed item list', () => {
    const items: LibraryItem[] = [
      documentFile().items[0],
      shapeFile().items[0],
      animationFile().items[0],
    ];
    const result = validateLibraryFile(makeEnvelope(items));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.file.items).toHaveLength(3);
  });
});
