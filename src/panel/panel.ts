import type { Schema, Value } from "../core/schema.js"
import type { Controls, MountPanelOptions } from "../core/store.js"
import { watchActive } from "./active.js"
import { initCascade } from "./cascade.js"
import {
  getGpuOverlayManager,
  type GpuPanelBinding,
  resolveRendererMode,
  stackingAncestor,
} from "./gpu/renderer.js"
import { initHeader } from "./header.js"
import { initKeyboard } from "./keyboard.js"
import { morphFromChip, type PanelMorph } from "./morph.js"
import {
  cardTitle,
  createCustomCard,
  type MountPageOptions,
  type Page,
  type PageCardOptions,
  type PageFoldOptions,
  type PageFoldSource,
  type PageHighlight,
  type PageSectionInfo,
} from "./page.js"
import { positionPanel } from "./position.js"
import { createPresence } from "./presence.js"
import { attachRowHoldListeners, initRows } from "./rows.js"
import { attachSelectionListeners, initSelectionMethods } from "./selection-menu.js"
import { readSession, writeSession } from "./session.js"
import {
  createPanelState,
  type InternalPanelOptions,
  type Panel,
  type PanelSearch,
  REVEAL_QUIET_MS,
  readableTitle,
  visible,
} from "./state.js"
import { initStrips } from "./strip.js"
import { toggleLayer } from "./toggle.js"

export { type Panel, type PanelSearch, readableTitle }

function buildPanel<S extends Schema>(
  controls: Controls<S>,
  host: HTMLElement,
  options: InternalPanelOptions,
): Panel {
  const s = createPanelState(controls, host, options)
  initStrips(s)
  initHeader(s)
  initRows(s)
  initCascade(s)
  initSelectionMethods(s)
  initKeyboard(s)
  attachSelectionListeners(s)
  attachRowHoldListeners(s)

  const {
    doc,
    win,
    html,
    inline,
    page,
    embed,
    surface,
    toggleKey,
    remember,
    session,
    readoutPort,
    root,
    header,
    filterEl,
    popover,
    pinnedBody,
    body,
  } = s

  // Page scroll, section tracking, and card resize observers
  const touched = () => {
    s.touchedAt = performance.now()
    s.navForced = undefined
  }
  const onPointerDown = () => {
    s.pointersDown++
    touched()
  }
  const onPointerUp = () => {
    s.pointersDown = Math.max(0, s.pointersDown - 1)
  }
  const onScroll = () => {
    if (!win) return
    if (s.scrollGoal === undefined) touched()
    const scrolled = body.getBoundingClientRect().top < header.getBoundingClientRect().bottom - 1
    if (header.hasAttribute("data-scrolled") !== scrolled)
      header.toggleAttribute("data-scrolled", scrolled)
    if (s.hintCtrl.isActive && Math.abs(win.scrollY - s.hintScrollY) > 24) s.stopHints()
    s.trackSection()
  }
  const onScrollEnd = () => {
    s.scrollGoal = undefined
  }
  const bringIntoView = (top: HTMLElement, bottom: HTMLElement) => {
    if (!win) return
    const margin = 12
    const headBottom = header.getBoundingClientRect().bottom
    const base = s.scrollGoal ?? win.scrollY
    const docTop = top.getBoundingClientRect().top + win.scrollY
    const docBottom = bottom.getBoundingClientRect().bottom + win.scrollY
    let goal = base
    if (docTop < base + headBottom + margin) goal = docTop - headBottom - margin
    else if (docBottom > base + win.innerHeight - margin)
      goal = Math.min(docTop - headBottom - margin, docBottom - win.innerHeight + margin)
    goal = Math.max(0, Math.min(goal, doc.documentElement.scrollHeight - win.innerHeight))
    if (Math.abs(goal - base) < 1) return
    s.scrollGoal = goal
    const still = win.matchMedia("(prefers-reduced-motion: reduce)").matches
    win.scrollTo({ top: goal, behavior: still ? "auto" : "smooth" })
  }

  const headSize = new ResizeObserver(() => {
    header.toggleAttribute("data-narrow", header.clientWidth > 0 && header.clientWidth < 560)
    root.style.setProperty("--k-head-h", `${Math.round(header.getBoundingClientRect().height)}px`)
  })
  const tileSizes = new ResizeObserver(() => {
    s.layoutTick++
    s.wakeGpu()
  })

  if (page) {
    win?.addEventListener("scroll", onScroll, { passive: true })
    win?.addEventListener("scrollend", onScrollEnd)
    for (const type of ["wheel", "touchstart", "keydown"])
      doc.addEventListener(type, touched, { capture: true, passive: true })
    doc.addEventListener("pointerdown", onPointerDown, true)
    for (const type of ["pointerup", "pointercancel"]) doc.addEventListener(type, onPointerUp, true)
    root.addEventListener("focusin", (event) => {
      const t = event.target as HTMLElement
      if (s.jumping || header.contains(t) || popover.contains(t) || !body.contains(t)) return
      if (t.classList.contains("knobs-tile")) return
      const item =
        t.closest<HTMLElement>(".knobs-card > *") ??
        t.closest<HTMLElement>("[data-knobs-stop]") ??
        t
      const tile = t.closest<HTMLElement>(".knobs-tile")
      const firstRow = tile?.querySelector(".knobs-card > :not([hidden])")
      const fits =
        tile &&
        tile.getBoundingClientRect().height <
          (win?.innerHeight ?? 0) - header.getBoundingClientRect().bottom - 24
      bringIntoView(
        tile && (firstRow === item || (s.wholeCard && fits)) ? tile : item,
        s.wholeCard && fits ? tile! : item,
      )
    })
    for (const tile of body.querySelectorAll<HTMLElement>(".knobs-tile")) tileSizes.observe(tile)
    headSize.observe(header)
    body.addEventListener("click", (event) => {
      const head = (event.target as Element).closest<HTMLElement>(
        ".knobs-section-head[data-foldable]",
      )
      if (!head || !s.layout || (event.target as Element).closest("button,a,input")) return
      const section = head.dataset.section!
      s.byUser(() => s.foldSection(section, !s.layout!.isFolded(section)))
    })
    body.addEventListener("pointerdown", s.claim, true)
    body.addEventListener("keydown", s.claim, true)
    s.layout?.pack(true)
  }

  s.syncRows()
  s.layoutRows(false)
  const unsubscribe = controls.subscribe(() => s.update())
  const unlisten = readoutPort?.listen((key) => s.readouts.get(key)?.notify())
  const gpuObserver = new MutationObserver(() => {
    for (const r of s.readouts.values()) r.view.refresh()
  })
  gpuObserver.observe(root, { attributes: true, attributeFilter: ["data-gpu-active"] })
  s.update()
  s.syncRows()
  s.positioned =
    !inline && options.anchor
      ? positionPanel(root, header, options.anchor, controls.id, () =>
          controls.persist === "all" ? controls.storage : null,
        )
      : undefined

  const restoreFocus = () => {
    const at = session.focus
    if (at && at.inline === inline) s.stops()[at.stop]?.focus({ preventScroll: true })
  }
  if (inline || options.restored) restoreFocus()

  let morph: PanelMorph | undefined
  if (!inline && options.chip) {
    const reduced = s.reducedMotion()
    morph = morphFromChip(
      options.chip,
      root,
      () => s.wakeGpu(),
      Boolean(options.restored || reduced),
    )
    if (!options.restored) {
      if (reduced)
        root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" })
      else morph.open()
    }
  }

  const presence = createPresence(root, { inline, wake: () => s.wakeGpu() })
  const toggled = toggleKey
    ? toggleLayer(doc).register({
        id: controls.id,
        key: toggleKey,
        storage: () => controls.storage,
        root,
        show: (shown, animate) => {
          if (!shown) {
            s.menu?.close(false)
            s.hintCtrl.stop()
          }
          presence.set(shown, animate)
        },
      })
    : undefined
  if (toggled && !toggled.shown) presence.set(false, false)

  const gpuBinding: GpuPanelBinding = {
    id: controls.id,
    root,
    body,
    pinned: pinnedBody,
    inline,
    header,
    titleEl: s.titleEl,
    headerButtons: s.undock ? [] : s.headerButtons,
    ...(s.undock ? {} : { headerDie: { button: s.randomButton, die: s.die } }),
    locks: s.lockIcons,
    presetStrip: s.presetStrip,
    groupStrips: () => s.groupStrips.values(),
    tabs: s.tabStrip,
    groups: s.gpuGroups,
    cards: s.cards,
    rows: s.gpuRows,
    actionButtons: s.gpuActionButtons,
    isPopoverOpen: () => !popover.hidden,
    lens: s.lens,
    ...(s.crumbs ? { crumbs: s.crumbs.element } : {}),
    morph: (now) => morph?.frame(now) ?? presence.frame(now),
    presence: () => s.presenceRuns > 0 || s.shifting.size > 0 || s.tabMotion.running,
    landing: () => "landing" in root.dataset,
    ...(s.layout
      ? {
          page: {
            tiles: s.gpuTiles,
            sections: () => s.layout!.sections,
            layoutKey: () => s.layoutTick,
            moving: () => s.layout!.moving,
            frame: (now: number) => s.layout!.frame(now),
            emphasis: (node: HTMLElement) => s.layout!.emphasis(node),
            ...(s.nav ? { nav: s.nav } : {}),
          },
        }
      : {}),
  }

  let unregisterGpu: (() => void) | undefined
  const requestedMode = options.renderer ?? controls.renderer ?? "auto"
  let trapped: HTMLElement | null | undefined
  const syncRendererMode = () => {
    let mode = resolveRendererMode(requestedMode, doc)
    const domOnly = embed || options.groupActions || (surface && surface !== "cards")
    if (mode === "gpu" && domOnly) mode = "dom"
    if (mode === "gpu" && inline) {
      trapped ??= stackingAncestor(root)
      if (trapped) {
        mode = "dom"
        root.dataset.gpuTrapped = ""
      }
    }
    if (mode === "gpu") {
      if (!unregisterGpu) {
        const manager = getGpuOverlayManager(doc)
        s.wakeGpu = manager.wake
        unregisterGpu = manager.register(gpuBinding)
      }
    } else if (unregisterGpu) {
      unregisterGpu()
      unregisterGpu = undefined
      s.wakeGpu = () => {}
      root.dataset.renderer = "dom"
      const cur = controls.get()
      for (const r of s.rows) {
        const value = r.value(cur as Record<string, unknown>)
        if (r.slider) r.slider.update(Number(value), 0, true)
        else if (r.editor) r.editor.update(value as Value, 0, true)
      }
    } else {
      root.dataset.renderer = "dom"
    }
  }
  syncRendererMode()

  const modeObserver = new MutationObserver(() => {
    syncRendererMode()
    s.syncRows()
  })
  modeObserver.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: ["data-knobs-renderer", "data-theme", "data-appearance", "class", "style"],
  })

  const onActive = options.onActive
  const active = onActive
    ? watchActive(
        root,
        (node) => {
          if (!node || !root.contains(node)) return null
          const r = s.rows.find((row) => !row.leaving && row.row.contains(node))
          if (r) return r.group === undefined ? null : { group: r.group, key: r.key }
          const card = node.closest<HTMLElement>("[data-group]")
          return card && root.contains(card) ? { group: card.dataset.group! } : null
        },
        onActive,
      )
    : undefined

  s.disposers.push(() => {
    tileSizes.disconnect()
    headSize.disconnect()
    win?.removeEventListener("scroll", onScroll)
    win?.removeEventListener("scrollend", onScrollEnd)
    for (const type of ["wheel", "touchstart", "keydown"])
      doc.removeEventListener(type, touched, true)
    doc.removeEventListener("pointerdown", onPointerDown, true)
    for (const type of ["pointerup", "pointercancel"])
      doc.removeEventListener(type, onPointerUp, true)
    modeObserver.disconnect()
    unregisterGpu?.()
    active?.dispose()
    unsubscribe()
    unlisten?.()
    gpuObserver.disconnect()
    s.positioned?.dispose()
    morph?.dispose()
    toggled?.dispose()
    presence.dispose()
    s.untrackHas()
  })

  const panel: Panel = {
    element: root,
    presetStrip: s.presetStrip,
    focus() {
      s.raise()
      ;(s.rows.find((r) => visible(r.input))?.input ?? s.dismiss ?? root).focus({
        preventScroll: true,
      })
    },
    dismiss() {
      if (root.dataset.leaving || morph?.closing) return
      root.style.pointerEvents = "none"
      const reduced = s.reducedMotion()
      if (morph && !reduced) {
        s.menu?.close(false)
        morph.close(() => panel.dispose())
        return
      }
      root.dataset.leaving = "true"
      root
        .animate(
          reduced
            ? [{ opacity: 1 }, { opacity: 0 }]
            : [
                { opacity: 1, transform: "none" },
                { opacity: 0, transform: "translateY(3px) scale(.985)" },
              ],
          { duration: 120, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" },
        )
        .finished.then(
          () => panel.dispose(),
          () => panel.dispose(),
        )
    },
    updateAccessories() {
      for (const r of s.rows) s.fillAccessory(r)
    },
    unfold(key) {
      const r = s.rows.find((row) => row.key === key || row.keys.includes(key))
      if (!r) return
      const tab = s.tabOf(r)
      if (tab !== undefined && s.activeTab !== undefined && tab !== s.activeTab) s.selectTab(tab)
      if (r.group !== undefined && s.folds.get(r.group)) s.fold(r.group, false, true, false)
      if (r.subhead !== undefined && s.subFolds.get(r.subhead)) s.foldSub(r.subhead, false, false)
    },
    fold(group, folded) {
      s.fold(group, folded ?? !s.folds.get(group))
    },
    tab(id) {
      if (id !== undefined) s.selectTab(id)
      return s.activeTab
    },
    search(query, chips) {
      if (!s.search) return undefined
      s.search.set(query, chips)
      return { query: s.search.input.value, chips: [...s.search.active()] }
    },
    reopen() {
      if (!morph?.closing || !root.isConnected) return false
      root.style.pointerEvents = ""
      morph.open()
      return true
    },
    dispose() {
      for (const r of [...s.rows, ...s.leavingRows]) s.dropGpu(r)
      for (const fn of s.disposers) fn()
      root.remove()
    },
  }

  if (!s.layout) return panel
  const pageLayout = s.layout
  s.built = true

  function revealTarget(
    target: { readonly section: string } | { readonly group: string },
    rememberFold: boolean,
  ) {
    const tile = ("group" in target && s.tiles.get(target.group)?.parentElement) || undefined
    const section = "section" in target ? target.section : tile && pageLayout.sectionOf(tile)
    if (section !== undefined && pageLayout.isFoldable(section) && pageLayout.isFolded(section))
      s.foldSection(section, false, { remember: rememberFold })
    if ("group" in target && s.folds.get(target.group))
      s.fold(target.group, false, true, rememberFold)
    const node =
      tile ?? pageLayout.sectionList().find((sec) => sec.name === section)?.label ?? undefined
    if (!node) return
    if (section !== undefined) {
      s.navForced = section
      s.trackSection()
    }
    s.glideTo(node)
    s.wakeGpu()
  }

  function revealHighlight(again?: HTMLElement, tries = 0) {
    if (!win) return
    const recent = performance.now() - s.touchedAt < REVEAL_QUIET_MS
    if (recent || s.pointersDown > 0 || html.hasAttribute("data-knobs-scrub")) return
    const first = again ?? pageLayout.highlighted()[0]
    if (!first?.isConnected) return
    const headBottom = header.getBoundingClientRect().bottom
    const r = pageLayout.settled(first)
    const margin = 12
    if (
      again
        ? Math.abs(r.top - headBottom - margin) < 1.5
        : r.top >= headBottom && r.top <= win.innerHeight - Math.min(160, win.innerHeight / 3)
    )
      return
    const goal = Math.max(
      0,
      Math.min(
        r.top + win.scrollY - headBottom - margin,
        doc.documentElement.scrollHeight - win.innerHeight,
      ),
    )
    if (Math.abs(goal - win.scrollY) < 1) return
    s.scrollGoal = goal
    const still = win.matchMedia("(prefers-reduced-motion: reduce)").matches
    win.scrollTo({ top: goal, behavior: still ? "auto" : "smooth" })
    if (tries < 2)
      win.addEventListener("scrollend", () => revealHighlight(first, tries + 1), { once: true })
  }

  const pageApi: Page = Object.assign(panel, {
    card(cardOptions: PageCardOptions) {
      const section = cardOptions.section ?? ""
      const card = createCustomCard(doc, cardOptions, {
        wake: () => s.wakeGpu(),
        resize: (tile, from) => pageLayout.resize(tile, from),
        title: (title) =>
          options.groupLabels?.[title] ??
          (section ? cardTitle(title, [section, s.sectionTitle(section)]) : title),
        folded: {
          get: (title: string) => (remember ? readSession(controls.id).folded?.[title] : undefined),
          set: (title: string, folded: boolean) => {
            if (remember)
              writeSession(controls.id, {
                folded: { ...readSession(controls.id).folded, [title]: folded },
              })
            for (const c of s.auto.cards) if (c.tile.dataset.card === title) s.auto.cards.delete(c)
          },
        },
        register: (fold) => s.customFolds.add(fold),
        remove: (tile) => {
          tileSizes.unobserve(tile)
          for (const c of s.customFolds) if (c.tile === tile) s.customFolds.delete(c)
          pageLayout.remove(tile)
          pageLayout.pack(true)
          s.refreshFolds()
        },
      })
      pageLayout.add(card.element, cardOptions.section ?? "")
      tileSizes.observe(card.element)
      if (filterEl.value) s.applyFilter()
      else pageLayout.pack(true)
      s.refreshFolds()
      return card
    },
    highlight(
      target: PageHighlight | null,
      highlightOptions?: { readonly reveal?: boolean; readonly expand?: boolean },
    ) {
      const groups = new Set(target?.groups ?? [])
      const named = new Set(target?.sections ?? [])
      const tileLit = (tile: HTMLElement) =>
        groups.has(tile.dataset.group ?? tile.dataset.card ?? "\u0000") ||
        named.has(pageLayout.sectionOf(tile) ?? "\u0000")
      const sectionLit = (name: string) =>
        named.has(name) ||
        Boolean(
          pageLayout
            .sectionList()
            .find((sec) => sec.name === name)
            ?.tiles.some(tileLit),
        )
      for (const name of [...s.auto.sections])
        if (!sectionLit(name)) {
          s.auto.sections.delete(name)
          s.foldSection(name, true, { remember: false })
        }
      for (const group of [...s.auto.groups]) {
        const tile = s.tiles.get(group)?.parentElement
        if (tile && tileLit(tile)) continue
        s.auto.groups.delete(group)
        s.fold(group, true, true, false)
      }
      for (const card of [...s.auto.cards])
        if (!tileLit(card.tile)) {
          s.auto.cards.delete(card)
          card.fold(true, false)
        }
      pageLayout.highlight(target)
      if (target && highlightOptions?.expand) {
        for (const sec of pageLayout.sectionList())
          if (sec.folded && pageLayout.isFoldable(sec.name) && sectionLit(sec.name)) {
            s.foldSection(sec.name, false, { remember: false })
            s.auto.sections.add(sec.name)
          }
        for (const [group, shut] of s.folds) {
          const tile = s.tiles.get(group)?.parentElement
          if (!shut || !tile || !tileLit(tile)) continue
          s.fold(group, false, true, false)
          s.auto.groups.add(group)
        }
        for (const card of s.customFolds)
          if (card.collapsible && card.folded && tileLit(card.tile)) {
            card.fold(false, false)
            s.auto.cards.add(card)
          }
      }
      if (target && highlightOptions?.reveal) revealHighlight()
    },
    fold(group: string, folded?: boolean, foldOptions?: PageFoldOptions) {
      const next = folded ?? !s.folds.get(group)
      s.fold(group, next, true, foldOptions?.remember ?? true)
      const tile = s.tiles.get(group)?.parentElement
      if (foldOptions?.reveal && tile) s.glideTo(tile)
    },
    foldSection(section: string, folded?: boolean, foldOptions?: PageFoldOptions) {
      const next = folded ?? !s.sectionState(section)
      s.foldSection(section, next, { remember: foldOptions?.remember ?? true })
      const head = pageLayout.sectionList().find((sec) => sec.name === section)?.label
      if (foldOptions?.reveal && head) s.glideTo(head)
    },
    sectionFolded(section: string) {
      return s.sectionState(section)
    },
    reveal(
      target: { readonly section: string } | { readonly group: string },
      revealOptions?: { readonly remember?: boolean },
    ) {
      revealTarget(target, revealOptions?.remember ?? false)
    },
    sections: () => s.describeSections(),
    activeSection() {
      return s.navForced ?? s.sectionInView()
    },
    onSections(
      listener: (sections: readonly PageSectionInfo[], source: PageFoldSource | null) => void,
    ) {
      s.sectionListeners.add(listener)
      queueMicrotask(() => {
        if (!s.sectionListeners.has(listener)) return
        const list = s.describeSections()
        listener(list, null)
      })
      return () => void s.sectionListeners.delete(listener)
    },
    onActiveSection(listener: (section: string | undefined) => void) {
      s.activeListeners.add(listener)
      s.trackSection()
      return () => void s.activeListeners.delete(listener)
    },
  })

  return pageApi
}

export function createPanel<S extends Schema>(
  controls: Controls<S>,
  anchor: HTMLElement,
  close: () => void,
  options?: MountPanelOptions & { readonly restored?: boolean; readonly chip?: HTMLElement },
): Panel {
  return buildPanel(controls, anchor.ownerDocument.body, {
    ...options,
    inline: false,
    anchor,
    close,
  })
}

export function mountPanel<S extends Schema>(
  controls: Controls<S>,
  container: HTMLElement,
  options?: MountPanelOptions,
): Panel {
  return buildPanel(controls, container, {
    ...options,
    inline: true,
  })
}

/**
 * A full page of controls: sections of group cards in balanced columns under a sticky header
 * (title, presets, Random, Reset, Copy, undo and redo). Groups show their numbered presets;
 * `page.card()` adds cards of your own.
 */
export function mountPage<S extends Schema>(
  controls: Controls<S>,
  container: HTMLElement,
  options: MountPageOptions = {},
): Page {
  return buildPanel(controls, container, { ...options, inline: true, page: options }) as Page
}
