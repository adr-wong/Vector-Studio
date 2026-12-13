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
import { registerDocumentTools } from './tools/document.js';
import { registerElementTools } from './tools/element.js';

export const SERVER_NAME = 'vector-studio-mcp';
export const SERVER_VERSION = '1.0.0';

/** Build a server exposing every tool of the contract, bound to `session`. */
export function createVectorStudioMcpServer(session: VectorStudioSession): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  registerDocumentTools(server, session);
  registerElementTools(server, session);

  return server;
}

/** stdio entry: `npm run mcp`. */
async function main(): Promise<void> {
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
    console.error(`${SERVER_NAME} failed to start: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
