/**
 * mcp/tools/define.ts — the shared plumbing of every tool registration.
 *
 * Tools are registered with `server.registerTool(name, config, cb)` so the SDK
 * infers the handler's argument type straight from the literal `inputSchema`
 * (no hand-rolled generics). What IS shared lives here:
 *
 * 1. **Validation before mutation** — the SDK validates against the schema
 *    before `cb` runs (`strictObject` ⇒ unknown keys rejected too), so `cb`
 *    only ever sees parsed arguments.
 * 2. **Structured errors** — {@link guard} turns anything thrown inside a
 *    handler into the envelope from `../response.ts` (never a bare protocol
 *    failure), preserving `ToolError`'s code, subject and `changed`.
 *
 * Strict TypeScript. No `any`.
 */

import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/server';

import { errorMessage } from '../../shared/errors.js';
import {
  ToolError,
  envelopeText,
  failure,
  mutated,
  success,
  type ToolResult,
} from '../response.js';
import type { VectorStudioSession } from '../session.js';

/** Envelope → MCP tool result: the text block is always the envelope JSON. */
export function toCallToolResult(result: ToolResult): CallToolResult {
  return {
    content: [{ type: 'text', text: envelopeText(result) }],
    ...(result.ok ? {} : { isError: true }),
  };
}

/**
 * Run one tool handler and convert whatever happens into a structured MCP
 * result: a returned envelope passes through, a throw becomes a `failure`
 * carrying the original message (`ToolError` keeps its code/subject/`changed`).
 */
export async function guard(
  handler: () => ToolResult | Promise<ToolResult>,
): Promise<CallToolResult> {
  try {
    return toCallToolResult(await handler());
  } catch (err) {
    const toolError = err instanceof ToolError ? err : new ToolError('internal', errorMessage(err));
    return toCallToolResult(failure(toolError));
  }
}

/** Annotations for tools that never change state. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** Annotations for tools that change the document/library but destroy nothing. */
export const MUTATES: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** Annotations for tools that remove data (remove/delete/clear/replace). */
export const DELETES: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

/**
 * Run a mutating handler with an ACCURATE `changed` flag: the document is
 * fingerprinted before/after (the graph itself does the same stringify per
 * mutation), so an accepted no-op reports `changed: false` and skips the
 * autosave, while a real change autosaves and reports `changed: true`.
 *
 * An autosave failure surfaces as `internal` with `changed: true` (breakdown
 * D4) via `session.persist()`.
 */
export function mutating<R>(session: VectorStudioSession, handler: () => R): ToolResult<R> {
  const before = JSON.stringify(session.document);
  const result = handler();
  if (JSON.stringify(session.document) === before) return success(result);
  session.persist();
  return mutated(result);
}

export { mutated, success };
