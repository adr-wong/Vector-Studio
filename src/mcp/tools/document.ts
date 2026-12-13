/**
 * mcp/tools/document.ts — contract §4: document lifecycle, SVG import, history.
 *
 * Strict TypeScript. No `any`.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { errorMessage } from '../../shared/errors.js';
import { DELETES, MUTATES, READ_ONLY, guard, mutating } from './define.js';
import { ToolError, success } from '../response.js';
import type { VectorStudioSession } from '../session.js';
import { parseDocumentInput } from './schemas.js';

export function registerDocumentTools(server: McpServer, session: VectorStudioSession): void {
  server.registerTool(
    'vs_document_create',
    {
      title: 'Create document',
      description: `Create a NEW working document (the previous one is replaced but stays in the undo history).

Returns the document: handle id, canvas size and metadata. Defaults match the UI's blank canvas (800×600).

Example: { "width": 640, "height": 480, "title": "Logo" }`,
      inputSchema: z.strictObject({
        width: z
          .number()
          .finite()
          .positive()
          .max(100_000)
          .optional()
          .describe('Canvas width in px (default 800).'),
        height: z
          .number()
          .finite()
          .positive()
          .max(100_000)
          .optional()
          .describe('Canvas height in px (default 600).'),
        title: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Document title (default "Untitled").'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() =>
        mutating(session, () =>
          structuredClone(
            session.createDocument({
              width: args.width,
              height: args.height,
              title: args.title,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    'vs_document_get',
    {
      title: 'Get document',
      description: `Return the working document (structure + properties + reference images + animations) as machine-readable JSON.

This is the source of truth for element ids, reference-image ids and animation ids.`,
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () => guard(() => success(structuredClone(session.document))),
  );

  server.registerTool(
    'vs_document_replace',
    {
      title: 'Replace document',
      description: `Replace the working document WHOLESALE (open/restore path): no undo history, selection cleared.

The payload must be a complete document (id, width, height, elements[] with id/type/visible/locked/zIndex/properties). Invalid payloads are rejected BEFORE the swap.

Example: { "document": { "width": 800, "height": 600, "elements": [] } }`,
      inputSchema: z.strictObject({
        document: z
          .unknown()
          .describe('Full document object (see the vs_document_get output for the shape).'),
      }),
      annotations: DELETES,
    },
    async (args) =>
      guard(() => {
        const doc = parseDocumentInput(args.document);
        return mutating(session, () => {
          session.setDocument(doc);
          return structuredClone(session.document);
        });
      }),
  );

  server.registerTool(
    'vs_document_clear',
    {
      title: 'Clear document',
      description:
        "Reset the canvas: every element and reference image is removed (document size and title are kept). Undoable, like the UI's Reset button.",
      inputSchema: z.strictObject({}),
      annotations: DELETES,
    },
    async () =>
      guard(() =>
        mutating(session, () => {
          session.graph.clearDocument();
          session.selection.clear();
          return structuredClone(session.document);
        }),
      ),
  );

  server.registerTool(
    'vs_document_import_svg',
    {
      title: 'Import SVG',
      description: `Parse SVG markup.

mode "replace" swaps the whole document (no history); mode "insert" adds the SVG's elements to the CURRENT document with fresh ids and ONE undo entry (reference images are not inserted). Invalid SVG → invalid_input, nothing changes.

Example: { "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\">…</svg>", "mode": "insert" }`,
      inputSchema: z.strictObject({
        svg: z.string().min(1).max(5_000_000).describe('Complete SVG source markup.'),
        mode: z
          .enum(['replace', 'insert'])
          .describe('"replace" swaps the document, "insert" appends elements.'),
      }),
      annotations: MUTATES,
    },
    async (args) =>
      guard(() => {
        // The mutation itself must run INSIDE `mutating` (it fingerprints the
        // document before/after), while an SVG failure stays `invalid_input`
        // and never reaches the autosave path.
        if (args.mode === 'replace') {
          return mutating(session, () => {
            try {
              session.graph.importSvg(args.svg);
            } catch (err) {
              throw new ToolError('invalid_input', errorMessage(err), {
                subject: { type: 'document' },
              });
            }
            session.selection.clear();
            return structuredClone(session.document);
          });
        }

        return mutating(session, () => {
          let elementIds: string[];
          try {
            elementIds = session.graph.insertSvg(args.svg);
          } catch (err) {
            throw new ToolError('invalid_input', errorMessage(err), {
              subject: { type: 'document' },
            });
          }
          return { elementIds };
        });
      }),
  );

  server.registerTool(
    'vs_document_undo',
    {
      title: 'Undo',
      description:
        'Undo one history entry and return the restored document. Empty history → state_conflict.',
      inputSchema: z.strictObject({}),
      annotations: MUTATES,
    },
    async () =>
      guard(() =>
        mutating(session, () => {
          const restored = session.graph.undo();
          if (!restored) {
            throw new ToolError('state_conflict', 'Nothing to undo: the history is empty.', {
              subject: { type: 'document' },
            });
          }
          return structuredClone(restored);
        }),
      ),
  );

  server.registerTool(
    'vs_document_redo',
    {
      title: 'Redo',
      description:
        'Redo one undone entry and return the restored document. Nothing to redo → state_conflict.',
      inputSchema: z.strictObject({}),
      annotations: MUTATES,
    },
    async () =>
      guard(() =>
        mutating(session, () => {
          const restored = session.graph.redo();
          if (!restored) {
            throw new ToolError('state_conflict', 'Nothing to redo.', {
              subject: { type: 'document' },
            });
          }
          return structuredClone(restored);
        }),
      ),
  );

  server.registerTool(
    'vs_document_history',
    {
      title: 'Document history',
      description:
        'Undo/redo counters for the working document — the same numbers the UI uses to disable its Undo/Redo buttons.',
      inputSchema: z.strictObject({}),
      annotations: READ_ONLY,
    },
    async () =>
      guard(() => {
        const history = session.graph.getHistory();
        return success({
          undo: history.undo,
          redo: history.redo,
          canUndo: session.graph.canUndo,
          canRedo: session.graph.canRedo,
          transactionOpen: session.transactionOpen,
        });
      }),
  );

  server.registerTool(
    'vs_document_begin_transaction',
    {
      title: 'Begin transaction',
      description: `Open a transaction so several tool calls collapse into ONE undo entry (like a UI drag gesture).

Nesting is supported; only the outermost commit pushes the history entry. Pair every begin with vs_document_commit_transaction.`,
      inputSchema: z.strictObject({}),
      annotations: MUTATES,
    },
    async () =>
      guard(() => {
        session.beginTransaction();
        return success({ open: true, transactionOpen: session.transactionOpen });
      }),
  );

  server.registerTool(
    'vs_document_commit_transaction',
    {
      title: 'Commit transaction',
      description:
        'Close the current transaction level (pushes ONE undo entry when it was the outermost). Committing with no open transaction is a silent no-op — `open` tells you whether one was closed.',
      inputSchema: z.strictObject({}),
      annotations: MUTATES,
    },
    async () =>
      guard(() => {
        const wasOpen = session.commitTransaction();
        return success({ open: wasOpen, transactionOpen: session.transactionOpen });
      }),
  );
}
