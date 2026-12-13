/**
 * mcp/response.ts — the result envelope every MCP tool returns (docs/mcp-api.md §2.2).
 *
 * Contract (spec 05 + docs/mcp-api.md):
 * - Success: `{ "ok": true, "changed": <bool>, "result": { … } }`.
 * - Accepted no-op (a locked target the UI would silently skip):
 *   `{ "ok": true, "changed": false, "reason": "locked" }` (§7 rule 2).
 * - Failure: `{ "ok": false, "changed": <bool>, "error": { code, message, subject? } }`
 *   with `code` from the §7 catalog.
 * - "Tool responses always state whether the document/library was modified"
 *   (spec 05) → `changed` is present on EVERY branch.
 *
 * Strict TypeScript. No `any`.
 */

/** Error catalog from docs/mcp-api.md §7. */
export type ToolErrorCode =
  /** Unknown element / animation / reference / library item / preset id. */
  | 'not_found'
  /** Validation failed (schema, geometry, animation timing, SVG, size caps). */
  | 'invalid_input'
  /** Environment cannot serve the request (e.g. WebP encoding). */
  | 'unsupported'
  /** Valid in general, impossible in the current state (empty selection…). */
  | 'state_conflict'
  /** Target locked and the host refused the mutation (see {@link lockedNoOp}). */
  | 'locked'
  /** Unexpected host failure (storage write failed…). */
  | 'internal';

/** Which subject an error refers to (contract §2.2 example). */
export interface ErrorSubject {
  readonly type: 'document' | 'element' | 'animation' | 'reference' | 'library' | 'preset';
  readonly id?: string;
}

/**
 * The only error type tool handlers throw. `changed` defaults to `false`
 * (validation/not-found paths) and is set to `true` ONLY for the storage-write
 * failure case, where the graph mutation is real (see breakdown D4).
 */
export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly changed: boolean;
  readonly subject: ErrorSubject | undefined;

  constructor(
    code: ToolErrorCode,
    message: string,
    options: {
      changed?: boolean;
      subject?: ErrorSubject;
    } = {},
  ) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.changed = options.changed ?? false;
    this.subject = options.subject;
  }
}

/** Successful result; `changed` states whether the document/library mutated. */
export interface ToolSuccess<R> {
  readonly ok: true;
  readonly changed: boolean;
  readonly result: R;
}

/** Accepted no-op (contract §7 rule 2): the host skipped a locked target. */
export interface ToolNoOp {
  readonly ok: true;
  readonly changed: false;
  readonly reason: 'locked';
}

export interface ToolFailure {
  readonly ok: false;
  readonly changed: boolean;
  readonly error: {
    readonly code: ToolErrorCode;
    readonly message: string;
    readonly subject?: ErrorSubject;
  };
}

/** Every tool result. */
export type ToolResult<R = unknown> = ToolSuccess<R> | ToolNoOp | ToolFailure;

/** Read-only (or accepted no-op) success: `changed: false`. */
export function success<R>(result: R): ToolSuccess<R> {
  return { ok: true, changed: false, result };
}

/** Success after a real mutation: `changed: true`. */
export function mutated<R>(result: R): ToolSuccess<R> {
  return { ok: true, changed: true, result };
}

/** Contract §7 rule 2: a locked target is skipped, not rejected. */
export function lockedNoOp(): ToolNoOp {
  return { ok: true, changed: false, reason: 'locked' };
}

/** Failure result built from a thrown {@link ToolError}. */
export function failure(error: ToolError): ToolFailure {
  return {
    ok: false,
    changed: error.changed,
    error: {
      code: error.code,
      message: error.message,
      ...(error.subject ? { subject: error.subject } : {}),
    },
  };
}

/** Serialize a result for the MCP text block (always valid JSON). */
export function envelopeText(result: ToolResult): string {
  return JSON.stringify(result);
}
