# 01 — Vision & Scope

## Goal

Deliver a single web application that lets a user create and edit SVG graphics with basic animations, work over reference images, mock up quickly with a shapes library, export to SVG and other formats (PNG, WebP, JPEG, vector PDF), keep a personal library of reusable assets, and expose the same creation/editing capabilities to AI agents through an MCP server — all developed with AI agents participating in every phase of the lifecycle.

## Personas

- **Creator:** A person who designs simple vector graphics and animations directly in the browser.
- **Reuser:** A person who stores finished SVGs and later inserts, duplicates, or derives them from a library.
- **Agent:** An AI assistant that programmatically creates or edits SVGs by calling MCP tools.

## In scope

1. **Web application (single app):** create, edit, preview, and export SVG documents.
2. **Basic animations:** define, preview, and export simple motion/appearance animations on SVG elements.
3. **Library:** persist SVG documents, shapes, and animation assets locally; search, retrieve, duplicate, and reuse them; export/import library files for backup and sharing.
4. **Shapes library:** built-in preset shapes for fast mockups, plus saving user-made selections as reusable shapes.
5. **Reference images:** load an image onto the canvas as a background aid (transform, opacity, lock/hide) for manual tracing — never auto-converted to paths. Image data is embedded in the document (self-contained and portable; document files grow accordingly).
6. **Multi-format export:** SVG (with animations), PNG, WebP, JPEG (static raster), and vector PDF for print.
7. **MCP server:** a set of tools allowing AI agents to create, read, edit, and animate SVGs with the same power as the UI.
8. **AI-assisted development:** AI agents are used for requirements refinement, design, implementation, review, testing, and documentation throughout the project.

## Out of scope

- Conversion of raster images (PNG, JPG, etc.) to SVG — _tentative post-base candidate: auto-trace, see [10 — Auto-Trace (Tentative)](10-auto-trace-tentative.md); manual tracing over reference images is in scope._
- Advanced vector editing (boolean operations, complex path manipulation beyond the path node editing listed in [02 — SVG Editor](02-svg-editor.md), mesh gradients, professional illustration tooling).
  — _scope amendment approved by the human owner on 2026-12-14 (ticket 050,
  [02](02-svg-editor.md) feature table)._
- User accounts, authentication, cloud sync, or multi-user collaboration (file-based library export/import is in scope).

## Success criteria (conceptual)

- A creator can produce an animated SVG from a blank document and export it without any external tool.
- A creator can export the same document as PNG, WebP, JPEG, and a vector PDF that prints without pixelation.
- A creator can place a reference image, adjust it, and manually trace shapes over it.
- A reuser can store an SVG, find it later, and place it into a new document intact.
- A user can build a mockup from preset shapes, save a new shape, and export the shapes library as a file another user can import.
- An agent, through MCP tools alone, can produce an equivalent SVG to one produced through the UI.
- Every development milestone shows evidence of AI-agent participation (prompts, generated artifacts, reviews).

## Expected behaviors (system-level)

- The application opens directly into the editor; no login or onboarding wall.
- All authored work is persisted locally between sessions (library + current document state).
- Exported SVG files are valid, self-contained, and render correctly in a standard browser.
- Raster and PDF exports match the preview; reference images never appear in exports unless explicitly included.
- MCP tools and UI operations act on the same document model, so results are interchangeable.

## Progress markers

- [x] Scope approved and recorded in this document.
- [x] Out-of-scope items explicitly rejected during reviews (no feature creep). — out-of-scope audit Fase 9 sin violaciones (plan/phase-09-hardening-release.md §Verification evidence).
- [x] Success criteria used as the acceptance baseline for later milestones. — success criteria demostrados en Fase 9 (evidencias/phase-09/success-criteria-record.md).
