/**
 * scripts/mcp-smoke.ts — self-check for the Vector Studio MCP server (Phase 6 T9).
 *
 * Spawns the REAL server over stdio (the transport an MCP host uses), then:
 *   1. lists the tools and checks them against `docs/mcp-api.md` (82 / 8 groups);
 *   2. exercises one representative tool per group;
 *   3. asserts an invalid call comes back as a structured error;
 *   4. asserts the mutation reached the FILE storage mirror (`state.json`
 *      under the same key the UI writes).
 *
 * Run: `npm run mcp:smoke` (uses a temp data dir — never `~/.vector-studio`).
 * Exits non-zero on any failure.
 */

import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';

interface Envelope {
  ok: boolean;
  changed: boolean;
  result?: Record<string, unknown>;
  reason?: string;
  error?: { code: string; message: string };
}

/** Tool names from the contract's inventory tables (same rule as inventory.test.ts). */
function contractTools(): string[] {
  const markdown = readFileSync(join(process.cwd(), 'docs', 'mcp-api.md'), 'utf8');
  const names = new Set<string>();
  for (const line of markdown.split('\n')) {
    const match = /^\|\s*`(vs_[a-z0-9_]+)`/.exec(line);
    if (match) names.add(match[1]);
  }
  return [...names].sort();
}

type CallToolResult = Awaited<ReturnType<Client['callTool']>>;

/** Parse the envelope out of a `tools/call` result (throws on anything else). */
function envelopeOf(response: CallToolResult, tool: string): Envelope {
  const block = response.content[0];
  if (!block || block.type !== 'text') {
    throw new Error(`${tool} returned no text block: ${JSON.stringify(response)}`);
  }
  return JSON.parse(block.text) as Envelope;
}

async function main(): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), 'vs-mcp-smoke-'));
  const serverBin = join(process.cwd(), 'node_modules', '.bin', 'tsx');

  const transport = new StdioClientTransport({
    command: serverBin,
    args: ['src/mcp/server.ts'],
    env: { ...getDefaultEnvironment(), VECTOR_STUDIO_DATA_DIR: dataDir },
    cwd: process.cwd(),
    stderr: 'pipe',
  });

  const client = new Client({ name: 'vector-studio-smoke', version: '1.0.0' });
  const checks: string[] = [];

  try {
    await client.connect(transport);

    // 1 — discoverability: tools/list must match the contract.
    const { tools } = await client.listTools();
    const listed = tools.map((tool) => tool.name).sort();
    assert.deepEqual(listed, contractTools(), 'tools/list does not match docs/mcp-api.md');
    checks.push(`tools/list matches contract (${listed.length} tools)`);
    assert.equal(new Set(listed.map((name) => name.split('_')[1])).size, 8, 'expected 8 groups');
    checks.push('8 tool groups present');

    // 2 — one representative call per group (a real document is built).
    const create = envelopeOf(
      await client.callTool({
        name: 'vs_document_create',
        arguments: { width: 320, height: 240, title: 'Smoke' },
      }),
      'vs_document_create',
    );
    assert.equal(create.ok, true, JSON.stringify(create));
    assert.equal(create.changed, true);
    checks.push('vs_document_create');

    const added = envelopeOf(
      await client.callTool({
        name: 'vs_element_add',
        arguments: {
          type: 'rect',
          id: 'el_smoke',
          properties: { x: 10, y: 10, width: 50, height: 30, fill: '#ff0000' },
        },
      }),
      'vs_element_add',
    );
    assert.equal(added.ok, true, JSON.stringify(added));
    assert.equal(added.changed, true);
    checks.push('vs_element_add');

    const listedElements = envelopeOf(
      await client.callTool({ name: 'vs_element_list', arguments: {} }),
      'vs_element_list',
    );
    assert.equal(listedElements.ok, true);
    checks.push('vs_element_list');

    const selection = envelopeOf(
      await client.callTool({ name: 'vs_selection_set', arguments: { ids: ['el_smoke'] } }),
      'vs_selection_set',
    );
    assert.equal(selection.ok, true, JSON.stringify(selection));
    checks.push('vs_selection_set');

    const saved = envelopeOf(
      await client.callTool({ name: 'vs_library_save_document', arguments: { name: 'Smoke doc' } }),
      'vs_library_save_document',
    );
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.changed, true);
    checks.push('vs_library_save_document');

    const presets = envelopeOf(
      await client.callTool({ name: 'vs_preset_list_shapes', arguments: {} }),
      'vs_preset_list_shapes',
    );
    assert.equal(presets.ok, true, JSON.stringify(presets));
    checks.push('vs_preset_list_shapes');

    const reference = envelopeOf(
      await client.callTool({
        name: 'vs_reference_add',
        arguments: { src: 'data:image/png;base64,iVBORw0KGgo=', width: 10, height: 10 },
      }),
      'vs_reference_add',
    );
    assert.equal(reference.ok, true, JSON.stringify(reference));
    checks.push('vs_reference_add');

    const animation = envelopeOf(
      await client.callTool({
        name: 'vs_animation_add',
        arguments: {
          elementId: 'el_smoke',
          animation: {
            type: 'rotate',
            from: 0,
            to: 360,
            timing: { durationMs: 1000, delayMs: 0, repeat: 2, easing: 'linear' },
          },
        },
      }),
      'vs_animation_add',
    );
    assert.equal(animation.ok, true, JSON.stringify(animation));
    checks.push('vs_animation_add');

    const svg = envelopeOf(
      await client.callTool({ name: 'vs_export_svg', arguments: {} }),
      'vs_export_svg',
    );
    assert.equal(svg.ok, true, JSON.stringify(svg));
    assert.match(
      String((svg.result as { svg?: string } | undefined)?.svg ?? ''),
      /^<\?xml/,
      'SVG payload malformed',
    );
    checks.push('vs_export_svg');

    // 3 — a bad call must come back as a structured error, not a crash.
    const bad = envelopeOf(
      await client.callTool({
        name: 'vs_element_move',
        arguments: { id: 'el_missing', dx: 1, dy: 1 },
      }),
      'vs_element_move',
    );
    assert.equal(bad.ok, false, JSON.stringify(bad));
    assert.equal(bad.changed, false);
    assert.equal(bad.error?.code, 'not_found');
    checks.push('invalid id → not_found, changed:false');

    const badArgs = await client.callTool({ name: 'vs_element_add', arguments: { type: 'nope' } });
    assert.equal(badArgs.isError, true, 'schema violation must be an error result');
    checks.push('schema violation rejected by the SDK');

    // 4 — the mutation reached the file mirror under the UI's own key.
    const statePath = join(dataDir, 'state.json');
    assert.ok(existsSync(statePath), `state.json was not written at ${statePath}`);
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as Record<
      string,
      { id?: string; elements?: unknown[] }
    >;
    assert.ok('vector-studio:document' in state, 'document key must match the UI LocalStorage key');
    const createdId = (create.result as { id?: string } | undefined)?.id;
    assert.ok(createdId, 'vs_document_create must return the new document id');
    assert.equal(state['vector-studio:document'].id, createdId, 'persisted document id mismatch');
    assert.equal(
      state['vector-studio:document'].elements?.length,
      1,
      'the added rect must be persisted',
    );
    checks.push('state.json persists vector-studio:document with 1 element');

    const libraryPath = join(dataDir, 'library.json');
    assert.ok(existsSync(libraryPath), 'library.json was not written');
    const library = JSON.parse(readFileSync(libraryPath, 'utf8')) as unknown[];
    assert.equal(library.length, 1, 'the saved library item must be persisted');
    checks.push('library.json persists the saved item');

    console.error(`\nMCP smoke test PASSED (${checks.length} checks)`);
    for (const check of checks) console.error(`  ✓ ${check}`);
  } finally {
    await client.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(`MCP smoke test FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
