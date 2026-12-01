// The review pieces' design system as data: one type scale, the space roles, the hairlines, the
// radii and the motion set. The review stylesheet is built from it, the catalog page prints it,
// and tests hold the CSS to it. docs/review-design.md gives each rule's reason.
import { CLOSE, FADE, SPRINGS } from "../core/motion.js"

export {
  FEATURES,
  FILLS,
  FONT,
  foundationCss,
  HAIRLINES,
  MEASURE,
  RADII,
  SPACE,
  TRACKING,
  TYPE,
  trackingAt,
  type TypeRole,
} from "../tokens/review-scale.js"

/**
 * The motion set. Springs are a duration and no bounce; nothing moves on load; hovers land at once
 * and ease out; a whole thing replaced in place fades with a 3 px blur.
 */
export const MOTION = [
  {
    name: "hover",
    spring: null,
    ms: "0 in, 120 out",
    use: "A hover's fill: on at once, off softly",
  },
  {
    name: "quick",
    spring: FADE,
    use: "Replacing a whole thing in place: fade, scale .98, blur 3 px",
  },
  { name: "close", spring: CLOSE, use: "A popover closing" },
  { name: "snappy", spring: SPRINGS.snappy, use: "Controls: a toggle, a pick, a chapter row" },
  { name: "state", spring: SPRINGS.default, use: "The selection pill, a disclosure opening" },
  {
    name: "calm",
    spring: SPRINGS.calm,
    use: "Layout: a compare's height, the page scrolling to a step",
  },
  { name: "smooth", spring: SPRINGS.smooth, use: "A step opening to the full window" },
] as const
