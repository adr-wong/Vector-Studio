/**
 * host/index.ts — Host layer bootstrap (barrel).
 *
 * Re-exports the host-facing public API. The composition root (app.ts) wires these
 * pieces together.
 */

export { DocumentGraph } from './scene-graph/graph.js';
export { Selection } from './scene-graph/selection.js';
export { CanvasRenderer } from './ui/canvas.js';
export { ToolPanel } from './ui/panels/tool-panel.js';
export { PropertyInspector } from './ui/panels/property-inspector.js';
export { Preview } from './ui/preview.js';
export { SvgExporter } from './ui/export.js';
export { LocalStorageAdapter } from './persistence/adapter.js';
