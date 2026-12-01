import type { Schema } from "../core/schema.js"
import type { HeaderButton, PanelCommand } from "../core/store.js"
import { createHeaderDie, type HeaderDie } from "./die.js"
import { dock, paneHeadOf } from "./dock.js"
import { flash } from "./flash.js"
import { CHECK_PATH, type IconName, iconSvg } from "./icons.js"
import { keyLabel } from "./prefs.js"
import { reveal } from "./reveal.js"
import { type CommandScope, scopeLabel } from "./scope.js"
import { cue, SOUND_PREF, sound } from "./sound.js"
import { spin } from "./spin.js"
import {
  ariaKeys,
  COPIED_MS,
  copyByCommand,
  type PanelState,
  readableTitle,
  visible,
} from "./state.js"

export function initHeader<S extends Schema>(s: PanelState<S>) {
  const {
    controls,
    host,
    options,
    doc,
    el,
    inline,
    page,
    close,
    embed,
    shownGroups,
    titleText,
    toggleKey,
    soundOptions,
    showVariants,
    showHistory,
    showFooter,
    marks,
    keys,
    prefs,
    root,
    header,
    headActions,
    tools,
    filterEl,
    popover,
    pinnedBody,
    body,
    customActions,
    emptyEl,
    text,
    apply,
    status,
    live,
    bound,
    showKey,
  } = s

  const headerOptions = typeof options.header === "object" ? options.header : undefined
  s.shows = (button: HeaderButton) =>
    headerOptions?.buttons ? headerOptions.buttons.includes(button) : button !== "help"

  s.iconButton = (icon: IconName, label: string, shortcut: string, action: () => unknown) => {
    const node = s.button("", action)
    node.append(iconSvg(doc, icon))
    node.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      if (!root.contains(doc.activeElement))
        root.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    })
    node.setAttribute("aria-label", label)
    if (shortcut) node.setAttribute("aria-keyshortcuts", shortcut)
    return node
  }

  const handOff = (node: HTMLButtonElement) => {
    const bar = node.closest(".knobs-head-actions, .knobs-group-head") ?? root
    queueMicrotask(() => {
      if (doc.activeElement !== node && doc.activeElement !== doc.body) return
      const here = [...bar.querySelectorAll<HTMLButtonElement>("button")].filter(
        (b) => !b.hidden && !b.disabled && b.dataset.shown !== "false" && visible(b),
      )
      const after = here.find(
        (b) => node.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
      )
      ;(after ?? here.at(-1) ?? root).focus({ preventScroll: true })
    })
  }

  s.bloom = (node: HTMLButtonElement, on: boolean) => {
    const shown = String(on)
    if (!on && doc.activeElement === node) handOff(node)
    if (node.disabled !== !on) node.disabled = !on
    if (node.dataset.shown === shown) return false
    node.dataset.shown = shown
    return true
  }

  const place = (node: HTMLButtonElement, icon: IconName) => {
    headActions.append(node)
    s.headerButtons.push({ button: node, icon })
    return node
  }
  const headButton = (icon: IconName, label: string, shortcut: string, action: () => unknown) =>
    place(s.iconButton(icon, label, shortcut, action), icon)

  popover.className = "knobs-popover"
  popover.hidden = true
  popover.setAttribute("role", "note")
  popover.setAttribute("aria-label", "Keyboard shortcuts")
  const popGrid = el("div")
  popGrid.className = "knobs-popover-grid"
  const SCOPED = {
    both: "Random / Reset all",
    random: "Random all",
    reset: "Reset all",
    mutate: "Mutate: small changes",
  }
  const scopedDescs: [HTMLElement, string][] = []
  const pair = (a: PanelCommand, b: PanelCommand, what: string) =>
    bound(a) && bound(b) ? [[`${showKey(a)} / ${showKey(b)}`, what]] : []
  for (const [k, desc] of [
    ...(page
      ? [
          ["Tab / ⇧Tab", "Next / previous group"],
          ["↑ ↓", "Move between rows"],
          ["⌥↑ / ⌥↓", "Jump to section"],
          ["Enter / Space", "Fold / open section or card"],
          ...(page.filter !== false ? [["/", "Filter rows"]] : []),
          ["1–9", "Group's preset (or header's)"],
        ]
      : [
          ["↑ ↓ / j k", "Move between controls"],
          ["← →", "Adjust · Shift for 10×"],
          ...(options.search ? [["/", "Search controls"]] : []),
          ...(options.tabs?.length ? [["⌥1–9", "Switch tab"]] : []),
          ["1–9", "Pick option or preset"],
        ]),
    ["⌥ drag", "Fine adjust"],
    ...(bound("presets") ? [[showKey("presets"), "Cycle presets"]] : []),
    ...(bound("hint") ? [[showKey("hint"), "Jump to anything by code"]] : []),
    ...(prefs.edit ? [[page ? "Enter" : "0–9 / Enter", "Edit number inline"]] : []),
    ...(bound("reset") ? [[keyLabel(keys.reset[0]!), "Reset row · delete saved preset"]] : []),
    ...(bound("random") && bound("resetAll")
      ? [[`${showKey("random")} / ${showKey("resetAll")}`, SCOPED.both]]
      : bound("random")
        ? [[showKey("random"), SCOPED.random]]
        : bound("resetAll")
          ? [[showKey("resetAll"), SCOPED.reset]]
          : []),
    ...(bound("mutate") ? [[showKey("mutate", true), SCOPED.mutate]] : []),
    ...(bound("group") && (bound("random") || bound("mutate"))
      ? [[`${showKey("group")} / ${showKey("group", true)}`, "Random / Mutate group"]]
      : []),
    ...(bound("lock") ? [[showKey("lock"), "Lock the row (or group) from Random"]] : []),
    ["⇧ click / ⇧↑↓", "Select rows (⌘ adds)"],
    ...(bound("menu") ? [["⇧F10", "Row menu"]] : []),
    ...(bound("compare") ? [[`hold ${showKey("compare")}`, "Compare with before"]] : []),
    ...(bound("copy") ? [[showKey("copy"), "Copy values"]] : []),
    ...(showVariants && bound("save") ? [[showKey("save"), "Save and name a preset"]] : []),
    ...(pair("undo", "redo", "Undo / Redo") as [string, string][]),
    ...(bound("undo") && !bound("redo") ? [[showKey("undo"), "Undo"]] : []),
    ...(toggleKey ? [[keyLabel(toggleKey), "Show / hide the page's panels"]] : []),
    ...(close
      ? [["Esc", "Up a level: row, card, panel, close"]]
      : page || (inline && keys.leave.includes("Escape"))
        ? [["Esc", "Up a level: row, card, panel, out"]]
        : inline && bound("leave")
          ? [
              ["Esc", "Up a level: row, card, panel"],
              [showKey("leave"), "Leave the panel"],
            ]
          : []),
  ] as [string, string][]) {
    const span = el("span", desc)
    popGrid.append(el("kbd", k), span)
    if (Object.values(SCOPED).includes(desc)) scopedDescs.push([span, desc])
  }
  popover.append(popGrid)

  const baseAt = (scope: CommandScope, from: Node | null) => {
    const group =
      scope === "row"
        ? s.rows[s.rowAt(from)]?.group
        : scope === "group"
          ? (s.cardOf(from)?.dataset.group ?? undefined)
          : undefined
    const targetKeys =
      scope === "row"
        ? (s.rows[s.rowAt(from)]?.keys ?? [])
        : scope === "group"
          ? s.cardKeys(s.cardOf(from)!)
          : scope === "selection"
            ? (s.selectionKeys() ?? [])
            : undefined
    const index = group === undefined ? -1 : controls.activeGroupPreset(group)
    const where = (targetKeys?.length ? controls.scopeOf(targetKeys[0]!) : s.stripScope()) ?? null
    const ref = where === null ? null : controls.activePreset(where)
    const name =
      index >= 0
        ? controls.groupPresets[group!]?.[index]?.name
        : ref?.kind === "preset"
          ? s.presetLabel(ref.id, where!)
          : ref
            ? (where === "" ? controls.variants : controls.scopes[where!]?.variants)
                ?.list()
                .find((v) => v.id === ref.id)?.name
            : undefined
    if (!name) return null
    const off = targetKeys
      ? targetKeys.some((k) => controls.isModified(k as keyof S & string))
      : controls.isModified()
    return { name, off }
  }

  s.describeScope = (from: Node | null = doc.activeElement) => {
    const scope = s.scopeAt(from)
    const base = baseAt(scope, from)
    const lead = (verb: string) => (scope === "all" ? verb : scopeLabel(verb, scope))
    const random = base ? `${lead("Random")} around ${base.name}` : scopeLabel("Random", scope)
    const reset = !base
      ? scopeLabel("Reset", scope)
      : base.off
        ? `${scope === "all" ? "Back" : `${scopeLabel("Reset", scope)} back`} to ${base.name}`
        : `${scopeLabel("Reset", scope)} to defaults`
    for (const [span, which] of scopedDescs) {
      const line =
        which === SCOPED.both
          ? `${random} / ${reset}`
          : which === SCOPED.random
            ? random
            : which === SCOPED.reset
              ? reset
              : `${scopeLabel("Mutate", scope)}: small changes`
      if (span.textContent !== line) span.textContent = line
    }
  }

  s.togglePopover = (open?: boolean) => {
    const next = open ?? (Boolean(popover.hidden) || popover.dataset.leaving === "true")
    if (next) s.describeScope()
    reveal(popover, next)
    s.helpButton?.setAttribute("aria-expanded", String(next))
    s.positioned?.constrain()
    s.wakeGpu()
  }

  const command = (icon: IconName, label: string, shortcut: string, action: () => unknown) => {
    const node = headButton(icon, label, shortcut, action)
    node.classList.add("knobs-head-cmd")
    return node
  }

  const die = createHeaderDie(doc, () => s.wakeGpu())
  s.die = die
  s.disposers.push(() => die.dispose())

  s.shownKeys = () =>
    shownGroups ? (s.rows.flatMap((r) => r.keys) as (keyof S & string)[]) : undefined

  const findGroupDie = (roller: HeaderDie) => {
    for (const g of s.groupDice.values()) if (g.die === roller) return g.button
    return undefined
  }

  s.tumble = (roller: HeaderDie, nudge: boolean) => {
    roller.roll(nudge)
    flash(roller === die ? s.randomButton : findGroupDie(roller), () => s.wakeGpu())
  }

  s.reroll = (
    targetKeys: readonly string[] | undefined,
    nudge: boolean,
    roller: HeaderDie = die,
  ) => {
    const scoped = targetKeys ?? s.shownKeys()
    const pool = (scoped ?? s.rows.flatMap((r) => r.keys)).filter((k) =>
      controls.canRoll(k as keyof S & string),
    ) as (keyof S & string)[]
    if (pool.length === 0) return
    s.tumble(roller, nudge)
    if (nudge) controls.mutate(scoped ? pool : undefined)
    else controls.randomize(scoped ? pool : undefined)
  }

  const randomButton = command("random", "Random", "r", () => {})
  randomButton.setAttribute(
    "aria-keyshortcuts",
    [...keys.random, ...keys.mutate.map((k) => `Alt+${k}`)].join(" "),
  )
  if ((!bound("random") && !bound("mutate")) || !s.shows("random")) randomButton.hidden = true
  randomButton.onclick = (event) => s.run(() => s.reroll(undefined, event.altKey))
  randomButton.querySelector(".knobs-icon")?.replaceWith(die.node)
  s.randomButton = randomButton

  s.turn = (button: HTMLButtonElement) => {
    spin(
      button,
      () => s.wakeGpu(),
      () => s.syncResets(),
    )
    flash(button, () => s.wakeGpu())
  }

  s.resetAll = () => {
    if (!s.resetBtn.hidden && s.resetBtn.dataset.shown === "true" && s.headerShown())
      s.turn(s.resetBtn)
    cue(root, "reset")
    controls.reset(s.shownKeys())
  }

  const resetBtn = command("reset", "Reset", ariaKeys(keys.resetAll), () => s.resetAll())
  if (!bound("resetAll") || !marks || !s.shows("reset")) resetBtn.hidden = true
  s.resetBtn = resetBtn

  s.copyValues = () => void s.copy(s.copyText())
  const copyButton = command("copy", "Copy", ariaKeys(keys.copy), () => s.copyValues())
  if (!bound("copy") || !s.shows("copy")) copyButton.hidden = true
  copyButton.classList.add("knobs-copy")
  const check = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
  check.setAttribute("viewBox", "0 0 256 256")
  check.setAttribute("aria-hidden", "true")
  check.setAttribute("class", "knobs-icon knobs-check")
  const checkPath = doc.createElementNS("http://www.w3.org/2000/svg", "path")
  checkPath.setAttribute("d", CHECK_PATH)
  checkPath.setAttribute("pathLength", "1")
  check.append(checkPath)
  copyButton.append(check)
  s.copyButton = copyButton

  let copiedTimer: ReturnType<typeof setTimeout> | undefined
  s.disposers.push(() => clearTimeout(copiedTimer))
  const copied = () => {
    clearTimeout(copiedTimer)
    copyButton.dataset.copied = ""
    flash(copyButton, () => s.wakeGpu())
    cue(root, "copy")
    s.announce("Copied")
    copiedTimer = setTimeout(() => {
      delete copyButton.dataset.copied
      s.wakeGpu()
    }, COPIED_MS)
  }

  s.copy = async (value: string, inPlace = true) => {
    const done = () => {
      if (inPlace && !copyButton.hidden && s.headerShown()) copied()
      else s.say("Copied.")
    }
    try {
      await doc.defaultView!.navigator.clipboard.writeText(value)
      done()
    } catch {
      if (copyByCommand(doc, value)) done()
      else {
        text.value = value
        if (page) s.togglePopover(true)
        reveal(text, true)
        apply.hidden = true
        s.positioned?.constrain()
        text.focus()
        text.select()
        s.say("Clipboard unavailable. Copy the selected text.", 6000)
      }
    }
    s.wakeGpu()
  }

  s.undo = () => {
    if (controls.canUndo) {
      cue(root, "undo")
      flash(s.undoButton, () => s.wakeGpu())
    }
    controls.undo()
  }
  s.redo = () => {
    if (controls.canRedo) {
      cue(root, "redo")
      flash(s.redoButton, () => s.wakeGpu())
    }
    controls.redo()
  }

  const undoButton = s.iconButton("undo", "Undo", ariaKeys(keys.undo), () => s.undo())
  const redoButton = s.iconButton("redo", "Redo", ariaKeys(keys.redo), () => s.redo())
  s.undoButton = undoButton
  s.redoButton = redoButton
  s.bloom(resetBtn, false)
  s.bloom(undoButton, false)
  s.bloom(redoButton, false)

  const history = el("span")
  history.className = "knobs-head-history"
  if (showHistory && (bound("undo") || bound("redo"))) {
    place(undoButton, "undo")
    place(redoButton, "redo")
    history.append(undoButton, redoButton)
    headActions.append(history)
    if (!bound("undo") || !s.shows("undo")) undoButton.hidden = true
    if (!bound("redo") || !s.shows("redo")) redoButton.hidden = true
    if (undoButton.hidden && redoButton.hidden) history.hidden = true
  }
  if (showFooter && bound("help")) {
    const hb = headButton("help", "Keyboard shortcuts", "?", () => s.togglePopover())
    hb.setAttribute("aria-expanded", "false")
    hb.classList.add("knobs-head-split")
    if (!s.shows("help")) hb.hidden = true
    s.helpButton = hb
  }
  const dismiss = close ? headButton("close", `Close ${controls.id}`, "", close) : undefined
  dismiss?.classList.add("knobs-close")
  if (dismiss && (!s.helpButton || s.helpButton.hidden)) dismiss.classList.add("knobs-head-split")
  if (dismiss && !s.shows("close")) dismiss.hidden = true
  s.dismiss = dismiss

  for (const node of [history, resetBtn, copyButton, randomButton, s.helpButton, dismiss])
    if (node && (node !== history || history.parentNode)) headActions.append(node)

  const titleEl = el(
    "strong",
    titleText && headerOptions?.title !== false ? readableTitle(titleText) : "",
  )
  if (s.helpButton?.hidden)
    titleEl.title = `${titleEl.textContent ? `${titleEl.textContent}\n` : ""}Press ${showKey("help")} for keyboard shortcuts`
  s.titleEl = titleEl

  if (page) {
    if (page.filter !== false) {
      filterEl.type = "search"
      filterEl.className = "knobs-filter"
      filterEl.placeholder = "Filter"
      filterEl.spellcheck = false
      filterEl.setAttribute("aria-label", "Filter rows")
      filterEl.setAttribute("aria-keyshortcuts", "/")
      filterEl.tabIndex = -1
      tools.append(filterEl)
    }
    tools.append(headActions)
    header.append(titleEl, s.presetStrip.element, tools)
    if (s.nav) header.append(s.nav.element)
  } else {
    header.append(titleEl, headActions)
  }
  if ((options.header === false || embed) && !page) header.hidden = true

  const untitled = !page && !header.hidden && !titleEl.textContent
  const paneHead = untitled && inline ? paneHeadOf(host) : undefined
  const undock = paneHead ? dock(headActions, paneHead) : undefined
  if (undock) {
    header.hidden = true
    s.disposers.push(undock)
  }
  s.undock = undock
  s.headerShown = () => Boolean(undock) || !header.hidden
  s.syncBand = (animate: boolean) => {
    if (!untitled || undock) return
    const any = s.headerButtons.some((b) => !b.button.hidden && b.button.dataset.shown !== "false")
    if (!animate) header.hidden = !any
    else if ((!header.hidden && header.dataset.leaving !== "true") !== any)
      reveal(header, any, () => s.wakeGpu())
  }

  if (showVariants && showFooter) {
    const transfer = el("div")
    transfer.className = "knobs-transfer"
    transfer.append(
      s.button("Export presets", () => void s.copy(s.stripVariants().export(), false)),
      s.button("Import presets", () => {
        reveal(text, true)
        reveal(apply, true)
        text.value = ""
        s.positioned?.constrain()
        text.focus()
      }),
    )
    popover.append(transfer)
  }

  if (soundOptions && showFooter) {
    const pref = el("div")
    pref.className = "knobs-transfer knobs-sound-pref"
    const soundButton = s.button("", () => {
      sound.enable(!sound.enabled)
      try {
        controls.storage?.setItem(SOUND_PREF, sound.enabled ? "on" : "off")
      } catch {}
      cue(root, "toggle", { direction: 1 })
    })
    const paintSound = () => {
      soundButton.textContent = sound.enabled ? "Sounds on" : "Sounds off"
      soundButton.setAttribute("aria-pressed", String(sound.enabled))
    }
    paintSound()
    s.disposers.push(sound.subscribe(paintSound))
    pref.append(soundButton)
    popover.append(pref)
  }

  if (page) {
    if (s.panelActions.length > 0) tools.insertBefore(customActions, headActions)
    popover.append(text, apply)
    root.append(header, body, popover, status, live)
  } else {
    root.append(header)
    if (showFooter) root.append(popover)
    root.append(pinnedBody, s.tabStrip.element)
    if (s.search) root.append(s.search.element)
    root.append(body)
    if (s.panelActions.length > 0) root.append(customActions)
    root.append(text, apply, status, live)
    if (options.empty) body.after(emptyEl)
  }
}
