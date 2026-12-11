# 03 — Animations

## Goal

Let creators attach basic animations to SVG elements, preview them in the editor, and export them so the animation plays in any standard browser — and expose the same animation capability to agents via MCP.

## Scope of "basic animations"

- Transformations: translate, scale, rotate.
- Appearance: opacity fade in/out, fill/stroke color transitions.
- Timing: start delay, duration, repetition (finite or infinite), simple easing.
- Targeting: animate a specific element or a group.

Out of scope: physics simulations, scroll-driven animation, timeline editors comparable to professional motion tools.

## Expected behaviors

- An element with an animation shows it during in-editor preview (play/stop/restart controls).
- Animations do not alter the static export: an exported SVG still renders the base state when animation is disabled, and plays when opened in a browser.
- Multiple animations on one element coexist predictably (documented combination rule).
- Removing an animation restores the element's static appearance.

## Functions and expected outcomes

| Function                            | Expected outcome                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| Add animation to element            | An animation definition attaches to the element and appears in its animation list.       |
| Choose animation type               | The element animates with the selected property (move/scale/rotate/fade/color).          |
| Set keyframes / from–to values      | Preview shows motion or transition between the specified values.                         |
| Set duration, delay, repeat, easing | Playback timing matches the configured values exactly.                                   |
| Preview (play / stop / restart)     | The canvas plays, halts, or restarts the animation on demand.                            |
| Edit animation                      | Changed parameters take effect on next playback.                                         |
| Remove animation                    | Element returns to its static state; history records the removal.                        |
| Export with animation               | The downloaded SVG contains the animation definitions and plays in a standard browser.   |
| Animation via MCP tools             | An agent can create, modify, list, and delete animations with the same result as the UI. |

## Progress markers

- [x] One animation type works end-to-end (add → preview → export → plays in browser).
- [x] All listed animation types are supported.
- [x] Timing controls (duration/delay/repeat/easing) verified against expectations.
- [x] Multiple animations on a single element behave deterministically.
- [x] Exported animated SVG validated in at least one external browser.
