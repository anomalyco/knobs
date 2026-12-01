import { giveOf } from "../../give.js"
import { HEAD_DOT } from "../../head-dot.js"
import { clamp, POP_MS, popScale, settleScale, trailScale } from "../../motion.js"
import { liveThumb } from "../../thumb.js"
import type { GpuDrawContext } from "../chrome.js"
import { cssMix, mixColor, withAlpha } from "../color.js"
import {
  type Clip,
  clipTo,
  type GpuActionRow,
  type GpuChoiceRow,
  type GpuKnobRow,
  type GpuSubheadRow,
  type GpuTextRow,
  type GpuToggleRow,
} from "../types.js"

export function drawKnobRow(
  ctx: GpuDrawContext,
  row: GpuKnobRow,
  rRect: DOMRect,
  cardClip: Clip,
  bodyClip: Clip,
  rowAlpha: number,
  hovered: boolean,
  reducedMotion: boolean,
  dt: number,
  clock: number,
): boolean {
  let anyMoving = false
  const tokens = ctx.curTokens
  const rowCenterY = rRect.top + rRect.height * 0.5
  const sl = row.slider
  const rolling =
    !reducedMotion &&
    sl.digitPlaces.some(
      (d) => !d.wheel.resting(clock) || !d.presence.resting(clock) || clock - d.enterAt < d.enterMs,
    )
  if (rolling) anyMoving = true
  // Focused, unless the pointer has another row meanwhile (one row lit at a time).
  const focused = ctx.isFocused(sl.track) && !(ctx.curPointerRow && !hovered)
  const dragging = sl.isDragging()
  // A mixed value (a multi-selection whose items differ) shows no fill and reads "—".
  const mixed = row.row.closest(".knobs-mixed") !== null
  const shownFill = ctx.ease(row.row, "mixed", mixed ? 0 : 1, 40)
  // The handle follows the same states as its CSS (hover, keyboard focus, drag).
  sl.handleSpring.set(
    mixed
      ? 0
      : dragging
        ? 1
        : hovered || focused
          ? Math.max(0.65, tokens.handleRest)
          : tokens.handleRest,
  )
  sl.fillSpring.omega = tokens.fillOmega
  sl.fillSpring.zeta = tokens.fillZeta
  for (const sp of [sl.fillSpring, sl.handleSpring]) {
    if (reducedMotion) sp.snap(sp.target)
    else {
      sp.step(dt)
      if (!sp.resting) anyMoving = true
    }
  }

  // Past an end the row stretches like rubber, past its card's edge (see drawStretch).
  const st = ctx.stretch(row.row, rRect, giveOf(sl.element), cardClip, bodyClip)
  ctx.curClip = st.clip
  ctx.drawRowHover(row.row, st.rect, hovered || dragging, st.corners)

  // Edge blur (--k-motion-blur): a smear as wide as the edge's speed, like the DOM's.
  const edgeSpeed =
    Math.max(Math.abs(sl.fillSpring.v), Math.abs(sl.velocity.velocity[0])) * rRect.width
  const blurX = reducedMotion ? 0 : Math.min(28, edgeSpeed * 0.022 * tokens.motionBlur)
  if (blurX > 0) anyMoving = true
  const fillTint = mixColor(
    mixColor(
      tokens.fillRest,
      tokens.fillHover,
      ctx.ease(row.row, "fillHover", hovered ? 1 : 0, ctx.hoverOmega(hovered)),
    ),
    tokens.fillActive,
    ctx.ease(row.row, "fill", dragging ? 1 : 0),
  )
  // Ticks and the handle fade where the text sits: the zone follows the readout's width
  // (and the lock beside it).
  const digitsText = sl.getDigitsText()
  const lock = ctx.curLocks?.get(sl.label)
  const locked = lock?.dataset.on === "true"
  const vRect = ctx.rectOf(
    sl.valueButton,
    digitsText.length * 2 + (locked ? 1 : 0) + (mixed ? 64 : 0),
  )
  const lRect = ctx.rectOf(sl.label)
  // A row accessory just after the label keeps the ticks clear of it too.
  const slot = sl.label.nextElementSibling as HTMLElement | null
  const slotRect = slot?.classList.contains("knobs-accessory") ? ctx.rectOf(slot) : null
  const labelEnd = slotRect && slotRect.width > 0 ? slotRect.right : lRect.right
  const zone = ctx.ease(
    row.row,
    "zone",
    vRect.width > 0 ? rRect.right - vRect.left : undefined,
    28,
    1,
    0.1,
  )
  const notch = ctx.ease(
    row.row,
    "notch",
    sl.isMagnetized()
      ? 0.95
      : !(hovered || focused || dragging)
        ? 0
        : row.isModified()
          ? 0.55
          : 0.38,
    22,
  )

  const baseRatio = sl.baseRatio
  const baseNotch = ctx.ease(
    row.row,
    "baseNotch",
    baseRatio === undefined
      ? 0
      : sl.heldDetent() === "base"
        ? 0.95
        : !(hovered || focused || dragging)
          ? 0
          : 0.38,
    22,
  )
  const ruler = ctx.ease(row.row, "ruler", sl.rulerDepth(), 26)
  if (ruler > 0.005) anyMoving = true
  const settleAge = clock - sl.settledAt
  if (settleAge < POP_MS) anyMoving = true

  ctx.pushPrim({
    x: st.rect.left,
    y: st.rect.top,
    w: st.rect.width,
    h: st.rect.height,
    color: withAlpha(fillTint, rowAlpha * shownFill),
    color2: withAlpha(tokens.handle, rowAlpha),
    corners: st.corners,
    glowOrBlur: tokens.glowStrength,
    strokeWidth: tokens.round > 0 ? 1 : 0,
    kind: 2,
    blurX,
    blurY: tokens.handleInset,
    turn: st.sx,
    p0: sl.fillSpring.x,
    p1: sl.handleSpring.x,
    p2: sl.tickCount,
    p3: ctx.ease(row.row, "ticks", dragging ? 1 : hovered || focused ? 0.7 : 0) * shownFill,
    aux: [zone, sl.notchRatio, notch * shownFill, labelEnd - rRect.left],
    aux2: withAlpha(tokens.accent, rowAlpha),
    more: [
      ruler * shownFill,
      reducedMotion ? 1 : settleScale(settleAge),
      baseRatio ?? 0,
      baseNotch * shownFill,
    ],
  })

  ctx.curClip = cardClip
  ctx.drawRowLabel(sl.label, row.display, false, rowCenterY, rowAlpha, lRect)

  // While the value is edited, its DOM field sits over the digits; the unit stays drawn.
  const editing = sl.isEditing()
  if (mixed && !editing) {
    const valCol = withAlpha(ctx.hot(sl.valueButton, dragging || focused), rowAlpha)
    const dashW = ctx.drawText("—", vRect.right, rowCenterY, valCol, {
      px: tokens.valueSize,
      weight: tokens.fontWeight,
      align: "right",
      family: tokens.valueFamily,
    })
    const mark =
      tokens.readoutMark > 0 ? ctx.ease(row.row, "mark", row.isModified() ? 1 : 0, 26, 0.6) : 0
    if (mark > 0.005) {
      const r = 2.5 * Math.max(0, Math.min(1.2, mark))
      ctx.shape({
        x: vRect.right - dashW - 6 - 2.5 - r,
        y: rowCenterY - r,
        w: r * 2,
        h: r * 2,
        radius: r,
        fill: withAlpha(tokens.modified, rowAlpha * clamp(mark, 0, 1)),
        clip: bodyClip,
      })
    }
  } else {
    const unitText = sl.getUnitText()
    const valCol = withAlpha(ctx.hot(sl.valueButton, dragging || focused), rowAlpha)
    const mark =
      tokens.readoutMark > 0 ? ctx.ease(row.row, "mark", row.isModified() ? 1 : 0, 26, 0.6) : 0
    const ink = mark > 0.005 ? cssMix(tokens.modified, valCol, clamp(mark, 0, 1)) : valCol
    const unitInk = withAlpha(ink, rowAlpha)
    const valPx = tokens.valueSize
    let rightEdge = vRect.right
    const popAge = clock - sl.poppedAt
    const pop = reducedMotion ? 1 : popScale(popAge)
    if (popAge < POP_MS) anyMoving = true
    const zoom = { scale: pop, origin: [rightEdge, rowCenterY] as const }
    if (unitText) {
      rightEdge -=
        ctx.drawText(
          unitText,
          rightEdge,
          rowCenterY,
          tokens.unitColor ? withAlpha(tokens.unitColor, rowAlpha) : unitInk,
          {
            px: valPx,
            weight: tokens.fontWeight,
            align: "right",
            family: tokens.valueFamily,
            ...zoom,
          },
        ) + tokens.unitGap
    }

    const digitsW = ctx.tabularWidth(digitsText, valPx, tokens.fontWeight, tokens.valueFamily)
    if (mark > 0.005) {
      const r = 2.5 * Math.max(0, Math.min(1.2, mark))
      const cx = rightEdge - digitsW - 6 - 2.5
      ctx.shape({
        x: cx - r,
        y: rowCenterY - r,
        w: r * 2,
        h: r * 2,
        radius: r,
        fill: withAlpha(tokens.modified, rowAlpha * clamp(mark, 0, 1)),
        clip: bodyClip,
      })
    }
    if (!editing) {
      anyMoving =
        ctx.drawPlaces(sl.digitPlaces, rightEdge, rowCenterY, ink, {
          text: digitsText,
          clip: cardClip,
          bounds: [rRect.left, rRect.right],
          ...zoom,
          clock,
        }) || anyMoving
    }
  }
  ctx.drawRowOverlay(row.row, st.rect, st.clip)
  return anyMoving
}

export function drawChoiceRow(
  ctx: GpuDrawContext,
  row: GpuChoiceRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
  reducedMotion: boolean,
  clock: number,
): boolean {
  const tokens = ctx.curTokens
  const rowCenterY = rRect.top + rRect.height * 0.5
  if (row.menu && row.row.dataset.display === "menu") {
    ctx.drawRowHover(row.row, rRect, hovered || row.row.classList.contains("knobs-active"))
    ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), rowCenterY, rowAlpha)
    const b = row.menu.button
    const valueEl = row.menu.valueEl
    const br = ctx.rectOf(b)
    const open = b.getAttribute("aria-expanded") === "true"
    const panned = row.row.classList.contains("knobs-active")
    const on = ctx.isHovered(b) || ctx.isFocused(b) || open || panned
    const wash = ctx.wash(b, on)
    ctx.pushPrim({
      x: br.left,
      y: br.top,
      w: br.width,
      h: br.height,
      color: withAlpha(cssMix(tokens.surfaceHi, tokens.segBg, wash), rowAlpha),
      color2: tokens.accent,
      radius: tokens.radiusMd,
      glowOrBlur: tokens.glowStrength * 8,
      kind: 1,
    })
    const vr = ctx.rectOf(valueEl)
    ctx.drawText(
      ctx.fit(valueEl.textContent ?? "", vr.width + 1, tokens.textControl, tokens.labelWeight),
      vr.left + giveOf(valueEl),
      rowCenterY,
      withAlpha(ctx.hot(b, on), rowAlpha),
      { px: tokens.textControl, weight: tokens.labelWeight, clip: cardClip },
    )
    const caret = b.querySelector("svg")
    if (caret)
      ctx.drawIcon(
        "caret",
        tokens.iconSm - 2,
        ctx.rectOf(caret),
        withAlpha(ctx.hot(b, on, tokens.dim, tokens.label), rowAlpha),
        cardClip,
      )
    ctx.drawRowOverlay(row.row, rRect, cardClip)
    return false
  }

  ctx.drawRowHover(row.row, rRect, hovered || row.row.classList.contains("knobs-active"))
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), rowCenterY, rowAlpha)
  const moving = ctx.drawSeg(row.segEl, row.buttons, row.pill, {
    delay: row.wave.at - clock,
    alpha: rowAlpha,
    reducedMotion,
  })
  ctx.drawRowOverlay(row.row, rRect, cardClip)
  return moving
}

export function drawToggleRow(
  ctx: GpuDrawContext,
  row: GpuToggleRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
  reducedMotion: boolean,
  dt: number,
  clock: number,
): boolean {
  let anyMoving = false
  const tokens = ctx.curTokens
  const rowCenterY = rRect.top + rRect.height * 0.5
  const tRect = ctx.rectOf(row.toggleEl)
  const checked = row.toggleEl.getAttribute("aria-checked")
  const on = checked === "true"
  const pressed = ctx.curPanelHovered && row.toggleEl.matches(":active")
  const pad = tokens.trayPad
  const d = tRect.height - pad * 2
  const travel = tRect.width - pad * 2 - d
  const at = checked === "mixed" ? travel / 2 : on ? travel : 0
  const from = pad + at - (pressed && on ? 4 : 0)
  const to = pad + at + d + (pressed && !on ? 4 : 0)
  const th = row.thumb
  const held = liveThumb(row.toggleEl)
  if (held) th.snap(held[0], held[1])
  else if (reducedMotion || th.end.x - th.start.x <= 1) th.snap(from, to)
  else {
    th.to(from, to, row.wave.at - clock, trailScale(tokens.blurStrength)).step(dt)
    if (!th.resting) anyMoving = true
  }

  ctx.drawRowHover(row.row, rRect, hovered || row.row.classList.contains("knobs-active"))
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), rowCenterY, rowAlpha)

  const waiting = clock < row.wave.at
  if (waiting) anyMoving = true
  const prog = ctx.ease(row.toggleEl, "on", waiting ? undefined : on ? 1 : 0, 22)
  ctx.pushPrim({
    x: tRect.left,
    y: tRect.top,
    w: tRect.width,
    h: tRect.height,
    color: withAlpha(mixColor(tokens.toggleTrack, tokens.accent, prog), rowAlpha),
    color2: withAlpha(mixColor(tokens.thumb, tokens.toggleThumb, prog), rowAlpha),
    glowOrBlur: tokens.glowStrength,
    radius: tokens.round,
    strokeWidth: tokens.lift,
    kind: 4,
    p0: prog,
    p2: th.start.x,
    p3: th.end.x,
  })
  ctx.drawRowOverlay(row.row, rRect, cardClip)
  return anyMoving
}

export function drawActionRow(
  ctx: GpuDrawContext,
  row: GpuActionRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
) {
  const tokens = ctx.curTokens
  const rowCenterY = rRect.top + rRect.height * 0.5
  const b = row.button
  const on =
    (row.keys ? ctx.isHovered(b) : hovered) ||
    ctx.isFocused(b) ||
    b.classList.contains("knobs-pressed")
  ctx.drawRowHover(row.row, rRect, hovered || row.row.classList.contains("knobs-active"))
  const br = ctx.rectOf(b)
  const rest = tokens.buttonColor ?? tokens.text
  if (tokens.boxed) ctx.drawButtonBox(b, br, on, rowAlpha, cardClip)
  ctx.drawText(
    b.textContent ?? "",
    br.left + (tokens.boxed ? 10 : tokens.inset),
    rowCenterY,
    withAlpha(ctx.hot(b, on, rest, tokens.boxed ? tokens.text : tokens.accent), rowAlpha),
    {
      px: tokens.buttonFontSize ?? tokens.textControl + 0.5,
      weight: tokens.labelWeight,
      clip: tokens.boxed ? clipTo(cardClip, br) : cardClip,
    },
  )
  if (row.keys)
    ctx.drawKeyCap(
      row.keys,
      rowCenterY,
      rowAlpha,
      cardClip,
      !row.keys.chip.hasAttribute("data-static"),
    )
  ctx.drawRowOverlay(row.row, rRect, cardClip)
}

export function drawSubheadRow(
  ctx: GpuDrawContext,
  row: GpuSubheadRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
) {
  const tokens = ctx.curTokens
  const rowCenterY = rRect.top + rRect.height * 0.5
  ctx.drawRowHover(row.row, rRect, hovered)
  const lr = ctx.rectOf(row.labelEl)
  ctx.drawText(
    ctx.fit(row.display, lr.width - HEAD_DOT + 1, tokens.textMeta, tokens.titleWeight),
    lr.left,
    rowCenterY,
    withAlpha(tokens.label, rowAlpha),
    { px: tokens.textMeta, weight: tokens.titleWeight },
  )
  ctx.drawHeadDot(row.labelEl, row.isModified(), rowCenterY, rowAlpha)
  ctx.drawCaret(
    row.caret,
    row.row.getAttribute("aria-expanded") === "true",
    withAlpha(ctx.hot(row.caret, hovered, tokens.dim, tokens.label), rowAlpha),
  )
  ctx.drawRowOverlay(row.row, rRect, cardClip)
}

export function drawTextRow(
  ctx: GpuDrawContext,
  row: GpuTextRow,
  rRect: DOMRect,
  cardClip: Clip,
  rowAlpha: number,
  hovered: boolean,
) {
  const rowCenterY = rRect.top + rRect.height * 0.5
  const top = row.row.hasAttribute("data-multiline")
  const labelY = top ? ctx.rectOf(row.labelEl).top + ctx.rectOf(row.labelEl).height / 2 : rowCenterY
  ctx.drawRowHover(row.row, rRect, hovered || row.row.classList.contains("knobs-active"))
  ctx.drawRowLabel(row.labelEl, row.display, row.isModified(), labelY, rowAlpha)
  ctx.drawRowOverlay(row.row, rRect, cardClip)
}
