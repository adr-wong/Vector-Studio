/**
 * mcp/test-harness — in-process MCP client for the tool tests.
 *
 * Every tool test drives the REAL registration path: `McpServer` ←
 * `InMemoryTransport` → `Client`, so the SDK's schema validation, the tool
 * descriptions and the envelope all travel exactly as they do over stdio —
 * without spawning a subprocess.
 *
 * Not a `*.test.ts` file on purpose: it is imported by several test files and
 * is type-checked (`tsconfig.mcp.json`) + linted like production code.
 *
 * Strict TypeScript. No `any`.
 */

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import type { ToolErrorCode } from './response.js';
import type { Document } from '../shared/model.js';
import type { VectorStudioSession } from './session.js';
import { createVectorStudioMcpServer } from './server.js';

/** The envelope every tool returns (docs/mcp-api.md §2.2). */
export interface Envelope<R = unknown> {
  readonly ok: boolean;
  readonly changed: boolean;
  readonly result?: R;
  readonly reason?: string;
  readonly error?: {
    readonly code: ToolErrorCode;
    readonly message: string;
    readonly subject?: { readonly type: string; readonly id?: string };
  };
}

/** A connected client bound to a fresh server over `session`. */
export interface Harness {
  readonly client: Client;
  /** Call a tool and return its parsed envelope (throws on non-JSON/absent text). */
  call<R = unknown>(name: string, args?: Record<string, unknown>): Promise<Envelope<R>>;
  /** Tool names from `tools/list`, sorted. */
  listTools(): Promise<string[]>;
  close(): Promise<void>;
}

/** Connect a client to a fresh server over `session`, run `fn`, then close. */
export async function withHarness<T>(
  session: VectorStudioSession,
  fn: (harness: Harness) => Promise<T>,
): Promise<T> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createVectorStudioMcpServer(session);
  const client = new Client({ name: 'vector-studio-test', version: '1.0.0' });

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const harness: Harness = {
    client,
    async call<R>(name: string, args: Record<string, unknown> = {}): Promise<Envelope<R>> {
      const response = await client.callTool({ name, arguments: args });
      const block = response.content[0];
      if (!block || block.type !== 'text') {
        throw new Error(`Tool ${name} returned no text block: ${JSON.stringify(response)}`);
      }
      try {
        return JSON.parse(block.text) as Envelope<R>;
      } catch (err) {
        // The SDK's own schema-rejection text is not our envelope — surface it
        // verbatim so the test can assert on it.
        throw new Error(
          `Tool ${name} returned a non-envelope payload (isError=${String(response.isError)}): ${block.text}`,
          { cause: err },
        );
      }
    },
    async listTools(): Promise<string[]> {
      const { tools } = await client.listTools();
      return tools.map((tool) => tool.name).sort();
    },
    async close(): Promise<void> {
      await client.close();
      await server.close();
    },
  };

  try {
    return await fn(harness);
  } finally {
    await harness.close();
  }
}

/* ------------------------------------------------------------------ */
/* Parity comparison                                                   */
/* ------------------------------------------------------------------ */

function renumber(value: string, ids: Map<string, string>): string {
  let mapped = ids.get(value);
  if (mapped === undefined) {
    mapped = `id_${ids.size}`;
    ids.set(value, mapped);
  }
  return mapped;
}

/**
 * Reduce a document to its comparable shape: ids renumbered by first
 * appearance (host ids are time/random based, so two runs of the same
 * operation differ only in id strings) and timestamps zeroed.
 *
 * `parentId` links survive because both sides renumber through the same map.
 */
export function normalizeForParity(doc: Document): unknown {
  const ids = new Map<string, string>();
  const elements = [...doc.elements]
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((element) => ({
      id: renumber(element.id, ids),
      type: element.type,
      name: element.name ?? null,
      visible: element.visible,
      locked: element.locked,
      zIndex: element.zIndex,
      parentId: element.parentId === undefined ? null : renumber(element.parentId, ids),
      properties: structuredClone(element.properties),
      animations: (element.animations ?? []).map((animation) => ({
        ...structuredClone(animation),
        id: renumber(animation.id, ids),
      })),
    }));

  const referenceImages = [...doc.referenceImages]
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((reference) => ({
      ...structuredClone(reference),
      id: renumber(reference.id, ids),
    }));

  return {
    width: doc.width,
    height: doc.height,
    title: doc.metadata.title,
    elements,
    referenceImages,
  };
}

/** Deep-equality helper with a readable diff on failure. */
export function expectSameDocument(ui: Document, mcp: Document): void {
  const left = JSON.stringify(normalizeForParity(ui), null, 2);
  const right = JSON.stringify(normalizeForParity(mcp), null, 2);
  if (left !== right) {
    throw new Error(`Documents differ.\n--- UI ---\n${left}\n--- MCP ---\n${right}`);
  }
}

const ID_PATTERN = /^(?:el|anim|lib|doc|ref)_[A-Za-z0-9_]+$/;

/**
 * Deep-copy any payload with host-generated ids replaced by stable
 * placeholders (`el_x` → `el#0`) and timestamps zeroed — used to compare
 * library items, whose ids/timestamps are per-run by design.
 */
export function scrubIds(value: unknown): unknown {
  const seen = new Map<string, string>();
  const walk = (entry: unknown): unknown => {
    if (typeof entry === 'string') return ID_PATTERN.test(entry) ? renumber(entry, seen) : entry;
    if (Array.isArray(entry)) return entry.map(walk);
    if (entry !== null && typeof entry === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(entry)) {
        if (key === 'createdAt' || key === 'updatedAt' || key === 'modified' || key === 'created') {
          out[key] = 0;
        } else if (key !== 'thumbnail') {
          out[key] = walk(inner);
        }
      }
      return out;
    }
    return entry;
  };
  return walk(value);
}
