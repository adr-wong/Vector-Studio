# Phase 9 — Hardening & Release Readiness

**Maps to:** M9 · specs 01, 06, 07
**Status:** not started

## Goal

Prove every success criterion from the vision spec, synchronize documentation with actual behavior, and assemble the lifecycle evidence for final sign-off.

## Entry criteria

- Phases 1–7 accepted (Phase 8 optional; included if run).
- All product features intended for release are complete.

## Work items

- Run every success criterion in [01-vision-and-scope.md](../specs/01-vision-and-scope.md) as a demonstration:
  - animated SVG produced from blank and exported without external tools;
  - same document exported as PNG, WebP, JPEG, and a printable vector PDF;
  - reference image placed, adjusted, and manually traced over;
  - mockup built from preset shapes; new shape saved; library exported and imported by a second user;
  - library store → find → place round-trip;
  - MCP-only agent output equivalent to UI output;
  - AI-agent participation evidence across the lifecycle.
- Full regression pass: editor, reference images, animations, library/shapes, export, MCP (and WASM if present).
- Documentation sweep: each spec's progress markers match real behavior; update any drift.
- Out-of-scope audit: confirm no auto-trace conversion, advanced vector editing, or accounts were introduced (auto-trace stays tentative per [spec 10](../specs/10-auto-trace-tentative.md)).
- Performance sanity: re-run applicable targets from spec 08 (if present) and general responsiveness checks.
- Assemble lifecycle evidence package (spec 06): phase reviews, agent activities, test results.

## AI-agent activities

- Agent performs the final spec-vs-behavior audit and documentation sync.
- Agent runs the out-of-scope audit and reports findings.
- Agent compiles the evidence package for human review.

## Deliverables

- Completed success-criteria demonstration record.
- Updated specs with checked progress markers.
- Evidence package (reviews, tests, agent activities).
- Release-readiness recommendation.

## Exit criteria

- [ ] All success criteria demonstrated.
- [ ] All spec progress markers checked or explicitly waived.
- [ ] Out-of-scope audit clean (auto-trace remains tentative).
- [ ] Evidence package complete.
- [ ] Human final sign-off; M9 tracking row updated in [specs/07-milestones.md](../specs/07-milestones.md).
