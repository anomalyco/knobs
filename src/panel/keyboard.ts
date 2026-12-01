import { isTypingTarget, matchesCombo } from "../core/keys.js"
import type { ActionField, Schema, ToolbarItem } from "../core/schema.js"
import { pageHints } from "../ui/page-hints.js"
import { createCrumbs } from "./crumbs.js"
import type { RowOptions } from "./editors.js"
import { createHintController, type HintTarget } from "./hints.js"
import { createLens, type LensTarget } from "./lens.js"
import { createOptionKeys } from "./optkeys.js"
import type { PresetStrip } from "./presets.js"
import {
  type CommandScope,
  type Crumb,
  type CrumbLevel,
  commandScope,
  crumbTrail,
  digitOption,
  digitRoute,
  escapeTo,
  escTarget,
  type FocusLevel,
} from "./scope.js"
import { readSession, writeSession } from "./session.js"
import { stepValue } from "./slider.js"
import { cue } from "./sound.js"
import { nextLayerZ, type PanelState, type PanelStop, type Row, visible } from "./state.js"

export function initKeyboard<S extends Schema>(s: PanelState<S>) {
  const {
    controls,
    options,
    doc,
    win,
    inline,
    page,
    close,
    showVariants,
    showFooter,
    hintReach,
    stripDigitsShown,
    keys,
    prefs,
    remember,
    root,
    header,
    filterEl,
    popover,
    body,
    customActions,
    bound,
    pressed,
    pressedAlt,
  } = s

  const hintCtrl = createHintController(doc, root, () => s.wakeGpu())
  s.hintCtrl = hintCtrl

  const onScreen = (node: HTMLElement) => {
    if (header.contains(node)) return true
    const r = node.getBoundingClientRect()
    const head = header.getBoundingClientRect()
    const box = page ? undefined : root.getBoundingClientRect()
    const top = Math.max(
      head.height > 0 ? head.bottom : Number.NEGATIVE_INFINITY,
      box?.top ?? Number.NEGATIVE_INFINITY,
    )
    const bottom = Math.min(
      win?.innerHeight ?? Number.POSITIVE_INFINITY,
      box?.bottom ?? Number.POSITIVE_INFINITY,
    )
    return r.bottom > top + 4 && r.top < bottom - 4
  }

  const collectHintTargets = (): HintTarget[] => {
    const targets: HintTarget[] = []
    const add = (node: HTMLElement, label: string, activate: () => void, labelEl?: HTMLElement) => {
      if (!label || !visible(node) || (node as HTMLButtonElement).disabled || !onScreen(node))
        return
      targets.push({ key: label, display: label, el: node, labelEl, activate })
    }
    s.tabStrip.buttons.forEach((b) => add(b, b.textContent ?? "", () => b.click()))
    s.nav?.buttons.forEach((b) =>
      add(b, b.firstChild?.textContent ?? "", () => s.jumpTo(b.dataset.tab!, true)),
    )
    for (const r of s.rows) {
      const bar = s.toolbars.get(r.id)
      if (bar && r.editor === bar)
        for (const b of r.row.querySelectorAll<HTMLButtonElement>(".knobs-tool"))
          add(b, b.querySelector(".knobs-tool-label")?.textContent ?? "", () => {
            b.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
            b.click()
          })
      else add(r.row, r.display, () => r.input.focus(), r.labelEl)
    }
    for (const sh of s.subheads.values()) add(sh.el, sh.name, () => sh.el.focus())
    if (s.layout)
      for (const sec of s.layout.sectionList())
        if (sec.label?.hasAttribute("data-foldable"))
          add(
            sec.label,
            s.sectionTitle(sec.name),
            () => sec.label!.focus(),
            sec.label.firstElementChild as HTMLElement,
          )
    for (const strip of [s.presetStrip, ...s.groupStrips.values()])
      strip.getEntries().forEach((entry, i) => {
        const chip = strip.getButtons()[i]
        if (chip)
          add(chip, entry.label, () => {
            strip.selectById(entry.id)
            strip.element.focus({ preventScroll: true })
          })
      })
    for (const b of root.querySelectorAll<HTMLButtonElement>(
      page
        ? ".knobs-head-cmd, .knobs-group-head button:not(.knobs-group-die,.knobs-group-reset,.knobs-chips button), .knobs-custom-actions button, .knobs-preset-save"
        : ".knobs-head-cmd, .knobs-group-head button, .knobs-custom-actions button, .knobs-preset-save, .knobs-popover button",
    )) {
      add(b, b.dataset.hint ?? b.getAttribute("aria-label") ?? b.textContent ?? "", () => b.focus())
    }
    const focusedHead = page
      ? (doc.activeElement as HTMLElement | null)
          ?.closest(".knobs-tile")
          ?.querySelector<HTMLElement>(":scope > .knobs-group-head")
      : null
    const presetUi = focusedHead ? s.groupChips.get(focusedHead.dataset.group ?? "") : undefined
    if (presetUi?.isMenu?.() && presetUi.menu) {
      const menuButton = presetUi.menu
      add(menuButton, menuButton.getAttribute("aria-label") ?? "Presets", () => menuButton.click())
    } else if (presetUi)
      for (const b of presetUi.buttons) add(b, b.getAttribute("aria-label") ?? "", () => b.click())
    if (page)
      for (const stop of body.querySelectorAll<HTMLElement>(
        ".knobs-live [data-knobs-stop]:not(.knobs-custom-actions)",
      )) {
        const label =
          stop.getAttribute("aria-label") ??
          stop.closest(".knobs-row")?.querySelector(":scope > span")?.textContent ??
          stop.closest<HTMLElement>(".knobs-live")?.dataset.card ??
          ""
        add(stop, label, () => stop.focus())
      }
    return targets
  }

  const unregisterHints =
    hintReach === "page" && bound("hint")
      ? pageHints(doc).register(
          root,
          () =>
            collectHintTargets().map((t) => ({
              el: t.el,
              label: t.display,
              ...(t.labelEl ? { labelEl: t.labelEl } : {}),
              activate: t.activate,
            })),
          {
            rank: 0,
            paint: {
              show: (spots, codes) => hintCtrl.show(spots, codes),
              narrow: (query) => hintCtrl.narrow(query),
              clear: () => hintCtrl.stop(),
            },
          },
        )
      : undefined
  s.stopHints = () => {
    if (unregisterHints) pageHints(doc).stop()
    hintCtrl.stop()
  }

  s.pageStops = () => {
    const nodes: HTMLElement[] = []
    for (const r of s.rows) nodes.push(...(r.editor?.stops() ?? [r.input]))
    nodes.push(
      ...body.querySelectorAll<HTMLElement>(
        "[data-knobs-stop],.knobs-tile>[data-foldable],.knobs-section-head[data-foldable]",
      ),
    )
    return nodes
      .filter(visible)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  }

  const actionBarButtons = () =>
    [...customActions.querySelectorAll("button")].filter((b) => visible(b) && !b.disabled)
  let lastActionButton: HTMLButtonElement | undefined

  s.stops = (): PanelStop[] => {
    const list: PanelStop[] = []
    const strips: { at: HTMLElement; stops: PanelStop[] }[] = []
    if (visible(s.tabStrip.element))
      strips.push({
        at: s.tabStrip.element,
        stops: [
          {
            contains: (n) => s.tabStrip.element.contains(n),
            focus: (o) => s.tabStrip.focus(o),
          },
        ],
      })
    if (visible(s.presetStrip.element))
      strips.push({
        at: s.presetStrip.element,
        stops: [
          {
            contains: (n) => s.presetStrip.element.contains(n),
            focus: (o) => s.presetStrip.element.focus(o),
          },
        ],
      })
    if (page) {
      for (const strip of strips) list.push(...strip.stops)
      for (const stop of s.pageStops())
        list.push({ contains: (n) => stop.contains(n), focus: (o) => stop.focus(o) })
      return list
    }
    const stopOf = (stop: HTMLElement): PanelStop => ({
      contains: (n) => stop.contains(n),
      focus: (o) => stop.focus(o),
    })
    const shownStops = (nodes: HTMLElement[]) =>
      nodes.filter((n) => !n.closest('[hidden],[data-presence="out"]')).map(stopOf)
    const runs: { at: HTMLElement; stops: PanelStop[] }[] = s.rows.map((r) => ({
      at: r.row,
      stops: shownStops(r.editor?.stops() ?? [r.input]),
    }))
    for (const b of s.blocks)
      if (b.head?.hasAttribute("data-foldable") && !b.leaving)
        runs.push({ at: b.head, stops: shownStops([b.head]) })
    for (const sh of s.subheads.values()) runs.push({ at: sh.el, stops: shownStops([sh.el]) })
    for (const gs of s.groupStrips.values())
      if (visible(gs.element)) runs.push({ at: gs.element, stops: shownStops([gs.element]) })
    runs.push(...strips)
    runs.sort((a, b) =>
      a.at.compareDocumentPosition(b.at) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )
    for (const run of runs) list.push(...run.stops)
    const bar = actionBarButtons()
    if (bar.length)
      list.push({
        contains: (n) => bar.some((b) => b === n),
        focus: (o) =>
          (lastActionButton && bar.includes(lastActionButton) ? lastActionButton : bar[0])?.focus(
            o,
          ),
      })
    return list
  }

  const focusables = () =>
    [
      ...root.querySelectorAll<HTMLElement>(
        "button,input:not([type=hidden]),textarea,select,[tabindex]:not([tabindex='-1'])",
      ),
    ].filter((n) => n.tabIndex >= 0 && visible(n) && !(n as HTMLButtonElement).disabled)

  let filterReturn: HTMLElement | null = null
  const openFilter = () => {
    if (!(doc.activeElement === filterEl)) filterReturn = doc.activeElement as HTMLElement | null
    filterEl.dataset.open = ""
    filterEl.tabIndex = 0
    filterEl.focus({ preventScroll: true })
    filterEl.select()
    s.wakeGpu()
  }
  const closeFilter = (clear: boolean) => {
    if (clear && filterEl.value) {
      filterEl.value = ""
      s.applyFilter()
    }
    if (filterEl.value) return
    delete filterEl.dataset.open
    filterEl.tabIndex = -1
    if (doc.activeElement === filterEl) {
      const back = filterReturn?.isConnected && visible(filterReturn) ? filterReturn : null
      if (back) back.focus({ preventScroll: true })
      else filterEl.blur()
    }
    s.wakeGpu()
  }
  if (page && page.filter !== false) {
    filterEl.addEventListener("input", () => s.applyFilter())
    filterEl.addEventListener("keydown", (event) => {
      if (event.isComposing) return
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        closeFilter(true)
      } else if (event.key === "Enter" || event.key === "ArrowDown") {
        event.preventDefault()
        event.stopPropagation()
        s.pageStops()[0]?.focus({ preventScroll: true })
      }
    })
    filterEl.addEventListener("blur", () => setTimeout(() => closeFilter(false)))
  }

  let searchReturn: HTMLElement | null = null
  s.search?.input.addEventListener("keydown", (event) => {
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      if (s.search!.filtering()) return s.search!.clear()
      const back = searchReturn?.isConnected && visible(searchReturn) ? searchReturn : null
      if (back) back.focus({ preventScroll: true })
      else s.search!.input.blur()
    } else if (event.key === "Enter" || event.key === "ArrowDown") {
      event.preventDefault()
      event.stopPropagation()
      s.rows.find((r) => visible(r.input))?.input.focus({ preventScroll: true })
    }
  })

  const focusedGroup = (target: HTMLElement) =>
    s.rows[s.rowAt(target)]?.group ??
    target.closest<HTMLElement>(".knobs-group-head,.knobs-tile,.knobs-card")?.dataset.group

  s.cardOf = (node: Node | null): HTMLElement | null => {
    if (!(node instanceof Element) || !root.contains(node)) return null
    if (page) return node.closest<HTMLElement>(".knobs-tile")
    const head = node.closest<HTMLElement>(".knobs-group-head")
    if (head) return s.blocks.find((b) => b.head === head)?.card ?? null
    return node.closest<HTMLElement>(".knobs-card")
  }
  s.focusLevel = (node: Node | null): FocusLevel => {
    if (!node || !root.contains(node)) return "none"
    if (s.rowAt(node) >= 0) return "row"
    return s.cardOf(node) ? "card" : "panel"
  }
  s.scopeAt = (node: Node | null): CommandScope =>
    commandScope(s.focusLevel(node), s.selected.size > 0)
  s.cardKeys = (card: HTMLElement) =>
    s.rows.filter((r) => card.contains(r.row)).flatMap((r) => r.keys)

  const rollFrom = (target: Node | null, nudge: boolean) => {
    const scope = s.scopeAt(target)
    if (scope === "selection") return s.reroll(s.selectionKeys(), nudge)
    if (scope === "all") return s.reroll(undefined, nudge)
    if (scope === "row") {
      const r = s.rows[s.rowAt(target)]!
      return s.reroll(r.keys, nudge, (r.group && s.groupDice.get(r.group)?.die) || s.die)
    }
    const card = s.cardOf(target)!
    const group = card.dataset.group
    if (group && s.groupDice.has(group)) return s.rerollGroup(group, nudge)
    s.reroll(s.cardKeys(card), nudge)
  }

  const resetFrom = (target: Node | null) => {
    const scope = s.scopeAt(target)
    if (scope === "all") return s.resetAll()
    cue(root, "reset")
    if (scope === "selection") return controls.reset(s.selectionKeys())
    if (scope === "row") return controls.reset(s.keysOf([s.rowAt(target)]))
    const card = s.cardOf(target)!
    const cardKeysList = s.cardKeys(card) as (keyof S & string)[]
    const gReset = card.dataset.group ? s.groupResetButtons.get(card.dataset.group) : undefined
    if (gReset?.dataset.shown === "true") s.turn(gReset)
    if (gReset && card.dataset.group) controls.resetGroup(card.dataset.group)
    else if (cardKeysList.length) controls.reset(cardKeysList)
  }

  const climb = (target: Node | null) => {
    const level = s.focusLevel(target)
    const card = level === "row" ? s.cardOf(target) : null
    const next = escapeTo(level, card !== null)
    const quietOpt = { preventScroll: true } as FocusOptions
    if (next === "card") card!.focus(quietOpt)
    else if (next === "panel") root.focus(quietOpt)
  }

  const optionKeys = createOptionKeys(doc, root, () => s.wakeGpu())
  root.tabIndex = -1
  let scoped: HTMLElement | null = null
  root.dataset.kLens = ""
  let jumpedTo: Element | null = null
  const keyed = () =>
    "keyboard" in root.dataset || Boolean(doc.activeElement?.matches(":focus-visible"))

  const lens = createLens({
    root,
    header,
    page: Boolean(page),
    reduced: () => s.reducedMotion(),
    wake: () => s.wakeGpu(),
    follow: () => s.layout?.moving ?? false,
    shown: (t) => {
      if (t.level === "card" || t.el === jumpedTo) return true
      if (!keyed()) return false
      if (t.level === "panel") return true
      return !(
        root.hasAttribute("data-k-row-hover") &&
        !("keyboard" in root.dataset) &&
        !t.el.matches(":hover")
      )
    },
  })
  s.lens = lens

  const lensTarget = (active: Element | null): LensTarget | null | "out" => {
    if (!active || !root.contains(active) || !doc.hasFocus()) return "out"
    if (active === root) return { el: root, level: "panel" }
    const r = s.rows[s.rowAt(active)]
    if (r) {
      const bodyEl = active.closest<HTMLElement>(".knobs-x-body")
      if (bodyEl && r.row.contains(bodyEl)) {
        const part = [...bodyEl.children].find((c) => c.contains(active))
        if (part instanceof HTMLElement) return { el: part, level: "editor" }
      }
      const sub = active.closest<HTMLElement>(".knobs-sub,.knobs-x-head")
      if (sub && r.row.contains(sub)) return { el: sub, level: "row" }
      return { el: r.row.closest<HTMLElement>(".knobs-card > *") ?? r.row, level: "row" }
    }
    const strip = active.closest<HTMLElement>(".knobs-card > .knobs-presets")
    if (strip) return { el: strip, level: "row" }
    const card = s.cardOf(active)
    return card ? { el: card, level: "card" } : null
  }

  const partName = (part: HTMLElement, active: Element | null) =>
    part.querySelector(".knobs-strip-label")?.textContent ||
    active?.getAttribute("aria-label") ||
    part.getAttribute("aria-label") ||
    "Editor"

  const trailFor = (t: LensTarget | null | "out", active: Element | null): Crumb[] => {
    if (!t || t === "out" || t.level === "panel") return []
    const card = s.cardOf(active)
    return crumbTrail({
      card: card ? card.getAttribute("aria-label") || "Rows" : undefined,
      row: s.rows[s.rowAt(active)]?.display,
      editor: t.level === "editor" ? partName(t.el, active) : undefined,
    })
  }

  const crumbs =
    options.crumbs !== true || header.hidden || !s.titleEl.isConnected
      ? undefined
      : createCrumbs({
          header,
          title: s.titleEl,
          reduced: () => s.reducedMotion(),
          wake: () => s.wakeGpu(),
          jump: (level) => jump(level),
        })
  s.crumbs = crumbs

  let scopeQueued = false
  const queueScope = () => {
    if (scopeQueued) return
    scopeQueued = true
    queueMicrotask(() => {
      scopeQueued = false
      syncScope()
    })
  }

  const jump = (level: CrumbLevel | "panel") => {
    const active = doc.activeElement
    const quietOpt = { preventScroll: true } as FocusOptions
    let to: HTMLElement | null | undefined
    if (level === "panel") to = root
    else if (level === "card") to = s.cardOf(active)
    else if (level === "row") to = s.rows[s.rowAt(active)]?.input
    if (!to) return
    const t = lensTarget(to)
    jumpedTo = t && t !== "out" ? t.el : null
    to.focus(quietOpt)
    queueScope()
  }

  root.addEventListener(
    "mousedown",
    (event) => {
      if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return
      const target = event.target instanceof Element ? event.target : null
      const r = s.rows[s.rowAt(target)]
      if (!target || !r || r.leaving || r.row.closest("[hidden]")) return
      const own = target.closest<HTMLElement>(
        "button,input,select,textarea,a[href],[tabindex],[contenteditable]",
      )
      if (own && r.row.contains(own)) return
      event.preventDefault()
      r.input.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
      const t = lensTarget(doc.activeElement)
      jumpedTo = t && t !== "out" ? t.el : null
      queueScope()
    },
    true,
  )

  let titleDown: [number, number] | undefined
  s.titleEl.addEventListener("pointerdown", (event) => {
    titleDown = [event.clientX, event.clientY]
  })
  s.titleEl.addEventListener("click", (event) => {
    const [x, y] = titleDown ?? [event.clientX, event.clientY]
    titleDown = undefined
    if (Math.hypot(event.clientX - x, event.clientY - y) > 4) return
    if (doc.activeElement !== root) jump("panel")
  })

  let escTimer: ReturnType<typeof setTimeout> | undefined
  const pulseHint = () => {
    if (!crumbs) return
    crumbs.hint(true)
    clearTimeout(escTimer)
    const ms = parseFloat(getComputedStyle(root).getPropertyValue("--k-esc-hint-ms"))
    escTimer = setTimeout(() => crumbs.hint(false), Number.isFinite(ms) ? ms : 1800)
  }
  root.addEventListener(
    "keydown",
    (event) => {
      if (!["Shift", "Alt", "Meta", "Control", "CapsLock"].includes(event.key))
        queueMicrotask(pulseHint)
    },
    true,
  )

  let wasArmed = false
  let pointerHeld = false
  let lensFrame = 0
  let pointerOut = false

  const syncLens = () => {
    lensFrame = 0
    const active = doc.activeElement
    const target = lensTarget(active)
    if (pointerHeld && target !== "out") return
    if (jumpedTo && (target === "out" || target?.el !== jumpedTo)) jumpedTo = null
    lens.set(target === "out" && pointerOut ? null : target)
    lens.poke()
    if (crumbs) {
      const trail = trailFor(target, active)
      crumbs.set(trail, escTarget(trail, s.titleEl.textContent ?? ""))
      if (!trail.length) crumbs.hint(false)
    }
  }
  const queueLens = () => {
    if (!lensFrame) lensFrame = win?.requestAnimationFrame(syncLens) ?? 0
    if (!win) syncLens()
  }
  const onPress = (event: PointerEvent) => {
    pointerHeld = true
    pointerOut = !root.contains(event.target as Node)
  }
  const onRelease = () => {
    if (!pointerHeld) return
    setTimeout(() => {
      pointerHeld = false
      queueScope()
    })
  }
  const onPressOutside = (event: PointerEvent) => {
    const target = event.target as Element | null
    if (page || !target || root.contains(target)) return
    if (target.closest?.(".knobs-root,.knobs-layers")) return
    setTimeout(() => {
      const active = doc.activeElement as HTMLElement | null
      if (active && root.contains(active)) active.blur()
    })
  }
  doc.addEventListener("pointerdown", onPress, true)
  doc.addEventListener("pointerdown", onPressOutside, true)
  doc.addEventListener("pointerup", onRelease, true)
  doc.addEventListener("pointercancel", onRelease, true)
  root.addEventListener(
    "keydown",
    () => {
      pointerOut = false
    },
    true,
  )

  const choiceOptions = new WeakMap<Row, RowOptions>()
  const optionsOf = (r: Row): RowOptions | undefined => {
    if (r.editor?.options) return r.editor.options
    const control = r.choice
    if (!control || r.field.kind !== "choice") return undefined
    let o = choiceOptions.get(r)
    if (!o) {
      const values = r.field.options
      o = {
        count: values.length,
        choose: (i) => s.run(() => r.set(values[i])),
        shown: () => (control.isMenu() ? [] : control.buttons),
        anchor: control.menu,
      }
      choiceOptions.set(r, o)
    }
    return o
  }
  const optionsAt = (node: Element | null) => {
    if (hintCtrl.isActive || !node || !root.contains(node)) return undefined
    const r = s.rows[s.rowAt(node)]
    if (!r || r.row.closest("[data-disabled],[data-readonly]")) return undefined
    return optionsOf(r)
  }
  const groupStripAt = (node: Node | null) =>
    node ? [...s.groupStrips.values()].find((st) => st.element.contains(node)) : undefined
  const groupStripOptions = new Map<PresetStrip, RowOptions>()
  const optionsOfStrip = (strip: PresetStrip) => {
    let o = groupStripOptions.get(strip)
    if (!o) {
      o = {
        get count() {
          return strip.getEntries().length
        },
        choose: (i) => strip.select(i),
        shown: () => strip.getButtons(),
        anchor: strip.element,
      }
      groupStripOptions.set(strip, o)
    }
    return o
  }
  const stripDigits = () => visible(s.presetStrip.element) && s.presetStrip.getEntries().length > 1
  const stripOptions: RowOptions = {
    get count() {
      return s.presetStrip.getEntries().length
    },
    choose: (i) => s.presetStrip.select(i),
    shown: () => s.presetStrip.getButtons(),
    anchor: s.presetStrip.element,
  }
  const stripOptionsAt = (node: Element | null) => {
    if (hintCtrl.isActive || !node || stripDigitsShown) return undefined
    const own = groupStripAt(node)
    if (own)
      return visible(own.element) && own.getEntries().length > 1 && !own.nameField()
        ? optionsOfStrip(own)
        : undefined
    if (!stripDigits()) return undefined
    const at = s.presetStrip.element.contains(node) || s.focusLevel(node) === "panel"
    return at && !s.presetStrip.nameField() ? stripOptions : undefined
  }

  function syncScope() {
    const active = doc.activeElement
    const card = s.focusLevel(active) === "card" ? s.cardOf(active) : null
    if (card !== scoped) {
      scoped?.removeAttribute("data-k-scope")
      card?.setAttribute("data-k-scope", "")
      scoped = card
      s.wakeGpu()
    }
    const armed = lensTarget(active) !== "out"
    if (armed !== wasArmed) {
      wasArmed = armed
      root.toggleAttribute("data-k-armed", armed)
      s.wakeGpu()
    }
    queueLens()
    if (!popover.hidden) s.describeScope()
    optionKeys.show(
      "keyboard" in root.dataset ? (optionsAt(active) ?? stripOptionsAt(active)) : undefined,
    )
  }

  root.addEventListener("focusin", queueScope)
  root.addEventListener("focusout", queueScope)
  root.addEventListener("click", queueScope)
  root.addEventListener("keyup", queueScope)
  win?.addEventListener("blur", queueScope)
  win?.addEventListener("focus", queueScope)
  root.addEventListener("scroll", queueScope, { capture: true, passive: true })

  const pickOption = (event: KeyboardEvent) => {
    if (!/^[1-9]$/.test(event.key) || event.altKey || event.shiftKey) return false
    const target = event.target as HTMLElement
    const r = s.rows[s.rowAt(target)]
    const o = r && optionsOf(r)
    if (!o) return false
    event.preventDefault()
    event.stopPropagation()
    const i = digitOption(event.key, o.count)
    if (i !== undefined && !r.row.closest("[data-disabled],[data-readonly]")) o.choose(i)
    return true
  }

  const pressTool = (event: KeyboardEvent, inPanel: boolean) => {
    if (event.repeat) return false
    if (
      (event.key === "Enter" || event.key === " ") &&
      (event.target as Element | null)?.closest?.("button,[role=button],[role=switch],[role=tab]")
    )
      return false
    for (const bar of s.toolbars.values()) {
      if (bar.row.hasAttribute("data-disabled") || bar.row.hasAttribute("data-readonly")) continue
      const item: ToolbarItem | undefined =
        (inPanel ? bar.match(event, false) : undefined) ?? bar.match(event, true)
      if (!item) continue
      event.preventDefault()
      bar.press(item)
      return true
    }
    for (const [key, { row, button }] of s.keyedActions) {
      if (row.row.hasAttribute("data-disabled") || row.row.hasAttribute("data-readonly")) continue
      const where = s.actionKey(key, row.field as ActionField)
      if (!where || where.scope === "none" || (where.scope === "panel" && !inPanel)) continue
      if (!matchesCombo(where.key, event)) continue
      event.preventDefault()
      if (!s.reducedMotion()) {
        button.classList.add("knobs-pressed")
        setTimeout(() => button.classList.remove("knobs-pressed"), 140)
      }
      cue(root, "press")
      s.run(() => controls.action(key as keyof S & string))
      s.wakeGpu()
      return true
    }
    return false
  }

  const onGlobalKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || (!s.toolbars.size && !s.keyedActions.size))
      return
    const target = event.target as Node | null
    if (target && root.contains(target)) return
    if (isTypingTarget(target)) return
    pressTool(event, false)
  }
  doc.addEventListener("keydown", onGlobalKey)

  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return
    const target = event.target as HTMLElement
    const typing = isTypingTarget(target)
    if (!typing && !hintCtrl.isActive && !event.metaKey && !event.ctrlKey && pickOption(event))
      return
    if (!typing && !hintCtrl.isActive && pressTool(event, true)) return
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.code === "KeyZ") {
      if (typing || hintCtrl.isActive) return
      const back = !event.shiftKey
      if (!bound(back ? "undo" : "redo")) return
      event.preventDefault()
      if (back) s.undo()
      else s.redo()
      return
    }
    if (event.metaKey || event.ctrlKey) return
    if (event.altKey) {
      if (typing || hintCtrl.isActive) return
      if (s.layout && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault()
        s.byUser(() => s.stepSection(event.key === "ArrowUp" ? -1 : 1))
        return
      }
      const digit = /^Digit([1-9])$/.exec(event.code)
      if (digit && s.tabStrip.tabs.length > 1) {
        const tab = s.tabStrip.tabs[Number(digit[1]) - 1]
        if (tab) {
          event.preventDefault()
          s.selectTab(tab.id, false)
        }
        return
      }
      const all = pressedAlt("mutate", event)
      const group =
        !all && bound("mutate") && pressedAlt("group", event) ? focusedGroup(target) : undefined
      if (!all && !group) return
      event.preventDefault()
      if (all) s.run(() => rollFrom(target, true))
      else if (group) s.run(() => s.rerollGroup(group, true))
      return
    }
    if (hintCtrl.handleKey(event)) return
    if (event.key === "Escape") {
      if (!popover.hidden) {
        event.preventDefault()
        event.stopPropagation()
        s.togglePopover(false)
        s.helpButton?.focus({ preventScroll: true })
        return
      }
      if (s.selected.size && !typing) {
        event.preventDefault()
        event.stopPropagation()
        s.clearSelection()
        return
      }
      if (page && filterEl.value && !typing) {
        event.preventDefault()
        event.stopPropagation()
        closeFilter(true)
        return
      }
      const level = typing ? "none" : s.focusLevel(target)
      if (level === "row" || level === "card") {
        event.preventDefault()
        event.stopPropagation()
        climb(target)
        return
      }
      if (page && level === "panel") {
        event.preventDefault()
        ;(doc.activeElement as HTMLElement | null)?.blur()
        return
      }
      if (close) {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
    }
    if (!close && !page && !typing && pressed("leave", event)) {
      const active = doc.activeElement as HTMLElement | null
      if (active && root.contains(active)) {
        event.preventDefault()
        active.blur()
      }
      return
    }
    if (event.key === "Tab" && page && !typing) {
      event.preventDefault()
      const cardsNow = [
        ...body.querySelectorAll<HTMLElement>(".knobs-tile,.knobs-section-head[data-folded]"),
      ].filter(visible)
      const nodes = s.pageStops()
      const step = event.shiftKey ? -1 : 1
      let at = cardsNow.indexOf(
        target.closest<HTMLElement>(".knobs-tile,.knobs-section-head[data-folded]")!,
      )
      const lit = cardsNow.findIndex((c) => c.classList.contains("knobs-highlighted"))
      if (at < 0 && step > 0 && lit >= 0) at = lit - 1
      for (let n = 0; n < cardsNow.length; n++) {
        at =
          at < 0
            ? step > 0
              ? 0
              : cardsNow.length - 1
            : (at + step + cardsNow.length) % cardsNow.length
        const first = nodes.find((node) => cardsNow[at]!.contains(node))
        if (first) {
          s.wholeCard = true
          first.focus({ preventScroll: true })
          s.wholeCard = false
          break
        }
      }
      return
    }
    if (event.key === "Tab" && !inline) {
      const list = focusables()
      const at = list.indexOf(target)
      const between = target === root || s.cardOf(target) === target
      if (list.length && ((at < 0 && !between) || at === (event.shiftKey ? 0 : list.length - 1))) {
        event.preventDefault()
        list[event.shiftKey ? list.length - 1 : 0]!.focus()
      }
      return
    }
    if (typing) return
    const key = event.key
    const foldKey =
      key === "Enter" || key === " "
        ? "toggle"
        : key === "ArrowLeft"
          ? true
          : key === "ArrowRight"
            ? false
            : undefined
    if (foldKey !== undefined) {
      if (target.dataset.subhead !== undefined) {
        const id = target.dataset.subhead
        event.preventDefault()
        s.foldSub(id, foldKey === "toggle" ? !s.subFolds.get(id) : foldKey)
        return
      }
      if (
        target.hasAttribute("data-foldable") &&
        target.dataset.section !== undefined &&
        s.layout
      ) {
        const section = target.dataset.section
        event.preventDefault()
        s.byUser(() =>
          s.foldSection(section, foldKey === "toggle" ? !s.layout!.isFolded(section) : foldKey),
        )
        return
      }
      if (target.hasAttribute("data-foldable") && target.dataset.group !== undefined) {
        const group = target.dataset.group
        event.preventDefault()
        s.byUser(() => s.fold(group, foldKey === "toggle" ? !s.folds.get(group) : foldKey))
        return
      }
    }
    if (bound("menu") && (key === "ContextMenu" || (key === "F10" && event.shiftKey))) {
      event.preventDefault()
      event.stopPropagation()
      s.menuFromKeyboard()
      return
    }
    if (pressed("compare", event)) {
      event.preventDefault()
      if (!event.repeat) controls.compare(true)
      return
    }
    if (pressed("help", event) && showFooter) {
      event.preventDefault()
      event.stopPropagation()
      s.togglePopover()
      return
    }
    if (pressed("presets", event)) {
      const direction = key === keys.presets[0] ? -1 : 1
      const strip = groupStripAt(target) ?? s.presetStrip
      const presetsShown = visible(strip.element) && strip.getEntries().length > 1
      if (presetsShown) strip.cycle(direction)
      else if (!s.cycleTab(direction)) return
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (pressed("redo", event)) {
      event.preventDefault()
      s.redo()
      return
    }
    if (pressed("undo", event)) {
      event.preventDefault()
      s.undo()
      return
    }
    if (pressed("first", event)) {
      event.preventDefault()
      s.rows.find((r) => visible(r.input))?.input.focus(page ? { preventScroll: true } : undefined)
      return
    }
    if (key === "/" && page && page.filter !== false) {
      event.preventDefault()
      openFilter()
      return
    }
    if (key === "/" && s.search) {
      event.preventDefault()
      searchReturn = target
      s.search.focus()
      return
    }
    if (/^[1-9]$/.test(key) && groupStripAt(target)) return
    if (/^[1-9]$/.test(key)) {
      const group = page ? focusedGroup(target) : undefined
      const groupDigits = Boolean(group && s.groupChips.has(group))
      if (groupDigits) {
        event.preventDefault()
        s.run(() => s.applyGroupPreset(group!, Number(key) - 1))
        return
      }
      const route = digitRoute(key, {
        options: false,
        keeps: s.tracks.has(target),
        presets: stripDigits() ? s.presetStrip.getEntries().length : 0,
      })
      if (route === "presets") {
        event.preventDefault()
        s.presetStrip.select(Number(key) - 1)
        return
      }
    }
    if (pressed("hint", event)) {
      event.preventDefault()
      s.hintScrollY = win?.scrollY ?? 0
      if (!unregisterHints || !pageHints(doc).start()) hintCtrl.start(collectHintTargets())
      return
    }
    if (pressed("resetAll", event)) {
      event.preventDefault()
      s.run(() => resetFrom(target))
      return
    }
    if (pressed("random", event)) {
      event.preventDefault()
      s.run(() => rollFrom(target, false))
      return
    }
    if (pressed("group", event) && bound("random")) {
      const group = focusedGroup(target)
      if (group) {
        event.preventDefault()
        s.run(() => s.rerollGroup(group, false))
      }
      return
    }
    if (pressed("lock", event)) {
      event.preventDefault()
      s.toggleLock()
      return
    }
    if (pressed("copy", event)) {
      event.preventDefault()
      const chosen = s.selectionKeys()
      if (chosen) s.copyKeys(chosen)
      else s.copyValues()
      return
    }
    if (pressed("save", event) && showVariants) {
      event.preventDefault()
      ;(groupStripAt(target) ?? s.presetStrip).save()
      return
    }
    const index = s.rowAt(target)
    if (pressed("reset", event) && !(target instanceof HTMLInputElement)) {
      const chosen = s.selectionKeys() ?? (index >= 0 ? s.keysOf([index]) : undefined)
      if (chosen?.length) {
        event.preventDefault()
        cue(root, "reset")
        s.run(() => controls.reset(chosen))
      }
      return
    }
    if ((key === "ArrowDown" || key === "ArrowUp") && event.shiftKey && index >= 0) {
      event.preventDefault()
      event.stopPropagation()
      if (!s.selected.size || s.anchor < 0) s.anchor = s.head = index
      s.head = Math.max(0, Math.min(s.rows.length - 1, s.head + (key === "ArrowDown" ? 1 : -1)))
      s.selectRange(s.anchor, s.head)
      s.focusRow(s.head)
      return
    }
    const down = key === "ArrowDown" || (prefs.vim && key === "j")
    const up = key === "ArrowUp" || (prefs.vim && key === "k")
    const right = key === "ArrowRight"
    const left = key === "ArrowLeft"
    const bar = actionBarButtons()
    const barIndex = bar.indexOf(target as HTMLButtonElement)
    if (barIndex >= 0) lastActionButton = bar[barIndex]
    if (up || down) {
      event.preventDefault()
      event.stopPropagation()
      const list = s.stops()
      const at = list.findIndex((stop) => stop.contains(target))
      if (at < 0 && s.cardOf(target) === target) {
        const inside = s.rows.filter((r) => target.contains(r.row) && visible(r.input))
        const r = down ? inside[0] : inside.at(-1)
        if (r) return void r.input.focus(page ? { preventScroll: true } : undefined)
      }
      const step = at + (down ? 1 : -1)
      const next =
        at < 0
          ? down
            ? 0
            : list.length - 1
          : prefs.wrap
            ? (step + list.length) % list.length
            : Math.max(0, Math.min(list.length - 1, step))
      list[next]?.focus(page ? { preventScroll: true } : undefined)
    } else if ((left || right) && barIndex >= 0) {
      event.preventDefault()
      event.stopPropagation()
      bar[(barIndex + (right ? 1 : -1) + bar.length) % bar.length]?.focus()
    } else if ((left || right) && s.tracks.has(target)) {
      event.preventDefault()
      event.stopPropagation()
      const t = s.tracks.get(target)!
      const next = stepValue(
        t.field,
        t.get(),
        (right ? 1 : -1) * (event.shiftKey ? prefs.bigStep : 1),
      )
      if (next === t.get()) cue(root, "limit")
      t.set(next)
    } else if (
      (left || right) &&
      index >= 0 &&
      target === s.rows[index]!.input &&
      s.rows[index]!.keys.length
    ) {
      event.preventDefault()
      event.stopPropagation()
      const row = s.rows[index]!
      const field = row.field
      const value = controls.get()[row.key]
      const direction = right ? 1 : -1
      if (field.kind === "choice")
        row.set(
          field.options[
            (field.options.indexOf(String(value)) + direction + field.options.length) %
              field.options.length
          ],
        )
      else if (field.kind === "toggle") row.set(!value)
    } else if (prefs.edit && s.tracks.has(target) && /^[0-9.\-]$/.test(event.key)) {
      event.preventDefault()
      const { slider } = s.tracks.get(target)!
      slider.edit(event.key)
    }
  }

  root.onkeydown = (event) => {
    onKey(event)
    if (event.defaultPrevented) event.stopPropagation()
  }

  // Disabled and read-only rows take no edits.
  root.addEventListener(
    "pointerdown",
    (event) => {
      if (!s.blockedAt(event.target) || event.shiftKey || event.metaKey) return
      event.preventDefault()
      event.stopPropagation()
      const at = s.rowAt(event.target as Node)
      s.rows[at]?.input.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    },
    true,
  )
  for (const type of ["click", "dblclick"])
    root.addEventListener(
      type,
      (event) => {
        if (!s.blockedAt(event.target)) return
        event.preventDefault()
        event.stopPropagation()
      },
      true,
    )
  root.addEventListener(
    "wheel",
    (event) => {
      if (s.blockedAt(event.target)) event.stopPropagation()
    },
    { capture: true, passive: true },
  )
  root.addEventListener(
    "keydown",
    (event) => {
      if (!s.blockedAt(event.target) || event.metaKey || event.ctrlKey || event.isComposing) return
      const k = event.key
      const edit =
        ["ArrowLeft", "ArrowRight", "Enter", " ", "Home", "End", "PageUp", "PageDown"].includes(
          k,
        ) ||
        (!event.altKey && /^[0-9.\-]$/.test(k)) ||
        pressed("reset", event)
      if (!edit) return
      event.preventDefault()
      event.stopPropagation()
    },
    true,
  )

  // Keyboard quiets hover until real pointer movement.
  let pointerAt = ""
  const quieted: Element[] = []
  const quiet = (from: Element | null) => {
    for (let at = from; at && root.contains(at); at = at === root ? null : at.parentElement) {
      if (at.hasAttribute("data-k-quiet")) break
      at.setAttribute("data-k-quiet", "")
      quieted.push(at)
    }
  }
  const keyboardOn = (on: boolean) => {
    if ("keyboard" in root.dataset === on) return
    if (on) {
      root.dataset.keyboard = ""
      quiet(root)
      for (const node of root.querySelectorAll(":hover")) quiet(node)
    } else {
      delete root.dataset.keyboard
      for (const node of quieted.splice(0)) node.removeAttribute("data-k-quiet")
    }
    queueScope()
    s.wakeGpu()
  }
  root.addEventListener("pointerover", (event) => {
    if ("keyboard" in root.dataset) quiet(event.target as Element)
  })
  root.addEventListener(
    "keydown",
    (event) => {
      if (!["Shift", "Alt", "Meta", "Control", "CapsLock"].includes(event.key)) keyboardOn(true)
    },
    true,
  )
  root.addEventListener("pointermove", (event) => {
    const at = `${event.screenX},${event.screenY}`
    if (at === pointerAt) return
    pointerAt = at
    keyboardOn(false)
  })
  root.addEventListener("pointerdown", () => keyboardOn(false), true)

  s.raise = () => {
    if (!inline) {
      root.style.zIndex = nextLayerZ()
      s.wakeGpu()
    }
  }
  root.onpointerdown = s.raise
  root.addEventListener("focusin", s.raise)

  const endCompare = (event: Event) => {
    if (event.type === "blur" || (event as KeyboardEvent).key === "\\") controls.compare(false)
  }
  doc.addEventListener("keyup", endCompare, true)
  doc.defaultView?.addEventListener("blur", endCompare)

  if (remember) {
    root.addEventListener("focusin", (event) => {
      const stop = s.stops().findIndex((st) => st.contains(event.target as Node))
      if (stop >= 0) writeSession(controls.id, { focus: { inline, stop } })
    })
    root.addEventListener("focusout", () =>
      setTimeout(() => {
        if (!root.isConnected || !doc.hasFocus() || root.contains(doc.activeElement)) return
        if (readSession(controls.id).focus?.inline === inline)
          writeSession(controls.id, { focus: undefined })
      }),
    )
  }

  s.disposers.push(() => {
    doc.removeEventListener("keydown", onGlobalKey)
    unregisterHints?.()
    hintCtrl.stop()
    lens.dispose()
    win?.cancelAnimationFrame(lensFrame)
    doc.removeEventListener("pointerdown", onPress, true)
    doc.removeEventListener("pointerdown", onPressOutside, true)
    doc.removeEventListener("pointerup", onRelease, true)
    doc.removeEventListener("pointercancel", onRelease, true)
    crumbs?.dispose()
    clearTimeout(escTimer)
    win?.removeEventListener("blur", queueScope)
    win?.removeEventListener("focus", queueScope)
    doc.removeEventListener("keyup", endCompare, true)
    doc.defaultView?.removeEventListener("blur", endCompare)
    controls.compare(false)
    optionKeys.dispose()
  })
}
