/**
 * mcp/session.ts — the headless session every MCP tool operates on.
 *
 * One session = one server run = ONE working `DocumentGraph` (the contract's
 * model in docs/mcp-api.md §4 mirrors the UI: there is exactly one document,
 * and `vs_document_create` / `vs_document_replace` / `vs_library_open` swap it
 * while the graph keeps its undo history).
 *
 * The session also owns:
 * - the headless **selection** (`Selection`) that the selection tools and
 *   `vs_library_save_selection_as_shape` read;
 * - the **library** (`LibraryStore` + `LibraryService`, spec 04's non-UI layer,
 *   written in Phase 4 expressly for this server);
 * - the **persistence adapter** (file-backed by default, node-storage.ts): the
 *   UI's `vector-studio:document` key, autosaved after every mutation.
 *
 * Strict TypeScript. No `any`.
 */

import { DEFAULT_CANVAS_WIDTH, DEFAULT_CANVAS_HEIGHT } from '../shared/constants.js';
import type { Document } from '../shared/model.js';
import { DocumentGraph } from '../host/scene-graph/graph.js';
import { Selection } from '../host/scene-graph/selection.js';
import { LibraryStore } from '../host/persistence/library-store.js';
import { LibraryService } from '../host/library/library-service.js';
import type { PersistenceAdapter } from '../host/persistence/adapter.js';
import type { LibraryBackend } from '../host/persistence/library-storage.js';
import { FileLibraryBackend, FileStateStore, defaultDataDir } from './node-storage.js';
import { ToolError } from './response.js';

export interface SessionOptions {
  /** Data dir for the default file adapters (default `VECTOR_STUDIO_DATA_DIR` / `~/.vector-studio`). */
  readonly dataDir?: string;
  /** Override persistence (tests inject `MemoryStateStore`). */
  readonly persistence?: PersistenceAdapter;
  /** Override the library backend (tests inject `MemoryLibraryBackend`). */
  readonly libraryBackend?: LibraryBackend;
}

export class VectorStudioSession {
  readonly store: LibraryStore;
  readonly selection: Selection;
  readonly persistence: PersistenceAdapter;
  private readonly documentGraph: DocumentGraph;

  private constructor(
    persistence: PersistenceAdapter,
    store: LibraryStore,
    graph: DocumentGraph,
  ) {
    this.persistence = persistence;
    this.store = store;
    this.documentGraph = graph;
    this.selection = new Selection();
  }

  /**
   * Build a session: initialize the library store, then adopt the persisted
   * working document if there is one (same "last document wins" rule as the
   * UI's startup), otherwise start from a blank default-size document.
   */
  static async create(options: SessionOptions = {}): Promise<VectorStudioSession> {
    const dataDir = options.dataDir ?? defaultDataDir();
    const persistence = options.persistence ?? new FileStateStore(dataDir);
    const backend = options.libraryBackend ?? new FileLibraryBackend(dataDir);

    const store = new LibraryStore(backend);
    await store.init();

    const stored = persistence.loadDocument();
    const usable =
      stored !== null &&
      typeof stored.id === 'string' &&
      stored.id !== '' &&
      Array.isArray(stored.elements);
    const graph = new DocumentGraph(usable ? stored : undefined);
    return new VectorStudioSession(persistence, store, graph);
  }

  /** The working document's graph — every tool mutates this one. */
  get graph(): DocumentGraph {
    return this.documentGraph;
  }

  /** Current working document (read-only reference; clone before handing out). */
  get document(): Document {
    return this.documentGraph.getDocument();
  }

  /**
   * Autosave the working document under the UI's `vector-studio:document` key
   * (the host's save path). A refused/failed write is an `internal` error
   * carrying `changed: true` — the mutation IS real, only the mirror failed.
   */
  persist(): void {
    let persisted = false;
    let message: string | undefined;
    try {
      persisted = this.persistence.saveDocument(this.documentGraph.getDocument());
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    if (!persisted) {
      throw new ToolError(
        'internal',
        message ?? 'The storage layer refused the write (persistence unavailable).',
        { changed: true },
      );
    }
  }

  /** Replace the working document wholesale (no history — `graph.setDocument`). */
  setDocument(doc: Document): void {
    this.documentGraph.setDocument(doc);
    this.selection.clear();
  }

  /** Create a brand-new working document (pushes history, like the UI). */
  createDocument(options: { width?: number; height?: number; title?: string } = {}): Document {
    return this.documentGraph.createDocument({
      width: options.width ?? DEFAULT_CANVAS_WIDTH,
      height: options.height ?? DEFAULT_CANVAS_HEIGHT,
      title: options.title,
    });
  }

  /** Library service bound to the working document (spec 04 operations). */
  get library(): LibraryService {
    return new LibraryService(this.store, this.documentGraph, this.selection);
  }

  /* ------------------------------------------------------------------ */
  /* Agent-managed transactions (contract §4: one undo entry per gesture) */
  /* ------------------------------------------------------------------ */

  private depth = 0;

  /**
   * Open a transaction level (nestable). The GRAPH keeps the real depth; this
   * mirror exists so `vs_document_commit_transaction` can answer `{open}` —
   * the graph exposes no depth getter. Internal tools pair their own
   * begin/commit and never touch this counter (net zero either way).
   */
  beginTransaction(): void {
    this.documentGraph.beginTransaction();
    this.depth += 1;
  }

  /**
   * Close one transaction level. Returns whether a level WAS open (the graph
   * silently ignores a commit with none open — same behaviour, mirrored).
   */
  commitTransaction(): boolean {
    const wasOpen = this.depth > 0;
    if (wasOpen) this.depth -= 1;
    this.documentGraph.commitTransaction();
    return wasOpen;
  }

  /** Whether an agent transaction is currently open. */
  get transactionOpen(): boolean {
    return this.depth > 0;
  }
}
