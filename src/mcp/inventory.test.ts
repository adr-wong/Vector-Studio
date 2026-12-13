/**
 * Contract inventory test: the server's `tools/list` must match
 * `docs/mcp-api.md` exactly (the doc's §10 rule: "server tools/list must
 * match").
 *
 * The expected set is parsed from the tool tables of §4–§6 (first cell of each
 * row that starts with a backticked `vs_…` name), so editing the contract and
 * forgetting the code — or vice versa — fails here.
 *
 * Strict TypeScript. No `any`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MemoryLibraryBackend } from '../host/persistence/library-storage.js';
import { MemoryStateStore } from './node-storage.js';
import { VectorStudioSession } from './session.js';
import { withHarness } from './test-harness.js';

// Vitest runs from the repo root (jsdom gives `import.meta.url` an http
// scheme, so `fileURLToPath` is not usable here).
const CONTRACT_PATH = join(process.cwd(), 'docs', 'mcp-api.md');

/** Tool names from the contract's inventory tables (§4–§6). */
function contractTools(): string[] {
  const markdown = readFileSync(CONTRACT_PATH, 'utf8');
  const names = new Set<string>();
  for (const line of markdown.split('\n')) {
    const match = /^\|\s*`(vs_[a-z0-9_]+)`/.exec(line);
    if (match) names.add(match[1]);
  }
  return [...names].sort();
}

describe('tool inventory (docs/mcp-api.md)', () => {
  it('the contract lists 82 tools in 8 groups', () => {
    const tools = contractTools();
    expect(tools).toHaveLength(82);

    const groups = new Set(tools.map((name) => name.split('_')[1]));
    expect([...groups].sort()).toEqual([
      'animation',
      'document',
      'element',
      'export',
      'library',
      'preset',
      'reference',
      'selection',
    ]);
  });

  it('tools/list matches the contract exactly (no extras, no missing)', async () => {
    const session = await VectorStudioSession.create({
      persistence: new MemoryStateStore(),
      libraryBackend: new MemoryLibraryBackend(),
    });

    await withHarness(session, async (harness) => {
      const listed = await harness.listTools();
      expect(listed).toEqual(contractTools());
    });
  });

  it('every tool carries a title, a description and annotations', async () => {
    const session = await VectorStudioSession.create({
      persistence: new MemoryStateStore(),
      libraryBackend: new MemoryLibraryBackend(),
    });

    await withHarness(session, async (harness) => {
      const { tools } = await harness.client.listTools();
      expect(tools).toHaveLength(82);
      for (const tool of tools) {
        expect(tool.title, `${tool.name} has no title`).toBeTruthy();
        const description = tool.description ?? '';
        expect(description, `${tool.name} has no description`).toBeTruthy();
        expect(description.length, `${tool.name} description too short`).toBeGreaterThan(30);
        expect(tool.annotations, `${tool.name} has no annotations`).toBeDefined();
        expect(tool.annotations?.openWorldHint, `${tool.name} openWorldHint`).toBe(false);
      }
    });
  });
});
