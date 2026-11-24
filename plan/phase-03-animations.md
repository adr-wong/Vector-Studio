# Phase 3 — Animations

**Maps to:** M3 · spec 03
**Status:** not started

## Goal

Elements can carry basic animations that preview in the editor and play in any standard browser after export.

## Entry criteria

- Phase 2 accepted (reference images complete).

## Work items (from [spec 03](../specs/03-animations.md))

- Animation model attached to elements/groups: translate, scale, rotate, opacity, color transitions.
- Timing controls: duration, delay, repeat (finite/infinite), simple easing.
- Animation list per element: add, edit, remove; static state restored on removal.
- Preview controls: play / stop / restart in the editor.
- Deterministic behavior for multiple animations on one element (document the combination rule).
- Export embeds animations; base state still renders when animation is off.

## AI-agent activities

- Implement animation types incrementally (one end-to-end first, per spec marker).
- Generate browser-verification cases for exported animations.
- Review timing/combination rules against spec 03.

## Deliverables

- All listed animation types working end-to-end (add → preview → export → plays).
- Documented combination rule for multiple animations.
- Exported sample animations validated in an external browser.

## Exit criteria

- [ ] All spec-03 progress markers checked.
- [ ] Exported animated SVG plays in at least one external browser.
- [ ] Removal of animation cleanly restores static state.
- [ ] Human acceptance recorded; M3 tracking row updated.
