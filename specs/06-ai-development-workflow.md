# 06 — AI Development Workflow

## Goal

Use AI agents across the entire development lifecycle — requirements, design, implementation, review, testing, and documentation — so that every artifact of this project is produced or verified with agent assistance, and the workflow itself is a deliverable that can be repeated.

## Expected behaviors

- Each lifecycle phase has at least one defined AI-agent activity and one human approval point.
- Prompts, generated artifacts, and review outputs are retained as project evidence.
- AI-generated code/features pass the same verification gates as any other contribution (specs, tests, reviews).
- The MCP server built for the product is also used by agents while developing the product (dogfooding), where applicable.

## Functions and expected outcomes (per phase)

| Phase          | AI-agent function                                                                 | Expected outcome                                                 |
| -------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Requirements   | Agent drafts and refines spec documents from an initial brief.                    | Spec files reviewed and approved by the human (this spec sheet). |
| Design         | Agent proposes interface outlines, document-model concepts, and tool inventories. | Conceptual designs recorded in the relevant spec documents.      |
| Implementation | Agent writes features against an approved spec entry.                             | Working feature matching the spec's "expected outcome" column.   |
| Review         | Agent reviews diffs against specs and this document's constraints.                | Review comments resolved before merge/acceptance.                |
| Testing        | Agent derives test cases from the functions/expected-outcome tables.              | Tests covering happy paths and error paths for each function.    |
| Documentation  | Agent maintains spec sheets and user-facing help as behavior evolves.             | Specs stay in sync with actual behavior at each milestone.       |
| Dogfooding     | Agent uses MCP tools to create/modify sample SVGs in the product.                 | At least one sample asset produced purely by an agent via MCP.   |

## Human control points

- Approval of scope changes (anything touching [01 — Vision & Scope](01-vision-and-scope.md)).
- Acceptance of each milestone in [07 — Milestones](07-milestones.md).
- Final sign-off that out-of-scope items were not introduced.

## Progress markers

- [x] Spec sheet (this directory) produced with agent assistance and approved. — M0 closed: "Specs approved by human owner (revision rounds complete); baseline committed to git" ([07 — Milestones](07-milestones.md), commit `b9b4283`).
- [ ] Every subsequent milestone records which agent activities were used. — pending M8 decision (deferred).
- [x] At least one full implementation→review→test cycle executed with agent participation. — Phase 2: agent code review REQUEST CHANGES → blocking findings fixed → re-verified with 303 tests ([plan/phase-02-reference-images.md](../plan/phase-02-reference-images.md)); Phase 4 repeats the cycle (0 BLOCKER, 12 findings fixed, 556 tests).
- [x] Agent review found and prevented at least one spec deviation (evidence retained). — Phase-2 review found missing locked-reference guards and the fixes landed before phase acceptance ([plan/phase-02-reference-images.md](../plan/phase-02-reference-images.md)) = deviation prevented.
- [x] Sample SVG assets created by an agent through MCP tools. — Phase 7 live agent run: 4/4 scenarios, SVGs + 7 session traces in `evidencias/phase-07/` ([plan/phase-07-agent-demo.md](../plan/phase-07-agent-demo.md)).
- [x] Documentation updated by agents in lockstep with each accepted milestone. — every milestone-close commit touched `specs/` (`ddfad2b`→02/07, `88ce6c0`→02/07, `7c9bd6b`→03/07, `9ab128d`→04/07, `dfe1320`→09/07, `501c4da`→05/07, M7 close→05/07).
