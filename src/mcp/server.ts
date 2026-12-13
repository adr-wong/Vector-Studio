/**
 * mcp/server.ts — MCP server factory + stdio entry point (contract: docs/mcp-api.md).
 *
 * `createVectorStudioMcpServer(session)` builds a FRESH `McpServer` and
 * registers every tool group on it (SDK v2 rule: one instance per connection,
 * never a shared module-scope server). `npm run mcp` runs it on stdio — the
 * standard local-agent transport; stdout carries the protocol, so everything
 * logged goes to stderr.
 *
 * Strict TypeScript. No `any`.
 */

import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import type { VectorStudioSession } from './session.js';
import { registerAnimationTools } from './tools/animation.js';
import { registerDocumentTools } from './tools/document.js';
import { registerElementTools } from './tools/element.js';
import { registerExportTools } from './tools/export.js';
import { registerLibraryTools } from './tools/library.js';
import { registerPresetTools } from './tools/preset.js';
import { registerReferenceTools } from './tools/reference.js';
import { registerSelectionTools } from './tools/selection.js';

export const SERVER_NAME = 'vector-studio-mcp';
export const SERVER_VERSION = '1.0.0';

/**
 * Node has no DOM, and the host's SVG importer (`svg-import.ts`) needs two
 * globals for `vs_document_import_svg`, `vs_preset_insert_shape` and any
 * `vs_library_insert` of SVG content: `DOMParser` (parse) and `SVGElement`
 * (`instanceof` while walking children). jsdom (already in the tree for the
 * Vitest jsdom environment) provides spec-faithful ones, so the HOST code
 * stays untouched — the shim is installed only in this Node entry point.
 */
async function installDomGlobals(): Promise<void> {
  if (typeof globalThis.DOMParser !== 'undefined' && typeof globalThis.SVGElement !== 'undefined') {
    return;
  }
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM('<!DOCTYPE html><html><body></body></html>');
  Object.assign(globalThis, { DOMParser: window.DOMParser, SVGElement: window.SVGElement });
}

/** Build a server exposing every tool of the contract, bound to `session`. */
export function createVectorStudioMcpServer(session: VectorStudioSession): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  registerDocumentTools(server, session);
  registerElementTools(server, session);
  registerSelectionTools(server, session);
  registerReferenceTools(server, session);
  registerAnimationTools(server, session);
  registerLibraryTools(server, session);
  registerPresetTools(server, session);
  registerExportTools(server, session);

  return server;
}

/** stdio entry: `npm run mcp`. */
async function main(): Promise<void> {
  await installDomGlobals();
  const { VectorStudioSession: Session } = await import('./session.js');
  const session = await Session.create();
  // One session (documents + library) shared by every connection; the server
  // instance itself is fresh per connection (SDK v2 rule).
  await serveStdio(() => createVectorStudioMcpServer(session));
  console.error(`${SERVER_NAME} running on stdio`);
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('src/mcp/server.ts') || process.argv[1].endsWith('src/mcp/server.js'));

if (invokedDirectly) {
  main().catch((err: unknown) => {
    console.error(
      `${SERVER_NAME} failed to start: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  });
}
