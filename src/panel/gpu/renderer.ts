import { MOTION } from "../../core/motion.js"
import { clamp } from "../motion.js"
import { getRevealVersion, isAnyRevealing, isRevealing, isRevealingIn } from "../reveal.js"
import { GpuChrome } from "./chrome.js"
import { cssMix, readPanelTokens, withAlpha } from "./color.js"
import {
  drawAngle,
  drawKeybind,
  drawRange,
  drawReadout,
  drawSeed,
  drawToolbar,
  drawVec,
} from "./rows/inspector-readouts.js"
import { drawCurve, drawEasing, drawGradient } from "./rows/ramps.js"
import {
  drawActionRow,
  drawChoiceRow,
  drawKnobRow,
  drawSubheadRow,
  drawTextRow,
  drawToggleRow,
} from "./rows/slider.js"
import { drawColor, drawPoint, drawSpring } from "./rows/spring-color-point.js"
import {
  type Clip,
  getEffectiveClipRect,
  type GpuOverlayHandle,
  HEAD_FADE,
  intersectClip,
  LAYOUT_TOKENS,
  SNAP_OMEGA,
} from "./types.js"

export {
  type GpuActionRow,
  type GpuAngleRow,
  type GpuCell,
  type GpuChoiceRow,
  type GpuColorRow,
  type GpuCurveRow,
  type GpuEasingRow,
  type GpuExpander,
  type GpuGradientRow,
  type GpuGroupBinding,
  type GpuKeybindRow,
  type GpuKeyCap,
  type GpuKnobRow,
  type GpuOverlayHandle,
  type GpuPanelBinding,
  type GpuPointRow,
  type GpuRampHandle,
  type GpuRangeRow,
  type GpuReadoutRow,
  type GpuRowBase,
  type GpuRowBinding,
  type GpuSeedRow,
  type GpuSpringRow,
  type GpuStrip,
  type GpuSubheadRow,
  type GpuTextRow,
  type GpuToggleRow,
  type GpuToolbarRow,
  type GpuVecRow,
  type KnobsGpuDiagnostics,
  type RowWave,
  resolveRendererMode,
  stackingAncestor,
} from "./types.js"

class GpuOverlayManager extends GpuChrome {
  protected override buildScene(dt: number, scale: number, reducedGlobal: boolean): boolean {
    let reducedMotion = reducedGlobal
    this.resetFrame(scale)
    let anyMoving = false
    const win = this.win
    const activeEl = this.doc.activeElement
    this.curActiveEl = activeEl
    this.curFocusVisible = activeEl !== null && activeEl.matches(":focus-visible")
    const clock = performance.now()
    const revealing = isAnyRevealing()
    const revealVer = getRevealVersion()
    // A lost end event can't keep the loop awake: no token spring runs this long.
    if (this.tokenRuns.size > 0 && clock - this.tokenEventAt > 4000) this.tokenRuns.clear()
    // Gliding tokens are re-read every frame; rects only while one that moves layout glides.
    let layoutGliding = false
    for (const runs of this.tokenRuns.values())
      for (const name of runs.keys()) if (LAYOUT_TOKENS.has(name)) layoutGliding = true
    if (this.tokenRuns.size > 0) {
      this.styleVersion++
      if (layoutGliding) this.layoutVersion++
      anyMoving = true
    }

    const drawn: DOMRect[] = []
    const orderedPanels = [...this.panels].sort((a, b) => {
      if (a.inline !== b.inline) return a.inline ? -1 : 1
      return (
        (parseInt(a.root.style.zIndex || "0", 10) || 0) -
        (parseInt(b.root.style.zIndex || "0", 10) || 0)
      )
    })

    for (const panel of orderedPanels) {
      this.curMask = 0
      panel.page?.frame?.(this.frameNow)
      const pRect = panel.root.getBoundingClientRect()
      if (!panel.root.isConnected || panel.root.hidden || pRect.width <= 0 || pRect.height <= 0) {
        this.placeBackdrop(panel)
        continue
      }

      reducedMotion = reducedGlobal || (panel.landing?.() ?? false)
      const presenceRunning = panel.presence?.() ?? false
      if (presenceRunning) anyMoving = true
      const tokens = readPanelTokens(panel.root, this.styleVersion)
      const pageB = panel.page
      this.curPanelRect = pRect
      this.curPanelScrollTop = panel.root.scrollTop
      this.curPanelHovered = panel.root.matches(":hover") && !("keyboard" in panel.root.dataset)
      this.curLayoutKey =
        ((this.layoutVersion * 31 +
          Math.round(pRect.width * 4) * 17 +
          Math.round(pRect.height * 4) * 13 +
          Math.round(tokens.fontSize * 10) * 7 +
          tokens.labelWeight * 3 +
          Math.round(tokens.inset * 4) +
          (pageB ? pageB.layoutKey() * 7919 : 0)) *
          100 +
          (revealVer % 100)) |
        0
      const opening = clock < (this.openUntil.get(panel) ?? 0)
      const leaving =
        panel.root.dataset.leaving === "true" || panel.root.dataset.presence !== undefined
      const panelRevealing = revealing && isRevealingIn(panel.root)
      const bodyRevealing = panelRevealing && isRevealingIn(panel.body)
      const pageMoving = pageB?.moving?.() ?? false
      if (pageMoving) anyMoving = true
      this.curBypassRectCache =
        opening ||
        leaving ||
        (panelRevealing && !bodyRevealing) ||
        layoutGliding ||
        pageMoving ||
        presenceRunning

      this.curTokens = tokens
      this.curLocks = panel.locks
      this.curLens = panel.lens !== undefined
      const armedLook = this.armedLook(panel.root)
      const armed = this.ease(
        panel.root,
        "armed",
        panel.root.hasAttribute("data-k-armed") ? 1 : 0,
        reducedMotion ? SNAP_OMEGA : MOTION.default.omega,
      )
      this.curDt = reducedMotion ? 1 : dt
      this.curReduced = reducedMotion
      if (opening || leaving) {
        this.curAlpha = Number(getComputedStyle(panel.root).opacity) || 0
        anyMoving = true
      } else {
        this.curAlpha = 1
      }
      if (revealing) anyMoving = true
      const outerClip = panel.inline
        ? getEffectiveClipRect(panel.root, win, this.styleVersion)
        : ([0, 0, win.innerWidth, win.innerHeight] as [number, number, number, number])
      const morph = panel.morph?.(this.frameNow)
      const shown = morph ? clamp(morph.progress, 0, 1) : 1
      const card = morph ? new DOMRect(morph.x, morph.y, morph.w, morph.h) : pRect
      const cardRadius = morph ? morph.radius : tokens.frameRadius
      if (morph) anyMoving = true
      const masked = morph !== undefined && this.canPushMask()
      let panelClip = intersectClip(outerClip, [pRect.left, pRect.top, pRect.right, pRect.bottom])
      if (morph && !masked)
        panelClip = intersectClip(panelClip, [card.left, card.top, card.right, card.bottom])
      if (panelClip[2] <= panelClip[0] || panelClip[3] <= panelClip[1]) {
        this.placeBackdrop(panel)
        continue
      }

      // 1. Panel card & backdrop
      if (pageB) this.placeBackdrop(panel)
      const covers = drawn.some(
        (r) =>
          r.left < card.right && r.right > card.left && r.top < card.bottom && r.bottom > card.top,
      )
      if (!pageB) drawn.push(card)
      const glass = tokens.glass * (1 - this.ease(panel.root, "solid", covers ? 1 : 0, 18))
      const chrome = panel.inline ? tokens.chrome : 1
      if (!pageB)
        this.placeBackdrop(panel, card, outerClip, cardRadius, glass * chrome, tokens.glassTone)
      const shadow = tokens.shadowStrength
      if (!pageB && chrome > 0.005 && armed > 0.002 && armedLook.glow > 0 && armedLook.glowA > 0)
        this.shape({
          x: card.left,
          y: card.top,
          w: card.width,
          h: card.height,
          radius: cardRadius,
          fill: [0, 0, 0, 0],
          glow: armedLook.glow,
          glowColor: withAlpha(tokens.accent, armed * armedLook.glowA * chrome * 1.6),
          clip: outerClip,
        })
      const edgeInk = cssMix(tokens.accent, tokens.edge, armed * armedLook.edge)
      if (!pageB && chrome > 0.005)
        this.pushPrim({
          x: card.left,
          y: card.top,
          w: card.width,
          h: card.height,
          clip: outerClip,
          color: withAlpha(tokens.bg, (1 - glass * 0.2 * shown) * chrome),
          color2: withAlpha(edgeInk, edgeInk[3] * chrome),
          radius: cardRadius,
          glowOrBlur: panel.inline ? 0 : 16 + 2 * shown,
          kind: 0,
          p0: panel.inline ? 0 : 0.35 + (shadow - 0.35) * shown,
          p1: morph?.specular ?? 0,
          p2: this.hairline(tokens),
          aux2: withAlpha(tokens.rim, tokens.rim[3] * shown * chrome),
        })
      if (morph && masked) {
        this.curMask = this.pushMask([
          morph.x,
          morph.y,
          morph.w,
          morph.h,
          morph.radius,
          morph.fadeTop,
          morph.fadeBottom,
          morph.blur,
          morph.opacity,
          morph.scale,
          morph.originX,
          morph.originY,
        ])
      }

      const edge = chrome > 0 ? 1 : 0
      let bodyClip: [number, number, number, number] = [
        panelClip[0] + edge,
        panelClip[1] + edge,
        panelClip[2] - edge,
        panelClip[3] - edge,
      ]
      if (panel.isPopoverOpen() && !pageB) {
        const pop = panel.root.querySelector<HTMLElement>(".knobs-popover:not([hidden])")
        if (pop)
          bodyClip = [
            bodyClip[0],
            Math.max(bodyClip[1], this.rectOf(pop).bottom + 2),
            bodyClip[2],
            bodyClip[3],
          ]
      }
      const headClip = bodyClip
      const bypass = this.curBypassRectCache
      this.curBypassRectCache = true
      this.curClip = headClip

      // 2. Header
      if (!panel.header.hidden) {
        anyMoving =
          this.drawPanelHeader(panel, pageB, panelClip, armed, armedLook, clock) || anyMoving
      }
      if (!pageB) this.curBypassRectCache = bypass
      const headMask = this.curMask
      if (!pageB && !panel.header.hidden) {
        const cs = getComputedStyle(panel.header)
        const on = Math.max(
          parseFloat(cs.getPropertyValue("--k-head-s")) || 0,
          parseFloat(cs.getPropertyValue("--k-head-v")) || 0,
        )
        const hr = on > 0.001 ? panel.header.getBoundingClientRect() : undefined
        this.cutUnderHead(panel.root, hr?.bottom)
        if (hr) {
          bodyClip = intersectClip(bodyClip, [bodyClip[0], hr.bottom, bodyClip[2], bodyClip[3]])
          this.curClip = bodyClip
          if (!this.curMask && this.canPushMask()) {
            this.curMask = this.pushMask([
              bodyClip[0] - 8,
              hr.top - 8,
              bodyClip[2] - bodyClip[0] + 16,
              bodyClip[3] - hr.top + 16,
              0,
              hr.bottom + HEAD_FADE,
              hr.bottom - (HEAD_FADE * (1 - on)) / on,
              0,
              1,
              1,
              0,
              0,
            ])
          }
        }
      }

      // 3. Preset strip & tabs
      const ps = panel.presetStrip
      const hinting = panel.root.classList.contains("knobs-hinting")
      const stripAlpha = this.curAlpha
      if (!ps.element.hidden) {
        this.curAlpha = stripAlpha * this.presence(ps.element)
        anyMoving =
          this.drawPresetStrip(ps, tokens, bodyClip, hinting, reducedMotion, dt, true) || anyMoving
        this.curAlpha = stripAlpha
      }
      const tabs = panel.tabs
      if (tabs && !tabs.element.hidden)
        anyMoving =
          this.drawTabStrip(tabs, hinting, reducedMotion, dt, {
            hairline: true,
            dim: panel.root.hasAttribute("data-searching") ? 0.4 : 1,
          }) || anyMoving
      const nav = pageB?.nav
      if (nav && !nav.element.hidden && nav.buttons.length)
        anyMoving =
          this.drawTabStrip(nav, hinting, reducedMotion, dt, { hairline: false, dim: 1 }) ||
          anyMoving

      const tileClips = new Map<HTMLElement, Clip>()
      const clipToTile = (node: HTMLElement, clip: Clip) => {
        if (!tileClips.size) return clip
        const tile = node.closest<HTMLElement>(".knobs-tile")
        const tc = tile && tileClips.get(tile)
        return tc ? intersectClip(clip, tc) : clip
      }
      const tileFades = new Map<HTMLElement, number>()
      const fadeOf = (node: HTMLElement) => {
        if (!tileFades.size) return 1
        const tile = node.closest<HTMLElement>(".knobs-tile")
        return (tile && tileFades.get(tile)) ?? 1
      }
      if (pageB) {
        this.curSubHovered = this.curPanelHovered
        for (const btn of panel.actionButtons)
          if (!btn.hidden && btn.isConnected)
            this.drawButton(btn, hinting, Math.min(999, tokens.round), tokens.textControl, false)
        this.curBypassRectCache = bypass
        const hr = this.rectOf(panel.header)
        if (hr.height > 0)
          bodyClip = intersectClip(bodyClip, [bodyClip[0], hr.bottom, bodyClip[2], bodyClip[3]])
        this.curClip = bodyClip
        this.drawPageSectionsAndTiles(pageB, bodyClip, tileClips, tileFades)
      }

      // 4. Group headers
      if (bodyRevealing || pageMoving) this.curBypassRectCache = true
      const bodyHovered =
        this.curPanelHovered &&
        (panel.body.matches(":hover") || Boolean(panel.pinned?.matches(":hover")))
      this.curSubHovered = bodyHovered
      this.curPointerRow = bodyHovered && panel.root.hasAttribute("data-k-row-hover")
      const panelAlpha = this.curAlpha
      anyMoving =
        this.drawGroupHeaders(
          panel,
          bodyClip,
          panelAlpha,
          hinting,
          reducedMotion,
          clock,
          clipToTile,
          fadeOf,
        ) || anyMoving

      // 5. Cards & group strips
      this.curAlpha = panelAlpha
      const cardRects = new Map<HTMLElement, DOMRect>()
      anyMoving =
        this.drawCardsAndGroupStrips(
          panel,
          bodyClip,
          panelAlpha,
          hinting,
          reducedMotion,
          dt,
          cardRects,
          clipToTile,
          fadeOf,
        ) || anyMoving

      // 5b. Rows
      this.curClip = bodyClip
      this.curAlpha = panelAlpha
      const washed = new Set<HTMLElement>()
      const rowsAlpha = this.curAlpha
      for (const row of panel.rows) {
        this.curSubHovered = bodyHovered
        this.curAlpha = panelAlpha
        const rRect = this.rectOf(row.row)
        if (rRect.width <= 0 || rRect.bottom < bodyClip[1] || rRect.top > bodyClip[3]) continue
        const folding = revealing && isRevealing(row.row)
        const rowFade = fadeOf(row.row)
        this.curAlpha =
          (folding ? rowsAlpha * (Number(getComputedStyle(row.row).opacity) || 0) : rowsAlpha) *
          rowFade
        const rowAlpha = this.missed(row.row, hinting)
        const blocked = row.row.closest<HTMLElement>("[data-disabled],[data-readonly]")
        const hovered =
          !blocked && (this.isHovered(row.row) || row.row.classList.contains("knobs-active"))
        this.curSubHovered = this.curSubHovered && hovered
        const parentEl = row.row.parentElement!
        const card = cardRects.get(parentEl) ?? this.rectOf(parentEl)
        const item = parentEl.classList.contains("knobs-card")
          ? row.row
          : row.row.closest<HTMLElement>(".knobs-card > *")
        let cardClip = clipToTile(
          row.row,
          intersectClip(bodyClip, [card.left, card.top, card.right, card.bottom]),
        )
        if (folding)
          cardClip = intersectClip(cardClip, [rRect.left, rRect.top, rRect.right, rRect.bottom])
        if (item) {
          const shownItem = this.presence(item) * this.presence(item.parentElement!)
          if (shownItem < 1) {
            this.curAlpha = panelAlpha * shownItem * rowFade
            const ir = item === row.row ? rRect : this.rectOf(item)
            cardClip = intersectClip(cardClip, [ir.left, ir.top, ir.right, ir.bottom])
          }
        }
        this.curAlpha *= this.ease(
          row.row,
          "disabled",
          blocked?.hasAttribute("data-disabled") ? tokens.disabledOpacity : 1,
          30,
        )
        this.curClip = cardClip
        this.curSelected = 0
        if (item && !washed.has(item)) {
          washed.add(item)
          const sel = this.ease(item, "sel", item.classList.contains("knobs-selected") ? 1 : 0, 30)
          if (item === row.row) this.curSelected = sel
          if (sel > 0.005) {
            const ir = item === row.row ? rRect : this.rectOf(item)
            this.pushPrim({
              x: ir.left,
              y: ir.top,
              w: ir.width,
              h: ir.height,
              color: withAlpha(tokens.accent, 0.1 * sel),
              corners: this.rowCorners(item),
              kind: 1,
            })
          }
        }

        switch (row.kind) {
          case "knob":
            anyMoving =
              drawKnobRow(
                this,
                row,
                rRect,
                cardClip,
                bodyClip,
                rowAlpha,
                hovered,
                reducedMotion,
                dt,
                clock,
              ) || anyMoving
            break
          case "choice":
            anyMoving =
              drawChoiceRow(this, row, rRect, cardClip, rowAlpha, hovered, reducedMotion, clock) ||
              anyMoving
            break
          case "action":
            drawActionRow(this, row, rRect, cardClip, rowAlpha, hovered)
            break
          case "spring":
            drawSpring(this, row, rRect, cardClip, rowAlpha, clock)
            break
          case "color":
            drawColor(this, row, rRect, cardClip, rowAlpha, clock)
            break
          case "point":
            drawPoint(this, row, rRect, cardClip, rowAlpha, clock)
            break
          case "easing":
            drawEasing(this, row, rRect, cardClip, rowAlpha)
            break
          case "gradient":
            drawGradient(this, row, rRect, cardClip, rowAlpha, clock)
            break
          case "curve":
            drawCurve(this, row, rRect, cardClip, rowAlpha)
            break
          case "subhead":
            drawSubheadRow(this, row, rRect, cardClip, rowAlpha, hovered)
            break
          case "vec":
            drawVec(this, row, rRect, cardClip, rowAlpha, hovered)
            break
          case "range":
            anyMoving =
              drawRange(this, row, rRect, cardClip, bodyClip, rowAlpha, hovered, clock) || anyMoving
            break
          case "angle":
            drawAngle(this, row, rRect, cardClip, rowAlpha, hovered, clock)
            break
          case "seed":
            anyMoving =
              drawSeed(this, row, rRect, cardClip, bodyClip, rowAlpha, hovered, clock) || anyMoving
            break
          case "keybind":
            drawKeybind(this, row, rRect, cardClip, rowAlpha, hovered)
            break
          case "text":
            drawTextRow(this, row, rRect, cardClip, rowAlpha, hovered)
            break
          case "toolbar":
            drawToolbar(this, row, rRect, cardClip, rowAlpha, hinting)
            break
          case "readout":
            drawReadout(this, row, rRect, cardClip, rowAlpha, hovered)
            break
          case "toggle":
            anyMoving =
              drawToggleRow(
                this,
                row,
                rRect,
                cardClip,
                rowAlpha,
                hovered,
                reducedMotion,
                dt,
                clock,
              ) || anyMoving
            break
        }
      }
      this.curAlpha = rowsAlpha
      this.curClip = bodyClip
      this.curSelected = 0
      this.curAlpha = panelAlpha

      // Page highlight veil
      if (pageB?.emphasis)
        for (const tile of pageB.tiles) {
          const lit = pageB.emphasis(tile)
          if (!lit) continue
          const tr = this.rectOf(tile)
          if (tr.width <= 0 || tr.bottom < bodyClip[1] || tr.top > bodyClip[3]) continue
          this.curAlpha = panelAlpha * fadeOf(tile)
          if (lit.dim > 0.0005)
            this.pushPrim({
              x: tr.left,
              y: tr.top,
              w: tr.width,
              h: tr.height,
              clip: clipToTile(tile, bodyClip),
              color: withAlpha(tokens.page, lit.dim),
              radius: tokens.panelRadius,
              kind: 1,
            })
          if (lit.dot) this.drawMark(lit.dot, lit.mark, clipToTile(tile, bodyClip))
        }
      this.curAlpha = panelAlpha

      // 6. Action buttons
      this.curSubHovered = this.curPanelHovered
      for (const btn of pageB ? [] : panel.actionButtons) {
        if (!btn.hidden && this.doc.body.contains(btn)) {
          this.drawButton(btn, hinting, tokens.radius, tokens.textControl, true)
        }
      }

      // Focus lens
      if (panel.lens) {
        this.curAlpha = panelAlpha
        this.drawLens(panel.lens.frame(clock), bodyClip)
        if (panel.lens.moving(clock)) anyMoving = true
      }

      // 7. Option digits & hint badges
      this.curMask = headMask
      this.drawBadges(panel, panelClip, hinting)
    }

    this.curPanelRect = null
    this.curAlpha = 1
    this.curMask = 0
    const easing = this.easeMoving
    this.easeMoving = false
    this.lastTexts = this.frameTexts
    return anyMoving || easing
  }
}

const managers = new WeakMap<Document, GpuOverlayManager>()
export function getGpuOverlayManager(doc: Document): GpuOverlayHandle {
  let m = managers.get(doc)
  if (!m) {
    m = new GpuOverlayManager(doc)
    managers.set(doc, m)
  }
  return m
}
