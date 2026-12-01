import { maxChroma, oklchToRgb } from "../../../core/color.js"
import { stretchAt } from "../../feel.js"
import { giveOf } from "../../give.js"
import type { GpuDrawContext } from "../chrome.js"
import { type Rgba, withAlpha } from "../color.js"
import {
  at,
  type Clip,
  type GpuColorRow,
  type GpuPointRow,
  type GpuSpringRow,
  type GpuStrip,
  intersectClip,
} from "../types.js"

export function drawSpring(
  ctx: GpuDrawContext,
  row: GpuSpringRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  clock: number,
) {
  const t = ctx.curTokens
  ctx.drawSeparator(row.row, rRect, cardClip)
  const box = ctx.rectOf(row.box)
  const bar = t.rowGap > 0
  ctx.pushPrim({
    x: box.left,
    y: box.top,
    w: box.width,
    h: box.height,
    color: withAlpha(bar ? t.surface : t.segBg, rowAlpha),
    radius: bar ? t.radius : t.radiusSm,
    kind: 1,
  })
  const clip = intersectClip(cardClip, [box.left, box.top, box.right, box.bottom])
  const inset = t.curveInset
  for (const y of row.guides()) {
    if (!t.curveDashed) {
      ctx.pushLine(
        [box.left + inset, box.top + y, box.right - inset, box.top + y],
        withAlpha(t.line, rowAlpha),
        1,
        clip,
      )
      continue
    }
    // 4 px dashes, 4 px apart, as the DOM's stroke-dasharray draws them.
    for (let x = box.left + inset; x < box.right - inset; x += 8)
      ctx.pushLine(
        [x, box.top + y, Math.min(x + 4, box.right - inset), box.top + y],
        withAlpha(t.lineHi, rowAlpha),
        1,
        clip,
      )
  }
  const curve = ctx.morph(row.box, row.curve(), row.wave.at - clock, row.snap(), box)
  ctx.pushLine(at(curve, box), withAlpha(t.accent, rowAlpha), 1.5, clip)
  const run = row.dot()
  if (!run || ctx.curReduced || t.curveDot <= 0) return
  const p = (clock - run.at) / run.ms
  if (p > 1) return
  ctx.easeMoving = true
  if (p < 0) return
  const n = run.frames.length / 2 - 1
  const i = Math.min(n - 1, Math.floor(p * n))
  const f = p * n - i
  const dx = run.frames[i * 2]! + (run.frames[i * 2 + 2]! - run.frames[i * 2]!) * f
  const dy = run.frames[i * 2 + 1]! + (run.frames[i * 2 + 3]! - run.frames[i * 2 + 1]!) * f
  const fade = p < 0.06 ? p / 0.06 : p > 0.88 ? (1 - p) / 0.12 : 1
  ctx.shape({
    x: box.left + dx - 2.5,
    y: box.top + dy - 2.5,
    w: 5,
    h: 5,
    radius: 2.5,
    fill: withAlpha(t.accent, fade * rowAlpha * t.curveDot),
    glow: t.glowStrength * 8,
    glowColor: withAlpha(t.accent, fade * rowAlpha * t.curveDot),
    clip,
  })
}

/** A colour's hue, chroma and lightness strips, their thumbs filled with `rgb`. */
export function drawColorStrips(
  ctx: GpuDrawContext,
  strips: readonly GpuStrip[],
  col: { l: number; c: number; h: number },
  rgb: Rgba,
  body: Clip,
  rowAlpha: number,
  shown: number,
  delay: number,
) {
  const t = ctx.curTokens
  const maxC = maxChroma(col.l, col.h)
  for (const s of strips) {
    const tr = ctx.rectOf(s.track)
    if (tr.bottom < body[1] || tr.top > body[3]) continue
    const lineY = tr.top + tr.height / 2
    const lr = ctx.rectOf(s.label)
    ctx.drawText(s.label.textContent ?? "", lr.left, lineY, withAlpha(t.dim, rowAlpha), {
      px: t.textCap,
      weight: t.titleWeight,
      align: "left",
      clip: body,
    })
    ctx.readout(s.read, lineY, withAlpha(t.label, rowAlpha), body)
    // Past an end the strip stretches like rubber, its far end anchored.
    const give = giveOf(s.track)
    const sr = ctx.stretchRect(tr, give, 0, true)
    const h = tr.height
    ctx.pushPrim({
      x: sr.left,
      y: sr.top,
      w: sr.width,
      h: sr.height,
      clip: body,
      color: [1, 1, 1, rowAlpha],
      color2: withAlpha(t.line, rowAlpha),
      kind: 9,
      radius: Math.min(h / 2, t.round),
      p0: s.mode,
      p1: h / 2,
      aux: [col.l, s.mode === 0 ? Math.max(col.c, 0.06) : col.c, col.h, maxC],
    })
    const [mx] = ctx.morph(s.track, [s.thumbX()], delay, s.dragging(), tr)
    const x = stretchAt(mx!, give, tr.width)
    const lift = s.dragging() || ctx.isFocused(s.track)
    const d = (h + 2) * ctx.ease(s.track, "grab", lift ? 1.1 : 1, 30)
    if (shown < 0.005) continue
    ctx.shape({
      x: tr.left + x - d / 2,
      y: lineY - d / 2,
      w: d,
      h: d,
      radius: Math.min(d / 2, t.round),
      fill: rgb,
      ring: 2,
      ringColor: withAlpha(t.thumb, rowAlpha * shown),
      shadow: [0.4 * t.lift * shown, 4, 1],
      clip: body,
    })
  }
}

export function drawColor(
  ctx: GpuDrawContext,
  row: GpuColorRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  clock: number,
) {
  const t = ctx.curTokens
  ctx.drawSeparator(row.row, rRect, cardClip)
  const { bodyClip: body } = ctx.drawHead(
    row.row,
    row.x,
    row.display,
    row.isModified(),
    cardClip,
    rowAlpha,
  )
  const col = row.color()
  const target = oklchToRgb(col)
  const waiting = clock < row.wave.at
  if (waiting) ctx.easeMoving = true
  const shown = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
  const rgb: Rgba = [
    ctx.ease(row.swatch, "r", waiting ? undefined : target[0], 30),
    ctx.ease(row.swatch, "g", waiting ? undefined : target[1], 30),
    ctx.ease(row.swatch, "b", waiting ? undefined : target[2], 30),
    rowAlpha * shown,
  ]
  const sw = ctx.rectOf(row.swatch)
  const centerY = sw.top + sw.height / 2
  ctx.shape({
    x: sw.left,
    y: sw.top,
    w: sw.width,
    h: sw.height,
    radius: t.radiusSm,
    fill: rgb,
    ring: -1,
    ringColor: withAlpha(t.line, rowAlpha),
  })
  ctx.readout(row.read, centerY, withAlpha(t.label, rowAlpha))
  if (!body) return
  ctx.inBody(row.x, () =>
    drawColorStrips(ctx, row.strips, col, rgb, body, rowAlpha, shown, row.wave.at - clock),
  )
}

export function drawPoint(
  ctx: GpuDrawContext,
  row: GpuPointRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  clock: number,
) {
  const t = ctx.curTokens
  ctx.drawSeparator(row.row, rRect, cardClip)
  const { hRect, bodyClip: body } = ctx.drawHead(
    row.row,
    row.x,
    row.display,
    row.isModified(),
    cardClip,
    rowAlpha,
  )
  ctx.readout(row.read, hRect.top + hRect.height / 2, withAlpha(t.label, rowAlpha))
  if (!body) return
  ctx.inBody(row.x, () => {
    const rest = ctx.rectOf(row.pad)
    const [gx, gy] = row.stretch()
    const pr = ctx.stretchRect(rest, gx, gy, false)
    const radius = t.radiusMd
    const clip = intersectClip(body, [pr.left, pr.top, pr.right, pr.bottom])
    ctx.pushPrim({
      x: pr.left,
      y: pr.top,
      w: pr.width,
      h: pr.height,
      clip: body,
      color: withAlpha(t.segBg, rowAlpha),
      radius,
      kind: 1,
    })
    const active = row.dragging()
    const [mx, my] = ctx.morph(row.pad, row.puck(), row.wave.at - clock, active, rest)
    const px = stretchAt(mx!, gx, rest.width)
    const py = stretchAt(my!, gy, rest.height)
    const shown = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
    const line = withAlpha(t.line, rowAlpha * shown)
    ctx.pushPrim({
      x: pr.left + px - 0.5,
      y: pr.top,
      w: 1,
      h: pr.height,
      clip,
      color: line,
      kind: 1,
    })
    ctx.pushPrim({
      x: pr.left,
      y: pr.top + py - 0.5,
      w: pr.width,
      h: 1,
      clip,
      color: line,
      kind: 1,
    })
    const [hx0, hy0] = row.home()
    const hx = stretchAt(hx0, gx, rest.width)
    const hy = stretchAt(hy0, gy, rest.height)
    ctx.shape({
      x: pr.left + hx - 3.5,
      y: pr.top + hy - 3.5,
      w: 7,
      h: 7,
      radius: 3.5,
      fill: [0, 0, 0, 0],
      ring: -1,
      ringColor: withAlpha(t.dim, rowAlpha),
      clip,
    })
    const lift = active || ctx.isFocused(row.pad)
    const d = 12 * ctx.ease(row.pad, "grab", lift ? 1.2 : 1, 30)
    if (shown < 0.005) return
    ctx.shape({
      x: pr.left + px - d / 2,
      y: pr.top + py - d / 2,
      w: d,
      h: d,
      radius: Math.min(d / 2, t.round),
      fill: withAlpha(t.accent, rowAlpha * shown),
      ring: 1.5,
      ringColor: withAlpha(t.bg, rowAlpha * shown),
      glow: t.glowStrength * 10,
      glowColor: withAlpha(t.accent, 0.5 * rowAlpha * shown),
      clip,
    })
  })
}
