import { giveOf } from "../give.js"
import { clamp, entranceOffset, numeral } from "../motion.js"
import { type RollingReadout, rollingReadoutOf } from "../reel.js"
import type { DigitPlace } from "../slider.js"
import { type Rgba, withAlpha } from "./color.js"
import { GpuSurface } from "./surface.js"
import { type Clip, intersectClip, SNAP_OMEGA, type TextOpts, textKey } from "./types.js"

export interface PlaceReelOpts {
  /** Formatted string for mixed digit/punctuation advances; omit for pure integer reels (ones first). */
  text?: string
  clip?: Clip
  /** Horizontal clip bounds `[left, right]`; defaults to `[right - 400, right + 1]`. */
  bounds?: readonly [number, number]
  font?: { px: number; weight: number; family: string }
  scale?: number
  origin?: readonly [number, number]
  clock: number
}

/**
 * Glyph measurement, truncation, wrapping, crossfading readouts, and the unified rolling digit reel.
 */
export abstract class GpuText extends GpuSurface {
  /** While set, drawn text isn't recorded in `lastTexts` (its whole string already was). */
  quietText = false
  /**
   * While set, text fades around these x's (a range's thumbs), by these strengths: clear for a
   * half-width either side (2.5px unless given), then back over a ramp (4px unless given).
   */
  textGaps:
    | readonly [number, number, number, number]
    | readonly [number, number, number, number, number, number]
    | undefined

  /** Each name-like readout's text and the one before it, for their crossfade (see `fadeText`). */
  private readonly fades = new WeakMap<object, { now: string; was: string }>()
  /** Last on-screen position of each readout character, measured from the right edge. */
  private readonly placeOffsets = new WeakMap<object, number>()
  private readonly clipCache = new WeakMap<
    HTMLElement,
    { key: number; text: string; width: number; clipped: boolean }
  >()
  private readonly lineCache = new WeakMap<
    HTMLElement,
    { text: string; width: number; lines: { text: string; y: number }[] }
  >()
  private cachedCellFont = ""
  private cachedCellPx = 0
  private cachedCellWidth = 0

  drawText(text: string, x: number, centerY: number, color: Rgba, opts: TextOpts = {}): number {
    if (!text) return 0
    if (color[3] * this.curAlpha > 0.01 && !this.quietText) this.frameTexts.push(text)
    const t = this.curTokens
    const px = opts.px ?? t.fontSize
    const weight = opts.weight ?? t.labelWeight
    const family = opts.family ?? (opts.mono ? t.monoFamily : t.fontFamily)
    const entry = this.atlas.get(text, px, weight, family, this.curScale, opts.track ?? 0)
    const align = opts.align ?? "left"
    const drawX =
      align === "center"
        ? x - entry.w * 0.5
        : align === "right"
          ? x - entry.w + entry.pad
          : x - entry.pad
    // Whole device pixels, so the atlas blits 1:1 instead of being resampled (which reads bolder).
    const s = this.curScale
    const snap = (v: number) => (opts.exact ? v : Math.round(v * s) / s)
    let box = [snap(drawX), snap(centerY - entry.h * 0.5), entry.w, entry.h]
    const k = opts.scale ?? 1
    if (k !== 1 && opts.origin) {
      const [ox, oy] = opts.origin
      box = [ox + (box[0]! - ox) * k, oy + (box[1]! - oy) * k, entry.w * k, entry.h * k]
    }
    this.pushPrim({
      x: box[0]!,
      y: box[1]!,
      w: box[2]!,
      h: box[3]!,
      clip: opts.clip ?? this.curClip,
      uv: entry.uv,
      color,
      kind: 5,
      blurY: opts.blurY ?? 0,
      p0: opts.feather ?? 0,
      ...(this.textGaps
        ? {
            p1: this.textGaps[2],
            p2: this.textGaps[3],
            aux: [
              this.textGaps[0],
              this.textGaps[1],
              this.textGaps[4] ?? 2.5,
              this.textGaps[5] ?? 4,
            ] as const,
          }
        : {}),
    })
    return entry.textW
  }

  /** Text that fits `maxW`, ellipsized like `text-overflow: ellipsis`. */
  fit(
    text: string,
    maxW: number,
    px: number,
    weight: number,
    family = this.curTokens.fontFamily,
    track = 0,
    force = false,
  ): string {
    const m = (t: string) => this.atlas.measure(t, px, weight, family) + t.length * track * px
    if (!force && m(text) <= maxW + 0.5) return text
    // Like the DOM's text-overflow: the longest prefix that fits with "…", a trailing space kept.
    let n = text.length
    while (n > 0 && m(`${text.slice(0, n)}…`) > maxW) n--
    return n > 0 ? `${text.slice(0, n)}…` : ""
  }

  /** Whether the DOM lays `el`'s text out wider than its box (so text-overflow shows "…"). */
  domClipped(el: HTMLElement, text: string, width: number): boolean {
    const key = this.curLayoutKey
    const hit = this.clipCache.get(el)
    // The box can change on its own (a choice row sharing out its room), so its width keys it too.
    if (hit && hit.key === key && hit.text === text && hit.width === width) return hit.clipped
    const clipped = width > 0 && el.scrollWidth > el.clientWidth
    this.clipCache.set(el, { key, text, width, clipped })
    return clipped
  }

  /**
   * The lines the DOM wraps `el`'s text into, each with its middle's offset from `el`'s top, read
   * back word by word (kept until the text or the width changes).
   */
  linesOf(el: HTMLElement, width: number): { text: string; y: number }[] {
    const text = el.textContent ?? ""
    const hit = this.lineCache.get(el)
    if (hit && hit.text === text && hit.width === width) return hit.lines
    const lines: { text: string; y: number }[] = []
    const node = el.firstChild
    if (node?.nodeType === Node.TEXT_NODE) {
      const top = el.getBoundingClientRect().top
      const range = el.ownerDocument.createRange()
      let line: { from: number; to: number; top: number; bottom: number } | undefined
      const flush = () => {
        if (line)
          lines.push({
            text: text.slice(line.from, line.to),
            y: (line.top + line.bottom) / 2 - top,
          })
      }
      for (const word of text.matchAll(/\S+/g)) {
        const from = word.index
        const to = from + word[0].length
        range.setStart(node, from)
        range.setEnd(node, to)
        const r = range.getBoundingClientRect()
        if (line && Math.abs(r.top - line.top) < 1) {
          line.to = to
          line.bottom = Math.max(line.bottom, r.bottom)
        } else {
          flush()
          line = { from, to, top: r.top, bottom: r.bottom }
        }
      }
      flush()
    }
    this.lineCache.set(el, { text, width, lines })
    return lines
  }

  /** Text that crossfades from what it said before when its element says `data-fade`, as the DOM's. */
  fadeText(
    el: HTMLElement,
    text: string,
    x: number,
    centerY: number,
    color: Rgba,
    opts: TextOpts,
  ): number {
    let texts = this.fades.get(el)
    if (!texts) this.fades.set(el, (texts = { now: text, was: "" }))
    if (texts.now !== text) {
      texts.was = el.hasAttribute("data-fade") ? texts.now : ""
      texts.now = text
      this.ease(el, "fade", texts.was ? 0 : 1, SNAP_OMEGA)
    }
    const k = this.ease(el, "fade", 1, this.curReduced ? SNAP_OMEGA : 30)
    if (texts.was && k < 0.995) this.drawText(texts.was, x, centerY, withAlpha(color, 1 - k), opts)
    return this.drawText(text, x, centerY, withAlpha(color, k), opts)
  }

  getDigitCellWidth(valPx: number, fontFamily: string, weight: number): number {
    const font = `${weight} ${fontFamily}`
    if (this.cachedCellPx === valPx && this.cachedCellFont === font && this.cachedCellWidth > 0) {
      return this.cachedCellWidth
    }
    let cell = 0
    // Measured at the readout's own weight: a heavier face has wider figures.
    for (let d = 0; d <= 9; d++) {
      cell = Math.max(cell, this.atlas.measure(String(d), valPx, weight, fontFamily))
    }
    this.cachedCellPx = valPx
    this.cachedCellFont = font
    this.cachedCellWidth = cell
    return cell
  }

  /** Text with tabular figures, as the DOM's `tnum` lays it out: each digit in the widest one's cell. */
  tabularWidth(text: string, px: number, weight: number, family: string): number {
    const cell = this.getDigitCellWidth(px, family, weight)
    let w = 0
    for (const ch of text)
      w += ch >= "0" && ch <= "9" ? cell : this.atlas.measure(ch, px, weight, family)
    return w
  }

  /**
   * Unified rolling digit reel (used by sliders, seed readouts, and rolling compound readouts):
   * each digit is a wheel seen through a feathered 2.1em slot, blurring with speed; punctuation
   * keeps its own advance, and a place on its way out keeps its last spot. True while any place moves.
   */
  drawPlaces(
    places: readonly DigitPlace[],
    right: number,
    centerY: number,
    ink: Rgba,
    opts: PlaceReelOpts,
  ): boolean {
    const t = this.curTokens
    const font = opts.font ?? { px: t.valueSize, weight: t.fontWeight, family: t.valueFamily }
    const { clock, text } = opts
    const faceH = font.px * 2.1
    const [slotLeft, slotRight] = opts.bounds ?? [right - 400, right + 1]
    const slot = intersectClip(opts.clip ?? this.curClip, [
      slotLeft,
      centerY - faceH / 2,
      slotRight,
      centerY + faceH / 2,
    ])
    const glyphOpts: TextOpts = {
      ...font,
      clip: slot,
      feather: font.px * 0.5,
      align: "center",
      ...(opts.scale !== undefined ? { scale: opts.scale } : {}),
      ...(opts.origin !== undefined ? { origin: opts.origin } : {}),
    }
    const maxBlur = faceH * 0.45 * (this.curReduced ? 0 : t.blurStrength)
    const cell = this.getDigitCellWidth(font.px, font.family, font.weight)
    const advance = (ch: string) =>
      ch >= "0" && ch <= "9" ? cell : this.atlas.measure(ch, font.px, font.weight, font.family)

    let moving = false
    places.forEach((place, j) => {
      const presence = clamp(place.presence.sample(clock).position, 0, 1)
      if (
        !place.presence.resting(clock) ||
        !place.wheel.resting(clock) ||
        clock - place.enterAt < place.enterMs
      )
        moving = true
      if (presence <= 0.005) return
      let cx: number
      if (text !== undefined) {
        let offset = this.placeOffsets.get(place)
        if (j < text.length) {
          let after = 0
          for (let k = text.length - 1; k > text.length - 1 - j; k--) after += advance(text[k]!)
          offset = after + advance(text[text.length - 1 - j]!) / 2
          this.placeOffsets.set(place, offset)
        }
        cx = right - (offset ?? 0)
      } else {
        cx = right - (j + 0.5) * cell
      }
      const rise = entranceOffset(clock - place.enterAt, place.enterMs) * faceH
      const col = withAlpha(ink, presence)
      if (!(place.ch >= "0" && place.ch <= "9")) {
        this.drawText(place.ch, cx, centerY + rise, col, glyphOpts)
        return
      }
      const { position, velocity } = place.wheel.sample(clock)
      const blurY = clamp((Math.abs(velocity) - 4) / 20, 0, 1) * maxBlur
      const [low, high] = place.wheel.span(clock)
      for (let k = Math.floor(low); k <= Math.ceil(high); k++) {
        const y = centerY + rise + (k - position) * faceH
        if (Math.abs(y - centerY) >= faceH) continue
        this.drawText(numeral(k), cx, y, col, {
          ...glyphOpts,
          blurY,
          exact: position !== k || rise !== 0,
        })
      }
    })
    return moving
  }

  /**
   * A rolling readout (reel.ts), right-aligned where its element ends: each number a wheel per
   * place, as the slider's readout draws its digits, and the text between them still.
   */
  drawRolling(
    rolling: RollingReadout,
    centerY: number,
    color: Rgba,
    clip: Clip | undefined,
    font: { px: number; weight: number; family: string },
  ): number {
    const clock = performance.now()
    const r = this.rectOf(rolling.host, textKey(rolling.text))
    let right = r.right + giveOf(rolling.host)
    const segments = rolling.segments
    for (let i = segments.length - 1; i >= 0; i--) {
      const s = segments[i]!
      if (s.places) {
        if (this.drawPlaces(s.places, right, centerY, color, { text: s.text, clip, font, clock }))
          this.easeMoving = true
        right -= this.tabularWidth(s.text, font.px, font.weight, font.family)
      } else if (s.text) {
        right -= this.drawText(s.text, right, centerY, color, { ...font, align: "right", clip })
      }
    }
    return 0
  }

  /** Right- (or left-) aligned readout text with rolling-number support and optional fitting/give. */
  readout(
    el: HTMLElement,
    centerY: number,
    color: Rgba,
    clip?: Clip,
    opts: { valueFace?: boolean; fit?: boolean; align?: "left" | "right" } = {},
  ): number {
    const t = this.curTokens
    const family = opts.valueFace ? t.valueFamily : t.fontFamily
    const align = opts.align ?? "right"
    const font = { px: t.valueSize, weight: t.fontWeight, family }
    const rolling = rollingReadoutOf(el)
    if (rolling) return this.drawRolling(rolling, centerY, color, clip, font)
    const text = el.dataset.text ?? el.textContent ?? ""
    const r = this.rectOf(el, textKey(text))
    const shown = opts.fit ? this.fit(text, r.width + 1, font.px, font.weight, family) : text
    const x = (align === "right" ? r.right : r.left) + (opts.fit ? giveOf(el) : 0)
    return this.fadeText(el, shown, x, centerY, color, { ...font, align, clip })
  }

  /** A readout in the value face (--k-value-font, --k-value-size), fitted and nudged with give. */
  valueText(
    el: HTMLElement,
    centerY: number,
    color: Rgba,
    clip?: Clip,
    align: "left" | "right" = "right",
  ): number {
    return this.readout(el, centerY, color, clip, { valueFace: true, fit: true, align })
  }
}
