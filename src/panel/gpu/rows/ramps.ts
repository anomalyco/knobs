import { oklchToRgb } from "../../../core/color.js"
import { giveOf } from "../../give.js"
import type { GpuDrawContext } from "../chrome.js"
import { cssMix, type Rgba, withAlpha } from "../color.js"
import {
  at,
  type Clip,
  type GpuCurveRow,
  type GpuEasingRow,
  type GpuGradientRow,
  intersectClip,
  nudge,
  SNAP_OMEGA,
} from "../types.js"
import { drawColorStrips } from "./spring-color-point.js"

const lastHover = new WeakMap<
  HTMLElement,
  { readonly x: number; readonly y: number; readonly read: HTMLElement }
>()

export function drawEasing(
  ctx: GpuDrawContext,
  row: GpuEasingRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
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
  if (row.advance(ctx.frameNow)) ctx.easeMoving = true
  const mRect = nudge(ctx.rectOf(row.mini), giveOf(row.mini))
  const shown = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
  const accent = withAlpha(t.accent, rowAlpha * shown)
  ctx.pushLine(at(row.miniCurve(), mRect), accent, 1.5)
  ctx.readout(row.read, mRect.top + mRect.height / 2, withAlpha(t.label, rowAlpha))
  if (!body) return
  ctx.inBody(row.x, () => {
    const br = ctx.rectOf(row.box)
    const radius = t.radiusMd
    ctx.pushPrim({
      x: br.left,
      y: br.top,
      w: br.width,
      h: br.height,
      clip: body,
      color: withAlpha(t.segBg, rowAlpha),
      radius,
      kind: 1,
    })
    const g = at(row.guides(), br)
    if (g.length === 4) {
      const line = withAlpha(t.line, rowAlpha)
      for (const y of [g[1]!, g[3]!])
        ctx.pushLine([br.left + 12, y, br.right - 12, y], line, 1, body)
      ctx.pushLine(g, line, 1, body)
    }
    const arms = at(row.arms(), br)
    if (arms.length === 8) {
      const dim = withAlpha(t.dim, rowAlpha * shown)
      ctx.pushLine(arms.slice(0, 4), dim, 1, body)
      ctx.pushLine(arms.slice(4), dim, 1, body)
    }
    ctx.pushLine(at(row.curve(), br), accent, 1.5, body, ctx.curReduced ? 0 : row.blur())
    row.handles.forEach((h, i) => {
      if (arms.length !== 8 || shown < 0.005) return
      const activeHandle = ctx.isFocused(h) || (ctx.curPanelHovered && h.matches(":active"))
      const d = 12 * ctx.ease(h, "grab", activeHandle ? 1.2 : 1, 30)
      const cx = arms[i * 4 + 2]!
      const cy = arms[i * 4 + 3]!
      ctx.shape({
        x: cx - d / 2,
        y: cy - d / 2,
        w: d,
        h: d,
        radius: Math.min(d / 2, t.round),
        fill: withAlpha(t.bg, rowAlpha * shown),
        ring: -2,
        ringColor: accent,
        shadow: [0.3 * t.lift * shown, 3, 1],
        clip: body,
        smear: ctx.curReduced ? [0, 0] : row.smear(i),
      })
    })
    ctx.drawChips(row.chips, body, rowAlpha)
  })
}

export function drawGradient(
  ctx: GpuDrawContext,
  row: GpuGradientRow,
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
  const delay = row.wave.at - clock
  const snap = row.snap()
  const shown = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
  const mRect = nudge(ctx.rectOf(row.mini), giveOf(row.mini))
  if (row.advance(ctx.frameNow)) ctx.easeMoving = true
  const samples = row.samples()
  const rim = withAlpha(t.line, rowAlpha)
  ctx.pushRamp(mRect, samples, 0, t.radiusSm, rowAlpha * shown, rim, cardClip)
  for (const tick of row.ticks()) {
    const grow = tick.grow ?? 1
    if (grow < 0.02) continue
    ctx.pushPrim({
      x: mRect.left + tick.x - 0.5,
      y: mRect.bottom + 2,
      w: 1,
      h: 3 * grow,
      clip: cardClip,
      color: withAlpha(t.dim, rowAlpha * shown),
      kind: 1,
    })
  }
  ctx.readout(row.read, mRect.top + mRect.height / 2, withAlpha(t.label, rowAlpha))
  if (!body) return
  ctx.inBody(row.x, () => {
    const sr = ctx.rectOf(row.strip)
    const h = sr.height
    const inset = row.inset()
    ctx.pushRamp(sr, samples, inset, Math.min(h / 2, t.round), rowAlpha * shown, rim, body)
    const focused = ctx.isFocused(row.strip) || snap
    for (const hd of row.handles()) {
      const grow = hd.grow ?? 1
      if (grow < 0.02) continue
      const rgb = hd.rgb ?? [0, 0, 0]
      const scale = ctx.ease(
        hd.el,
        "scale",
        hd.leaving ? 0.6 : hd.selected ? (focused ? 1.12 : 1) : 0.78,
        30,
      )
      const fade = ctx.ease(hd.el, "leave", hd.leaving ? 0.35 : 1, 40)
      const k = scale * grow
      const ph = (h - 4) * k
      const pw = Math.round(h * 0.42) * k
      const fill: Rgba = [rgb[0], rgb[1], rgb[2], rowAlpha * shown * fade]
      if (shown * fade < 0.005) continue
      ctx.shape({
        smear: ctx.curReduced ? [0, 0] : (hd.smear ?? [0, 0]),
        x: sr.left + hd.x - pw / 2,
        y: sr.top + hd.y - ph / 2,
        w: pw,
        h: ph,
        radius: Math.min(pw / 2, t.round),
        fill,
        ring: 2,
        ringColor: withAlpha(t.thumb, rowAlpha * shown * fade),
        shadow: [0.4 * t.lift * shown * fade, 4, 1],
        clip: body,
      })
    }
    const col = row.color()
    const target = oklchToRgb(col)
    const key = row.strips[0]?.track ?? row.strip
    const omega = snap ? SNAP_OMEGA : 30
    const rgb: Rgba = [
      ctx.ease(key, "r", target[0], omega),
      ctx.ease(key, "g", target[1], omega),
      ctx.ease(key, "b", target[2], omega),
      rowAlpha * shown,
    ]
    drawColorStrips(ctx, row.strips, col, rgb, body, rowAlpha, shown, delay)
    ctx.drawChips(row.chips, body, rowAlpha)
  })
}

export function drawCurve(
  ctx: GpuDrawContext,
  row: GpuCurveRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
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
  if (row.advance(ctx.frameNow)) ctx.easeMoving = true
  const snap = row.snap()
  const shown = ctx.ease(row.row, "mixed", row.row.classList.contains("knobs-mixed") ? 0 : 1, 40)
  const accent = withAlpha(t.accent, rowAlpha * shown)
  const mRect = nudge(ctx.rectOf(row.mini), giveOf(row.mini))
  ctx.pushLine(at(row.miniCurve(), mRect), accent, 1.5)
  ctx.readout(row.read, mRect.top + mRect.height / 2, withAlpha(t.label, rowAlpha))
  if (!body) return
  ctx.inBody(row.x, () => {
    const gr = ctx.rectOf(row.graph)
    ctx.pushPrim({
      x: gr.left,
      y: gr.top,
      w: gr.width,
      h: gr.height,
      clip: body,
      color: withAlpha(t.segBg, rowAlpha),
      radius: t.radiusMd,
      kind: 1,
    })
    const clip = intersectClip(body, [gr.left, gr.top, gr.right, gr.bottom])
    const grid = row.grid()
    const line = withAlpha(t.line, rowAlpha)
    for (let i = 0; i + 3 < grid.length; i += 4)
      ctx.pushLine(
        [gr.left + grid[i]!, gr.top + grid[i + 1]!, gr.left + grid[i + 2]!, gr.top + grid[i + 3]!],
        line,
        1,
        clip,
      )
    ctx.pushLine(at(row.curve(), gr), accent, 1.5, clip, ctx.curReduced ? 0 : row.blur())
    const hover = row.hover()
    if (hover) lastHover.set(row.graph, hover)
    const last = lastHover.get(row.graph)
    const lit = ctx.ease(row.graph, "hover", hover ? 1 : 0, 30)
    if (last && lit > 0.005) {
      const ink = withAlpha(t.lineHi, rowAlpha * lit)
      ctx.pushPrim({
        x: gr.left + last.x - 0.5,
        y: gr.top,
        w: 1,
        h: gr.height,
        clip,
        color: ink,
        kind: 1,
      })
      ctx.pushPrim({
        x: gr.left,
        y: gr.top + last.y - 0.5,
        w: gr.width,
        h: 1,
        clip,
        color: ink,
        kind: 1,
      })
      ctx.shape({
        x: gr.left + last.x - 2.5,
        y: gr.top + last.y - 2.5,
        w: 5,
        h: 5,
        radius: 2.5,
        fill: withAlpha(t.accent, rowAlpha * lit),
        clip,
      })
    }
    const focused = ctx.isFocused(row.graph) || snap
    for (const hd of row.handles()) {
      const grow = hd.grow ?? 1
      if (grow < 0.02) continue
      const sel = ctx.ease(hd.el, "sel", hd.selected ? 1 : 0, 40)
      const scale = ctx.ease(
        hd.el,
        "scale",
        hd.leaving ? 0.7 : hd.selected && focused ? 1.2 : 1,
        30,
      )
      const fade = ctx.ease(hd.el, "leave", hd.leaving ? 0.35 : 1, 40) * shown
      if (fade < 0.005) continue
      const d = 10 * scale * grow
      const [bx, by] = ctx.curReduced ? [0, 0] : (hd.smear ?? [0, 0])
      ctx.shape({
        x: gr.left + hd.x - d / 2,
        y: gr.top + hd.y - d / 2,
        w: d,
        h: d,
        radius: Math.min(d / 2, t.round),
        fill: withAlpha(cssMix(t.accent, t.bg, sel), rowAlpha * fade),
        ring: -2,
        ringColor: withAlpha(t.accent, rowAlpha * fade),
        shadow: [0.3 * t.lift * fade, 3, 1],
        clip,
        smear: [bx, by],
      })
    }
    if (last && lit > 0.005) {
      const rr = last.read.getBoundingClientRect()
      ctx.pushPrim({
        x: rr.left,
        y: rr.top,
        w: rr.width,
        h: rr.height,
        clip,
        color: withAlpha(t.bg, rowAlpha * lit),
        radius: t.radiusSm,
        kind: 1,
      })
      ctx.drawText(
        last.read.textContent ?? "",
        rr.right - 5,
        rr.top + rr.height / 2,
        withAlpha(t.label, rowAlpha * lit),
        { px: t.valueSize, family: t.valueFamily, weight: t.fontWeight, align: "right", clip },
      )
    }
    ctx.drawChips(row.chips, body, rowAlpha)
  })
}
