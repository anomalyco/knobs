import type { PlotOp } from "../../../ui/readout-model.js"
import type { ReadoutFont } from "../../../ui/readouts.js"
import { giveOf } from "../../give.js"
import { clamp } from "../../motion.js"
import { rangeSmear } from "../../smear.js"
import type { GpuDrawContext } from "../chrome.js"
import { cssMix, mixColor, withAlpha } from "../color.js"
import {
  type Clip,
  clipTo,
  type GpuAngleRow,
  type GpuKeybindRow,
  type GpuRangeRow,
  type GpuReadoutRow,
  type GpuSeedRow,
  type GpuToolbarRow,
  type GpuVecRow,
  intersectClip,
} from "../types.js"

/** A number cell's tray: the field colour, lifting toward surface-hi on hover, focus and drag. */
function cellTray(
  ctx: GpuDrawContext,
  el: HTMLElement,
  level: number,
  alpha: number,
  radius: number,
  subKey = 0,
): DOMRect {
  const t = ctx.curTokens
  const mid = cssMix(t.surfaceHi, t.segBg, 0.7)
  const w = ctx.ease(el, "wash", level, ctx.hoverOmega(level > 0))
  const color = w <= 1 ? cssMix(mid, t.segBg, w) : cssMix(t.surfaceHi, mid, w - 1)
  const r = ctx.rectOf(el, subKey)
  ctx.pushPrim({
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
    color: withAlpha(color, alpha),
    radius,
    kind: 1,
  })
  return r
}

export function drawVec(
  ctx: GpuDrawContext,
  row: GpuVecRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
) {
  const t = ctx.curTokens
  const centerY = rRect.top + rRect.height / 2
  ctx.drawRowHover(row.row, rRect, hovered)
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), centerY, rowAlpha)
  if (row.link) {
    const lr = ctx.rectOf(row.link)
    const on = ctx.isHovered(row.link)
    ctx.drawRoundWash(lr, rowAlpha, ctx.wash(row.link, on))
    ctx.drawIcon(
      row.linked() ? "link" : "unlink",
      t.iconSm,
      lr,
      withAlpha(ctx.hot(row.link, on || row.linked(), t.dim, t.text), rowAlpha),
    )
  }
  for (const c of row.cells) {
    const inHand = c.active() && (ctx.curActiveEl === c.el || c.el.hasAttribute("data-panned"))
    const focused = ctx.isFocused(c.el)
    const level = inHand ? 2 : focused || ctx.isHovered(c.el) ? 1 : 0
    const cr = cellTray(ctx, c.el, level, rowAlpha, t.radiusMd)
    if (c.editing()) continue
    const clip = intersectClip(cardClip, [cr.left, cr.top, cr.right, cr.bottom])
    const ar = ctx.rectOf(c.axis)
    ctx.drawText(c.axis.textContent ?? "", ar.left, centerY, withAlpha(t.dim, rowAlpha), {
      px: t.textCap,
      weight: t.titleWeight,
      clip,
    })
    ctx.valueText(c.read, centerY, withAlpha(ctx.hot(c.read, focused || inHand), rowAlpha), clip)
  }
  ctx.drawRowOverlay(row.row, rRect, cardClip)
}

export function drawRange(
  ctx: GpuDrawContext,
  row: GpuRangeRow,
  rRect: DOMRect,
  cardClip: Clip,
  bodyClip: Clip,
  rowAlpha: number,
  hovered: boolean,
  clock: number,
): boolean {
  const t = ctx.curTokens
  const centerY = rRect.top + rRect.height / 2
  const dragging = row.dragging() || row.row.classList.contains("knobs-active")
  const st = ctx.stretch(row.row, rRect, giveOf(row.row), cardClip, bodyClip)
  ctx.curClip = st.clip
  ctx.drawRowHover(row.row, st.rect, hovered || dragging, st.corners)
  const shown = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
  const tr = st.sx === 1 ? ctx.rectOf(row.track) : st.rect
  const [a = 0, b = 0] = ctx.morph(row.track, row.ratios(), row.wave.at - clock, dragging, tr)
  const tint = mixColor(
    mixColor(
      t.fillRest,
      t.fillHover,
      ctx.ease(row.row, "fillHover", hovered ? 1 : 0, ctx.hoverOmega(hovered)),
    ),
    t.fillActive,
    ctx.ease(row.row, "fill", dragging ? 1 : 0),
  )
  const corners = st.corners
  const x0 = tr.left + a * tr.width
  const x1 = tr.left + b * tr.width
  const smear = (i: number) =>
    ctx.curReduced
      ? 0
      : rangeSmear(Math.abs(ctx.morphVelocity(row.track, i)) * tr.width, t.rangeBlur)
  const [sLo, sHi] = [smear(0), smear(1)]
  if (x1 - x0 > 0.01 && shown > 0.005)
    ctx.pushPrim({
      x: x0 - sLo / 2,
      y: tr.top,
      w: x1 - x0 + (sLo + sHi) / 2,
      h: tr.height,
      color: withAlpha(tint, rowAlpha * shown),
      corners: [
        a < 0.001 ? corners[0] : 0,
        b > 0.999 ? corners[1] : 0,
        b > 0.999 ? corners[2] : 0,
        a < 0.001 ? corners[3] : 0,
      ],
      kind: 1,
      blurX: sLo,
      blurY: sHi,
    })
  const on = (x: number) => clamp(x, tr.left + 1.5, tr.right - 1.5)
  const gaps = [0, 0]
  row.thumbs.forEach((th, i) => {
    const held = ctx.isFocused(th) || (dragging && ctx.curActiveEl === th)
    const op = ctx.ease(th, "op", held ? 0.95 : hovered ? 0.5 : 0, 30)
    const sx = ctx.ease(th, "sx", held ? 1 : 0.25, 22)
    gaps[i] = Math.min(1, (op * shown) / 0.5)
    if (op * shown < 0.005) return
    const h = t.row - 12
    const cx = on(i === 0 ? x0 : x1)
    const w = 3 * sx
    ctx.pushPrim({
      x: cx - w / 2,
      y: centerY - h / 2,
      w,
      h,
      color: withAlpha(t.handle, rowAlpha * op * shown),
      radius: Math.min(w / 2, t.round),
      kind: 1,
    })
  })
  ctx.curClip = cardClip
  ctx.textGaps = gaps[0]! + gaps[1]! > 0.005 ? [on(x0), on(x1), gaps[0]!, gaps[1]!] : undefined
  ctx.drawRowLabel(row.labelEl, row.display, false, centerY, rowAlpha)
  if (!row.editing()) {
    const live = dragging || ctx.hasFocusVisible(row.row)
    const base = ctx.hot(row.read, live)
    const mark = t.readoutMark > 0 && row.isModified() ? 1 : 0
    const ink = cssMix(t.modified, base, ctx.ease(row.read, "mark", mark, 26) * t.readoutMark)
    ctx.valueText(row.read, centerY, withAlpha(ink, rowAlpha))
  }
  ctx.textGaps = undefined
  ctx.drawRowOverlay(row.row, st.rect, st.clip)
  return false
}

export function drawAngle(
  ctx: GpuDrawContext,
  row: GpuAngleRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
  clock: number,
) {
  const t = ctx.curTokens
  const centerY = rRect.top + rRect.height / 2
  const dragging = row.dragging() || row.row.classList.contains("knobs-active")
  ctx.drawRowHover(row.row, rRect, hovered)
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), centerY, rowAlpha)
  const live = ctx.isFocused(row.control) || dragging
  if (!row.editing()) ctx.valueText(row.read, centerY, withAlpha(ctx.hot(row.read, live), rowAlpha))
  const dr = ctx.rectOf(row.dial)
  const ring = ctx.ease(
    row.dial,
    "ring",
    live || (hovered && row.control.matches(":hover")) ? 1 : 0,
    30,
  )
  ctx.shape({
    x: dr.left,
    y: dr.top,
    w: dr.width,
    h: dr.height,
    radius: dr.width / 2,
    fill: withAlpha(t.segBg, rowAlpha),
    ring: -1,
    ringColor: withAlpha(cssMix(t.lineHi, t.line, ring), rowAlpha),
  })
  const cx = dr.left + dr.width / 2
  const cy = dr.top + dr.height / 2
  const [deg = 0] = ctx.morph(row.dial, [row.turn()], row.wave.at - clock, dragging, dr)
  const hand = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
  const len = dr.height * 0.32
  const rad = (deg * Math.PI) / 180
  if (hand > 0.005)
    ctx.pushLine(
      [cx, cy, cx + Math.sin(rad) * len, cy - Math.cos(rad) * len],
      withAlpha(t.accent, rowAlpha * hand),
      1.5,
    )
  ctx.pushPrim({
    x: cx - 1.5,
    y: cy - 1.5,
    w: 3,
    h: 3,
    color: withAlpha(t.accent, rowAlpha),
    radius: 1.5,
    kind: 1,
  })
  ctx.drawRowOverlay(row.row, rRect, cardClip)
}

export function drawSeed(
  ctx: GpuDrawContext,
  row: GpuSeedRow,
  rRect: DOMRect,
  cardClip: Clip,
  bodyClip: Clip,
  rowAlpha: number,
  hovered: boolean,
  clock: number,
): boolean {
  let anyMoving = false
  const tokens = ctx.curTokens
  const rowCenterY = rRect.top + rRect.height * 0.5
  const active = row.row.classList.contains("knobs-active")
  ctx.drawRowHover(row.row, rRect, hovered || active)
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), rowCenterY, rowAlpha)
  if (!row.editing()) {
    const ink = withAlpha(ctx.hot(row.control, active || ctx.isFocused(row.control)), rowAlpha)
    const right = ctx.rectOf(row.read).right + giveOf(row.read)
    if (row.mixed())
      ctx.drawText("—", right, rowCenterY, ink, {
        px: tokens.valueSize,
        align: "right",
        family: tokens.valueFamily,
        weight: tokens.fontWeight,
      })
    else anyMoving = ctx.drawPlaces(row.places, right, rowCenterY, ink, { clip: bodyClip, clock })
  }
  const { button, die } = row.die
  const dr = ctx.rectOf(button)
  const on = ctx.isHovered(button) || ctx.isFocused(button)
  ctx.drawRoundWash(dr, rowAlpha, ctx.wash(button, on))
  ctx.drawDie(die, dr, withAlpha(ctx.hot(button, on, tokens.dim), rowAlpha))
  ctx.drawRowOverlay(row.row, rRect, cardClip)
  return anyMoving
}

export function drawKeybind(
  ctx: GpuDrawContext,
  row: GpuKeybindRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
) {
  const centerY = rRect.top + rRect.height / 2
  ctx.drawRowHover(row.row, rRect, hovered || row.row.classList.contains("knobs-active"))
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), centerY, rowAlpha)
  ctx.drawKeyCap(row, centerY, rowAlpha, cardClip, true)
  ctx.drawRowOverlay(row.row, rRect, cardClip)
}

export function drawToolbar(
  ctx: GpuDrawContext,
  row: GpuToolbarRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hinting: boolean,
) {
  const t = ctx.curTokens
  for (const item of row.items) {
    const b = item.button
    const br = ctx.rectOf(b)
    if (br.width <= 0) continue
    const on = !b.disabled && (ctx.isHovered(b) || ctx.isFocused(b))
    const alpha =
      rowAlpha * ctx.ease(b, "dim", b.disabled ? t.disabledOpacity : 1, 30) * ctx.missed(b, hinting)
    const pressed =
      !b.disabled &&
      (b.classList.contains("knobs-pressed") || (ctx.curPanelHovered && b.matches(":active")))
    const k = ctx.ease(b, "press", pressed ? 0.96 : 1, 40)
    const wash = ctx.wash(b, on)
    const bg = cssMix(t.buttonHoverBg ?? t.surfaceHi, t.buttonBg ?? t.segBg, wash)
    const line = t.buttonLine
      ? cssMix(t.buttonHoverLine ?? t.buttonLine, t.buttonLine, wash)
      : t.buttonHoverLine
        ? withAlpha(t.buttonHoverLine, t.buttonHoverLine[3] * wash)
        : undefined
    const cx = br.left + br.width / 2
    const cy = br.top + br.height / 2
    const w = br.width * k
    const h = br.height * k
    ctx.shape({
      x: cx - w / 2,
      y: cy - h / 2,
      w,
      h,
      radius: Math.min(h / 2, t.buttonRadius ?? t.radiusMd),
      fill: withAlpha(bg, alpha),
      ...(line ? { ring: -1, ringColor: withAlpha(line, alpha) } : {}),
    })
    const ink = withAlpha(ctx.hot(b, on, t.buttonColor ?? t.label), alpha)
    const zoom = { scale: k, origin: [cx, cy] as const }
    if (item.iconEl && item.icon) {
      const ir = ctx.rectOf(item.iconEl as SVGElement)
      const at = new DOMRect(
        cx + (ir.left - cx) * k,
        cy + (ir.top - cy) * k,
        ir.width * k,
        ir.height * k,
      )
      ctx.drawIcon(item.icon, t.iconSm, at, ink, cardClip, k)
    }
    const lr = ctx.rectOf(item.label)
    const px = t.buttonFontSize ?? t.textControl
    const words = ctx.fit(item.label.textContent ?? "", lr.width + 1, px, t.labelWeight)
    if (lr.width > 0) ctx.drawText(words, lr.left, cy, ink, { px, weight: t.labelWeight, ...zoom })
    if (item.chip && item.chip.getClientRects().length) {
      const kr = ctx.rectOf(item.chip)
      ctx.drawText(item.chip.textContent ?? "", kr.left, cy, withAlpha(t.dim, alpha), {
        px: t.textCap,
        weight: t.fontWeight,
        track: 0.06,
        ...zoom,
      })
    }
  }
  ctx.drawSeparator(row.row, rRect, cardClip)
}

/** Paints a readout's ops (local px from `r`'s corner), clipped to it, as its canvas does. */
function drawPlotOps(
  ctx: GpuDrawContext,
  ops: readonly PlotOp[],
  r: DOMRect,
  clip: Clip,
  alpha: number,
) {
  const x0 = r.left
  const y0 = r.top
  const offset = (pts: readonly number[], from: number, to: number) => {
    const out: number[] = []
    for (let i = from; i < to; i += 2) out.push(pts[i]! + x0, pts[i + 1]! + y0)
    return out
  }
  const CHUNK = 48
  for (const op of ops) {
    if (op.t === "rect") {
      ctx.pushPrim({
        x: x0 + op.x,
        y: y0 + op.y,
        w: op.w,
        h: op.h,
        clip,
        color: withAlpha(op.color, alpha),
        radius: op.r ?? 0,
        kind: 1,
      })
    } else if (op.t === "dot") {
      ctx.shape({
        x: x0 + op.x - op.r,
        y: y0 + op.y - op.r,
        w: op.r * 2,
        h: op.r * 2,
        radius: op.r,
        fill: withAlpha(op.color, alpha),
        clip,
      })
    } else if (op.t === "line") {
      for (let i = 0; i < op.pts.length - 2; i += CHUNK - 2)
        ctx.pushLine(
          offset(op.pts, i, Math.min(op.pts.length, i + CHUNK)),
          withAlpha(op.color, alpha),
          op.width,
          clip,
        )
    } else {
      let top = Infinity
      for (let i = 1; i < op.pts.length; i += 2) top = Math.min(top, op.pts[i]!)
      for (let i = 0; i < op.pts.length - 2; i += CHUNK - 2) {
        const pts = offset(op.pts, i, Math.min(op.pts.length, i + CHUNK))
        if (!ctx.pushArea(pts, y0 + top, y0 + op.base, op.fade, withAlpha(op.color, alpha), clip))
          break
      }
    }
  }
}

function readoutFont(ctx: GpuDrawContext, font: ReadoutFont) {
  const t = ctx.curTokens
  return font === "value"
    ? { px: t.valueSize, weight: t.fontWeight, family: t.valueFamily }
    : font === "mono"
      ? { px: t.textMeta, weight: 400, family: t.monoFamily }
      : { px: t.textMeta, weight: t.fontWeight, family: t.fontFamily }
}

export function drawReadout(
  ctx: GpuDrawContext,
  row: GpuReadoutRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
) {
  const t = ctx.curTokens
  const view = row.view
  ctx.drawRowHover(row.row, rRect, hovered)
  const lr = ctx.rectOf(row.labelEl)
  if (lr.width > 0)
    ctx.drawRowLabel(row.labelEl, row.display, false, lr.top + lr.height / 2, rowAlpha, lr)
  for (const layer of view.layers()) {
    const r = layer.el.getBoundingClientRect()
    if (r.width <= 0 || !layer.ops.length) continue
    drawPlotOps(ctx, layer.ops, r, clipTo(cardClip, r), rowAlpha)
  }
  for (const b of view.buttons()) {
    if (b.alpha <= 0.005) continue
    const el = b.el
    const br = el.getBoundingClientRect()
    if (br.width <= 0) continue
    const a = rowAlpha * b.alpha
    const on = ctx.isHovered(el) || ctx.isFocused(el)
    const pressed = el.getAttribute("aria-checked") === "true"
    const radius = Math.min(br.height / 2, Math.min(t.radius, b.look === "pill" ? 1e4 : 5))
    const wash = ctx.wash(el, on)
    if (b.look === "pill")
      ctx.shape({
        x: br.left,
        y: br.top,
        w: br.width,
        h: br.height,
        radius,
        fill: withAlpha(t.accent, a),
        clip: cardClip,
      })
    else if (pressed || wash > 0.005)
      ctx.pushPrim({
        x: br.left,
        y: br.top,
        w: br.width,
        h: br.height,
        clip: cardClip,
        color: withAlpha(
          pressed ? t.surfaceHi : withAlpha(t.surface, 1.4),
          a * (pressed ? 1 : wash),
        ),
        radius,
        kind: 1,
      })
    const f = readoutFont(ctx, "meta")
    ctx.drawText(
      el.textContent ?? "",
      br.left + br.width / 2,
      br.top + br.height / 2,
      withAlpha(b.look === "pill" ? t.bg : pressed || on ? t.text : t.label, a),
      { ...f, align: "center", clip: cardClip },
    )
  }
  for (const item of view.texts()) {
    const r = item.el.getBoundingClientRect()
    if (r.width <= 0 && item.align === "left") continue
    const clip = item.clip ? clipTo(cardClip, item.clip.getBoundingClientRect()) : cardClip
    if (r.bottom < clip[1] || r.top > clip[3]) continue
    const f = readoutFont(ctx, item.font)
    const y = r.top + r.height / 2
    const tabular = item.font === "value"
    const widthOf = (text: string) =>
      tabular
        ? ctx.tabularWidth(text, f.px, f.weight, f.family)
        : ctx.atlas.measure(text, f.px, f.weight, f.family)
    let parts = item.parts
    if (parts.length === 1 && item.align === "left" && r.width > 0) {
      const text = parts[0]!.text
      if (ctx.domClipped(item.el, text, r.width))
        parts = [
          {
            text: ctx.fit(text, r.width + 0.5, f.px, f.weight, f.family, 0, true),
            color: parts[0]!.color,
          },
        ]
    }
    let x =
      item.align === "right" ? r.right - parts.reduce((w, p) => w + widthOf(p.text), 0) : r.left
    for (const part of parts) {
      if (!part.text) continue
      const color = withAlpha(part.color, rowAlpha)
      const natural = ctx.atlas.measure(part.text, f.px, f.weight, f.family)
      if (tabular && Math.abs(natural - widthOf(part.text)) > 0.25) {
        if (color[3] * ctx.curAlpha > 0.01) ctx.frameTexts.push(part.text)
        ctx.quietText = true
        for (const ch of part.text) {
          const digit = ch >= "0" && ch <= "9"
          const w = digit
            ? ctx.getDigitCellWidth(f.px, f.family, f.weight)
            : ctx.atlas.measure(ch, f.px, f.weight, f.family)
          if (ch !== " ") ctx.drawText(ch, x + w / 2, y, color, { ...f, align: "center", clip })
          x += w
        }
        ctx.quietText = false
      } else {
        ctx.drawText(part.text, x, y, color, { ...f, clip })
        x += natural
      }
    }
  }
  ctx.drawSeparator(row.row, rRect, cardClip)
}
