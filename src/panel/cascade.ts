import { colorHex } from "../core/color.js"
import { REFRESHES } from "../core/internal.js"
import { type Field, type Schema, same, type Value, type Values } from "../core/schema.js"
import type { SpringValue } from "../core/spring.js"
import type { SectionFolded } from "../core/store.js"
import { batchMeasures } from "./measure.js"
import {
  createPageLayout,
  type FoldSummaryInfo,
  matchesFilter,
  type PageFoldSource,
  type PageGroupInfo,
  type PageSectionInfo,
} from "./page.js"
import { reveal } from "./reveal.js"
import { markLabel, matchSpan } from "./search.js"
import { primeSegPill } from "./seg.js"
import { decimals } from "./slider.js"
import { cue } from "./sound.js"
import { spinning } from "./spin.js"
import type { Block, PanelState, Row } from "./state.js"
import { DELAYED } from "./styles.js"
import { baseSignature, panelFoldSummary } from "./summary.js"

/** Puts `nodes` into `parent` in this order, moving only what's out of place. */
function arrange(parent: HTMLElement, nodes: readonly HTMLElement[]) {
  let cursor: ChildNode | null = null
  for (const node of nodes) {
    const want: ChildNode | null = cursor ? cursor.nextSibling : parent.firstChild
    let next: ChildNode | null = want
    while (next && next !== node && (next as HTMLElement).dataset?.presence === "out")
      next = next.nextSibling
    if (next !== node) parent.insertBefore(node, want)
    cursor = node
  }
}

export function initCascade<S extends Schema>(s: PanelState<S>) {
  const {
    controls,
    options,
    doc,
    win,
    el,
    page,
    close,
    embed,
    surface,
    marks,
    root,
    header,
    filterEl,
    pinnedBody,
    body,
    emptyEl,
    status,
    bound,
  } = s

  s.noteFold = (source: PageFoldSource) => {
    if (s.foldSource !== "user") s.foldSource = source
  }
  s.byUser = (act: () => void) => {
    s.userFolding = true
    try {
      act()
    } finally {
      s.userFolding = false
    }
  }

  s.foldDefault = (group: string): boolean | undefined => {
    const given = options.groupFolded?.[group] ?? controls.groupFolded?.[group]
    if (given !== undefined) return given
    for (const f of Object.values(controls.schema as Record<string, Field>))
      if (f.group === group && f.folded !== undefined) return f.folded
    return surface === "indent" ? false : undefined
  }

  s.sectionStart = (section: string): boolean | undefined => {
    const pick = (v: SectionFolded | undefined) =>
      v === undefined ? undefined : typeof v === "boolean" ? v : v[section]
    let given = pick(page?.sectionFolded) ?? pick(controls.sectionFolded)
    if (given === undefined)
      for (const f of Object.values(controls.schema as Record<string, Field>))
        if (f.section === section && f.sectionFolded !== undefined) {
          given = f.sectionFolded
          break
        }
    if (given === undefined) return undefined
    return s.foldsKept?.get("sections", section) ?? given
  }

  if (page) {
    body.className = "knobs-sections"
    const layout = createPageLayout(doc, body, {
      order: page.sections ?? [],
      columnWidth: page.columnWidth ?? 300,
      sectionLabel: (name) => s.sectionTitle(name),
      sectionDescription: (name) =>
        options.sectionDescriptions?.[name] ?? controls.sectionDescription(name),
      sectionFold: (name) => s.sectionStart(name),
      onLayout: () => {
        s.layoutTick++
        s.syncNav()
        s.rows.sort((a, b) =>
          a.row.compareDocumentPosition(b.row) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
        )
        s.clearSelection()
        s.wakeGpu()
      },
      wake: () => {
        s.layoutTick++
        s.wakeGpu()
        if (s.built) s.announceSections()
      },
    })
    s.layout = layout
    s.disposers.push(() => layout.dispose())
  }

  const tileFor = (group: string | undefined, section?: string) => {
    const id = group ?? `\u0000${section ?? ""}`
    const known = s.tiles.get(id)
    if (known) return known
    const tile = el("div")
    tile.className = "knobs-tile"
    tile.tabIndex = -1
    tile.setAttribute("role", "group")
    if (group) {
      tile.dataset.group = group
      tile.setAttribute("aria-label", s.groupTitle(group, section))
      tile.append(s.groupHead(group, section))
      const desc = s.groupDescs.get(group)
      if (desc) tile.append(desc)
    }
    const inner = el("div")
    inner.className = "knobs-card"
    tile.append(inner)
    if (group !== undefined && s.folds.has(group)) {
      tile.dataset.foldable = ""
      inner.dataset.drift = ""
      inner.hidden = s.folds.get(group)!
      tile.toggleAttribute("data-folded", s.folds.get(group)!)
    }
    s.cards.push(inner)
    s.gpuTiles.push(tile)
    s.layout!.add(tile, section ?? "")
    s.tiles.set(id, inner)
    return inner
  }

  const newBlock = (group: string | undefined): Block => {
    const card = el("div")
    card.className = "knobs-card"
    if (group) card.dataset.group = group
    card.tabIndex = -1
    card.setAttribute("role", "group")
    if (group) card.setAttribute("aria-label", s.groupTitle(group))
    const block: Block = { group, card }
    if (group) {
      block.head = s.groupHead(group)
      block.gpuGroup = s.gpuGroups.at(-1)
      const head = block.head
      head.addEventListener("click", (event) => {
        if (head.hasAttribute("data-foldable") || (event.target as Element).closest("button"))
          return
        card.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
      })
    }
    s.cards.push(card)
    return block
  }

  const shift = (node: HTMLElement, show: boolean, delay: number) => {
    s.shifting.add(node)
    node.dataset.presence = show ? "in" : "out"
    reveal(
      node,
      show,
      () => {
        s.shifting.delete(node)
        delete node.dataset.presence
        s.wakeGpu()
      },
      delay,
    )
  }

  const foldTile = (card: HTMLElement, shut: boolean, animate: boolean) => {
    const showing = !card.hidden && card.dataset.leaving !== "true"
    if (showing !== shut) return
    if (animate || s.shifting.has(card)) shift(card, !shut, 0)
    else card.hidden = shut
  }

  s.fold = (group: string, next = !s.folds.get(group), animate = true, rememberFold = true) => {
    if (!s.folds.has(group)) return
    if (s.userFolding && s.folds.get(group) !== next) cue(root, next ? "close" : "open")
    if (page && s.folds.get(group) !== next) s.noteFold(s.userFolding ? "user" : "code")
    if (rememberFold) s.auto.groups.delete(group)
    if (s.folds.get(group) === next && page) return
    s.folds.set(group, next)
    const block = s.blocks.find((b) => b.group === group && !b.leaving)
    const card = page ? s.tiles.get(group) : block?.card
    if (!card) return
    const head = page
      ? card.parentElement!.querySelector<HTMLElement>(":scope > .knobs-group-head")
      : block!.head
    head?.setAttribute("aria-expanded", String(!next))
    if (next && card.contains(doc.activeElement))
      head?.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    if (page) foldTile(card, next && !filterEl.value.trim(), animate)
    else s.applyVisibility(animate ? "reveal" : "instant")
    const marked = page ? card.parentElement! : head
    if (marked) {
      marked.toggleAttribute("data-folded", next)
      if (animate) {
        marked.setAttribute("data-fold-motion", "")
        clearTimeout(s.foldMotions.get(marked))
        s.foldMotions.set(
          marked,
          setTimeout(() => marked.removeAttribute("data-fold-motion"), 400),
        )
      }
    }
    if (rememberFold) s.saveFold("groups", group, next)
    s.refreshFolds()
    s.positioned?.constrain()
    s.wakeGpu()
  }

  s.foldSub = (id: string, next = !s.subFolds.get(id), keep = true) => {
    const sh = s.subheads.get(id)
    if (!sh) return
    s.subFolds.set(id, next)
    sh.el.setAttribute("aria-expanded", String(!next))
    if (next && s.rows.some((r) => r.subhead === id && r.row.contains(doc.activeElement)))
      sh.el.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    s.applyVisibility("reveal")
    if (keep) s.saveFold("subsections", id, next)
  }

  const present = (node: HTMLElement, show: boolean, delay: number, after?: () => void) => {
    s.presenceRuns++
    node.dataset.presence = show ? "in" : "out"
    if (show) node.hidden = true
    reveal(
      node,
      show,
      () => {
        s.presenceRuns--
        delete node.dataset.presence
        after?.()
        s.wakeGpu()
        if (page && s.built) s.announceSections()
      },
      delay,
    )
    s.wakeGpu()
  }

  s.dropGpu = (row: Row) => {
    s.undescribe(row)
    row.dispose?.()
    row.slider?.dispose()
    row.editor?.dispose()
    for (const g of row.gpu) {
      const at = s.gpuRows.indexOf(g)
      if (at >= 0) s.gpuRows.splice(at, 1)
    }
    for (const t of row.editor?.tracks ?? []) s.tracks.delete(t.slider.track)
    if (row.slider) s.tracks.delete(row.slider.track)
  }

  const dropBlock = (block: Block) => {
    block.head?.remove()
    block.card.remove()
    const ci = s.cards.indexOf(block.card)
    if (ci >= 0) s.cards.splice(ci, 1)
    if (block.gpuGroup) {
      const gi = s.gpuGroups.indexOf(block.gpuGroup)
      if (gi >= 0) s.gpuGroups.splice(gi, 1)
    }
    const bi = s.blocks.indexOf(block)
    if (bi >= 0) s.blocks.splice(bi, 1)
    if (block.group && s.groupResetButtons.get(block.group) === block.gpuGroup?.reset) {
      s.groupResetButtons.delete(block.group)
      s.groupDice.get(block.group)?.die.dispose()
      s.groupDice.delete(block.group)
      s.groupChips.get(block.group)?.dispose()
      s.groupChips.delete(block.group)
    }
  }

  const cascade = (changedCount: number) => {
    if (changedCount < 2) return 0
    if (!win || win.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0
    const raw =
      root.style.getPropertyValue("--k-cascade") ||
      getComputedStyle(root).getPropertyValue("--k-cascade")
    const ms = parseFloat(raw)
    const base = Number.isFinite(ms) ? Math.max(0, ms) : 12
    return changedCount > 8 ? Math.min(base, Math.floor(96 / (changedCount - 1))) : base
  }

  const searching = () => s.search?.filtering() ?? false
  const rowMatches = (r: Row) => {
    const query = s.search!.query()
    if (
      query &&
      !matchesFilter(
        query,
        r.display,
        r.key,
        r.group,
        r.group && s.groupTitle(r.group),
        r.group && s.groupDescription(r.group),
        r.field.subsection,
        r.field.description,
      )
    )
      return false
    for (const chip of s.search!.active())
      if (!r.keys.some((k) => s.chipTests.get(chip)?.(k))) return false
    return true
  }

  const wantedVisibility = (): Map<HTMLElement, boolean> => {
    const want = new Map<HTMLElement, boolean>()
    if (page) return want
    const finding = searching()
    const shown = new Map<Row, boolean>()
    for (const r of s.rows) {
      const tab = s.tabOf(r)
      shown.set(
        r,
        finding
          ? rowMatches(r)
          : tab === undefined || s.activeTab === undefined || tab === s.activeTab,
      )
    }
    for (const sh of s.subheads.values())
      want.set(
        sh.el,
        s.rows.some((r) => r.subhead === sh.id && shown.get(r)),
      )
    for (const r of s.rows)
      want.set(
        r.row,
        shown.get(r)! && !(r.subhead !== undefined && s.subFolds.get(r.subhead) && !finding),
      )
    for (const b of s.blocks) {
      if (b.leaving) continue
      const any = s.rows.some((r) => shown.get(r) && b.card.contains(r.row))
      if (b.head) want.set(b.head, any)
      want.set(b.card, any && !(b.group !== undefined && s.folds.get(b.group) && !finding))
    }
    want.set(s.presetStrip.element, s.presetStrip.shows())
    return want
  }

  s.applyVisibility = (mode: "instant" | "reveal" | "tab") => {
    if (page) return
    const want = wantedVisibility()
    if (mode === "tab") {
      s.tabMotion.to(want)
      s.positioned?.constrain()
      s.wakeGpu()
      return
    }
    if (s.tabMotion.running) s.tabMotion.finish()
    const strip = s.presetStrip.element
    if (strip.hidden === want.get(strip)) strip.hidden = !want.get(strip)
    const showing = (n: HTMLElement) => !n.hidden && n.dataset.leaving !== "true"
    const set = (node: HTMLElement, show: boolean, animate: boolean) => {
      if (showing(node) === show) return
      if (animate || s.shifting.has(node)) shift(node, show, 0)
      else node.hidden = !show
    }
    const cardMotion = new Map<HTMLElement, "in" | "out" | "still" | "shut">()
    for (const b of s.blocks) {
      if (b.leaving) continue
      const show = want.get(b.card)!
      const was = showing(b.card)
      cardMotion.set(b.card, show === was ? (show ? "still" : "shut") : show ? "in" : "out")
      if (b.head) set(b.head, want.get(b.head)!, mode !== "instant")
      set(b.card, show, mode !== "instant")
    }
    for (const [node, show] of want) {
      const card = node.parentElement
      if (!card || !cardMotion.has(card)) continue
      const motion = cardMotion.get(card)!
      if (motion === "out") continue
      set(node, show, mode !== "instant" && motion === "still")
    }
    const finding = searching()
    if (root.hasAttribute("data-searching") !== finding)
      root.toggleAttribute("data-searching", finding)
    if (s.search) {
      const query = s.search.query()
      for (const r of s.rows) {
        const label = r.slider?.label ?? r.labelEl
        if (label !== r.row)
          markLabel(label, r.display, finding ? matchSpan(r.display, query) : undefined)
      }
    }
    s.positioned?.constrain()
    s.wakeGpu()
  }

  s.layoutRows = (animate: boolean) => {
    const specs = s.planRows(controls.schema)
    const kept = new Map(s.rows.map((r) => [r.id, r]))
    const next: Row[] = []
    const entering = new Set<Row>()
    const focused = doc.activeElement as HTMLElement | null
    for (const spec of specs) {
      const existing = kept.get(spec.id)
      if (existing && existing.shape === s.shapeOf(spec)) {
        kept.delete(spec.id)
        existing.retune(spec)
        s.describe(existing)
        next.push(existing)
        continue
      }
      const row = s.buildRow(spec)
      s.decorate(row)
      s.describe(row)
      s.gpuRows.push(...row.gpu)
      entering.add(row)
      next.push(row)
    }
    const leaving = [...kept.values()]
    s.rows = next
    const motion: { node: HTMLElement; show: boolean; after?: () => void }[] = []
    if (page) {
      for (const r of next) {
        if (!entering.has(r)) continue
        tileFor(r.group, r.section).append(r.row)
        if (animate) motion.push({ node: r.row, show: true })
      }
      for (const r of leaving) {
        r.leaving = true
        s.leavingRows.add(r)
        const done = () => {
          r.row.remove()
          s.leavingRows.delete(r)
          s.dropGpu(r)
        }
        if (animate) motion.push({ node: r.row, show: false, after: done })
        else done()
      }
      const occupied = new Set(next.map((r) => tileFor(r.group, r.section)))
      const toggled: [HTMLElement, boolean][] = []
      for (const inner of s.tiles.values()) {
        const tile = inner.parentElement!
        const empty = !occupied.has(inner)
        const gone = tile.hidden || tile.dataset.leaving !== undefined
        if (empty !== gone) toggled.push([tile, empty])
      }
      for (const group of s.groupDescs.keys()) s.describeGroup(group)
      s.layout?.relabel()
      if (toggled.length && s.layout)
        s.layout.change(
          () => {
            for (const [tile, empty] of toggled) tile.hidden = empty
          },
          [],
          !animate,
        )
      else s.layout?.pack(true)
    } else {
      const runs: { group: string | undefined; pinned: boolean; rows: Row[] }[] = []
      for (const r of next) {
        const last = runs.at(-1)
        const pinned = s.hoisted(r)
        if (last && last.group === r.group && last.pinned === pinned) last.rows.push(r)
        else runs.push({ group: r.group, pinned, rows: [r] })
      }
      const free = s.blocks.filter((b) => !b.leaving)
      const chosen: Block[] = []
      const pinnedBlocks = new Set<Block>()
      const usedSubheads = new Set<string>()
      const stripped = new Set<string>()
      for (const run of runs) {
        const at = free.findIndex((b) => b.group === run.group)
        const block = at >= 0 ? free.splice(at, 1)[0]! : newBlock(run.group)
        if (at < 0) {
          s.blocks.push(block)
          const shut = block.group !== undefined && s.folds.get(block.group) === true
          if (shut) block.card.hidden = true
          if (animate) {
            if (block.head) motion.push({ node: block.head, show: true })
            if (!shut) motion.push({ node: block.card, show: true })
          }
        }
        chosen.push(block)
        if (run.pinned) pinnedBlocks.add(block)
        const nodes: HTMLElement[] = []
        let under: string | undefined
        for (const r of run.rows) {
          const name = r.field.subsection
          r.subhead = name === undefined ? undefined : s.subId(run.group, name)
          if (name !== undefined && name !== under) {
            const known = s.subheads.has(r.subhead!)
            const sh = s.subheadFor(run.group, name)
            usedSubheads.add(sh.id)
            nodes.push(sh.el)
            if (animate && at >= 0 && !known) motion.push({ node: sh.el, show: true })
          }
          under = name
          nodes.push(r.row)
        }
        const strip =
          run.group !== undefined && !stripped.has(run.group)
            ? s.groupStripFor(run.group)
            : undefined
        if (strip) stripped.add(run.group!)
        arrange(block.card, strip ? [strip.element, ...nodes] : nodes)
        if (animate && at >= 0)
          for (const r of run.rows) if (entering.has(r)) motion.push({ node: r.row, show: true })
      }
      for (const group of s.groupDescs.keys()) s.describeGroup(group)
      for (const [id, sh] of s.subheads)
        if (!usedSubheads.has(id)) {
          sh.el.remove()
          const gi = s.gpuRows.indexOf(sh.gpu)
          if (gi >= 0) s.gpuRows.splice(gi, 1)
          s.subheads.delete(id)
        }
      if (embed) root.toggleAttribute("data-solo", new Set(chosen.map((b) => b.group)).size === 1)
      const nodesOf = (list: Block[]) => list.flatMap((b) => (b.head ? [b.head, b.card] : [b.card]))
      arrange(pinnedBody, nodesOf(chosen.filter((b) => pinnedBlocks.has(b))))
      arrange(body, [s.presetStrip.element, ...nodesOf(chosen.filter((b) => !pinnedBlocks.has(b)))])
      for (const block of free) {
        block.leaving = true
        const foldDone = () => {
          for (const r of leaving) if (block.card.contains(r.row)) s.dropGpu(r)
          dropBlock(block)
        }
        if (animate) {
          if (block.head) motion.push({ node: block.head, show: false })
          motion.push({ node: block.card, show: false, after: foldDone })
        } else foldDone()
      }
      for (const r of leaving) {
        r.leaving = true
        const block = s.blocks.find((b) => b.card.contains(r.row))
        if (block?.leaving) continue
        s.leavingRows.add(r)
        const done = () => {
          r.row.remove()
          s.leavingRows.delete(r)
          s.dropGpu(r)
        }
        if (animate) motion.push({ node: r.row, show: false, after: done })
        else done()
      }
    }
    s.syncTabs()
    const want = wantedVisibility()
    for (let i = motion.length - 1; i >= 0; i--) {
      const m = motion[i]!
      if (m.show && want.get(m.node) === false) {
        m.node.hidden = true
        motion.splice(i, 1)
      }
    }
    if (motion.length) {
      motion.sort((a, b) =>
        a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      )
      const stagger = cascade(motion.length)
      motion.forEach((m, i) => present(m.node, m.show, i * stagger, m.after))
    }
    s.applyVisibility(animate ? "reveal" : "instant")
    s.refreshFolds()
    if (focused && root.contains(focused) && doc.activeElement !== focused && focused.isConnected)
      focused.focus({ preventScroll: true })
    const gone = focused ? leaving.find((r) => r.row.contains(focused)) : undefined
    if (gone) {
      const after = s.rows.find(
        (r) => gone.row.compareDocumentPosition(r.row) & Node.DOCUMENT_POSITION_FOLLOWING,
      )
      const near = after ?? s.rows.at(-1)
      if (near) near.input.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
      else root.focus({ preventScroll: true })
    }
    if (s.selected.size) {
      s.selected.clear()
      s.paintSelection()
    }
    s.anchor = s.head = -1
  }

  let filtered = ""
  s.applyFilter = () => {
    if (!s.layout) return
    const query = filterEl.value.trim()
    if (query !== filtered) s.noteFold(query ? "search" : "restore")
    filtered = query
    root.toggleAttribute("data-filtering", Boolean(query))
    s.layout.change(() => {
      s.layout!.openFolds(Boolean(query))
      for (const r of s.rows) {
        const show =
          !query ||
          matchesFilter(
            query,
            r.display,
            r.key,
            r.group,
            r.group && s.groupTitle(r.group, r.section),
            r.group && s.groupDescription(r.group),
            r.section,
            r.section && s.sectionTitle(r.section),
            r.section && s.sectionDescription(r.section),
            r.field.description,
          )
        if (r.row.hidden === show) r.row.hidden = !show
      }
      for (const inner of s.tiles.values()) {
        const tile = inner.parentElement!
        const empty = ![...inner.children].some(
          (c) => !(c as HTMLElement).hidden && (c as HTMLElement).dataset.presence !== "out",
        )
        if (tile.hidden !== empty) tile.hidden = empty
        const group = tile.dataset.group
        if (group !== undefined && s.folds.has(group)) {
          const shut = s.folds.get(group)! && !query
          if (inner.hidden !== shut && !s.shifting.has(inner)) inner.hidden = shut
        }
      }
      for (const tile of body.querySelectorAll<HTMLElement>(".knobs-live")) {
        const hide =
          Boolean(query) &&
          !matchesFilter(
            query,
            tile.dataset.card,
            tile.querySelector(".knobs-group-label")?.textContent ?? undefined,
            tile.querySelector(":scope > .knobs-group-desc")?.textContent ?? undefined,
          )
        if (tile.hidden !== hide) tile.hidden = hide
      }
    }, [...s.rows.map((r) => r.row), ...[...s.tiles.values()].filter((c) => !s.shifting.has(c))])
  }

  const putSummary = (node: HTMLElement, content: string | Node | null) => {
    if (content === null || typeof content === "string") {
      const text = content ?? ""
      if (node.childElementCount || node.textContent !== text) node.textContent = text
    } else if (node.childNodes.length !== 1 || node.firstChild !== content)
      node.replaceChildren(content)
    const title = node.textContent ?? ""
    if (node.title !== title) node.title = title
  }
  const changedRows = (pick: (r: Row) => boolean) =>
    s.rows.filter((r) => pick(r) && r.keys.some((k) => controls.isModified(k as keyof S & string)))
      .length
  const groupInfo = (group: string): FoldSummaryInfo => {
    const presets = controls.groupPresets[group] ?? []
    return {
      preset: presets.length
        ? (presets[controls.matchingGroupPreset(group)]?.name ?? "Custom")
        : null,
      changed: changedRows((r) => r.group === group),
      keys: s.groupKeys(group),
    }
  }
  const sectionInfo = (section: string): FoldSummaryInfo => ({
    preset: null,
    changed: changedRows((r) => r.section === section),
    keys: s.rows.filter((r) => r.section === section).flatMap((r) => r.keys),
  })
  const changedText = (n: number) => (n && marks ? `${n} changed` : "")
  const summaryValueText = (r: Row, values: Record<string, unknown>): string => {
    const f = r.field
    const v = r.value(values)
    const num = (n: number) => String(Number(n.toFixed(2)))
    switch (f.kind) {
      case "choice":
        return f.labels?.[v as string] ?? String(v)
      case "toggle":
        return v ? "On" : "Off"
      case "knob":
        return `${(v as number).toFixed(f.decimals ?? decimals(f.step))}${f.unit ? ` ${f.unit}` : ""}`
      case "spring": {
        const { duration, bounce } = v as SpringValue
        return `${num(duration)} s${bounce ? `, bounce ${num(bounce)}` : ""}`
      }
      case "color":
        return colorHex(v as string)
      case "text":
        return String(v)
      default:
        return ""
    }
  }
  const groupSummary = (group: string): string | Node | null => {
    const info = groupInfo(group)
    if (options.groupSummary) return options.groupSummary(group, info)
    if (page) return [info.preset, changedText(info.changed)].filter(Boolean).join(" · ") || null
    const values = controls.get() as Record<string, unknown>
    const own = s.rows.filter((r) => r.group === group && !r.leaving && r.keys.length)
    return (
      panelFoldSummary(
        own.map((r) => ({
          value: summaryValueText(r, values),
          changed: marks && r.keys.some((k) => controls.isModified(k as keyof S & string)),
          choice: r.field.kind === "choice",
        })),
        info.preset,
      ) || null
    )
  }

  s.refreshFolds = () => {
    for (const [group, node] of s.groupSummaries)
      if (s.folds.get(group)) putSummary(node, groupSummary(group))
    if (!s.layout || !page) return
    for (const sec of s.layout.sectionList()) {
      const node = sec.label?.querySelector<HTMLElement>(":scope > .knobs-section-summary")
      if (!node || !sec.folded) continue
      const info = sectionInfo(sec.name)
      const n = sec.tiles.filter((t) => !t.hidden).length
      putSummary(
        node,
        page.sectionSummary
          ? page.sectionSummary(sec.name, info)
          : [changedText(info.changed), `${n} ${n === 1 ? "card" : "cards"}`]
              .filter(Boolean)
              .join(" · "),
      )
    }
    if (s.nav)
      for (const b of s.nav.buttons) {
        const n = changedRows((r) => r.section === b.dataset.tab)
        s.nav.count(b.dataset.tab!, marks && n ? String(n) : "", n ? `${n} changed` : "")
      }
    s.announceSections()
    s.trackSection()
  }

  s.sectionState = (section: string) =>
    s.layout?.sectionList().find((sec) => sec.name === section)?.folded ??
    s.layout?.isFolded(section) ??
    false

  s.foldSection = (
    section: string,
    next: boolean,
    how: { readonly remember?: boolean; readonly animate?: boolean } = {},
  ) => {
    if (!s.layout) return
    if (s.sectionState(section) !== next) s.noteFold(s.userFolding ? "user" : "code")
    const keep = how.remember ?? true
    if (keep) s.auto.sections.delete(section)
    s.layout.foldSection(section, next, how.animate ?? true)
    if (keep) s.foldsKept?.set("sections", section, next)
    s.refreshFolds()
    s.wakeGpu()
  }

  s.claim = (event: Event) => {
    if (!s.layout || !(event.target instanceof Element)) return
    const tile = event.target.closest<HTMLElement>(".knobs-tile")
    const head = event.target.closest<HTMLElement>(".knobs-section-head")
    const section = tile ? s.layout.sectionOf(tile) : head?.dataset.section
    if (section !== undefined) s.auto.sections.delete(section)
    if (!tile) return
    if (tile.dataset.group !== undefined) s.auto.groups.delete(tile.dataset.group)
    for (const card of s.auto.cards) if (card.tile === tile) s.auto.cards.delete(card)
  }

  s.describeSections = (): PageSectionInfo[] => {
    if (!s.layout) return []
    return s.layout
      .sectionList()
      .filter((sec) => sec.label)
      .map((sec) => {
        const groups: PageGroupInfo[] = []
        for (const tile of sec.tiles) {
          const id = tile.dataset.group
          if (id === undefined || tile.hidden || !s.tiles.has(id)) continue
          const info = groupInfo(id)
          groups.push({
            id,
            label: s.groupTitle(id, sec.name),
            folded: s.folds.get(id) ?? false,
            changed: info.changed,
            preset: info.preset,
          })
        }
        const description = s.sectionDescription(sec.name)
        return {
          id: sec.name,
          label: s.sectionTitle(sec.name),
          ...(description ? { description } : {}),
          folded: sec.folded,
          changed: sectionInfo(sec.name).changed,
          groups,
        }
      })
  }

  let lastSections = ""
  let sectionsQueued = false
  s.announceSections = () => {
    if (!s.sectionListeners.size || sectionsQueued) return
    sectionsQueued = true
    queueMicrotask(() => {
      sectionsQueued = false
      const list = s.describeSections()
      const key = JSON.stringify(list)
      const source = s.foldSource
      s.foldSource = null
      if (key === lastSections) return
      lastSections = key
      for (const listener of [...s.sectionListeners]) listener(list, source)
    })
  }

  s.syncNav = () => {
    if (!s.layout) return
    if (!s.nav) {
      s.announceSections()
      s.trackSection()
      return
    }
    const list = s.layout
      .sectionList()
      .filter((sec) => sec.label)
      .map((sec) => ({ id: sec.name, label: s.sectionTitle(sec.name) }))
    const keep = list.some((t) => t.id === s.nav!.active) ? s.nav.active : list[0]?.id
    s.nav.set(list, s.nav.active === keep ? undefined : keep)
    s.refreshFolds()
    s.trackSection()
  }

  s.sectionInView = () => {
    if (!s.layout || !win) return undefined
    const top = header.getBoundingClientRect().bottom
    const bottom = win.innerHeight
    let best: string | undefined
    let most = -1
    for (const sec of s.layout.sectionList()) {
      if (!sec.label) continue
      let area = 0
      for (const node of [sec.label, ...sec.tiles]) {
        if (node.hidden || node.hasAttribute("data-away")) continue
        const r = node.getBoundingClientRect()
        area += Math.max(0, Math.min(bottom, r.bottom) - Math.max(top, r.top)) * r.width
      }
      if (area > most + 0.5) {
        most = area
        best = sec.name
      }
    }
    return best
  }

  let navFrame = 0
  let activeSectionId: string | undefined
  s.trackSection = () => {
    if ((!s.nav && !s.activeListeners.size) || !win || navFrame) return
    navFrame = win.requestAnimationFrame(() => {
      navFrame = 0
      const id = s.navForced ?? s.sectionInView()
      if (id !== activeSectionId) {
        activeSectionId = id
        for (const listener of [...s.activeListeners]) listener(id)
      }
      if (id === undefined || !s.nav) return
      if (id !== s.nav.active) {
        s.nav.select(id, true)
        s.wakeGpu()
      }
      const on = s.nav.buttons.find((b) => b.dataset.tab === id)
      const strip = s.nav.element
      if (on && strip.scrollWidth > strip.clientWidth + 1) {
        const left = on.offsetLeft - 16
        const right = on.offsetLeft + on.offsetWidth + 16 - strip.clientWidth
        const goal =
          strip.scrollLeft > left ? left : strip.scrollLeft < right ? right : strip.scrollLeft
        if (Math.abs(goal - strip.scrollLeft) > 1)
          strip.scrollTo({
            left: Math.max(0, goal),
            behavior: s.reducedMotion() ? "auto" : "smooth",
          })
      }
    })
  }

  s.glideTo = (node: HTMLElement, tries = 0, since = performance.now()) => {
    if (!win || !s.layout || !node.isConnected || s.touchedAt > since) return
    const headBottom = header.getBoundingClientRect().bottom
    const goal = Math.max(
      0,
      Math.min(
        s.layout.settled(node).top + win.scrollY - headBottom - 12,
        doc.documentElement.scrollHeight - win.innerHeight,
      ),
    )
    if (Math.abs(goal - win.scrollY) < 1) return
    s.scrollGoal = goal
    win.scrollTo({ top: goal, behavior: s.reducedMotion() ? "auto" : "smooth" })
    if (tries < 3)
      win.addEventListener("scrollend", () => s.glideTo(node, tries + 1, since), { once: true })
  }

  s.jumpTo = (section: string, focus = false) => {
    if (!s.layout) return
    const sec = s.layout.sectionList().find((x) => x.name === section)
    if (!sec?.label) return
    if (s.layout.isFolded(section)) s.foldSection(section, false)
    s.navForced = section
    if (s.nav && s.nav.active !== section) s.nav.select(section, true)
    if (focus) {
      const head = sec.label.hasAttribute("data-foldable") ? sec.label : undefined
      const target = head ?? s.pageStops().find((n) => sec.tiles.some((t) => t.contains(n)))
      s.jumping = true
      target?.focus({ preventScroll: true })
      s.jumping = false
    }
    s.glideTo(sec.label)
    s.wakeGpu()
  }

  s.stepSection = (direction: -1 | 1) => {
    if (!s.layout) return
    const list = s.layout.sectionList().filter((sec) => sec.label)
    if (!list.length) return
    const active = doc.activeElement as HTMLElement | null
    const tile = active?.closest<HTMLElement>(".knobs-tile")
    const current =
      (tile && s.layout.sectionOf(tile)) ??
      active?.closest<HTMLElement>(".knobs-section-head")?.dataset.section ??
      s.nav?.active ??
      s.sectionInView()
    const at = list.findIndex((sec) => sec.name === current)
    const next =
      at < 0
        ? direction > 0
          ? 0
          : list.length - 1
        : Math.max(0, Math.min(list.length - 1, at + direction))
    s.jumpTo(list[next]!.name, true)
  }

  let shown = controls.get()
  let initialized = false
  let shape = controls.schema
  let landTimer = 0
  let shownBase = ""
  let lastRefresh = (controls as unknown as { [REFRESHES]?: number })[REFRESHES] ?? 0
  s.disposers.push(() => {
    doc.defaultView?.cancelAnimationFrame(landTimer)
    win?.cancelAnimationFrame(navFrame)
    for (const t of s.foldMotions.values()) clearTimeout(t)
  })

  const land = () => {
    root.dataset.landing = ""
    if (!win) return
    win.cancelAnimationFrame(landTimer)
    landTimer = win.requestAnimationFrame(() => {
      landTimer = win.requestAnimationFrame(() => {
        delete root.dataset.landing
        s.wakeGpu()
      })
    })
  }

  const isMixed = (r: Row) => r.keys.some((k) => controls.isMixed(k as keyof S & string))

  s.syncResets = () => {
    let didChange = false
    for (const [groupName, gReset] of s.groupResetButtons) {
      const groupMod = controls.canReset(s.groupKeys(groupName) as (keyof S & string)[])
      if (s.bloom(gReset, (marks && groupMod && bound("resetAll")) || spinning(gReset)))
        didChange = true
      const head = gReset.closest(".knobs-group-head")
      const mod = s.anyMarked((r) => r.group === groupName)
      if (head && head.hasAttribute("data-modified") !== mod) {
        head.toggleAttribute("data-modified", mod)
        didChange = true
      }
    }
    for (const sh of s.subheads.values()) {
      const mod = s.subModified(sh.id)
      if (sh.el.hasAttribute("data-modified") !== mod) {
        sh.el.toggleAttribute("data-modified", mod)
        didChange = true
      }
    }
    if (s.bloom(s.resetBtn, controls.canReset(s.shownKeys()) || spinning(s.resetBtn)))
      didChange = true
    if (didChange) s.wakeGpu()
  }

  const markRow = (
    row: Row,
    values: Record<string, unknown>,
    baseline: Record<string, unknown>,
  ) => {
    const modified = marks && bound("reset") && row.keys.some((k) => !same(values[k], baseline[k]))
    if (row.row.classList.contains("knobs-modified") !== modified)
      row.row.classList.toggle("knobs-modified", modified)
  }

  const delayRow = (row: HTMLElement, wait: string) => {
    for (const node of row.querySelectorAll<HTMLElement>(DELAYED)) {
      if (node.style.getPropertyValue("--k-delay") === wait) continue
      if (wait) node.style.setProperty("--k-delay", wait)
      else node.style.removeProperty("--k-delay")
    }
  }

  const showValues = (
    values: Record<string, unknown>,
    moving: readonly Row[],
    stagger: number,
    landing: boolean,
  ) => {
    const baseline = controls.baseValues() as Record<string, unknown>
    const fresh = (r: Row) => r.row.dataset.shown === undefined
    const now = performance.now()
    let turn = 0
    const based = baseSignature(controls)
    const rebased = based !== shownBase
    shownBase = based
    for (const row of moving) {
      const instant = !initialized || landing || fresh(row)
      row.row.dataset.shown = ""
      const value = row.value(values)
      let delay = 0
      if (!instant) {
        const inMotion = row.wave.at <= now && now < row.wave.until
        delay = inMotion ? 0 : turn * stagger
        turn++
        row.wave.at = now + delay
        row.wave.until = row.wave.at + 280
        delayRow(row.row, `${delay}ms`)
      } else {
        row.wave.at = row.wave.until = 0
        delayRow(row.row, "")
      }
      markRow(row, values, baseline)
      const mixed = isMixed(row)
      row.mixed = mixed
      if (row.row.classList.contains("knobs-mixed") !== mixed)
        row.row.classList.toggle("knobs-mixed", mixed)
      if (row.slider) {
        row.slider.update(Number(value), delay, instant)
        if (mixed) row.slider.track.setAttribute("aria-valuetext", "Mixed")
      } else if (row.choice) row.choice.show(String(value), instant, mixed)
      else if (row.editor) {
        row.editor.update(value as Value, delay, instant, mixed)
        if (mixed)
          for (const read of row.row.querySelectorAll<HTMLElement>(".knobs-x-read"))
            if ((read.dataset.text ?? read.textContent) !== "—") read.textContent = "—"
      } else if (row.field.kind === "toggle")
        row.input.setAttribute("aria-checked", mixed ? "mixed" : String(Boolean(value)))
    }
    for (const row of s.rows) {
      if (rebased) markRow(row, values, baseline)
      s.applyState(row)
      row.refresh?.()
    }
    const refreshes = (controls as unknown as { [REFRESHES]?: number })[REFRESHES] ?? 0
    if (refreshes !== lastRefresh) {
      lastRefresh = refreshes
      for (const r of s.rows) s.fillAccessory(r)
    }
    if (!initialized || moving.length > 0 || landing || turn > 0 || rebased || s.rows.some(fresh))
      s.syncResets()
    let unlocked = 0
    for (const row of s.rows) {
      if (!row.keys.length) continue
      const locked = row.keys.every((k) => controls.isLocked(k as keyof S & string))
      if (row.keys.some((k) => controls.canRoll(k as keyof S & string))) unlocked++
      if (row.row.classList.contains("knobs-locked") === locked) continue
      s.lockIcon(row.labelEl, initialized).dataset.on = String(locked)
      row.row.classList.toggle("knobs-locked", locked)
    }
    if (s.randomButton.disabled !== (unlocked === 0)) s.randomButton.disabled = unlocked === 0
    const rolls = (bound("random") || bound("mutate")) && s.shows("random")
    const headerHidden = !rolls || !s.rows.some((r) => r.keys.some(s.mayRoll))
    if (s.randomButton.hidden !== headerHidden) s.randomButton.hidden = headerHidden
    for (const [group, { button }] of s.groupDice) {
      const off =
        !options.groupRandom &&
        !s.groupKeys(group).some((k) => controls.canRoll(k as keyof S & string))
      if (button.disabled !== off) button.disabled = off
      const hidden =
        (!bound("random") && !bound("mutate")) ||
        (!options.groupRandom && !s.groupKeys(group).some(s.mayRoll))
      if (button.hidden !== hidden) button.hidden = hidden
    }
    if (root.hasAttribute("data-comparing") !== controls.comparing)
      root.toggleAttribute("data-comparing", controls.comparing)
    const undoMoved = s.bloom(s.undoButton, controls.canUndo)
    if (s.bloom(s.redoButton, controls.canRedo) || undoMoved) s.wakeGpu()
    s.syncBand(initialized)
    if (controls.error && status.textContent !== controls.error) s.say(controls.error, 8000)
    for (const [group, c] of s.groupChips) c.show(String(controls.matchingGroupPreset(group)))
    if (s.search) {
      const counts = new Map<string, number>()
      for (const [chip, test] of s.chipTests)
        counts.set(chip, s.rows.filter((r) => r.keys.some((k) => test(k))).length)
      s.search.counts(counts)
      if (s.search.active().size && initialized) s.applyVisibility("reveal")
    }
  }

  s.update = () => {
    if (!controls.enabled) {
      close?.()
      return
    }
    const landing = controls.landing
    if (landing) land()
    if (controls.schema !== shape) {
      shape = controls.schema
      s.layoutRows(initialized && !landing)
    }
    if (emptyEl.isConnected && emptyEl.hidden !== s.rows.length > 0)
      emptyEl.hidden = s.rows.length > 0
    const values = controls.get() as Record<string, unknown>
    const before = shown as Record<string, unknown>
    const fresh = (r: Row) => r.row.dataset.shown === undefined
    const didRowChange = (r: Row) =>
      fresh(r) || Boolean(r.mixed) !== isMixed(r) || r.keys.some((k) => !same(values[k], before[k]))
    let changedCount = 0
    if (initialized && !landing)
      for (const r of s.rows) if (!fresh(r) && didRowChange(r)) changedCount++
    const stagger = initialized ? cascade(changedCount) : 0
    const moving = initialized ? s.rows.filter(didRowChange) : s.rows
    const rebasing = baseSignature(controls) !== shownBase
    s.updateStrips()
    batchMeasures(() => {
      for (const row of moving) {
        row.slider?.prime()
        row.editor?.prime?.()
        if (row.choice) primeSegPill(row.choice.seg, row.choice.buttons)
      }
      for (const chips of s.groupChips.values()) primeSegPill(chips.seg, chips.buttons)
      showValues(values, moving, stagger, landing)
    })
    if (moving.length || !initialized || rebasing) s.refreshFolds()
    shown = values as Values<S>
    initialized = true
    s.wakeGpu()
  }
}
