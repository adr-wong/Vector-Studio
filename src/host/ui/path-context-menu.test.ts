/**
 * src/host/ui/path-context-menu.test.ts — ticket 050 hito D1a: the PURE half
 * of the path context menu (no DOM): which categories/entries/tooltips a
 * right click produces, when an entry is disabled, and the viewport clamp
 * that keeps the panel on screen (ticket 039/042 lesson). The mounting,
 * closing and action wiring are covered by canvas.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { parsePathModel, type PathModel } from '../../shared/geometry/path-model.js';
import {
  buildPathMenuSpec,
  clampToViewport,
  PATH_MENU_HINT,
  VIEWPORT_MARGIN,
  type PathMenuAction,
  type PathMenuEntry,
  type PathMenuSection,
} from './path-context-menu.js';

/* ------------------------------------------------------------------ */
/* Fixtures                                                           */
/* ------------------------------------------------------------------ */

/** Parse a fixture `d` (a test failure here means a broken fixture). */
function modelOf(d: string): PathModel {
  const model = parsePathModel(d);
  if (model === null) throw new Error(`unparseable fixture: ${d}`);
  return model;
}

/** 4-node OPEN path of straight sides (the canvas.test.ts D1a fixture). */
const openFour = modelOf('M 50 110 L 150 40 L 250 110 L 150 180');

/** Closed path at the MINIMUM node count (deleteNode rejects every index). */
const closedMinimum = modelOf('M 50 110 C 50 40 150 40 150 110 Z');

/** Open path whose FIRST segment is an arc (read-only raw parameters). */
const arcFirst = modelOf('M 50 110 A 50 50 0 0 1 150 110 L 250 110');

/** Section by id (every spec has exactly one of each id it offers). */
function section(spec: PathMenuSection[], id: PathMenuSection['id']): PathMenuSection {
  const found = spec.find((s) => s.id === id);
  if (found === undefined) throw new Error(`no ${id} section in the spec`);
  return found;
}

/** Every action of a section, descending into submenus. */
function actionsOf(target: PathMenuSection): PathMenuAction[] {
  const actions: PathMenuAction[] = [];
  for (const entry of target.entries) {
    if (entry.kind === 'item') actions.push(entry.action);
    if (entry.kind === 'submenu') for (const item of entry.items) actions.push(item.action);
  }
  return actions;
}

/** One entry by action (submenu children included). */
function entryOf(
  target: PathMenuSection,
  action: PathMenuAction,
): Extract<PathMenuEntry, { kind: 'item' }> {
  for (const entry of target.entries) {
    if (entry.kind === 'item' && entry.action === action) return entry;
    if (entry.kind === 'submenu') {
      const child = entry.items.find((item) => item.action === action);
      if (child !== undefined) return { kind: 'item', ...child };
    }
  }
  throw new Error(`no ${action} entry in the ${target.id} section`);
}

/** Whether the "Convertir a ▸" submenu exists and is enabled. */
function convertEnabled(target: PathMenuSection): boolean {
  const submenu = target.entries.find((e) => e.kind === 'submenu');
  return submenu !== undefined && submenu.kind === 'submenu' && submenu.enabled;
}

/* ------------------------------------------------------------------ */
/* Node target                                                        */
/* ------------------------------------------------------------------ */

describe('buildPathMenuSpec — node target (ticket 050 D1a)', () => {
  it('offers the node category plus the always-visible path category, and NO segment rows', () => {
    const spec = buildPathMenuSpec({ kind: 'node', index: 1 }, openFour);

    expect(spec.map((s) => s.id)).toEqual(['node', 'path']);
    expect(section(spec, 'node').heading).toBe('Nodo');
    expect(actionsOf(section(spec, 'node'))).toEqual([
      'convert-corner',
      'convert-smooth',
      'convert-symmetric',
      'break-tangent',
      'realign-tangent',
      'add-node',
      'delete-node',
    ]);
    // A node menu never offers the segment operations.
    expect(actionsOf(section(spec, 'node'))).not.toContain('insert-point');
    expect(actionsOf(section(spec, 'node'))).not.toContain('split-segment');
  });

  it('groups the three conversions under the "Convertir a ▸" submenu', () => {
    const node = section(buildPathMenuSpec({ kind: 'node', index: 0 }, openFour), 'node');
    const submenu = node.entries.find((e) => e.kind === 'submenu');
    expect(submenu).toBeDefined();
    if (submenu === undefined || submenu.kind !== 'submenu') return;
    expect(submenu.label).toBe('Convertir a ▸');
    expect(submenu.items.map((i) => i.label)).toEqual(['Esquina', 'Suave', 'Simétrico']);
    expect(submenu.enabled).toBe(true);
  });

  it('carries the SVG command and the documented shortcut in every tooltip', () => {
    const node = section(buildPathMenuSpec({ kind: 'node', index: 1 }, openFour), 'node');

    expect(entryOf(node, 'delete-node').tooltip).toContain('Eliminar nodo (Supr)');
    expect(entryOf(node, 'delete-node').tooltip).toContain('vecinos');
    expect(entryOf(node, 'add-node').tooltip).toContain('(A)');
    expect(entryOf(node, 'add-node').tooltip).toContain('segmento siguiente');
    expect(entryOf(node, 'convert-corner').tooltip).toContain('(1)');
    expect(entryOf(node, 'convert-smooth').tooltip).toContain('(2)');
    expect(entryOf(node, 'convert-smooth').tooltip).toContain('C en el d');
    expect(entryOf(node, 'convert-symmetric').tooltip).toContain('(3)');
    expect(entryOf(node, 'break-tangent').tooltip).toContain('in/out');
    expect(entryOf(node, 'realign-tangent').tooltip).toContain('colinea');
    // Nothing in the node category ships an empty tooltip.
    for (const action of actionsOf(node)) {
      expect(entryOf(node, action).tooltip.length).toBeGreaterThan(0);
    }
  });

  it('disables the operations an ARC-ADJACENT node provably rejects, but never the delete', () => {
    // Node 0 touches the arc segment → path-ops return null for conversions,
    // tangent ops and a split through the arc.
    const node = section(buildPathMenuSpec({ kind: 'node', index: 0 }, arcFirst), 'node');
    expect(convertEnabled(node)).toBe(false);
    expect(entryOf(node, 'break-tangent').enabled).toBe(false);
    expect(entryOf(node, 'realign-tangent').enabled).toBe(false);
    expect(entryOf(node, 'add-node').enabled).toBe(false); // next segment IS the arc
    // The delete stays clickable: a rejected op costs ZERO entries (B3 rule),
    // which canvas.test.ts asserts through the menu.
    expect(entryOf(node, 'delete-node').enabled).toBe(true);

    // Node 1: the arc is behind it (still no tangent to convert) but the
    // segment ahead is a plain line → "Añadir nodo" comes back.
    const after = section(buildPathMenuSpec({ kind: 'node', index: 1 }, arcFirst), 'node');
    expect(convertEnabled(after)).toBe(false);
    expect(entryOf(after, 'add-node').enabled).toBe(true);

    // A path without arcs converts everything.
    const plain = section(buildPathMenuSpec({ kind: 'node', index: 1 }, openFour), 'node');
    expect(convertEnabled(plain)).toBe(true);
    expect(entryOf(plain, 'break-tangent').enabled).toBe(true);
  });

  it('disables "Añadir nodo" on the last node of an open path (no segment after it)', () => {
    const node = section(buildPathMenuSpec({ kind: 'node', index: 3 }, openFour), 'node');
    expect(entryOf(node, 'add-node').enabled).toBe(false);
    expect(entryOf(node, 'delete-node').enabled).toBe(true);

    const first = section(buildPathMenuSpec({ kind: 'node', index: 0 }, openFour), 'node');
    expect(entryOf(first, 'add-node').enabled).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Segment target                                                     */
/* ------------------------------------------------------------------ */

describe('buildPathMenuSpec — segment target (ticket 050 D1a)', () => {
  it('offers the segment category plus the path category, and NO node rows', () => {
    const spec = buildPathMenuSpec({ kind: 'segment', index: 0 }, openFour);

    expect(spec.map((s) => s.id)).toEqual(['segment', 'path']);
    expect(section(spec, 'segment').heading).toBe('Segmento');
    expect(actionsOf(section(spec, 'segment'))).toEqual(['insert-point', 'split-segment']);
    expect(actionsOf(section(spec, 'segment'))).not.toContain('delete-node');
    expect(entryOf(section(spec, 'segment'), 'insert-point').enabled).toBe(true);
    expect(entryOf(section(spec, 'segment'), 'split-segment').enabled).toBe(true);
    expect(entryOf(section(spec, 'segment'), 'split-segment').tooltip).toContain('(D)');
    expect(entryOf(section(spec, 'segment'), 'split-segment').tooltip).toContain('mitad');
  });

  it('disables both operations on the implied Z edge (it stores no segment) and on an arc', () => {
    // Closed4-node path: the implied closing edge reports index 3 == segments.length.
    const spec = buildPathMenuSpec({ kind: 'segment', index: 3 }, openFour);
    const edge = section(spec, 'segment');
    expect(entryOf(edge, 'insert-point').enabled).toBe(false);
    expect(entryOf(edge, 'split-segment').enabled).toBe(false);

    // An arc segment keeps raw parameters: nothing to split through it.
    const arc = section(buildPathMenuSpec({ kind: 'segment', index: 0 }, arcFirst), 'segment');
    expect(entryOf(arc, 'insert-point').enabled).toBe(false);
    expect(entryOf(arc, 'split-segment').enabled).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Path category (always visible) + Escape hint                        */
/* ------------------------------------------------------------------ */

describe('buildPathMenuSpec — path category (ticket 050 D1a)', () => {
  it('is present for BOTH target kinds and flips its label with the Z flag', () => {
    const openLabel = buildPathMenuSpec({ kind: 'node', index: 0 }, openFour);
    expect(openLabel.map((s) => s.id)).toEqual(['node', 'path']);
    expect(entryOf(section(openLabel, 'path'), 'toggle-closed').label).toBe('Cerrar path');
    expect(entryOf(section(openLabel, 'path'), 'toggle-closed').tooltip).toContain(
      'añade el cierre',
    );
    expect(entryOf(section(openLabel, 'path'), 'toggle-closed').tooltip).toContain('O)');

    const closedLabel = buildPathMenuSpec({ kind: 'segment', index: 0 }, closedMinimum);
    expect(closedLabel.map((s) => s.id)).toEqual(['segment', 'path']);
    expect(entryOf(section(closedLabel, 'path'), 'toggle-closed').label).toBe('Abrir path');
    expect(entryOf(section(closedLabel, 'path'), 'toggle-closed').tooltip).toContain('retira el');
    expect(entryOf(section(closedLabel, 'path'), 'toggle-closed').tooltip).toContain('Z');
  });

  it('always offers "Revertir dirección" and documents the Escape shortcut as a hint', () => {
    const spec = buildPathMenuSpec({ kind: 'node', index: 0 }, closedMinimum);
    const path = section(spec, 'path');
    expect(entryOf(path, 'reverse-path').enabled).toBe(true);
    expect(entryOf(path, 'reverse-path').tooltip).toContain('(R)');
    expect(entryOf(path, 'reverse-path').tooltip).toContain('sweep');

    const hint = path.entries.find((e) => e.kind === 'hint');
    expect(hint).toBeDefined();
    if (hint === undefined || hint.kind !== 'hint') return;
    expect(hint.label).toBe(PATH_MENU_HINT.label);
    expect(hint.label).toContain('Escape');
    expect(hint.tooltip).toContain('Escape');
  });
});

/* ------------------------------------------------------------------ */
/* Viewport clamp (ticket 039/042 "menu off screen" lesson)           */
/* ------------------------------------------------------------------ */

describe('clampToViewport — the menu never leaves the screen', () => {
  const viewport = { width: 1000, height: 700 };

  it('keeps an interior position untouched', () => {
    expect(clampToViewport(400, 300, 200, 240, viewport)).toEqual({ left: 400, top: 300 });
  });

  it('pulls a position past the RIGHT / BOTTOM edge back inside', () => {
    // Cursor at (980, 680) with a 200×240 panel → right edge would be 1180.
    expect(clampToViewport(980, 680, 200, 240, viewport)).toEqual({
      left: 1000 - 200 - VIEWPORT_MARGIN,
      top: 700 - 240 - VIEWPORT_MARGIN,
    });
  });

  it('never goes closer than the margin to the LEFT / TOP edge', () => {
    expect(clampToViewport(-40, -10, 200, 240, viewport)).toEqual({
      left: VIEWPORT_MARGIN,
      top: VIEWPORT_MARGIN,
    });
  });

  it('falls back to the margin for a panel bigger than the viewport', () => {
    expect(clampToViewport(900, 600, 2000, 2000, viewport)).toEqual({
      left: VIEWPORT_MARGIN,
      top: VIEWPORT_MARGIN,
    });
  });
});
