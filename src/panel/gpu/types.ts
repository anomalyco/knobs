import type { RendererMode } from "../../core/store.js"
import type { ReadoutView } from "../../ui/readouts.js"
import type { HeaderDie } from "../die.js"
import type { IconName } from "../icons.js"
import type { LensShape } from "../lens.js"
import type { MorphFrame } from "../morph.js"
import type { Edges } from "../motion.js"
import type { PresetStrip } from "../presets.js"
import type { DigitPlace, Slider } from "../slider.js"
import type { TabStrip } from "../tabs.js"
import type { Rgba } from "./color.js"

/** Tokens whose glide moves layout, so cached rects can't be trusted while they run. */
export const LAYOUT_TOKENS = new Set(
  ["width", "pad", "inset", "row", "gap", "font-size", "weight-label"].map((t) => `--kt-${t}`),
)

export const MAX_PRIMS = 4096
export const MAX_POINTS = 16384
/** Shapes of panels morphing out of their chips this frame (see Mask in the shader). */
export const MAX_MASKS = 16
/** How far below a pinned header the rows fade in (px), as the DOM's `header::after`. */
export const HEAD_FADE = 10
export const MASK_FLOATS = 12
/** An `ease` omega this high places the value at once (a 0 ms token). */
export const SNAP_OMEGA = 1e4

export type Clip = readonly [number, number, number, number]
/** Corner radii: top left, top right, bottom right, bottom left. */
export type Corners = [number, number, number, number]

export interface TextOpts {
  px?: number
  weight?: number
  mono?: boolean
  /** A face other than the panel's (the readout's --k-value-font). */
  family?: string
  align?: "left" | "center" | "right"
  clip?: Clip
  blurY?: number
  track?: number
  /** Vertical feather (px) from the clip's top and bottom edges, for rolling digits. */
  feather?: number
  /** Skip device-pixel snapping (text in motion). */
  exact?: boolean
  /** Scales the drawn text about `origin` (the decile pop). */
  scale?: number
  origin?: readonly [number, number]
}

export interface PrimOpts {
  x: number
  y: number
  w: number
  h: number
  clip?: Clip
  uv?: readonly [number, number, number, number]
  color: Rgba
  color2?: Rgba
  /** Per-corner radii (tl, tr, br, bl) for track and slider shapes; overrides `radius`. */
  corners?: readonly [number, number, number, number]
  radius?: number
  strokeWidth?: number
  glowOrBlur?: number
  kind: number
  blurX?: number
  blurY?: number
  /** Atlas glyphs (kind 5): turned this far (radians, clockwise) in a quad √2 their size. */
  turn?: number
  p0?: number
  p1?: number
  p2?: number
  p3?: number
  aux?: readonly [number, number, number, number]
  aux2?: Rgba
  more?: readonly [number, number, number, number]
}

export interface ShapeOpts {
  x: number
  y: number
  w: number
  h: number
  radius: number
  fill: Rgba
  ring?: number
  ringColor?: Rgba
  shadow?: readonly [number, number, number]
  glow?: number
  glowColor?: Rgba
  clip?: Clip
  /** A directional motion blur (px across, px down): the shape smeared along it. */
  smear?: readonly [number, number]
}

/** `r` moved `dx` px sideways (a give, see give.ts). */
export const nudge = (r: DOMRect, dx: number): DOMRect =>
  dx === 0
    ? r
    : ({
        left: r.left + dx,
        right: r.right + dx,
        x: r.x + dx,
        top: r.top,
        bottom: r.bottom,
        y: r.y,
        width: r.width,
        height: r.height,
        toJSON() {},
      } as DOMRect)

/** The nearest sibling a filter hasn't hidden, before (-1) or after (1). */
export const shownSibling = (el: Element, dir: -1 | 1): Element | null => {
  let n = dir < 0 ? el.previousElementSibling : el.nextElementSibling
  while (n && (n as HTMLElement).hidden)
    n = dir < 0 ? n.previousElementSibling : n.nextElementSibling
  return n
}

/** Element-relative x,y pairs moved onto the viewport. */
export const at = (pts: readonly number[], r: DOMRect): number[] =>
  pts.map((v, i) => v + (i % 2 ? r.top : r.left))

export const intersectClip = (a: Clip, b: Clip): [number, number, number, number] => {
  const x0 = Math.max(a[0], b[0])
  const y0 = Math.max(a[1], b[1])
  return [x0, y0, Math.max(x0, Math.min(a[2], b[2])), Math.max(y0, Math.min(a[3], b[3]))]
}

/** A readout's clip: the card's, narrowed to `r` when given. */
export const clipTo = (clip: Clip, r?: DOMRect): Clip =>
  r ? intersectClip(clip, [r.left, r.top, r.right, r.bottom]) : clip

/** A cache key for an element whose box follows its text: equal-length texts differ too. */
export const textKey = (text: string): number => {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return h
}

export function resolveRendererMode(mode: RendererMode, doc: Document): "gpu" | "dom" {
  if (mode === "dom") return "dom"
  const rootMode = doc.documentElement.dataset.knobsRenderer
  if (rootMode === "dom" || rootMode === "gpu") return rootMode
  const search = doc.defaultView?.location?.search ?? ""
  if (search) {
    const p = new URLSearchParams(search)
    const r = p.get("renderer")
    if (r === "dom" || p.has("dom") || p.get("gpu") === "0" || p.get("gpu") === "false")
      return "dom"
    if (r === "gpu" || p.has("gpu")) return "gpu"
  }
  return mode === "gpu" ? "gpu" : "dom"
}

/**
 * The nearest ancestor that makes a stacking context of its own (a transform, filter, z-index,
 * fixed or sticky position, opacity, isolation, containment…). Inside one, a panel's DOM overlays
 * (search, inline editors) stack within it, under the page-level canvas, whatever their z-index.
 */
export function stackingAncestor(el: HTMLElement): HTMLElement | null {
  const win = el.ownerDocument.defaultView
  if (!win) return null
  for (let n = el.parentElement; n && n !== el.ownerDocument.body; n = n.parentElement) {
    if (n === el.ownerDocument.documentElement) break
    const s = win.getComputedStyle(n)
    const parent = n.parentElement ? win.getComputedStyle(n.parentElement).display : ""
    const z = s.zIndex !== "auto"
    if (
      s.position === "fixed" ||
      s.position === "sticky" ||
      (z && (s.position !== "static" || /flex|grid/.test(parent))) ||
      Number(s.opacity) < 1 ||
      s.transform !== "none" ||
      s.translate !== "none" ||
      s.scale !== "none" ||
      s.rotate !== "none" ||
      s.filter !== "none" ||
      (s.backdropFilter && s.backdropFilter !== "none") ||
      s.perspective !== "none" ||
      s.clipPath !== "none" ||
      // A scroll fade's mask is dropped around a panel the GPU draws (see knobs/ui's look).
      (s.maskImage && s.maskImage !== "none" && !n.classList.contains("knobs-scroll-fade")) ||
      s.mixBlendMode !== "normal" ||
      s.isolation === "isolate" ||
      /layout|paint|strict|content/.test(s.contain) ||
      (s.containerType && s.containerType !== "normal") ||
      /transform|opacity|filter|perspective|translate|scale|rotate|z-index/.test(s.willChange)
    )
      return n
  }
  return null
}

const clipAncestorsCache = new WeakMap<HTMLElement, { version: number; ancestors: HTMLElement[] }>()

export function getEffectiveClipRect(
  el: HTMLElement,
  win: Window,
  version = -1,
): [number, number, number, number] {
  let minX = 0
  let minY = 0
  let maxX = win.innerWidth
  let maxY = win.innerHeight
  let cached = version >= 0 ? clipAncestorsCache.get(el) : undefined
  if (!cached || cached.version !== version) {
    const ancestors: HTMLElement[] = []
    let curr: HTMLElement | null = el.parentElement
    while (curr && curr !== el.ownerDocument.body && curr !== el.ownerDocument.documentElement) {
      const s = win.getComputedStyle(curr)
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) {
        ancestors.push(curr)
      }
      curr = curr.parentElement
    }
    cached = { version, ancestors }
    if (version >= 0) clipAncestorsCache.set(el, cached)
  }
  for (const curr of cached.ancestors) {
    const r = curr.getBoundingClientRect()
    minX = Math.max(minX, r.left)
    minY = Math.max(minY, r.top)
    maxX = Math.min(maxX, r.right)
    maxY = Math.min(maxY, r.bottom)
  }
  return [minX, minY, Math.max(minX, maxX), Math.max(minY, maxY)]
}

/** When a row's motion starts (performance.now() ms), so a preset cascade reaches it in turn. */
export interface RowWave {
  readonly at: number
}

/** Shared base fields across every GPU row binding. */
export interface GpuRowBase<K extends string> {
  readonly kind: K
  readonly key: string
  display: string
  readonly row: HTMLElement
  readonly wave: RowWave
  isModified(): boolean
}

export interface GpuKnobRow extends GpuRowBase<"knob"> {
  readonly slider: Slider
}

export interface GpuChoiceRow extends GpuRowBase<"choice"> {
  readonly labelEl: HTMLElement
  readonly segEl: HTMLElement
  readonly buttons: readonly HTMLButtonElement[]
  /** The selected pill's edges (px from the tray's left). */
  readonly pill: Edges
  /** The drop-down button it becomes when the segments don't fit (`data-display="menu"`). */
  readonly menu?: { readonly button: HTMLButtonElement; readonly valueEl: HTMLElement }
}

export interface GpuToggleRow extends GpuRowBase<"toggle"> {
  readonly labelEl: HTMLElement
  readonly toggleEl: HTMLButtonElement
  /** The thumb's edges (px from the track's left). */
  readonly thumb: Edges
}

/** Geometry getters return element-relative px, the same numbers the DOM draws with. */
export interface GpuSpringRow extends GpuRowBase<"spring"> {
  readonly box: HTMLElement
  curve(): readonly number[]
  guides(): readonly number[]
  /** The running dot: start time, the x,y frames it visits evenly over `ms`. */
  dot(): { at: number; frames: readonly number[]; ms: number } | null
  snap(): boolean
}

export interface GpuExpander {
  readonly head: HTMLElement
  readonly label: HTMLElement
  readonly caret: SVGElement
  readonly body: HTMLElement
  isOpen(): boolean
}

export interface GpuStrip {
  readonly line: HTMLElement
  readonly label: HTMLElement
  readonly track: HTMLElement
  readonly read: HTMLElement
  /** 0 hue, 1 chroma, 2 lightness. */
  mode: number
  thumbX(): number
  dragging(): boolean
}

export interface GpuColorRow extends GpuRowBase<"color"> {
  readonly x: GpuExpander
  readonly swatch: HTMLElement
  readonly read: HTMLElement
  readonly strips: readonly GpuStrip[]
  color(): { l: number; c: number; h: number }
}

export interface GpuPointRow extends GpuRowBase<"point"> {
  readonly x: GpuExpander
  readonly read: HTMLElement
  readonly pad: HTMLElement
  /** Where the puck and the default sit at rest (px in the pad); a stretch moves them with it. */
  puck(): readonly [number, number]
  home(): readonly [number, number]
  /** How far (px) the pad stretches past an edge across and down (see drawStretch). */
  stretch(): readonly [number, number]
  dragging(): boolean
}

export interface GpuEasingRow extends GpuRowBase<"easing"> {
  readonly x: GpuExpander
  readonly read: HTMLElement
  readonly mini: SVGElement
  miniCurve(): readonly number[]
  readonly box: HTMLElement
  curve(): readonly number[]
  /** P0, P1, P3, P2: the two arms from the ends to their handles. */
  arms(): readonly number[]
  /** Steps the row's morph (curve, arms, handles) to this frame; whether it still moves. */
  advance(now: number): boolean
  /** The line's motion blur (px), and each handle's (px across, px down): 0 at rest. */
  blur(): number
  smear(i: number): readonly [number, number]
  /** (0,0) and (1,1) in the box. */
  guides(): readonly number[]
  readonly handles: readonly HTMLElement[]
  readonly chips: readonly HTMLButtonElement[]
  snap(): boolean
}

/** A handle on a gradient's strip or a curve's graph (element-relative px, like the DOM's). */
export interface GpuRampHandle {
  readonly el: HTMLElement
  readonly x: number
  readonly y: number
  /** Gamma-encoded sRGB, for a gradient's stop. */
  readonly rgb?: readonly [number, number, number]
  readonly selected: boolean
  /** Dragged off the strip or graph: it goes when let go. */
  readonly leaving: boolean
  /**
   * How grown it is (0…1), when its row's morph sizes it: budding out of the line or merging
   * into a neighbour. Its position is then already the morph's, so it isn't eased again.
   */
  readonly grow?: number
  /** Its motion blur (px along its travel, across and down), 0, 0 at rest. */
  readonly smear?: readonly [number, number]
}

export interface GpuGradientRow extends GpuRowBase<"gradient"> {
  readonly x: GpuExpander
  readonly read: HTMLElement
  /** The head's swatch strip, and its stop ticks (x in the strip; grown 0…1 as its stop is). */
  readonly mini: HTMLElement
  ticks(): readonly { readonly el: HTMLElement; readonly x: number; readonly grow?: number }[]
  /** Steps the row's morph to this frame (samples, stops and ticks); whether it still moves. */
  advance(now: number): boolean
  /** Evenly spaced samples as gamma sRGB triples, flat (see `gradientSamples`). */
  samples(): readonly number[]
  /** The editor's strip and how far in from each end its ramp starts (the handles' radius). */
  readonly strip: HTMLElement
  inset(): number
  handles(): readonly GpuRampHandle[]
  /** The selected stop's colour strips. */
  readonly strips: readonly GpuStrip[]
  color(): { l: number; c: number; h: number }
  readonly chips: readonly HTMLButtonElement[]
  snap(): boolean
}

export interface GpuCurveRow extends GpuRowBase<"curve"> {
  readonly x: GpuExpander
  readonly read: HTMLElement
  readonly mini: SVGElement
  miniCurve(): readonly number[]
  readonly graph: HTMLElement
  /** Grid lines as x0, y0, x1, y1 quadruples in the graph. */
  grid(): readonly number[]
  /** The line and mini curve as the row's morph shows them now (stepped to `now`, ms). */
  curve(): readonly number[]
  /** Steps the row's morph to this frame; whether it still moves. */
  advance(now: number): boolean
  /** The line's motion blur (px), 0 at rest. */
  blur(): number
  handles(): readonly GpuRampHandle[]
  /** The hover crosshair: its x, the curve's y there, and the readout's element. */
  hover(): { readonly x: number; readonly y: number; readonly read: HTMLElement } | null
  readonly chips: readonly HTMLButtonElement[]
  snap(): boolean
}

/** A key cap (a keybind's, an action's shortcut): its text, and whether it's listening for keys. */
export interface GpuKeyCap {
  readonly chip: HTMLElement
  readonly text: HTMLElement
  capturing(): boolean
}

/** A button row (an action). */
export interface GpuActionRow extends GpuRowBase<"action"> {
  readonly button: HTMLButtonElement
  /** Its shortcut's key cap, at the row's end: a rebindable one listens while `capturing`. */
  readonly keys?: GpuKeyCap
}

/** A vector's number cell: its axis letter and readout (DOM-placed text). */
export interface GpuCell {
  readonly el: HTMLElement
  readonly axis: HTMLElement
  readonly read: HTMLElement
  /** The inline editor is open over it (the DOM draws that). */
  editing(): boolean
  /** Being scrubbed. */
  active(): boolean
}

export interface GpuVecRow extends GpuRowBase<"vec"> {
  readonly labelEl: HTMLElement
  readonly cells: readonly GpuCell[]
  readonly link?: HTMLButtonElement
  linked(): boolean
}

export interface GpuRangeRow extends GpuRowBase<"range"> {
  readonly labelEl: HTMLElement
  readonly track: HTMLElement
  readonly read: HTMLElement
  readonly thumbs: readonly [HTMLElement, HTMLElement]
  /** Where the low and high thumbs sit along the track [0..1]. */
  ratios(): readonly [number, number]
  /** In hand: a pointer drag or a pan (both ends move without easing). */
  dragging(): boolean
  editing(): boolean
}

export interface GpuAngleRow extends GpuRowBase<"angle"> {
  readonly labelEl: HTMLElement
  readonly control: HTMLElement
  readonly read: HTMLElement
  readonly dial: HTMLElement
  /** The hand's angle in degrees, unwrapped so it turns the short way (0 is up, clockwise). */
  turn(): number
  dragging(): boolean
  editing(): boolean
}

export interface GpuSeedRow extends GpuRowBase<"seed"> {
  readonly labelEl: HTMLElement
  readonly control: HTMLElement
  readonly read: HTMLElement
  /** The readout's reel, a place per digit, ones first. */
  readonly places: readonly DigitPlace[]
  mixed(): boolean
  readonly die: { readonly button: HTMLButtonElement; readonly die: HeaderDie }
  editing(): boolean
}

export interface GpuKeybindRow extends GpuRowBase<"keybind"> {
  readonly labelEl: HTMLElement
  readonly chip: HTMLButtonElement
  readonly text: HTMLElement
  capturing(): boolean
}

/** A text row: the canvas draws its label; the field itself is the DOM's, above the canvas. */
export interface GpuTextRow extends GpuRowBase<"text"> {
  readonly labelEl: HTMLElement
}

export interface GpuToolbarRow extends GpuRowBase<"toolbar"> {
  readonly items: readonly {
    readonly button: HTMLButtonElement
    readonly icon?: string
    readonly iconEl?: Element
    readonly label: HTMLElement
    readonly chip?: HTMLElement
  }[]
}

/** A readout (watch, sparkline, graph, meter, table, log): the view hands over what it draws. */
export interface GpuReadoutRow extends GpuRowBase<"readout"> {
  readonly labelEl: HTMLElement
  readonly view: ReadoutView
}

/** A sub-heading inside a group's card (a field's `subsection`). */
export interface GpuSubheadRow extends GpuRowBase<"subhead"> {
  readonly labelEl: HTMLElement
  readonly caret: SVGElement
}

export type GpuRowBinding =
  | GpuReadoutRow
  | GpuVecRow
  | GpuRangeRow
  | GpuAngleRow
  | GpuSeedRow
  | GpuKeybindRow
  | GpuTextRow
  | GpuToolbarRow
  | GpuSubheadRow
  | GpuActionRow
  | GpuKnobRow
  | GpuChoiceRow
  | GpuToggleRow
  | GpuSpringRow
  | GpuColorRow
  | GpuPointRow
  | GpuEasingRow
  | GpuGradientRow
  | GpuCurveRow

export interface GpuGroupBinding {
  readonly element: HTMLElement
  readonly labelEl: HTMLElement
  readonly buttons: readonly HTMLButtonElement[]
  readonly reset: HTMLButtonElement
  /** The group's Random die. */
  readonly die?: { readonly button: HTMLButtonElement; readonly die: HeaderDie }
  /** On a page: the header reads as a card title rather than a small-caps label. */
  readonly title?: boolean
  /** A foldable group's caret (`folded`): it turns as the header's aria-expanded changes. */
  readonly fold?: SVGElement
  /** On a page: a preset's name, shown in place of the title while its chip is hovered. */
  readonly peek?: HTMLElement
  /** On a page: the header's controls (presets, reset, die), hidden while the card is folded. */
  readonly controls?: HTMLElement
  /** What a folded card's header says (on a page, in place of its controls). */
  readonly summary?: HTMLElement
  /** The muted line under the card's title. */
  readonly desc?: HTMLElement
  /** On a page: the group's presets, as named or numbered segments, or a compact menu. */
  readonly presets?: {
    readonly seg: HTMLElement
    readonly buttons: readonly HTMLButtonElement[]
    readonly pill: Edges
    readonly menu?: HTMLButtonElement
    readonly menuValue?: HTMLElement
    readonly isMenu?: () => boolean
  }
}

export interface GpuPanelBinding {
  readonly id: string
  readonly root: HTMLElement
  readonly body: HTMLElement
  /** The pinned groups' cards, above the tab strip (empty while none are pinned). */
  readonly pinned?: HTMLElement
  readonly inline: boolean
  readonly header: HTMLElement
  readonly titleEl: HTMLElement
  readonly headerButtons: readonly { button: HTMLButtonElement; icon: IconName }[]
  /** The Random button's die: drawn as its face's glyph at rest, ray-traced while it rolls. */
  readonly headerDie?: { readonly button: HTMLButtonElement; readonly die: HeaderDie }
  /** Each locked-capable row's lock icon, by its label element; `data-on` says it's locked. */
  readonly locks?: ReadonlyMap<HTMLElement, HTMLElement>
  readonly presetStrip: PresetStrip
  /** Groups' own preset strips, each at the top of its card (see `scopedPresets`). */
  readonly groupStrips?: () => Iterable<PresetStrip>
  /** The tab strip under the header (hidden while the panel has no tabs). */
  readonly tabs?: TabStrip
  readonly groups: readonly GpuGroupBinding[]
  readonly cards: readonly HTMLElement[]
  readonly rows: readonly GpuRowBinding[]
  readonly actionButtons: readonly HTMLButtonElement[]
  isPopoverOpen(): boolean
  /** The focus lens (lens.ts): its shapes each frame, drawn as the DOM's `.knobs-lens`. */
  readonly lens?: {
    frame(now: number): readonly LensShape[]
    moving(now: number): boolean
  }
  /** The scope line beside the title (crumbs.ts): its spans are drawn where they sit. */
  readonly crumbs?: HTMLElement
  /** While the panel grows out of (or into) its chip: the shape at a frame time. */
  readonly morph?: (now: number) => MorphFrame | undefined
  /** True while rows, cards or group heads arrive or leave (a descriptor swap). */
  presence?(): boolean
  /** True while a different item lands: everything snaps instead of springing. */
  landing?(): boolean
  /** A full page (see `mountPage`): no panel card; a sticky header the body scrolls under. */
  readonly page?: {
    /** Group cards the overlay draws (custom cards stay in the DOM). */
    readonly tiles: readonly HTMLElement[]
    readonly sections: () => readonly {
      readonly element: HTMLElement
      readonly head: HTMLElement | null
      /** Its name, the summary a folded one shows, its description and its caret (one that folds). */
      readonly name?: HTMLElement
      readonly summary?: HTMLElement
      readonly desc?: HTMLElement
      readonly caret?: SVGElement
    }[]
    /** The jump strip in the header (`nav`), drawn like the tab strip without its hairline. */
    readonly nav?: TabStrip
    /** Changes whenever cards move, so cached rects are dropped. */
    readonly layoutKey: () => number
    /** While cards glide or ease their heights: rects are read fresh and the loop stays awake. */
    readonly moving?: () => boolean
    /** Steps the page's motion at the start of the frame, before its rects are read. */
    readonly frame?: (now: number) => void
    /** A card's or heading's highlight: how far it's dimmed, and its dot (see `Page.highlight`). */
    readonly emphasis?: (
      node: HTMLElement,
    ) => { readonly dim: number; readonly mark: number; readonly dot?: HTMLElement } | undefined
  }
}

export interface GpuOverlayHandle {
  register(panel: GpuPanelBinding): () => void
  wake(): void
  readonly lastTexts: readonly string[]
}

export interface KnobsGpuDiagnostics {
  readonly supported: boolean
  readonly active: boolean
  readonly backend: "webgpu" | "dom"
  readonly panelCount: number
  readonly frameCount: number
  readonly skippedFrames: number
  readonly sleeping: boolean
  readonly lastInstanceCount: number
  /** The text the last drawn frame drew (labels, values, titles), for parity checks. */
  readonly lastTexts: readonly string[]
  forceDeviceLoss(): void
  wake(): void
}

declare global {
  interface Window {
    __knobsGpu?: KnobsGpuDiagnostics
  }
}
