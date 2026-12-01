import { MOTION } from "../../core/motion.js"
import { DIE_LOOK, dieBox, type HeaderDie } from "../die.js"
import { flashOf } from "../flash.js"
import { HEAD_DOT } from "../head-dot.js"
import { CHECK_POINTS, type IconName, iconPath } from "../icons.js"
import type { LensShape } from "../lens.js"
import { clamp, type Edges, LEAD, trailScale } from "../motion.js"
import { DRIFTED_PILL, type PresetStrip } from "../presets.js"
import { spinOf } from "../spin.js"
import { livePill } from "../swipe.js"
import type { TabStrip } from "../tabs.js"
import { cssMix, type PanelThemeTokens, type Rgba, withAlpha } from "./color.js"
import { GpuText } from "./text.js"
import {
  type Clip,
  clipTo,
  type Corners,
  type GpuExpander,
  type GpuKeyCap,
  type GpuPanelBinding,
  intersectClip,
  shownSibling,
  SNAP_OMEGA,
  textKey,
} from "./types.js"

export interface ArmedLook {
  v: number
  edge: number
  glow: number
  glowA: number
  titleRest: number
}

/**
 * Panel frame, headers, buttons, icons, dies, segmented/preset/tab strips, row chrome,
 * disclosures, key caps, focus lens, scope crumbs, and hint badges.
 */
export abstract class GpuChrome extends GpuText {
  /** Each panel's armed look (--k-armed-*, --k-title-rest), read again when styles change. */
  private readonly armedLooks = new WeakMap<HTMLElement, ArmedLook>()
  /** Panels whose DOM overlays `cutUnderHead` has cut, to restore once nothing is under. */
  private readonly headCuts = new WeakSet<HTMLElement>()
  /** When each listening key cap started, so its breathing starts from full strength. */
  private readonly capSince = new WeakMap<object, number>()
  /** Each key cap's text and the one before it, for their crossfade. */
  private readonly capTexts = new WeakMap<object, { now: string; was: string }>()

  /** The armed look's tokens for a panel (see the styles' --k-armed-*). */
  armedLook(root: HTMLElement): ArmedLook {
    const hit = this.armedLooks.get(root)
    if (hit && hit.v === this.styleVersion) return hit
    const cs = getComputedStyle(root)
    const num = (name: string, fallback: number) => {
      const v = parseFloat(cs.getPropertyValue(name))
      return Number.isFinite(v) ? v : fallback
    }
    const look: ArmedLook = {
      v: this.styleVersion,
      edge: num("--k-armed-edge", 0.4),
      glow: num("--k-armed-glow", 16),
      glowA: num("--k-armed-glow-a", 0.14),
      titleRest: num("--k-title-rest", 0.6),
    }
    this.armedLooks.set(root, look)
    return look
  }

  /**
   * The DOM pieces the GPU leaves above its canvas (a row's accessory, the number being typed,
   * the search field) are cut at a pinned header's foot (`foot`, viewport y), as the rows are.
   */
  cutUnderHead(root: HTMLElement, foot: number | undefined) {
    if (foot === undefined && !this.headCuts.has(root)) return
    if (foot === undefined) this.headCuts.delete(root)
    else this.headCuts.add(root)
    for (const el of root.querySelectorAll<HTMLElement>(
      ".knobs-row>.knobs-accessory,.knobs-number,.knobs-search",
    )) {
      let css = ""
      if (foot !== undefined) {
        const r = el.getBoundingClientRect()
        const cut = Math.min(r.height, foot - r.top)
        if (cut > 0) css = `inset(${cut.toFixed(1)}px 0 0 0)`
      }
      if (el.style.clipPath !== css) el.style.clipPath = css
    }
  }

  /**
   * A header or group button that blooms in and out of its slot (`data-shown`): its opacity, scale
   * and blur (σ, px) from the DOM's transition while one runs, else simply there or not.
   */
  bloomOf(button: HTMLElement) {
    const shown = button.dataset.shown !== "false"
    if (!button.getAnimations().length)
      return { alpha: shown ? 1 : 0, scale: 1, blur: 0, moving: false }
    const cs = getComputedStyle(button)
    const blur = /blur\(([\d.]+)px\)/.exec(cs.filter)
    return {
      alpha: Number(cs.opacity) || 0,
      scale: parseFloat(cs.scale) || 1,
      blur: blur ? Number(blur[1]) : 0,
      moving: true,
    }
  }

  drawIcon(
    icon: IconName | (string & {}),
    px: number,
    box: DOMRect,
    color: Rgba,
    clip?: Clip,
    scale = 1,
    turn = 0,
    blur = 0,
  ) {
    const entry = this.atlas.icon(iconPath(icon), px, this.curScale)
    // Turning (radians, clockwise), the quad is √2 the glyph so its corners stay inside it.
    const k = scale * (turn ? Math.SQRT2 : 1)
    const s = k === 1 ? this.curScale : 0
    const snap = (v: number) => (s ? Math.round(v * s) / s : v)
    this.pushPrim({
      x: snap(box.left + (box.width - entry.w * k) * 0.5),
      y: snap(box.top + (box.height - entry.h * k) * 0.5),
      w: entry.w * k,
      h: entry.h * k,
      clip,
      uv: entry.uv,
      color,
      kind: 5,
      turn,
      glowOrBlur: blur,
    })
  }

  /**
   * Copy, and the check it turns into once copied, from the DOM's transitions while they run
   * (--k-copy, --k-check, --k-check-a on the button). Returns whether they're running.
   */
  drawCopy(button: HTMLElement, box: DOMRect, color: Rgba, clip: Clip): boolean {
    const px = this.curTokens.iconSize
    const copied = "copied" in button.dataset
    const moving = button.getAnimations().length > 0
    let glyph = copied ? 0 : 1
    let checkAlpha = copied ? 1 : 0
    let drawn = copied ? 1 : 0
    if (moving) {
      const cs = getComputedStyle(button)
      const num = (name: string, at: number) => {
        const n = parseFloat(cs.getPropertyValue(name))
        return Number.isFinite(n) ? n : at
      }
      glyph = num("--k-copy", glyph)
      checkAlpha = num("--k-check-a", checkAlpha)
      drawn = num("--k-check", drawn)
    }
    if (glyph > 0.005)
      this.drawIcon("copy", px, box, withAlpha(color, Math.min(1, glyph)), clip, 0.5 + 0.5 * glyph)
    if (checkAlpha > 0.005 && drawn > 0.005) {
      // The stroke's first `drawn` of its length, in the icon's box (256 units across).
      const k = px / 256
      const ox = box.left + (box.width - px) * 0.5
      const oy = box.top + (box.height - px) * 0.5
      const p = CHECK_POINTS
      const seg = (i: number) => Math.hypot(p[i + 2]! - p[i]!, p[i + 3]! - p[i + 1]!)
      let left = Math.min(1, drawn) * (seg(0) + seg(2))
      const pts: number[] = [p[0], p[1]]
      for (const i of [0, 2]) {
        const t = Math.min(1, left / seg(i))
        pts.push(p[i]! + (p[i + 2]! - p[i]!) * t, p[i + 1]! + (p[i + 3]! - p[i + 1]!) * t)
        left -= seg(i)
        if (left <= 0) break
      }
      this.pushLine(
        pts.map((v, i) => (i % 2 ? oy : ox) + v * k),
        withAlpha(color, checkAlpha),
        16 * k,
        clip,
      )
    }
    return moving
  }

  /** The die is always traced, at rest too, exactly as the DOM canvas does: nothing swaps. */
  drawDie(die: HeaderDie, box: DOMRect, color: Rgba, clip?: Clip) {
    const b = dieBox(die.size)
    const { rx, ry, energy } = die.view
    const d2r = Math.PI / 180
    this.pushPrim({
      x: box.left + (box.width - b) * 0.5,
      y: box.top + (box.height - b) * 0.5,
      w: b,
      h: b,
      clip,
      color,
      kind: 11,
      strokeWidth: DIE_LOOK.shade,
      p0: rx * d2r,
      p1: ry * d2r,
      p2: energy,
      p3: die.size,
      aux: [DIE_LOOK.perspective, DIE_LOOK.lift, Math.cos(DIE_LOOK.bevel * d2r), DIE_LOOK.fill],
    })
  }

  /**
   * A button's press flash (flash.ts) over its wash: the wash brightened toward the text colour,
   * easing out. Returns `ink` brightened toward the text colour while the flash lasts.
   */
  drawFlash(
    button: Element,
    r: DOMRect,
    alpha: number,
    ink: Rgba,
    clock: number,
    clip?: Clip,
  ): Rgba {
    const k = flashOf(button, clock)
    if (k <= 0) return ink
    this.easeMoving = true
    const t = this.curTokens
    this.pushPrim({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      clip,
      color: withAlpha(cssMix(t.text, t.surfaceHi, 0.1), alpha * k),
      color2: t.accent,
      radius: Math.min(r.height * 0.5, t.round),
      kind: 1,
    })
    return cssMix(t.text, ink, k)
  }

  /** A circular icon button's hover/focus wash. */
  drawRoundWash(r: DOMRect, alpha: number, wash: number, clip?: Clip) {
    if (wash <= 0.005) return
    const t = this.curTokens
    this.pushPrim({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      clip,
      color: withAlpha(t.surfaceHi, alpha * wash),
      color2: t.accent,
      radius: Math.min(r.height * 0.5, t.round),
      glowOrBlur: t.glowStrength * 8,
      kind: 1,
    })
  }

  /**
   * A button's box in the button tokens (--k-button-*): its fill and outline at rest, washing to
   * their hover twins, at --k-button-radius.
   */
  drawButtonBox(
    el: Element,
    r: DOMRect,
    on: boolean,
    alpha: number,
    clip?: Clip,
    restFill: Rgba = [0, 0, 0, 0],
    radius = this.curTokens.radiusMd,
  ) {
    const t = this.curTokens
    const wash = this.wash(el, on)
    const bg = cssMix(t.buttonHoverBg ?? t.surfaceHi, t.buttonBg ?? restFill, wash)
    const line = t.buttonLine
      ? cssMix(t.buttonHoverLine ?? t.buttonLine, t.buttonLine, wash)
      : t.buttonHoverLine
        ? withAlpha(t.buttonHoverLine, t.buttonHoverLine[3] * wash)
        : undefined
    this.shape({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      radius: Math.min(r.height / 2, t.buttonRadius ?? radius),
      fill: withAlpha(bg, alpha),
      ...(line ? { ring: -1, ringColor: withAlpha(line, alpha) } : {}),
      ...(clip ? { clip } : {}),
    })
  }

  drawButton(
    btn: HTMLButtonElement,
    hinting: boolean,
    radius: number,
    px: number,
    alwaysBg: boolean,
  ) {
    const t = this.curTokens
    const br = this.rectOf(btn)
    if (br.width <= 0 || br.height <= 0 || br.bottom < this.curClip[1] || br.top > this.curClip[3])
      return
    const hovered = !btn.disabled && this.isHovered(btn)
    const focused = this.isFocused(btn)
    const expanded = btn.getAttribute("aria-expanded") === "true"
    const alpha =
      this.ease(btn, "dim", btn.disabled ? t.disabledOpacity : 1, 30) * this.missed(btn, hinting)
    const on = hovered || focused || expanded
    const wash = this.wash(btn, on)
    if (alwaysBg && t.boxed) this.drawButtonBox(btn, br, on, alpha, undefined, t.surface, radius)
    else if (alwaysBg || wash > 0.005)
      this.pushPrim({
        x: br.left,
        y: br.top,
        w: br.width,
        h: br.height,
        color: alwaysBg
          ? withAlpha(cssMix(t.surfaceHi, t.surface, wash), alpha)
          : withAlpha(t.surfaceHi, alpha * wash),
        color2: t.accent,
        radius,
        glowOrBlur: t.glowStrength * 7,
        kind: 1,
      })
    this.drawText(
      btn.textContent ?? "",
      br.left + br.width * 0.5,
      br.top + br.height * 0.5,
      withAlpha(this.hot(btn, on, alwaysBg ? (t.buttonColor ?? t.label) : t.label), alpha),
      { px: alwaysBg ? (t.buttonFontSize ?? px) : px, align: "center" },
    )
  }

  /**
   * A group or sub-heading header's modified dot, at the end of its label's box (the room it keeps
   * there, see `HEAD_DOT`), as the label's ::after.
   */
  drawHeadDot(labelEl: HTMLElement, modified: boolean, centerY: number, alpha: number) {
    const dot = this.ease(labelEl, "dot", modified ? 1 : 0)
    if (dot <= 0.01) return
    const size = 4 * (0.4 + 0.6 * dot)
    const lr = this.rectOf(labelEl)
    this.pushPrim({
      x: lr.right - 2 - size / 2,
      y: centerY - size / 2,
      w: size,
      h: size,
      color: withAlpha(this.curTokens.modified, alpha * dot),
      glowOrBlur: 0.5,
      kind: 7,
    })
  }

  /**
   * A locked row's lock, just left of its readout (or control): it fades and scales in on the
   * reset icon's spring, like .knobs-lock, at the right edge of the room the DOM leaves for it.
   */
  drawLock(lock: HTMLElement, rowCenterY: number, rowAlpha: number) {
    const on = lock.dataset.on === "true" ? 1 : 0
    // A lock added just now enters from nothing; one there from the start is simply shown.
    if ("enter" in lock.dataset && !this.eased.has(lock)) this.ease(lock, "shown", 0)
    const shown = this.ease(lock, "shown", on, 20, 0.6)
    if (shown <= 0.005) return
    const r = this.rectOf(lock, on)
    // In a readout the icon keeps 6px from the digits (see .knobs-value>.knobs-lock>svg).
    const right = r.right - (lock.parentElement?.classList.contains("knobs-value") ? 6 : 0)
    const box = { left: right - 10, top: rowCenterY - 5, width: 10, height: 10 }
    this.drawIcon(
      "lock",
      10,
      box as DOMRect,
      withAlpha(this.curTokens.dim, rowAlpha * clamp(shown, 0, 1)),
      undefined,
      0.5 + 0.5 * shown,
    )
  }

  drawRowLabel(
    labelEl: HTMLElement,
    text: string,
    modified: boolean,
    rowCenterY: number,
    rowAlpha: number,
    lRect = this.rectOf(labelEl),
  ) {
    const t = this.curTokens
    // A row accessory lying over the label's end (choice.ts, data-acc-over): the end fades from
    // under it while the row is hovered or focused, a wipe in from the right like the DOM's mask.
    const outer = this.textGaps
    const row = labelEl.parentElement
    const over = row?.hasAttribute("data-acc-over")
      ? parseFloat(row.style.getPropertyValue("--k-acc-over")) || 0
      : 0
    if (row && (over > 0 || this.eased.get(labelEl)?.has("acc"))) {
      const on =
        over > 0 && (this.isHovered(row) || (!!this.curActiveEl && row.contains(this.curActiveEl)))
      const k = this.ease(labelEl, "acc", on ? 1 : 0, this.hoverOmega(on))
      if (over > 0 && k > 0.002) {
        const start = lRect.right + 6 - (over + 6) * k
        const half = over + 6
        this.textGaps = [start + half, -1e4, 1, 0, half, 6]
      }
    }
    // Ellipsized exactly when the DOM's text-overflow ellipsizes it, to the label's box.
    const shown =
      lRect.width > 0 && this.domClipped(labelEl, text, lRect.width)
        ? this.fit(text, lRect.width + 0.5, t.fontSize, t.labelWeight, undefined, 0, true)
        : text
    // A search's match shows in the label by colour alone (see mark.knobs-match).
    const mark = labelEl.querySelector?.(":scope > mark.knobs-match")
    const at = mark ? text.indexOf(mark.textContent ?? "\u0000") : -1
    let w: number
    if (mark && at >= 0 && shown === text) {
      const parts = [
        text.slice(0, at),
        mark.textContent ?? "",
        text.slice(at + (mark.textContent ?? "").length),
      ]
      let x = lRect.left
      parts.forEach((part, i) => {
        if (!part) return
        this.drawText(part, x, rowCenterY, withAlpha(i === 1 ? t.accent : t.label, rowAlpha))
        x += this.atlas.measure(part, t.fontSize, t.labelWeight, t.fontFamily)
      })
      w = x - lRect.left
    } else w = this.drawText(shown, lRect.left, rowCenterY, withAlpha(t.label, rowAlpha))
    const lock = this.curLocks?.get(labelEl)
    if (lock) this.drawLock(lock, rowCenterY, rowAlpha)
    const dot = this.ease(labelEl, "dot", modified ? 1 : 0)
    if (dot > 0.01) {
      const size = 4 * (0.4 + 0.6 * dot)
      this.pushPrim({
        x: lRect.left + w + 7 - size / 2,
        y: rowCenterY - size / 2,
        w: size,
        h: size,
        color: withAlpha(t.modified, rowAlpha * dot),
        glowOrBlur: 0.5,
        kind: 7,
      })
    }
    this.textGaps = outer
  }

  /** A row's hover wash, drawn beneath its control like the DOM row background. */
  drawRowHover(
    row: HTMLElement,
    rRect: DOMRect,
    hot: boolean,
    corners: Corners = this.rowCorners(row),
  ) {
    const hover =
      this.ease(row, "hover", hot ? 1 : 0, this.hoverOmega(hot)) * (1 - this.curSelected)
    if (hover < 0.005) return
    this.pushPrim({
      x: rRect.left,
      y: rRect.top,
      w: rRect.width,
      h: rRect.height,
      color: withAlpha(this.curTokens.rowHover, hover),
      corners,
      kind: 1,
    })
  }

  drawSeparator(row: HTMLElement, rRect: DOMRect, cardClip: Clip) {
    const t = this.curTokens
    if (t.rowGap > 0) return
    // Every boundary keeps its hairline, at rest, hovered, focused or in hand; only a run of
    // selected rows joins into one wash.
    const prev = shownSibling(row, -1)
    const joined =
      row.classList.contains("knobs-selected") && prev?.classList.contains("knobs-selected")
    const sep = this.ease(row, "sep", prev && !joined ? 1 : 0, 30)
    if (prev && sep > 0.005)
      this.pushPrim({
        x: rRect.left,
        y: rRect.top,
        w: rRect.width,
        h: 0.5,
        clip: cardClip,
        color: withAlpha(t.line, sep),
        kind: 1,
      })
  }

  /** The focus wash, matching the row's corners inside its card. */
  drawFocus(el: HTMLElement, on: boolean, rRect: DOMRect, cardClip: Clip) {
    if (this.curLens) return
    const t = this.curTokens
    const focus = this.ease(el, "focus", on ? 1 : 0)
    if (focus < 0.005) return
    this.pushPrim({
      x: rRect.left,
      y: rRect.top,
      w: rRect.width,
      h: rRect.height,
      clip: cardClip,
      color: withAlpha(t.surfaceHi, focus),
      color2: t.accent,
      corners: this.rowCorners(el, el.getAttribute("aria-expanded") === "true"),
      glowOrBlur: t.glowStrength * 8,
      kind: 1,
    })
  }

  /** The hairline above every row but a card's first, and the focus wash. */
  drawRowOverlay(row: HTMLElement, rRect: DOMRect, cardClip: Clip) {
    this.drawSeparator(row, rRect, cardClip)
    this.drawFocus(row, this.focusWashed(row), rRect, cardClip)
  }

  /** A disclosure chevron, turning a quarter on the lead spring as it opens. */
  drawCaret(caret: SVGElement, open: boolean, color: Rgba) {
    const cRect = this.rectOf(caret)
    const turn = (this.ease(caret, "turn", open ? 1 : 0, LEAD.omega, LEAD.zeta) * Math.PI) / 2
    const cx = cRect.left + cRect.width / 2
    const cy = cRect.top + cRect.height / 2
    const cos = Math.cos(turn)
    const sin = Math.sin(turn)
    const chevron = [-1.25, -2.75, 1.5, 0, -1.25, 2.75]
    const pts: number[] = []
    for (let i = 0; i < 6; i += 2)
      pts.push(
        cx + chevron[i]! * cos - chevron[i + 1]! * sin,
        cy + chevron[i]! * sin + chevron[i + 1]! * cos,
      )
    this.pushLine(pts, color, 1.4)
  }

  /** A disclosure head (hover, label and changed dot, caret, focus); returns the body's clip, if open. */
  drawHead(
    item: HTMLElement,
    x: GpuExpander,
    display: string,
    modified: boolean,
    cardClip: Clip,
    rowAlpha: number,
  ): { hRect: DOMRect; bodyClip: Clip | undefined } {
    const t = this.curTokens
    const open = x.isOpen()
    const hRect = this.rectOf(x.head)
    const centerY = hRect.top + hRect.height / 2
    // A pan stepping its presets holds the head in its wash, however the pointer got there.
    const hot = this.isHovered(x.head) || x.head.hasAttribute("data-panned")
    const hover = this.ease(x.head, "hover", hot ? 1 : 0)
    if (hover > 0.005)
      this.pushPrim({
        x: hRect.left,
        y: hRect.top,
        w: hRect.width,
        h: hRect.height,
        color: withAlpha(t.rowHover, hover),
        corners: this.rowCorners(item, open),
        kind: 1,
      })
    this.drawRowLabel(x.label, display, modified, centerY, rowAlpha)
    this.drawCaret(x.caret, open, withAlpha(this.hot(x.caret, hot, t.dim, t.label), rowAlpha))
    this.drawFocus(
      x.head,
      this.isFocused(x.head) && !(this.curPointerRow && !x.head.matches(":hover")),
      hRect,
      cardClip,
    )
    if (x.body.hidden) return { hRect, bodyClip: undefined }
    const bRect = this.rectOf(x.body)
    if (bRect.height < 0.5) return { hRect, bodyClip: undefined }
    return {
      hRect,
      bodyClip: intersectClip(cardClip, [bRect.left, bRect.top, bRect.right, bRect.bottom]),
    }
  }

  /** Draws an open body at its reveal's opacity. */
  inBody(x: GpuExpander, draw: () => void) {
    const alpha = this.curAlpha
    if (this.curBypassRectCache) {
      this.curAlpha *= Number(getComputedStyle(x.body).opacity) || 0
    }
    draw()
    this.curAlpha = alpha
  }

  /** An editor's named presets: a tray of chips, the chosen one on a pill. */
  drawChips(chips: readonly HTMLButtonElement[], body: Clip, rowAlpha: number) {
    const t = this.curTokens
    const chipsEl = chips[0]?.parentElement
    if (!chipsEl) return
    const cr = this.rectOf(chipsEl)
    this.pushPrim({
      x: cr.left,
      y: cr.top,
      w: cr.width,
      h: cr.height,
      clip: body,
      color: withAlpha(t.segBg, rowAlpha),
      radius: t.radiusMd,
      kind: 1,
    })
    for (const chip of chips) {
      const r = this.rectOf(chip)
      const checked = chip.getAttribute("aria-checked") === "true"
      const on = this.ease(chip, "on", checked ? 1 : 0, 30)
      if (on > 0.005)
        this.pushPrim({
          x: r.left,
          y: r.top,
          w: r.width,
          h: r.height,
          clip: body,
          color: withAlpha(t.pillBg, on * rowAlpha),
          color2: [0, 0, 0, 0],
          radius: t.radiusSm,
          glowOrBlur: t.glowStrength * 0.6,
          kind: 3,
        })
      const text = chip.textContent ?? ""
      const room = () => r.width - 2 * (parseFloat(getComputedStyle(chip).paddingLeft) || 0)
      this.drawText(
        this.domClipped(chip, text, r.width)
          ? this.fit(text, room(), t.textControl, t.labelWeight, t.fontFamily, 0, true)
          : text,
        r.left + r.width / 2,
        r.top + r.height / 2,
        withAlpha(
          this.hot(chip, checked || this.isHovered(chip) || this.isFocused(chip)),
          rowAlpha,
        ),
        { px: t.textControl, align: "center", clip: body },
      )
    }
  }

  /**
   * A key cap, as the DOM's: its tray's width glides to fit new text (snappy, no bounce) with its
   * right edge still, while the old text fades out and the new in. Listening, it takes a soft
   * accent wash and its text breathes; no ring.
   */
  drawKeyCap(cap: GpuKeyCap, centerY: number, rowAlpha: number, clip: Clip, interactive: boolean) {
    const t = this.curTokens
    const el = cap.chip
    const text = cap.text.textContent ?? ""
    const key = textKey(text)
    const r = this.rectOf(el, key)
    if (r.width <= 0) return
    const still = this.curReduced
    const capturing = cap.capturing()
    const on = interactive && (this.isHovered(el) || this.isFocused(el))
    const w = this.ease(el, "capw", r.width, still ? SNAP_OMEGA : MOTION.snappy.omega)
    let texts = this.capTexts.get(el)
    if (!texts) this.capTexts.set(el, (texts = { now: text, was: "" }))
    if (texts.now !== text) {
      texts.was = texts.now
      texts.now = text
      this.ease(el, "swap", 0, SNAP_OMEGA)
    }
    const swap = this.ease(el, "swap", 1, still ? SNAP_OMEGA : 40)
    const listen = this.ease(el, "capture", capturing ? 1 : 0, 30)
    const mid = cssMix(t.surfaceHi, t.segBg, 0.7)
    const base = cssMix(mid, t.segBg, this.wash(el, on))
    const tray: DOMRect = new DOMRect(r.right - w, r.top, w, r.height)
    this.pushPrim({
      x: tray.left,
      y: tray.top,
      w: tray.width,
      h: tray.height,
      clip,
      color: withAlpha(cssMix(t.pillBg, base, listen), rowAlpha),
      radius: t.radiusMd,
      kind: 1,
    })
    let breath = 1
    if (capturing && !still) {
      let since = this.capSince.get(el)
      if (since === undefined) this.capSince.set(el, (since = performance.now()))
      breath = 1 - 0.45 * (0.5 - 0.5 * Math.cos(((performance.now() - since) / 1600) * 2 * Math.PI))
      this.easeMoving = true
    } else this.capSince.delete(el)
    const empty = el.hasAttribute("data-empty")
    const color = empty || capturing ? (capturing ? t.label : t.dim) : t.text
    const track = empty ? 0 : 0.08
    const tr = this.rectOf(cap.text, key)
    const inside = clipTo(clip, tray)
    const cx = tray.left + tray.width / 2
    const opts = { px: t.valueSize, weight: t.fontWeight, track, align: "center" as const }
    if (swap < 0.995 && texts.was)
      this.drawText(texts.was, cx, centerY, withAlpha(t.label, rowAlpha * (1 - swap)), {
        ...opts,
        clip: inside,
      })
    this.drawText(
      this.fit(text, tr.width + 1, t.valueSize, t.fontWeight, undefined, track),
      cx,
      centerY,
      withAlpha(color, rowAlpha * swap * breath),
      { ...opts, clip: inside },
    )
  }

  /**
   * A preset strip: its tray (`tray`: the panel's strip has one, a group card's sits on the card),
   * the selected chip's pill on its springs, the chips' names and drift marks, and the save chip.
   * True while anything in it moves.
   */
  drawPresetStrip(
    ps: PresetStrip,
    tokens: PanelThemeTokens,
    clip: Clip,
    hinting: boolean,
    reducedMotion: boolean,
    dt: number,
    tray: boolean,
  ): boolean {
    let moving = false
    const psHovered = this.curPanelHovered && ps.element.matches(":hover")
    this.curSubHovered = psHovered
    const psRect = this.rectOf(ps.element)
    const trackRect = this.rectOf(ps.track)
    // Boxed buttons (see [data-buttons]) stand on their own, with no tray behind them.
    if (tray && !tokens.boxed)
      this.pushPrim({
        x: psRect.left,
        y: psRect.top,
        w: psRect.width,
        h: psRect.height,
        color: tokens.segBg,
        color2: tokens.accent,
        radius: tokens.radius,
        glowOrBlur: tokens.glowStrength * 8,
        kind: 1,
        p0: psHovered || this.isFocused(ps.element) ? 0.4 : 0,
      })

    const stripClip = intersectClip(clip, [psRect.left, psRect.top, psRect.right, psRect.bottom])
    const activeState = ps.getActiveState()
    const chipButtons = ps.getButtons()
    if (tokens.boxed)
      for (const btn of chipButtons) {
        const br = this.rectOf(btn)
        if (br.right < stripClip[0] || br.left > stripClip[2]) continue
        this.drawButtonBox(btn, br, this.isHovered(btn), this.missed(btn, hinting), stripClip)
      }
    const activeBtn =
      activeState.activeIndex >= 0 ? chipButtons[activeState.activeIndex] : undefined
    const pe = ps.pillEdges
    const activeBtnRect = activeBtn ? this.rectOf(activeBtn) : undefined
    const panned = livePill(ps.track)
    if (activeBtn && activeBtnRect && !activeState.isCustom) {
      const left = activeBtnRect.left - trackRect.left
      const right = left + Math.max(20, activeBtnRect.width)
      const top = activeBtnRect.top - trackRect.top
      this.carry(pe, activeBtn, left, right, ps.pillY, top)
      // A pan holds the pill with the fingers, as a drag holds a slider's fill.
      if (panned) {
        pe.snap(panned.left, panned.right)
        ps.pillY.snap(panned.top)
      } else if (reducedMotion || pe.end.x - pe.start.x <= 1) {
        pe.snap(left, right)
        ps.pillY.snap(top)
      } else {
        pe.to(left, right, 0, trailScale(tokens.blurStrength))
        ps.pillY.set(top)
      }
      // Off the active preset's values, its pill softens (see DRIFTED_PILL).
      ps.pillAlpha.set(activeState.drifted ? DRIFTED_PILL : 1)
    } else {
      ps.pillAlpha.set(0)
    }

    for (const sp of [pe.start, pe.end, ps.pillY, ps.pillAlpha]) {
      if (reducedMotion) sp.snap(sp.target)
      else {
        sp.step(dt)
        if (!sp.resting) moving = true
      }
    }

    const pillAlpha = clamp(ps.pillAlpha.x, 0, 1)
    if (pillAlpha > 0.01) {
      this.pushPrim({
        x: trackRect.left + pe.start.x,
        y: trackRect.top + ps.pillY.x,
        w: Math.max(18, pe.end.x - pe.start.x),
        h: Math.max(16, activeBtnRect?.height ?? trackRect.height),
        clip: stripClip,
        color: withAlpha(tokens.pillBg, pillAlpha),
        color2: withAlpha(tokens.pillBorder, pillAlpha),
        strokeWidth: this.hairline(tokens),
        aux2: withAlpha(tokens.rim, tokens.rim[3] * pillAlpha),
        radius: tokens.buttonRadius ?? tokens.radiusMd,
        glowOrBlur: tokens.glowStrength,
        kind: 3,
        blurX: reducedMotion ? 0 : clamp(pe.velocity * 0.006 * tokens.motionBlur, -8, 8),
      })
    }

    for (let i = 0; i < chipButtons.length; i++) {
      const btn = chipButtons[i]!
      const br = this.rectOf(btn)
      if (br.right < stripClip[0] || br.left > stripClip[2]) continue
      const isActive = i === activeState.activeIndex
      const chipHovered = this.isHovered(btn)
      if (chipHovered) this.curSubHovered = false
      // The active preset's modified mark in the chip's corner, as .knobs-preset-chip::after.
      const mark = this.ease(btn, "dot", btn.hasAttribute("data-drifted") ? 1 : 0)
      if (mark > 0.01) {
        const size = 4 * (0.4 + 0.6 * mark)
        this.pushPrim({
          x: br.right - 6 - size / 2,
          y: br.top + 6 - size / 2,
          w: size,
          h: size,
          clip: stripClip,
          color: withAlpha(tokens.modified, 0.95 * mark),
          glowOrBlur: 0.5,
          kind: 7,
        })
      }
      // While it's being named, its DOM field draws the name over the chip.
      if (btn.hasAttribute("data-naming")) continue
      const key = btn.querySelector<HTMLElement>(".knobs-preset-key")
      const name = key && btn.querySelector<HTMLElement>(".knobs-preset-label")
      if (key && name) {
        const kr = this.rectOf(key)
        this.drawText(
          key.textContent ?? "",
          kr.left,
          br.top + br.height * 0.5,
          withAlpha(tokens.dim, this.missed(btn, hinting)),
          { px: tokens.textMeta, weight: tokens.labelWeight, clip: stripClip },
        )
      }
      const nr = name ? this.rectOf(name) : undefined
      this.drawText(
        name ? (name.textContent ?? "") : (btn.textContent ?? ""),
        nr ? nr.left : br.left + br.width * 0.5,
        br.top + br.height * 0.5,
        withAlpha(
          this.hot(btn, isActive || chipHovered, tokens.buttonColor ?? tokens.label),
          this.missed(btn, hinting),
        ),
        {
          px: tokens.buttonFontSize ?? tokens.textControl,
          weight: isActive ? tokens.titleWeight : tokens.labelWeight,
          align: nr ? "left" : "center",
          clip: stripClip,
        },
      )
    }

    if (ps.saveButton && !ps.saveButton.hidden) {
      const sr = this.rectOf(ps.saveButton)
      const hot = this.isHovered(ps.saveButton)
      this.drawText(
        "+",
        sr.left + sr.width * 0.5,
        sr.top + sr.height * 0.5,
        this.hot(ps.saveButton, hot, tokens.dim),
        {
          px: tokens.textTitle,
          weight: 400,
          align: "center",
        },
      )
    }
    return moving
  }

  /**
   * A segmented tray (`.knobs-seg`), its sliding pill, and its option labels: used for both choice
   * rows and a page group's numbered preset chips. Returns whether the pill is still moving.
   */
  drawSeg(
    seg: HTMLElement,
    buttons: readonly HTMLButtonElement[],
    pill: Edges,
    opts: {
      delay?: number
      alpha?: number
      px?: number
      weight?: number
      hinting?: boolean
      canFadeOff?: boolean
      minPill?: number
      reducedMotion: boolean
    },
  ): boolean {
    const t = this.curTokens
    const sr = this.rectOf(seg)
    if (sr.width <= 0) return false
    const alpha = opts.alpha ?? 1
    const delay = opts.delay ?? 0
    const minPill = opts.minPill ?? 12
    const reduced = opts.reducedMotion
    this.pushPrim({
      x: sr.left,
      y: sr.top,
      w: sr.width,
      h: sr.height,
      color: withAlpha(t.segBg, alpha),
      color2: t.accent,
      radius: t.radiusMd,
      glowOrBlur: t.glowStrength * 8,
      kind: 1,
    })
    let moving = false
    const active = buttons.find((b) => b.getAttribute("aria-checked") === "true")
    const shown = opts.canFadeOff ? this.ease(seg, "pill", active ? 1 : 0, 30) : active ? 1 : 0
    if (active) {
      const ar = this.rectOf(active)
      const left = ar.left - sr.left
      const right = left + ar.width
      const panned = livePill(seg)
      this.carry(pill, active, left, right)
      if (panned) pill.snap(panned.left, panned.right)
      else if (reduced || shown < 0.05 || pill.end.x - pill.start.x <= 1) pill.snap(left, right)
      else {
        pill.to(left, right, delay, trailScale(t.blurStrength)).step(this.curDt)
        if (!pill.resting) moving = true
      }
    }
    if (shown > 0.005) {
      const pad = t.trayPad
      this.pushPrim({
        x: sr.left + pill.start.x,
        y: sr.top + pad,
        w: Math.max(minPill, pill.end.x - pill.start.x),
        h: Math.max(minPill, sr.height - pad * 2),
        color: withAlpha(t.pillBg, shown * alpha),
        color2: [0, 0, 0, 0],
        radius: t.radiusSm,
        glowOrBlur: t.glowStrength * 0.6,
        kind: 3,
        blurX: reduced ? 0 : clamp(pill.velocity * 0.006 * t.motionBlur, -6, 6),
      })
    }
    for (const b of buttons) {
      const br = this.rectOf(b)
      const on =
        b.getAttribute("aria-checked") === "true" ||
        this.isHovered(b) ||
        (Boolean(opts.canFadeOff) && this.isFocused(b))
      const bAlpha = opts.hinting !== undefined ? alpha * this.missed(b, opts.hinting) : alpha
      this.drawText(
        b.textContent ?? "",
        br.left + br.width * 0.5,
        br.top + br.height * 0.5,
        withAlpha(this.hot(b, on), bAlpha),
        {
          px: opts.px ?? t.textControl,
          weight: opts.weight ?? t.labelWeight,
          align: "center",
        },
      )
    }
    return moving
  }

  /** A card header's compact preset menu: its tray, the selected name (or a dim "Custom") and caret. */
  drawHeadMenu(b: HTMLButtonElement, valueEl: HTMLElement, hinting: boolean) {
    const t = this.curTokens
    const br = this.rectOf(b)
    if (br.width <= 0) return
    const open = b.getAttribute("aria-expanded") === "true"
    const on = this.isHovered(b) || this.isFocused(b) || open
    const wash = this.wash(b, on)
    const alpha = this.missed(b, hinting)
    this.pushPrim({
      x: br.left,
      y: br.top,
      w: br.width,
      h: br.height,
      color: withAlpha(cssMix(t.surfaceHi, t.segBg, wash), alpha),
      color2: t.accent,
      radius: t.radiusMd,
      glowOrBlur: t.glowStrength * 8,
      kind: 1,
    })
    const none = b.hasAttribute("data-none")
    const vr = this.rectOf(valueEl)
    this.drawText(
      this.fit(valueEl.textContent ?? "", vr.width + 1, t.textMeta, 500),
      vr.left,
      br.top + br.height * 0.5,
      withAlpha(none ? t.dim : this.hot(b, on), alpha),
      { px: t.textMeta, weight: 500 },
    )
    const caret = b.querySelector("svg")
    if (caret)
      this.drawIcon(
        "caret",
        t.iconSm - 3,
        this.rectOf(caret),
        withAlpha(this.hot(b, on, t.dim, t.label), alpha),
      )
  }

  /**
   * A tab strip (a panel's tabs or a page's jump strip): text, a count after it in the modified
   * colour, and the chosen tab's underline on the lead and trail springs. Returns whether the
   * underline is still moving.
   */
  drawTabStrip(
    tabs: TabStrip,
    hinting: boolean,
    reducedMotion: boolean,
    dt: number,
    opts: { readonly hairline: boolean; readonly dim: number },
  ): boolean {
    const tokens = this.curTokens
    let moving = false
    const tr = this.rectOf(tabs.element)
    const clip = opts.hairline
      ? this.curClip
      : intersectClip(this.curClip, [tr.left, tr.top, tr.right, tr.bottom])
    const alpha0 = this.curAlpha
    this.curAlpha *= this.ease(tabs.element, "dim", opts.dim, 26)
    this.curSubHovered = this.curPanelHovered && tabs.element.matches(":hover")
    if (opts.hairline)
      this.pushPrim({
        x: tr.left,
        y: tr.bottom - 0.5,
        w: tr.width,
        h: 0.5,
        color: tokens.line,
        kind: 1,
      })
    const chosen = tabs.buttons.find((b) => b.getAttribute("aria-selected") === "true")
    if (chosen) {
      const br = this.rectOf(chosen)
      const left = br.left - tr.left
      const right = left + br.width
      const e = tabs.edges
      this.carry(e, chosen, left, right)
      if (reducedMotion || e.end.x - e.start.x <= 1) e.snap(left, right)
      else {
        e.to(left, right, 0, trailScale(tokens.blurStrength)).step(dt)
        if (!e.resting) moving = true
      }
      this.pushPrim({
        x: tr.left + e.start.x,
        y: tr.bottom - 1.5,
        w: Math.max(2, e.end.x - e.start.x),
        h: 1.5,
        clip,
        color: tokens.accent,
        radius: 1,
        kind: 1,
      })
    }
    for (const b of tabs.buttons) {
      const br = this.rectOf(b)
      if (br.right < clip[0] || br.left > clip[2]) continue
      const on =
        b.getAttribute("aria-selected") === "true" || this.isHovered(b) || this.isFocused(b)
      const alpha = this.missed(b, hinting)
      const label = b.firstChild?.nodeType === 3 ? (b.firstChild.textContent ?? "") : ""
      const count = b.querySelector<HTMLElement>(":scope > .knobs-tab-count")
      const cy = br.top + br.height * 0.5
      this.drawText(
        label || (count ? "" : (b.textContent ?? "")),
        br.left,
        cy,
        withAlpha(this.hot(b, on), alpha),
        { px: tokens.textControl, weight: tokens.labelWeight, clip },
      )
      if (count) {
        const cr = this.rectOf(count)
        this.drawText(count.textContent ?? "", cr.left, cy, withAlpha(tokens.modified, alpha), {
          px: tokens.textMeta,
          weight: 500,
          clip,
        })
      }
    }
    this.curAlpha = alpha0
    return moving
  }

  /** A highlight's dot by a title, where (and as large) as the DOM's `.knobs-mark` is. */
  drawMark(dot: HTMLElement, shown: number, clip?: Clip) {
    if (shown <= 0.002) return
    const r = dot.getBoundingClientRect()
    if (r.width <= 0) return
    this.pushPrim({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      clip,
      color: withAlpha(this.curTokens.accent, this.curTokens.accent[3] * shown),
      radius: r.width / 2,
      kind: 1,
    })
  }

  /** The focus lens's shapes (lens.ts), as the DOM's `.knobs-lens`: a wash and a hairline. */
  drawLens(shapes: readonly LensShape[], clip: Clip) {
    const t = this.curTokens
    for (const s of shapes) {
      if (s.alpha <= 0.002 || s.w <= 0 || s.h <= 0) continue
      this.pushPrim({
        x: s.x,
        y: s.y,
        w: s.w,
        h: s.h,
        clip,
        color: withAlpha(t.surfaceHi, t.surfaceHi[3] * Math.min(1, s.wash) * s.alpha),
        color2: withAlpha(t.lineHi, t.lineHi[3] * Math.min(1, s.line) * s.alpha),
        strokeWidth: this.hairline(t),
        corners: s.r,
        kind: 1,
      })
    }
  }

  /** The scope line's spans (crumbs.ts) where the DOM placed them, at their opacity. */
  drawCrumbs(host: HTMLElement, clip: Clip): boolean {
    const t = this.curTokens
    let moving = false
    for (const el of host.children as HTMLCollectionOf<HTMLElement>) {
      if (el.getAnimations().length) moving = true
      const shown = Number.parseFloat(getComputedStyle(el).opacity)
      if (!(shown > 0.003)) continue
      const r = el.getBoundingClientRect()
      const esc = el.classList.contains("knobs-crumb-esc")
      const sep = el.classList.contains("knobs-crumb-sep")
      const deep = this.ease(el, "deep", el.hasAttribute("data-deep") ? 1 : 0, 26)
      const hot = this.ease(
        el,
        "hot",
        !deep && this.curPanelHovered && el.matches(":hover") ? 1 : 0,
        26,
      )
      const ink = cssMix(t.text, cssMix(t.label, t.dim, hot), deep)
      const alpha = ink[3] * shown * (sep ? 0.7 : 1)
      this.drawText(el.textContent ?? "", r.left, r.top + r.height / 2, withAlpha(ink, alpha), {
        px: esc ? t.textCap : t.textMeta,
        weight: esc ? t.fontWeight : t.labelWeight,
        mono: esc,
        clip,
      })
    }
    return moving
  }

  /** The soft wash on the card focus is on (`data-k-scope`), as the DOM's ::after. */
  drawScope(card: HTMLElement, r: DOMRect, radius: number, alpha: number) {
    if (this.curLens) return
    const on = this.ease(card, "scope", card.hasAttribute("data-k-scope") ? 1 : 0, 26)
    if (on < 0.005) return
    this.pushPrim({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      color: withAlpha(this.curTokens.surface, on * alpha),
      radius,
      kind: 1,
    })
  }

  /** Draws the panel or page header title, crumbs, and icon buttons. */
  drawPanelHeader(
    panel: GpuPanelBinding,
    pageB: GpuPanelBinding["page"],
    panelClip: Clip,
    armed: number,
    armedLook: ArmedLook,
    clock: number,
  ): boolean {
    let anyMoving = false
    const tokens = this.curTokens
    this.curSubHovered = this.curPanelHovered && panel.header.matches(":hover")
    const tRect = this.rectOf(panel.titleEl)
    const px = pageB ? tokens.fontSize + 3 : tokens.textTitle
    const indent = pageB ? tokens.pad + tokens.inset + 1 : 0
    const comparing = panel.root.hasAttribute("data-comparing")
    const titleInk = cssMix(
      tokens.text,
      tokens.label,
      armedLook.titleRest + (1 - armedLook.titleRest) * armed,
    )
    this.drawText(
      this.fit(panel.titleEl.textContent ?? "", tRect.width - indent, px, tokens.titleWeight),
      tRect.left + indent,
      tRect.top + tRect.height * 0.5,
      withAlpha(
        titleInk,
        (titleInk[3] / (tokens.text[3] || 1)) *
          this.ease(panel.titleEl, "compare", comparing ? 0.4 : 1, 26),
      ),
      { px, weight: tokens.titleWeight, clip: panelClip, track: pageB ? -0.015 : -0.01 },
    )
    if (panel.crumbs && panel.crumbs.childElementCount)
      if (this.drawCrumbs(panel.crumbs, panelClip)) anyMoving = true
    const lit =
      panel.root.matches(":hover") ||
      (this.curFocusVisible && this.curActiveEl !== null && panel.root.contains(this.curActiveEl))
    const restInk = cssMix(
      tokens.label,
      tokens.dim,
      this.ease(panel.header, "lit", lit ? 1 : 0, this.hoverOmega(false)),
    )
    for (const hb of panel.headerButtons) {
      if (hb.button.hidden) continue
      const blooms = hb.button.dataset.shown !== undefined
      const bloom = blooms ? this.bloomOf(hb.button) : undefined
      if (bloom?.moving) anyMoving = true
      if (bloom && bloom.alpha <= 0.002) continue
      const bRect = hb.button.getBoundingClientRect()
      const hovered = !hb.button.disabled && this.isHovered(hb.button)
      if (hovered) this.curSubHovered = false
      const focused = this.isFocused(hb.button)
      const expanded = hb.button.getAttribute("aria-expanded") === "true"
      const alpha = bloom
        ? bloom.alpha
        : this.ease(hb.button, "dim", hb.button.disabled ? tokens.disabledOpacity : 1, 30)
      const scale = bloom?.scale ?? 1
      const clip = panelClip
      const copied = "copied" in hb.button.dataset
      const on = hovered || focused || expanded || copied
      this.drawRoundWash(bRect, alpha, this.wash(hb.button, hovered || focused || expanded), clip)
      const hotInk = this.drawFlash(
        hb.button,
        bRect,
        alpha,
        this.hot(hb.button, on, restInk),
        clock,
        clip,
      )
      const iconColor = withAlpha(hotInk, alpha)
      const die = panel.headerDie?.button === hb.button ? panel.headerDie.die : undefined
      if (die) this.drawDie(die, bRect, iconColor, clip)
      else if (hb.icon === "copy") {
        if (this.drawCopy(hb.button, bRect, iconColor, clip)) anyMoving = true
      } else {
        const nudge = hb.icon === "close" ? tokens.iconSize * 0.1 : 0
        const box = new DOMRect(bRect.left + nudge, bRect.top, bRect.width, bRect.height)
        const turn = spinOf(hb.button, clock)
        if (turn.moving) anyMoving = true
        const ink = turn.alpha === 1 ? iconColor : withAlpha(iconColor, turn.alpha)
        this.drawIcon(hb.icon, tokens.iconSize, box, ink, clip, scale, turn.angle, bloom?.blur)
      }
    }
    return anyMoving
  }

  /** Draws full-page section headers and group tile cards. */
  drawPageSectionsAndTiles(
    pageB: NonNullable<GpuPanelBinding["page"]>,
    bodyClip: Clip,
    tileClips: Map<HTMLElement, Clip>,
    tileFades: Map<HTMLElement, number>,
  ) {
    const tokens = this.curTokens
    for (const section of pageB.sections()) {
      const head = section.head
      if (!head || section.element.hidden) continue
      const sr = this.rectOf(head)
      if (sr.width <= 0 || sr.bottom < bodyClip[1] || sr.top > bodyClip[3]) continue
      const indent = tokens.pad + tokens.inset + 1
      const px = tokens.fontSize + 3
      const lit = pageB.emphasis?.(head)
      const arriving = head.style.opacity ? Number(head.style.opacity) : 1
      const shown = arriving * (1 - (lit?.dim ?? 0))
      const caret = section.caret
      if (caret) {
        const focus = this.ease(head, "focus", this.isFocused(head) ? 1 : 0, this.hoverOmega(true))
        if (focus > 0.005)
          this.pushPrim({
            x: sr.left,
            y: sr.top - 4,
            w: sr.width,
            h: sr.height + 8,
            color: withAlpha(tokens.surface, focus * arriving),
            radius: tokens.radiusMd,
            kind: 1,
          })
      }
      const nameEl = section.name
      const nr = nameEl ? this.rectOf(nameEl) : sr
      this.drawText(
        this.fit(
          (nameEl ?? head).textContent ?? "",
          nameEl ? nr.width + 1 : sr.width - indent * 2,
          px,
          tokens.titleWeight,
          tokens.fontFamily,
          -0.015,
        ),
        nameEl ? nr.left : sr.left + indent,
        nr.top + nr.height * 0.5,
        withAlpha(tokens.text, shown),
        { px, weight: tokens.titleWeight, track: -0.015 },
      )
      const summary = section.summary
      if (summary && head.hasAttribute("data-folded") && summary.getClientRects().length) {
        const r = this.rectOf(summary)
        const a = Number(getComputedStyle(summary).opacity) || 0
        this.drawText(
          this.fit(summary.textContent ?? "", r.width + 0.5, tokens.textControl, 500),
          r.left,
          r.top + r.height * 0.5,
          withAlpha(tokens.dim, a * shown),
          { px: tokens.textControl, weight: 500 },
        )
      }
      const desc = section.desc
      if (desc) {
        const r = this.rectOf(desc)
        this.drawText(
          this.fit(desc.textContent ?? "", r.width + 0.5, tokens.textMeta, tokens.labelWeight),
          r.left,
          r.top + r.height * 0.5,
          withAlpha(tokens.dim, shown),
          { px: tokens.textMeta, weight: tokens.labelWeight },
        )
      }
      if (caret) {
        const hover = this.curSubHovered && head.matches(":hover")
        const folded = head.hasAttribute("data-folded")
        const a = this.ease(caret, "show", hover || this.isFocused(head) || folded ? 1 : 0, 30)
        if (a > 0.005) {
          const c = this.hot(caret, hover, tokens.dim, tokens.label)
          this.drawCaret(
            caret,
            head.getAttribute("aria-expanded") === "true",
            withAlpha(c, a * arriving),
          )
        }
      }
      if (lit?.dot) this.drawMark(lit.dot, lit.mark)
    }
    for (const tile of pageB.tiles) {
      const tr = this.rectOf(tile)
      if (tile.style.height && tr.width > 0)
        tileClips.set(tile, intersectClip(bodyClip, [tr.left, tr.top, tr.right, tr.bottom]))
      const fade =
        tile.dataset.leaving !== undefined && tile.style.opacity ? Number(tile.style.opacity) : 1
      if (fade < 1) tileFades.set(tile, fade)
      if (tr.width <= 0 || tr.bottom < bodyClip[1] || tr.top > bodyClip[3]) continue
      this.pushPrim({
        x: tr.left,
        y: tr.top,
        w: tr.width,
        h: tr.height,
        color: withAlpha(tokens.bg, fade),
        color2: withAlpha(tokens.line, fade),
        radius: tokens.panelRadius,
        strokeWidth: 1,
        glowOrBlur: 0,
        kind: 0,
        p0: 0,
        aux2: withAlpha(tokens.rim, fade),
      })
      this.drawScope(tile, tr, tokens.panelRadius, fade)
    }
  }

  /** Draws group headers (labels, peek crossfades, descriptions, presets, resets, dice, carets). */
  drawGroupHeaders(
    panel: GpuPanelBinding,
    bodyClip: Clip,
    panelAlpha: number,
    hinting: boolean,
    reducedMotion: boolean,
    clock: number,
    clipToTile: (node: HTMLElement, clip: Clip) => Clip,
    fadeOf: (node: HTMLElement) => number,
  ): boolean {
    let anyMoving = false
    const tokens = this.curTokens
    for (const g of panel.groups) {
      this.curAlpha = panelAlpha * this.presence(g.element) * fadeOf(g.element)
      const gr = this.rectOf(g.element)
      if (gr.width <= 0 || gr.bottom < bodyClip[1] || gr.top > bodyClip[3]) continue
      this.curClip = clipToTile(g.element, bodyClip)
      const lr = this.rectOf(g.labelEl)
      if (g.fold) {
        const focus = this.ease(g.element, "focus", this.isFocused(g.element) ? 1 : 0)
        if (focus > 0.005)
          this.pushPrim({
            x: gr.left,
            y: gr.top,
            w: gr.width,
            h: gr.height,
            color: withAlpha(tokens.surface, focus),
            kind: 1,
          })
      }
      if (g.title) {
        const peek = g.peek
          ? this.ease(g.element, "peek", "peek" in g.element.dataset ? 1 : 0, 30)
          : 0
        const px = tokens.textTitle
        const cy = lr.top + lr.height * 0.5
        if (peek < 0.995)
          this.drawText(
            this.fit(g.labelEl.textContent ?? "", lr.width - HEAD_DOT, px, tokens.titleWeight),
            lr.left,
            cy,
            withAlpha(tokens.text, 1 - peek),
            { px, weight: tokens.titleWeight, track: -0.01 },
          )
        if (g.peek && peek > 0.005)
          this.drawText(
            this.fit(g.peek.textContent ?? "", lr.width, px, tokens.titleWeight),
            lr.left,
            cy,
            withAlpha(tokens.text, peek),
            { px, weight: tokens.titleWeight, track: -0.01 },
          )
        this.drawHeadDot(g.labelEl, g.element.hasAttribute("data-modified"), cy, 1 - peek)
      } else {
        const label = tokens.groupUpper
          ? (g.labelEl.textContent ?? "").toUpperCase()
          : (g.labelEl.textContent ?? "")
        const px = Math.max(9, tokens.groupSize)
        this.drawText(
          this.domClipped(g.labelEl, label, lr.width)
            ? this.fit(
                label,
                lr.width - HEAD_DOT,
                px,
                tokens.titleWeight,
                undefined,
                tokens.groupTracking,
                true,
              )
            : label,
          lr.left,
          lr.top + lr.height * 0.5,
          tokens.groupColor,
          { px, weight: tokens.titleWeight, track: tokens.groupTracking },
        )
        this.drawHeadDot(
          g.labelEl,
          g.element.hasAttribute("data-modified"),
          lr.top + lr.height * 0.5,
          1,
        )
      }
      if (!g.title && tokens.groupDivider[3] > 0 && g.element.previousElementSibling)
        this.pushPrim({
          x: gr.left,
          y: gr.top,
          w: gr.width,
          h: 1,
          color: tokens.groupDivider,
          kind: 1,
        })
      if (g.desc && !g.desc.hidden) {
        const r = this.rectOf(g.desc)
        const cs = getComputedStyle(g.desc)
        const left = r.left + (parseFloat(cs.paddingLeft) || 0)
        const w = r.width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)
        const lines = cs.whiteSpace.includes("nowrap")
          ? [{ text: g.desc.textContent ?? "", y: r.height * 0.5 }]
          : this.linesOf(g.desc, r.width)
        for (const line of lines)
          this.drawText(
            this.fit(line.text, w + 0.5, tokens.textMeta, tokens.labelWeight),
            left,
            r.top + line.y,
            tokens.dim,
            { px: tokens.textMeta, weight: tokens.labelWeight },
          )
      }
      const fadeIn = (node: HTMLElement) =>
        node.parentElement?.closest("[data-fold-motion]")
          ? Number(getComputedStyle(node).opacity) || 0
          : 1
      if (g.summary && g.summary.getClientRects().length) {
        const r = this.rectOf(g.summary)
        const a = fadeIn(g.summary)
        const px = g.title ? tokens.textControl : tokens.textMeta
        this.drawText(
          this.fit(g.summary.textContent ?? "", r.width + 0.5, px, 500),
          r.left,
          r.top + r.height * 0.5,
          withAlpha(tokens.dim, a),
          { px, weight: 500 },
        )
      }
      const ctlShown = !g.controls || g.controls.getClientRects().length > 0
      const headAlpha = this.curAlpha
      if (g.controls && ctlShown) this.curAlpha *= fadeIn(g.controls)
      if (!ctlShown) {
        // Nothing to draw: the controls wait while the card is folded.
      } else if (g.presets?.menu && g.presets.menuValue && g.presets.isMenu?.())
        this.drawHeadMenu(g.presets.menu, g.presets.menuValue, hinting)
      else if (g.presets)
        anyMoving =
          this.drawSeg(g.presets.seg, g.presets.buttons, g.presets.pill, {
            px: tokens.textMeta,
            weight: 500,
            hinting,
            canFadeOff: true,
            minPill: 8,
            reducedMotion,
          }) || anyMoving
      for (const gb of ctlShown ? g.buttons : []) {
        this.drawButton(gb, hinting, tokens.radiusSm, Math.max(10, tokens.textMeta), false)
      }
      const reset = g.reset
      const bloom = this.bloomOf(reset)
      if (bloom.moving) anyMoving = true
      const alpha = bloom.alpha * this.missed(reset, hinting)
      if (alpha > 0.005 && ctlShown) {
        const br = bloom.moving ? reset.getBoundingClientRect() : this.rectOf(reset)
        const hovered = !reset.disabled && this.isHovered(reset)
        const focused = this.isFocused(reset)
        this.drawRoundWash(br, alpha, this.wash(reset, hovered || focused))
        const ink = this.drawFlash(reset, br, alpha, this.hot(reset, hovered || focused), clock)
        const turn = spinOf(reset, clock)
        if (turn.moving) anyMoving = true
        this.drawIcon(
          "reset",
          tokens.iconSm,
          br,
          withAlpha(ink, alpha * turn.alpha),
          undefined,
          bloom.scale,
          turn.angle,
          bloom.blur,
        )
      }
      if (g.die && !g.die.button.hidden && ctlShown) {
        const { button, die } = g.die
        const dr = this.rectOf(button)
        const on = !button.disabled && (this.isHovered(button) || this.isFocused(button))
        const dimmed =
          this.ease(button, "dim", button.disabled ? tokens.disabledOpacity : 1, 30) *
          this.missed(button, hinting)
        this.drawRoundWash(dr, dimmed, this.wash(button, on))
        const ink = this.drawFlash(button, dr, dimmed, this.hot(button, on, tokens.dim), clock)
        this.drawDie(die, dr, withAlpha(ink, dimmed))
      }
      this.curAlpha = headAlpha
      if (g.fold) {
        const hover = this.curSubHovered && g.element.matches(":hover")
        const open = g.element.getAttribute("aria-expanded") === "true"
        this.drawCaret(g.fold, open, this.hot(g.fold, hover, tokens.dim, tokens.label))
      }
    }
    return anyMoving
  }

  /** Draws grouped card surfaces (or per-row bars) and group-scoped preset strips. */
  drawCardsAndGroupStrips(
    panel: GpuPanelBinding,
    bodyClip: Clip,
    panelAlpha: number,
    hinting: boolean,
    reducedMotion: boolean,
    dt: number,
    cardRects: Map<HTMLElement, DOMRect>,
    clipToTile: (node: HTMLElement, clip: Clip) => Clip,
    fadeOf: (node: HTMLElement) => number,
  ): boolean {
    let anyMoving = false
    const tokens = this.curTokens
    const separate = tokens.rowGap > 0
    for (const card of panel.cards) {
      const cr = this.rectOf(card)
      cardRects.set(card, cr)
      if (cr.width <= 0 || cr.bottom < bodyClip[1] || cr.top > bodyClip[3]) continue
      this.curClip = clipToTile(card, bodyClip)
      this.curAlpha = panelAlpha * this.presence(card) * fadeOf(card)
      const bars = tokens.flat
        ? []
        : separate
          ? [...(card.children as HTMLCollectionOf<HTMLElement>)].flatMap((c) =>
              c.classList.contains("knobs-spring")
                ? [...c.querySelectorAll<HTMLElement>(".knobs-sub")]
                : c.classList.contains("knobs-subhead")
                  ? []
                  : [c],
            )
          : [card]
      for (const bar of bars) {
        if (bar.hidden) continue
        const br = bar === card ? cr : this.rectOf(bar)
        if (br.height < 0.5) continue
        const a = bar === card ? 1 : this.presence(bar)
        this.pushPrim({
          x: br.left,
          y: br.top,
          w: br.width,
          h: br.height,
          color: withAlpha(tokens.surface, a),
          radius: tokens.radius,
          kind: 1,
        })
        if (bar === card) this.drawScope(card, cr, tokens.radius, 1)
      }
    }
    for (const gs of panel.groupStrips?.() ?? []) {
      const card = gs.element.parentElement
      if (!card || gs.element.closest("[hidden]")) continue
      const cr = cardRects.get(card) ?? this.rectOf(card)
      this.curClip = clipToTile(
        card,
        intersectClip(bodyClip, [cr.left, cr.top, cr.right, cr.bottom]),
      )
      this.curAlpha = panelAlpha * this.presence(card) * fadeOf(card)
      anyMoving =
        this.drawPresetStrip(gs, tokens, this.curClip, hinting, reducedMotion, dt, false) ||
        anyMoving
    }
    return anyMoving
  }

  /** Draws focused-row option digit badges and `s` hint mode badges. */
  drawBadges(panel: GpuPanelBinding, panelClip: Clip, hinting: boolean) {
    const tokens = this.curTokens
    for (const key of panel.root.querySelectorAll<HTMLElement>(".knobs-optkeys .knobs-optkey")) {
      const a = this.ease(key, "shown", key.hasAttribute("data-shown") ? 0.85 : 0, 28)
      if (a < 0.005) continue
      const kr = key.getBoundingClientRect()
      if (kr.width <= 0 || kr.height <= 0) continue
      this.pushPrim({
        x: kr.left,
        y: kr.top,
        w: kr.width,
        h: kr.height,
        clip: panelClip,
        color: withAlpha(tokens.accent, a),
        color2: withAlpha(tokens.accent, a),
        radius: tokens.radiusSm,
        glowOrBlur: tokens.glowStrength * 0.5,
        kind: 3,
      })
      this.drawText(
        key.textContent ?? "",
        kr.left + 3,
        kr.top + kr.height * 0.5,
        withAlpha(tokens.bg, a),
        {
          px: tokens.textCap * 0.85,
          weight: 700,
          mono: true,
          clip: panelClip,
          track: 0.04,
        },
      )
    }
    if (hinting) {
      for (const hintEl of panel.root.querySelectorAll<HTMLElement>(
        ".knobs-hint-layer .knobs-hint:not([hidden])",
      )) {
        const hr = hintEl.getBoundingClientRect()
        if (hr.width <= 0 || hr.height <= 0) continue
        this.pushPrim({
          x: hr.left,
          y: hr.top,
          w: hr.width,
          h: hr.height,
          clip: panelClip,
          color: tokens.accent,
          color2: tokens.accent,
          radius: tokens.radiusSm,
          glowOrBlur: tokens.glowStrength * 0.5,
          kind: 3,
        })
        const typedText =
          hintEl.querySelector(".knobs-hint-typed")?.textContent?.toUpperCase() ?? ""
        const restText = hintEl.querySelector(".knobs-hint-rest")?.textContent?.toUpperCase() ?? ""
        let hx = hr.left + 4
        for (const [text, color] of [
          [typedText, withAlpha(tokens.bg, tokens.hintTypedOpacity)],
          [restText, tokens.bg],
        ] as const) {
          if (!text) continue
          hx += this.drawText(text, hx, hr.top + hr.height * 0.5, color, {
            px: tokens.textCap,
            weight: 700,
            mono: true,
            clip: panelClip,
            track: 0.04,
          })
        }
      }
    }
  }
}

export type GpuDrawContext = GpuChrome
