import { hasValue, type Field, type Schema, variantsOf } from "../core/schema.js"
import { tooltip } from "../ui/tooltip.js"
import { createChoice } from "./choice.js"
import { createHeaderDie, GROUP_DIE } from "./die.js"
import { iconSvg } from "./icons.js"
import { Edges } from "./motion.js"
import { cardTitle, caretIcon } from "./page.js"
import { createPresetStrip, type PresetEntry, type PresetStrip, presetsTouch } from "./presets.js"
import { createSearch } from "./search.js"
import { placeSegPill } from "./seg.js"
import { writeSession } from "./session.js"
import { smearPill } from "./smear.js"
import { cue } from "./sound.js"
import { type GroupPresetUi, lastTab, type PanelState, readableTitle, type Row } from "./state.js"
import { tabTransition } from "./tab-transition.js"
import { createTabStrip, type TabSpec } from "./tabs.js"

export function initStrips<S extends Schema>(s: PanelState<S>) {
  const {
    controls,
    options,
    doc,
    el,
    page,
    embed,
    shownGroups,
    showVariants,
    stripDigitsShown,
    presetDisplay,
    remember,
    session,
    root,
    body,
    bound,
  } = s

  s.presetLabel = (id: string, scope = "") =>
    options.presetLabels?.[id] ??
    (id === "default"
      ? typeof options.defaultLabel === "object"
        ? options.defaultLabel[scope]
        : options.defaultLabel
      : undefined) ??
    controls.presetLabel(id, scope)

  s.sectionTitle = (section: string) =>
    options.sectionLabels?.[section] ?? controls.sectionLabel(section) ?? section
  s.groupDescription = (group: string) =>
    options.groupDescriptions?.[group] ?? controls.groupDescription(group)
  s.sectionDescription = (section: string) =>
    options.sectionDescriptions?.[section] ?? controls.sectionDescription(section)
  s.describeGroup = (group: string) => {
    const node = s.groupDescs.get(group)
    if (!node) return
    const text = s.groupDescription(group) ?? ""
    if (node.textContent !== text) {
      node.textContent = text
      node.title = text
    }
    if (node.hidden !== !text) node.hidden = !text
  }
  s.groupTitle = (group: string, section?: string) =>
    options.groupLabels?.[group] ??
    controls.groupLabel(group) ??
    (page && section ? cardTitle(group, [section, s.sectionTitle(section)]) : group)

  s.groupTab = (group: string) => {
    for (const f of Object.values(controls.schema as Record<string, Field>))
      if (f.group === group && f.tab !== undefined) return f.tab
    return undefined
  }
  s.tabOf = (r: Row) =>
    embed || s.pinnedRow(r)
      ? undefined
      : (r.field.tab ?? (r.group !== undefined ? s.groupTab(r.group) : undefined))

  const tabList = (): TabSpec[] => {
    if (page || embed) return []
    const list: TabSpec[] = (options.tabs ?? []).map((t) =>
      typeof t === "string"
        ? { id: t, label: readableTitle(t) }
        : { id: t.id, label: t.label ?? readableTitle(t.id) },
    )
    const seen = new Set(list.map((t) => t.id))
    for (const [key, f] of Object.entries(controls.schema as Record<string, Field>))
      if (f.tab !== undefined && !seen.has(f.tab) && !controls.isPinned(key)) {
        seen.add(f.tab)
        list.push({ id: f.tab, label: readableTitle(f.tab) })
      }
    return list
  }

  s.stripScope = (): string | null => {
    const named = Object.keys(controls.scopes)
    const panelWide = named.length === 0 || Object.keys(controls.presets).length > 1
    if (page) return panelWide ? "" : null
    if (embed) return Object.keys(controls.presets).length > 1 ? "" : null
    const first = shownGroups
      ? named.find((id) => s.rows.some((r) => r.group === id || s.tabOf(r) === id))
      : named[0]
    if (s.activeTab === undefined) return panelWide ? "" : (first ?? null)
    if (named.includes(s.activeTab)) return s.activeTab
    const group = named.find((id) =>
      s.rows.some((r) => r.group === id && s.tabOf(r) === s.activeTab),
    )
    return group ?? (panelWide ? "" : null)
  }

  s.stripVariants = () => {
    const scope = s.stripScope()
    return (scope ? controls.scopes[scope]?.variants : undefined) ?? controls.variants
  }

  const presetsTouchTab = (entries: readonly PresetEntry<any>[]) => {
    if (page || (s.activeTab === undefined && !shownGroups) || s.stripScope() !== "") return true
    const targetKeys = s.rows.flatMap((r) => {
      const tab = s.tabOf(r)
      return !s.pinnedRow(r) &&
        (s.activeTab === undefined || tab === undefined || tab === s.activeTab)
        ? r.keys.filter((k) => controls.scopeOf(k) === "")
        : []
    })
    const v = variantsOf(controls.schema, (key) => !controls.inPresets(key))
    if (
      v &&
      (!shownGroups || (v.field.group !== undefined && shownGroups.includes(v.field.group)))
    ) {
      const tab =
        v.field.tab ?? (v.field.group !== undefined ? s.groupTab(v.field.group) : undefined)
      if (tab === undefined || tab === s.activeTab) targetKeys.push(v.key)
    }
    return presetsTouch(entries, targetKeys, controls.locked)
  }

  const presetStrip = createPresetStrip(
    doc,
    controls,
    showVariants,
    s.run,
    () => s.wakeGpu(),
    s.presetLabel,
    presetsTouchTab,
    () => s.stripScope(),
  )
  presetStrip.display(page ? "chips" : (options.presetDisplay ?? "auto"))
  presetStrip.digits(stripDigitsShown)
  if (!page) body.append(presetStrip.element)
  s.presetStrip = presetStrip

  const tabStrip = createTabStrip(doc, (id, animate) => s.selectTab(id, animate))
  s.tabStrip = tabStrip

  const tabMotion = tabTransition(body, root, () => s.wakeGpu())
  s.tabMotion = tabMotion

  const searchOptions = typeof options.search === "object" ? options.search : {}
  s.search =
    options.search && !page
      ? createSearch(doc, {
          placeholder: searchOptions.placeholder ?? "Search",
          chips: (searchOptions.chips ?? ["modified"]).map((chip) => {
            if (chip === "modified") {
              s.chipTests.set("modified", (k) => controls.isModified(k as keyof S & string))
              return { id: "modified", label: "Modified", count: true }
            }
            s.chipTests.set(chip.id, (k) => chip.test(k, controls))
            return { id: chip.id, label: chip.label, count: Boolean(chip.count) }
          }),
          change: () => s.applyVisibility("reveal"),
        })
      : undefined

  if (page?.nav) {
    const nav = createTabStrip(doc, (id) => s.byUser(() => s.jumpTo(id)))
    nav.element.classList.add("knobs-nav")
    nav.element.setAttribute("aria-label", "Sections")
    root.dataset.nav = ""
    s.nav = nav
  }

  const tabNamed = (id: string) =>
    !embed &&
    ((options.tabs ?? []).some((t) => (typeof t === "string" ? t : t.id) === id) ||
      Object.values(controls.schema as Record<string, Field>).some((f) => f.tab === id))

  s.groupStripFor = (group: string): PresetStrip | undefined => {
    if (page || !Object.hasOwn(controls.scopes, group) || tabNamed(group)) return undefined
    let strip = s.groupStrips.get(group)
    if (!strip) {
      strip = createPresetStrip(
        doc,
        controls,
        showVariants,
        s.run,
        () => s.wakeGpu(),
        s.presetLabel,
        undefined,
        () => (s.stripScope() === group ? null : group),
      )
      strip.element.setAttribute("aria-label", `${s.groupTitle(group)} presets`)
      strip.display(options.presetDisplay ?? "auto")
      strip.digits(stripDigitsShown)
      s.groupStrips.set(group, strip)
    }
    return strip
  }

  s.updateStrips = () => {
    presetStrip.update()
    for (const strip of s.groupStrips.values()) strip.update()
  }

  s.syncTabs = () => {
    const list = tabList()
    const has = (id: string | undefined) => id !== undefined && list.some((t) => t.id === id)
    if (!has(s.activeTab))
      s.activeTab = [options.tab, lastTab.get(controls.id), session.tab, list[0]?.id].find(has)
    tabStrip.set(list, s.activeTab)
  }

  s.selectTab = (id: string, animate = true) => {
    if (id === s.activeTab || !tabStrip.tabs.some((t) => t.id === id)) return
    s.activeTab = id
    lastTab.set(controls.id, id)
    if (remember) writeSession(controls.id, { tab: id })
    tabStrip.select(id, animate)
    const focused = doc.activeElement as HTMLElement | null
    s.updateStrips()
    s.applyVisibility(animate ? "tab" : "instant")
    if (focused && root.contains(focused) && focused.closest("[hidden],[data-leaving]"))
      tabStrip.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    options.onTab?.(id)
    s.wakeGpu()
  }

  s.cycleTab = (direction: -1 | 1) => {
    const list = tabStrip.tabs
    if (list.length < 2) return false
    const at = list.findIndex((t) => t.id === s.activeTab)
    s.selectTab(list[(at + direction + list.length) % list.length]!.id, false)
    return true
  }

  s.peek = (group: string, name: string | null, linger = 0) => {
    const ui = s.groupChips.get(group)
    if (!ui?.numbers) return
    const head = ui.head
    clearTimeout(s.peekTimers.get(group))
    const label = head.querySelector<HTMLElement>(".knobs-peek")!
    if (name !== null) {
      label.textContent = name
      head.dataset.peek = ""
    } else delete head.dataset.peek
    if (name !== null && linger)
      s.peekTimers.set(
        group,
        setTimeout(() => s.peek(group, null), linger),
      )
    s.wakeGpu()
  }

  s.applyGroupPreset = (group: string, index: number, coalesce = false) => {
    const preset = controls.groupPresets[group]?.[index]
    if (!preset) return
    cue(root, coalesce ? "select" : "preset")
    controls.groupPreset(group, index, { coalesce })
    s.peek(group, preset.name, 1100)
  }

  s.groupKeys = (group: string) => s.rows.filter((r) => r.group === group).flatMap((r) => r.keys)
  s.mayRoll = (key: string) => {
    const field = (controls.schema as Record<string, Field>)[key]
    return Boolean(field && hasValue(field) && field.random !== false)
  }
  s.rerollGroup = (group: string, nudge: boolean) => {
    const roller = s.groupDice.get(group)?.die
    if (!roller) return
    if (options.groupRandom?.(group, nudge ? "mutate" : "random") === true) s.tumble(roller, nudge)
    else s.reroll(s.groupKeys(group), nudge, roller)
  }

  s.groupHead = (groupName: string, section?: string) => {
    const title = s.groupTitle(groupName, section)
    const gHead = el("div")
    gHead.className = "knobs-group-head"
    gHead.dataset.group = groupName
    const gLabel = el("span", title)
    gLabel.className = "knobs-group-label"
    const gRight = el("span")
    const gBtns: HTMLButtonElement[] = []
    for (const act of s.allActions.filter((a) => a.group === groupName)) {
      const b = s.button(act.label, () => {
        cue(root, "press")
        return act.run(controls.get(), controls)
      })
      gBtns.push(b)
      gRight.append(b)
    }
    for (const act of options.groupActions?.(groupName) ?? []) {
      const b = s.button("", () => {
        cue(root, "press")
        return act.run()
      })
      b.className = "knobs-group-action"
      b.setAttribute("aria-label", act.label)
      if (act.icon) b.append(iconSvg(doc, act.icon))
      b.append(el("span", act.label))
      if (act.title || (act.icon && !embed)) tooltip(b, act.title ?? act.label)
      gBtns.push(b)
      gRight.append(b)
    }
    const gReset = s.iconButton("reset", `Reset ${title}`, "", () => {
      s.turn(gReset)
      cue(root, "reset")
      controls.resetGroup(groupName)
      if (doc.activeElement === gReset)
        s.rows.find((r) => r.group === groupName)?.input.focus({ preventScroll: true })
    })
    gReset.className = "knobs-group-reset"
    gReset.dataset.hint = `${title} reset`
    s.bloom(gReset, false)
    s.groupResetButtons.set(groupName, gReset)

    const gDie = createHeaderDie(doc, () => s.wakeGpu(), GROUP_DIE)
    const gRandom = s.iconButton("random", `Randomize ${title}`, "g Alt+g", () => {})
    gRandom.className = "knobs-group-die"
    gRandom.dataset.hint = `${title} random`
    gRandom.querySelector(".knobs-icon")?.replaceWith(gDie.node)
    gRandom.onclick = (event) => s.run(() => s.rerollGroup(groupName, event.altKey))
    if (!bound("random") && !bound("mutate")) gRandom.hidden = true
    s.groupDice.set(groupName, { button: gRandom, die: gDie })

    const presets = page ? (controls.groupPresets[groupName] ?? []).slice(0, 9) : []
    let ui: GroupPresetUi | undefined
    const gPeek = el("span")
    gPeek.className = "knobs-peek"
    gPeek.setAttribute("aria-hidden", "true")
    if (presets.length && presetDisplay === "numbers") {
      const seg = el("div")
      seg.className = "knobs-seg knobs-chips"
      seg.setAttribute("role", "radiogroup")
      seg.setAttribute("aria-label", `${title} presets`)
      const pill = el("span")
      pill.className = "knobs-seg-pill"
      pill.setAttribute("aria-hidden", "true")
      smearPill(pill, 6)
      seg.append(pill)
      const buttons = presets.map((preset, i) => {
        const b = el("button", String(i + 1))
        b.type = "button"
        b.tabIndex = -1
        b.dataset.value = String(i)
        b.setAttribute("role", "radio")
        b.setAttribute("aria-label", `${i + 1} ${preset.name}`)
        b.setAttribute("aria-keyshortcuts", String(i + 1))
        b.onclick = () => s.run(() => s.applyGroupPreset(groupName, i))
        b.onpointerenter = () => s.peek(groupName, preset.name)
        b.onpointerleave = () => s.peek(groupName, null)
        seg.append(b)
        return b
      })
      const ro = new ResizeObserver(() =>
        placeSegPill(seg, buttons, String(controls.matchingGroupPreset(groupName)), true),
      )
      ro.observe(seg)
      ui = {
        head: gHead,
        seg,
        buttons,
        pill: new Edges(),
        numbers: true,
        show: (value) => placeSegPill(seg, buttons, value),
        dispose: () => ro.disconnect(),
      }
      gRight.append(seg)
    } else if (presets.length) {
      const wrap = el("span")
      wrap.className = "knobs-group-presets"
      gRight.append(wrap)
      const room = () => {
        const cs = getComputedStyle(gHead)
        const inner =
          gHead.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)
        const range = doc.createRange()
        range.selectNodeContents(gLabel)
        const titleW = range.getBoundingClientRect().width
        const others = gRight.getBoundingClientRect().width - wrap.getBoundingClientRect().width
        const gap = parseFloat(cs.columnGap) || 0
        return inner - titleW - others - gap * 2
      }
      const control = createChoice(doc, wrap, {
        label: `${title} presets`,
        items: presets.map((p, i) => ({ value: String(i), label: p.name })),
        display:
          presetDisplay === "menu" ? "menu" : presetDisplay === "names" ? "segmented" : "auto",
        compact: 9,
        numbered: true,
        none: "Custom",
        value: () => String(controls.matchingGroupPreset(groupName)),
        choose: (value, coalesce) =>
          s.run(() => s.applyGroupPreset(groupName, Number(value), coalesce)),
        wake: () => s.wakeGpu(),
        observe: gHead,
        room,
      })
      control.seg.tabIndex = -1
      control.menu.tabIndex = -1
      control.buttons.forEach((b, i) => {
        b.setAttribute("aria-label", `${i + 1} ${presets[i]!.name}`)
        b.setAttribute("aria-keyshortcuts", String(i + 1))
      })
      control.show(String(controls.matchingGroupPreset(groupName)), true)
      ui = {
        head: gHead,
        seg: control.seg,
        buttons: control.buttons,
        pill: new Edges(),
        menu: control.menu,
        menuValue: control.menuValue,
        isMenu: control.isMenu,
        show: (value) => control.show(value),
        dispose: control.dispose,
      }
    }
    if (ui) s.groupChips.set(groupName, ui)
    gRight.append(gReset, gRandom)

    const foldAt = embed ? undefined : s.foldDefault(groupName)
    let caret: SVGSVGElement | undefined
    let ctl: HTMLElement | undefined
    let summary: HTMLElement | undefined
    if (page) {
      ctl = el("span")
      ctl.className = "knobs-group-ctl"
      ctl.append(...gRight.childNodes)
      gRight.append(ctl)
      const desc = el("div")
      desc.className = "knobs-group-desc"
      s.groupDescs.set(groupName, desc)
      s.describeGroup(groupName)
    }
    if (foldAt !== undefined) {
      summary = el("span")
      summary.className = "knobs-group-summary"
      if (page) gRight.append(summary)
      s.groupSummaries.set(groupName, summary)
      caret = caretIcon(doc)
      gRight.append(caret)
      gHead.dataset.foldable = ""
      gHead.tabIndex = -1
      gHead.setAttribute("role", "button")
      gHead.setAttribute("aria-label", title)
      const folded = s.readFold("groups", groupName) ?? foldAt
      s.folds.set(groupName, folded)
      gHead.setAttribute("aria-expanded", String(!folded))
      if (!page) gHead.toggleAttribute("data-folded", folded)
      gHead.addEventListener("click", (event) => {
        if (event.detail > 1 || (event.target as Element).closest("button")) return
        s.byUser(() => s.fold(groupName))
      })
    }
    if (page) {
      const gTitle = el("span")
      gTitle.className = "knobs-group-title"
      gTitle.append(gLabel, gPeek)
      gHead.append(gTitle, gRight)
    } else {
      const desc = el("span")
      desc.className = "knobs-group-desc"
      s.groupDescs.set(groupName, desc)
      s.describeGroup(groupName)
      gHead.append(gLabel, desc, ...(summary ? [summary] : []), gRight)
    }
    s.gpuGroups.push({
      element: gHead,
      labelEl: gLabel,
      buttons: gBtns,
      reset: gReset,
      die: { button: gRandom, die: gDie },
      ...(caret ? { fold: caret } : {}),
      ...(page ? { title: true, peek: gPeek } : {}),
      ...(ctl ? { controls: ctl } : {}),
      ...(summary ? { summary } : {}),
      ...(s.groupDescs.get(groupName) ? { desc: s.groupDescs.get(groupName)! } : {}),
      ...(ui
        ? {
            presets: {
              seg: ui.seg,
              buttons: ui.buttons,
              pill: ui.pill,
              ...(ui.menu ? { menu: ui.menu, menuValue: ui.menuValue!, isMenu: ui.isMenu! } : {}),
            },
          }
        : {}),
    })
    return gHead
  }

  s.disposers.push(() => {
    for (const t of s.peekTimers.values()) clearTimeout(t)
    for (const c of s.groupChips.values()) c.dispose()
    presetStrip.dispose()
    for (const strip of s.groupStrips.values()) strip.dispose()
    tabStrip.dispose()
    tabMotion.finish()
    for (const g of s.groupDice.values()) g.die.dispose()
  })
}
