# Vector Studio — Conceptual Spec Sheet

Index of the conceptual specifications for the project.

**Project summary:** A single-web-application SVG manipulator for creating and editing SVGs with basic animations, working over reference images, mocking up with a shapes library, exporting to SVG/PNG/WebP/JPEG/vector PDF, saving and reusing assets via a library with file export/import, and an MCP server that lets AI agents create and edit SVGs — with AI agents involved across the entire development lifecycle.

## Documents

Development is sequenced in [`plan/`](../plan/README.md) (phases, no code).

| #   | Document                                                 | Contents                                                                                          |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | [Vision & Scope](01-vision-and-scope.md)                 | Goals, personas, in-scope / out-of-scope boundaries                                               |
| 2   | [SVG Editor](02-svg-editor.md)                           | Creation and editing functions, expected behaviors                                                |
| 3   | [Animations](03-animations.md)                           | Basic animation capabilities and expected outcomes                                                |
| 4   | [Library & Shapes](04-library.md)                        | Saving, organizing, and reusing SVG assets, shape presets, file export/import                     |
| 5   | [MCP Server](05-mcp-server.md)                           | Agent-facing tools for creating and editing SVGs                                                  |
| 6   | [AI Development Workflow](06-ai-development-workflow.md) | How AI agents participate in the development cycle                                                |
| 7   | [Milestones](07-milestones.md)                           | Global key progress markers (M0–M9)                                                               |
| 8   | [WASM Vector Module](08-wasm-vector-module.md)           | Candidate client-side WASM module: booleans, simplification, memory/ABI contract, PWA integration |
| 9   | [Export Formats](09-export-formats.md)                   | SVG, PNG, WebP, JPEG, and vector PDF export behaviors                                             |
| 10  | [Auto-Trace (Tentative)](10-auto-trace-tentative.md)     | Post-base candidate: bitmap→paths with tuning; activation gate only                               |

## Stack note

The project is a mix of **TypeScript** (host layer) and **WASM** (heavy vector math, see document 8). Documents 1–7, 9–10 remain implementation-agnostic apart from this note.

## Conventions

- Every spec is **architecture- and language-agnostic**: it describes goals, behaviors, functions, and expected outcomes only.
- Each spec ends with its own **Progress markers** section; [Milestones](07-milestones.md) aggregates them into a global sequence.
- Functions are described as _function → expected outcome_, without implementation detail.
