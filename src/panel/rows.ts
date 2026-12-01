import { comboLabel } from "../core/keys.js"
import {
  type ActionField,
  actionShortcut,
  type Choice,
  type Field,
  hasValue,
  isReadout,
  type Knob,
  type Schema,
  same,
  type ToolbarField,
  toolbarShortcut,
  type Value,
  type Values,
} from "../core/schema.js"
import type { SpringValue } from "../core/spring.js"
import { tooltip } from "../ui/tooltip.js"
import { createChoice } from "./choice.js"
import { descriptionIds } from "./description-ids.js"
import {
  colorRow,
  easingRow,
  type EditorRow,
  pointRow,
  springRow,
  type SubTrack,
} from "./editors.js"
import { tapTick, tick } from "./haptics.js"
import { iconSvg } from "./icons.js"
import {
  angleRow,
  keybindRow,
  keyCap,
  rangeRow,
  seedRow,
  textRow,
  toolbarRow,
  vecRow,
} from "./inspector.js"
import { Edges } from "./motion.js"
import { caretIcon } from "./page.js"
import { arrowOf } from "./prefs.js"
import { curveRow, gradientRow } from "./ramps.js"
import { readoutRow } from "./readout-row.js"
import { readSession, writeSession } from "./session.js"
import { createSlider } from "./slider.js"
import { changed, cue } from "./sound.js"
import { NUDGE_BURST_MS, type PanelState, type Row, type RowSpec, type Subhead } from "./state.js"
import { panSwitch } from "./thumb.js"

type EditorKind =
  | "spring"
  | "color"
  | "point"
  | "easing"
  | "gradient"
  | "curve"
  | "vec"
  | "range"
  | "angle"
  | "seed"
  | "text"
  | "keybind"

const EDITOR_ROWS: Record<EditorKind, (ctx: any) => EditorRow> = {
  spring: springRow,
  color: colorRow,
  point: pointRow,
  easing: easingRow,
  gradient: gradientRow,
  curve: curveRow,
  vec: vecRow,
  range: rangeRow,
  angle: angleRow,
  seed: seedRow,
  text: textRow,
  keybind: keybindRow,
}

const NUDGE_KEYS = new Set(["ArrowLeft", "ArrowRight", "PageUp", "PageDown"])

const choiceLabel = (field: Choice, value: string) => field.labels?.[value] ?? value

/**
 * Within each run of a group's rows, rows without a sub-heading come first, then each
 * sub-heading's rows together (in the order the sub-headings first appear), so a heading never
 * splits in two.
 */
function gatherSubsections(specs: RowSpec[]): RowSpec[] {
  const out: RowSpec[] = []
  for (let i = 0; i < specs.length; ) {
    let end = i
    while (end < specs.length && specs[end]!.group === specs[i]!.group) end++
    const loose: RowSpec[] = []
    const subs = new Map<string, RowSpec[]>()
    for (const spec of specs.slice(i, end)) {
      const name = spec.field.subsection
      if (name === undefined) loose.push(spec)
      else subs.set(name, [...(subs.get(name) ?? []), spec])
    }
    out.push(...loose, ...[...subs.values()].flat())
    i = end
  }
  return out
}

export function initRows<S extends Schema>(s: PanelState<S>) {
  const {
    controls,
    options,
    doc,
    el,
    page,
    shownGroups,
    marks,
    remember,
    session,
    readoutPort,
    root,
    descriptions,
    bound,
  } = s

  s.actionKey = (key: string, field: ActionField) => {
    const combo = controls.shortcut(key as keyof S & string)
    return combo ? { key: combo, scope: actionShortcut(field)?.scope ?? "panel" } : undefined
  }

  s.planRows = (schema: Schema): RowSpec[] => {
    const entries = Object.entries(schema as Record<string, Field>)
    const halves = new Map<string, { duration?: [string, Knob]; bounce?: [string, Knob] }>()
    for (const [key, field] of entries)
      if (field.kind === "knob" && field.spring) {
        const pair = halves.get(field.spring.id) ?? {}
        pair[field.spring.part] = [key, field]
        halves.set(field.spring.id, pair)
      }
    const specs: RowSpec[] = []
    const placed = new Set<string>()
    for (const [key, field] of entries) {
      if (field.kind === "choice" && field.variants && controls.inPresets(key)) continue
      const pair = field.kind === "knob" && field.spring ? halves.get(field.spring.id) : undefined
      if (pair?.duration && pair.bounce && field.kind === "knob" && field.spring) {
        if (placed.has(field.spring.id)) continue
        placed.add(field.spring.id)
        const [dk, duration] = pair.duration
        const [bk, bounce] = pair.bounce
        const label = duration.spring?.label ?? field.spring.label ?? duration.label ?? dk
        specs.push({
          id: `spring:${field.spring.id}`,
          keys: [dk, bk],
          field: {
            kind: "spring",
            value: { duration: duration.value, bounce: bounce.value },
            label,
            ...(duration.group !== undefined ? { group: duration.group } : {}),
            ...(duration.section !== undefined ? { section: duration.section } : {}),
            ...(duration.shortcut !== undefined ? { shortcut: duration.shortcut } : {}),
            ...(duration.description !== undefined ? { description: duration.description } : {}),
          },
          parts: { duration, bounce },
          group: duration.group,
          section: duration.section,
        })
        continue
      }
      specs.push({
        id: key,
        keys: hasValue(field) ? [key] : [],
        field,
        group: field.group,
        section: field.section,
      })
    }
    const order = new Map(shownGroups?.map((g, i) => [g, i]))
    const planned = shownGroups
      ? gatherSubsections(specs)
          .filter((sp) => sp.group !== undefined && order.has(sp.group))
          .sort((a, b) => order.get(a.group!)! - order.get(b.group!)!)
      : gatherSubsections(specs)
    if (!planned.some(s.hoisted)) return planned
    return [...planned.filter(s.hoisted), ...planned.filter((spec) => !s.hoisted(spec))]
  }

  s.shapeOf = (spec: RowSpec) => {
    const f = spec.field
    const where = `${spec.group ?? ""}\u0000${page ? (spec.section ?? "") : ""}`
    if (spec.parts) return `pair\u0000${spec.keys.join("\u0000")}\u0000${where}`
    if (f.kind === "action")
      return `action\u0000${f.shortcut ? 1 : 0}\u0000${f.rebind ? 1 : 0}\u0000${where}`
    if (f.kind === "knob" || f.kind === "toggle" || f.kind === "toolbar" || isReadout(f))
      return `${f.kind}\u0000${where}`
    if (f.kind === "vec")
      return `vec\u0000${f.axes}\u0000${f.axisLabels?.join(",") ?? ""}\u0000${f.link ? 1 : 0}\u0000${where}`
    if (f.kind === "range" || f.kind === "angle" || f.kind === "seed" || f.kind === "keybind")
      return `${f.kind}\u0000${where}`
    if (f.kind === "choice")
      return `choice\u0000${f.display ?? "auto"}\u0000${f.options.join("\u0000")}\u0000${where}`
    const { label: _l, shortcut: _s, ...rest } = f
    return `${f.kind}\u0000${JSON.stringify(rest)}\u0000${where}`
  }

  s.buildRow = (spec: RowSpec): Row => {
    const { id: key, field } = spec
    const wave = { at: 0, until: 0 }
    const defaultDisplay = spec.parts ? key.slice(7) : key
    const display = field.label ?? defaultDisplay
    const base = {
      id: spec.id,
      keys: spec.keys,
      key,
      display,
      field,
      shape: s.shapeOf(spec),
      group: spec.group,
      section: spec.section,
      wave,
    }
    const set = (value: unknown, setOpts?: { coalesce?: boolean }) => {
      const before = controls.get()[key]
      if (!same(before, value)) changed(root, key, field, before, value)
      controls.set({ [key]: value } as Partial<Values<S>>, setOpts)
    }
    const plain = (values: Record<string, unknown>) => values[key]
    const isModified = () =>
      marks && bound("reset") && spec.keys.some((k) => controls.isModified(k as keyof S & string))
    const resetRow = () => {
      if (!bound("reset")) return
      cue(root, "reset")
      s.run(() => controls.reset(spec.keys as (keyof S & string)[]))
    }
    let label: (text: string) => void = () => {}
    const retuneBase = (row: Row, next: RowSpec) => {
      row.field = next.field
      const text = next.field.label ?? (next.parts ? row.key.slice(7) : row.key)
      if (text !== row.display) {
        row.display = text
        for (const g of row.gpu) if (g.key === row.key) g.display = text
        label(text)
      }
    }

    if (field.kind === "knob") {
      const slider = createSlider(doc, key, field, set, () => s.wakeGpu(), {
        base: () => (controls.baseValues() as Record<string, unknown>)[key] as number | undefined,
      })
      slider.element.dataset.field = key
      if (field.shortcut) slider.track.setAttribute("aria-keyshortcuts", field.shortcut)
      slider.element.ondblclick = (event) => {
        if ((event.target as HTMLElement).closest(".knobs-value,.knobs-number,.knobs-accessory"))
          return
        resetRow()
      }
      const track: SubTrack = {
        slider,
        get field() {
          return slider.field
        },
        get: () => controls.get()[key] as number,
        set: (v) => set(v),
      }
      s.tracks.set(slider.track, track)
      return {
        ...base,
        row: slider.element,
        labelEl: slider.label,
        input: slider.track,
        number: slider.number,
        slider,
        gpu: [{ kind: "knob", key, display, row: slider.element, slider, wave, isModified }],
        value: plain,
        set,
        retune(next) {
          retuneBase(this, next)
          slider.retune(next.field as Knob)
        },
      }
    }

    if (field.kind === "action") {
      const row = el("div")
      row.className = "knobs-row knobs-action-row"
      row.dataset.field = key
      const press = el("button", display)
      press.type = "button"
      press.className = "knobs-action"
      press.onclick = () => {
        cue(root, "press")
        s.run(() => controls.action(key as keyof S & string))
      }
      row.append(press)
      label = (text) => {
        press.textContent = text
      }
      const combo = () => controls.shortcut(key as keyof S & string) ?? ""
      let shownKey: string | undefined
      const cap = field.rebind
        ? keyCap({
            doc,
            row,
            empty: "Add key",
            name: () => `${this_.display} shortcut`,
            set: (next) => {
              if (next) cue(root, "capture")
              controls.rebind(key as keyof S & string, next)
            },
            wake: () => s.wakeGpu(),
          })
        : undefined
      const chip = cap?.chip ?? (field.shortcut ? el("kbd") : undefined)
      if (chip && !cap) chip.className = "knobs-keys"
      if (chip) {
        if (!cap) chip.dataset.static = ""
        row.dataset.keyed = ""
        row.append(chip)
      }
      if (cap)
        row.addEventListener("keydown", (event) => {
          const dir = arrowOf(event)
          if (!dir || event.metaKey || event.ctrlKey || cap.capturing()) return
          const to =
            dir > 0 && event.target === press
              ? cap.chip
              : dir < 0 && event.target === cap.chip
                ? press
                : undefined
          if (!to) return
          event.preventDefault()
          event.stopPropagation()
          to.focus()
        })
      const paintKey = () => {
        const now = combo()
        if (now === shownKey) return
        shownKey = now
        const where = s.actionKey(key, this_.field as ActionField)
        if (where && where.scope !== "none") press.setAttribute("aria-keyshortcuts", where.key)
        else press.removeAttribute("aria-keyshortcuts")
        if (cap) cap.show(now)
        else if (chip) {
          chip.textContent = now ? comboLabel(now) : ""
          chip.hidden = !now
        }
        s.wakeGpu()
      }
      const this_: Row = {
        ...base,
        row,
        labelEl: press,
        input: press,
        gpu: [
          {
            kind: "action",
            key,
            display,
            row,
            button: press,
            ...(chip
              ? {
                  keys: {
                    chip,
                    text: cap?.text ?? chip,
                    capturing: cap?.capturing ?? (() => false),
                  },
                }
              : {}),
            wave,
            isModified: () => false,
          },
        ],
        value: () => undefined,
        set: () => {},
        retune(next) {
          retuneBase(this, next)
          shownKey = undefined
          paintKey()
        },
        refresh: paintKey,
        dispose: () => {
          if (s.keyedActions.get(key)?.row === this_) s.keyedActions.delete(key)
        },
      }
      if (field.shortcut || field.rebind) s.keyedActions.set(key, { row: this_, button: press })
      paintKey()
      return this_
    }

    if (field.kind === "toolbar") {
      const bar = toolbarRow(
        {
          doc,
          key,
          display,
          wave,
          field,
          get: () => undefined as unknown as Value,
          set: () => {},
          isModified: () => false,
          wake: () => s.wakeGpu(),
        },
        (item) => {
          cue(root, "press")
          s.run(() => controls.action(key as keyof S & string, item.id ?? item.label))
        },
        (item) => {
          const combo = controls.shortcut(key as keyof S & string, item.id ?? item.label)
          const scope = toolbarShortcut(item)?.scope ?? (item.global ? "page" : "panel")
          return combo ? { key: combo, scope } : undefined
        },
      )
      s.toolbars.set(key, bar)
      return {
        ...base,
        row: bar.row,
        labelEl: bar.row,
        get input() {
          return bar.input
        },
        editor: bar,
        gpu: [...bar.gpu],
        value: () => undefined,
        set: () => {},
        refresh: () => bar.refresh(),
        retune(next) {
          retuneBase(this, next)
          bar.swap(next.field as ToolbarField)
        },
        dispose: () => s.toolbars.delete(key),
      }
    }

    if (isReadout(field)) {
      const state = readoutPort?.state(key)
      if (!state) throw new Error(`No readout state for ${key}.`)
      const r = readoutRow({
        doc,
        key,
        display,
        field,
        state,
        wave,
        wake: () => s.wakeGpu(),
        gpu: () => root.dataset.gpuActive === "true",
      })
      s.readouts.set(key, r)
      return {
        ...base,
        row: r.row,
        labelEl: r.labelEl,
        input: r.input,
        editor: r,
        gpu: [...r.gpu],
        value: () => undefined,
        set: () => {},
        retune(next) {
          retuneBase(this, next)
          r.swap(next.field as typeof field, this.display)
        },
        dispose: () => {
          if (s.readouts.get(key) === r) s.readouts.delete(key)
        },
      }
    }

    if (field.kind !== "choice" && field.kind !== "toggle") {
      const rowKeys = spec.keys
      const context = {
        doc,
        key,
        display,
        wave,
        get: (): Value =>
          spec.parts
            ? ({
                duration: controls.get()[rowKeys[0]!],
                bounce: controls.get()[rowKeys[1]!],
              } as SpringValue)
            : (controls.get()[key] as Value),
        set: (value: unknown, setOpts?: { coalesce?: boolean }) =>
          s.run(() =>
            spec.parts
              ? controls.set(
                  {
                    [rowKeys[0]!]: (value as SpringValue).duration,
                    [rowKeys[1]!]: (value as SpringValue).bounce,
                  } as Partial<Values<S>>,
                  setOpts,
                )
              : set(value, setOpts),
          ),
        isModified,
        wake: () => s.wakeGpu(),
        expanded: session.expanded?.includes(key),
        onExpand: (open: boolean) => {
          if (!remember) return
          const others = (readSession(controls.id).expanded ?? []).filter((k) => k !== key)
          writeSession(controls.id, { expanded: open ? [...others, key] : others })
        },
        ...(spec.parts ? { parts: spec.parts } : {}),
      }
      const live = { ...context, field }
      const editor = EDITOR_ROWS[field.kind](live)
      if (field.kind !== "spring")
        label = (text) => {
          if (editor.labelEl.firstChild?.nodeType === 3)
            editor.labelEl.firstChild.textContent = text
        }
      if (field.shortcut) editor.input.setAttribute("aria-keyshortcuts", field.shortcut)
      editor.labelEl.ondblclick = resetRow
      for (const t of editor.tracks) s.tracks.set(t.slider.track, t)
      if (spec.parts) editor.row.dataset.spring = spec.id.slice(7)
      return {
        ...base,
        row: editor.row,
        labelEl: editor.labelEl,
        input: editor.input,
        editor,
        gpu: [...editor.gpu],
        value: spec.parts
          ? (values) => ({ duration: values[rowKeys[0]!], bounce: values[rowKeys[1]!] })
          : plain,
        set: context.set,
        retune(next) {
          retuneBase(this, next)
          ;(live as { field: Field }).field = next.field
          if (next.parts) editor.retune?.(next.parts)
        },
      }
    }

    const row = el("div")
    row.className = "knobs-row"
    row.dataset.field = key
    const rowLabel = el("span", display)
    rowLabel.ondblclick = resetRow
    row.append(rowLabel)
    label = (text) => {
      rowLabel.firstChild!.textContent = text
    }

    if (field.kind === "choice") {
      const items = (f: Choice) =>
        f.options.map((value) => ({ value, label: choiceLabel(f, value) }))
      const control = createChoice(doc, row, {
        label: display,
        items: items(field),
        display: field.display,
        value: () => String(controls.get()[key]),
        choose: (value, coalesce) => s.run(() => set(value, { coalesce })),
        wake: () => s.wakeGpu(),
      })
      if (field.shortcut) {
        control.seg.setAttribute("aria-keyshortcuts", field.shortcut)
        control.menu.setAttribute("aria-keyshortcuts", field.shortcut)
      }
      const choiceRow: Row = {
        ...base,
        row,
        labelEl: rowLabel,
        get input() {
          return control.focusTarget()
        },
        buttons: [...control.buttons],
        choice: control,
        gpu: [
          {
            kind: "choice",
            key,
            display,
            row,
            labelEl: rowLabel,
            segEl: control.seg,
            buttons: control.buttons,
            pill: new Edges(),
            menu: { button: control.menu, valueEl: control.menuValue },
            wave,
            isModified,
          },
        ],
        value: plain,
        set,
        retune(next) {
          retuneBase(this, next)
          control.seg.setAttribute("aria-label", this.display)
          control.menu.setAttribute("aria-label", this.display)
          control.relabel(items(next.field as Choice))
        },
        dispose: () => control.dispose(),
      }
      return choiceRow
    }

    const toggle = el("button")
    toggle.type = "button"
    toggle.className = "knobs-toggle"
    toggle.setAttribute("role", "switch")
    toggle.setAttribute("aria-label", display)
    if (field.shortcut) toggle.setAttribute("aria-keyshortcuts", field.shortcut)
    toggle.append(el("i"))
    const tapped = options.haptics !== false && tapTick(toggle)
    toggle.onclick = () => {
      s.run(() => set(!controls.get()[key]))
      if (!tapped) tick(toggle)
    }
    row.append(toggle)
    panSwitch(row, toggle, {
      value: () =>
        toggle.getAttribute("aria-checked") === "mixed" ? "mixed" : Boolean(controls.get()[key]),
      set: (on, coalesce) => s.run(() => set(on, { coalesce })),
      wake: () => s.wakeGpu(),
    })
    return {
      ...base,
      row,
      labelEl: rowLabel,
      input: toggle,
      gpu: [
        {
          kind: "toggle",
          key,
          display,
          row,
          labelEl: rowLabel,
          toggleEl: toggle,
          thumb: new Edges(),
          wave,
          isModified,
        },
      ],
      value: plain,
      set,
      retune(next) {
        retuneBase(this, next)
        toggle.setAttribute("aria-label", this.display)
      },
    }
  }

  s.decorate = (row: Row) => {
    row.row.classList.add("knobs-row")
    row.row.dataset.field ??= row.keys[0] ?? row.id
    if (!options.rowAccessory) return
    const slot = el("span")
    slot.className = "knobs-accessory"
    row.accessory = slot
    row.row.dataset.accessory = ""
    if (row.slider) row.slider.slot(slot)
    else if (row.field.kind === "spring" && row.editor?.tracks[0])
      row.editor.tracks[0].slider.slot(slot)
    else if (row.field.kind === "action" || row.field.kind === "toolbar") row.row.append(slot)
    else row.labelEl.after(slot)
    s.fillAccessory(row)
  }

  s.fillAccessory = (row: Row) => {
    if (!row.accessory || !options.rowAccessory) return
    const node = options.rowAccessory(row.keys[0] ?? row.id)
    const slot = row.accessory
    if (node ? slot.childNodes.length === 1 && slot.firstChild === node : !slot.firstChild) return
    slot.replaceChildren(...(node ? [node] : []))
  }

  const described = new Map<Row, { text: string; node: HTMLElement; untip: () => void }>()
  const descriptionId = descriptionIds(controls.id)
  s.describe = (row: Row) => {
    const text = row.field.description?.trim() ?? ""
    const had = described.get(row)
    if ((had?.text ?? "") === text) return
    const inputs = row.choice ? [row.choice.seg, row.choice.menu] : [row.input]
    if (had) {
      had.untip()
      had.node.remove()
      described.delete(row)
      for (const input of inputs) input.removeAttribute("aria-describedby")
    }
    if (!text) return
    const node = el("span", text)
    node.id = descriptionId()
    descriptions.append(node)
    for (const input of inputs) input.setAttribute("aria-describedby", node.id)
    described.set(row, { text, node, untip: tooltip(row.row, text) })
  }

  s.undescribe = (row: Row) => {
    const had = described.get(row)
    if (!had) return
    had.untip()
    had.node.remove()
    described.delete(row)
  }

  const fieldFlag = (field: Field, name: "disabled" | "readOnly") => {
    const v = field[name]
    return typeof v === "function" ? Boolean(v(controls.get())) : Boolean(v)
  }

  s.applyState = (row: Row) => {
    const rowKeys = row.keys as (keyof S & string)[]
    const disabled = rowKeys.length
      ? rowKeys.some((k) => controls.isDisabled(k))
      : fieldFlag(row.field, "disabled")
    const readOnly =
      !disabled &&
      (rowKeys.length
        ? rowKeys.some((k) => controls.isReadOnly(k))
        : fieldFlag(row.field, "readOnly"))
    if (
      row.row.hasAttribute("data-disabled") === disabled &&
      row.row.hasAttribute("data-readonly") === readOnly
    )
      return
    row.row.toggleAttribute("data-disabled", disabled)
    row.row.toggleAttribute("data-readonly", readOnly)
    const inputs = row.choice ? [row.choice.seg, row.choice.menu] : [row.input]
    for (const input of inputs) {
      if (disabled) input.setAttribute("aria-disabled", "true")
      else input.removeAttribute("aria-disabled")
      if (readOnly) input.setAttribute("aria-readonly", "true")
      else input.removeAttribute("aria-readonly")
    }
    if (row.input.classList.contains("knobs-text"))
      (row.input as HTMLInputElement).readOnly = disabled || readOnly
  }

  s.subId = (group: string | undefined, name: string) => `${group ?? ""}\u0000${name}`
  s.anyMarked = (inside: (r: Row) => boolean) =>
    s.rows.some((r) => inside(r) && r.row.classList.contains("knobs-modified"))
  s.subModified = (id: string) => s.anyMarked((r) => r.subhead === id)

  s.subheadFor = (group: string | undefined, name: string): Subhead => {
    const id = s.subId(group, name)
    const known = s.subheads.get(id)
    if (known) return known
    const node = el("div")
    node.className = "knobs-subhead"
    node.dataset.subhead = id
    node.tabIndex = -1
    node.setAttribute("role", "button")
    node.setAttribute("aria-label", name)
    const labelEl = el("span", name)
    labelEl.className = "knobs-subhead-label"
    const caret = caretIcon(doc)
    node.append(labelEl, caret)
    if (!s.subFolds.has(id)) {
      const given = options.subsectionFolded
      const start = typeof given === "boolean" ? given : (given?.[name] ?? false)
      s.subFolds.set(id, s.readFold("subsections", id) ?? start)
    }
    node.setAttribute("aria-expanded", String(!s.subFolds.get(id)))
    node.addEventListener("click", (event) => {
      if (event.detail < 2) s.foldSub(id)
    })
    const sh: Subhead = {
      id,
      name,
      el: node,
      gpu: {
        kind: "subhead",
        key: `subhead:${id}`,
        display: name,
        row: node,
        labelEl,
        caret,
        wave: { at: 0 },
        isModified: () => s.subModified(id),
      },
    }
    s.subheads.set(id, sh)
    s.gpuRows.push(sh.gpu)
    return sh
  }

  s.lockIcon = (labelEl: HTMLElement, animate: boolean) => {
    let lock = s.lockIcons.get(labelEl)
    if (!lock) {
      lock = el("span")
      lock.className = "knobs-lock"
      lock.setAttribute("aria-hidden", "true")
      lock.append(iconSvg(doc, "lock"))
      const readout =
        labelEl.parentElement?.querySelector<HTMLElement>(":scope > .knobs-value") ??
        labelEl.parentElement?.querySelector<HTMLElement>(":scope > .knobs-x-sum")
      if (readout) readout.prepend(lock)
      else labelEl.after(lock)
      s.lockIcons.set(labelEl, lock)
      if (animate) {
        lock.dataset.enter = ""
        lock.getBoundingClientRect()
      }
    }
    return lock
  }

  s.syncRows = () => {
    const cs = getComputedStyle(root)
    const gap = parseFloat(cs.getPropertyValue("--k-row-gap")) || 0
    const want = gap > 0 ? "separate" : undefined
    if (root.dataset.rows !== want) {
      if (want) root.dataset.rows = want
      else delete root.dataset.rows
    }
    const frame = cs.getPropertyValue("--k-frame").trim() === "flat" ? "flat" : undefined
    if (root.dataset.frame !== frame) {
      if (frame) root.dataset.frame = frame
      else delete root.dataset.frame
      s.wakeGpu()
    }
    const boxed =
      cs.getPropertyValue("--k-button-bg").trim() || cs.getPropertyValue("--k-button-line").trim()
    if (root.hasAttribute("data-buttons") !== Boolean(boxed)) {
      root.toggleAttribute("data-buttons", Boolean(boxed))
      s.wakeGpu()
    }
  }

  const rowsObserver = new MutationObserver(() => s.syncRows())
  rowsObserver.observe(root, {
    attributes: true,
    attributeFilter: [
      "style",
      "class",
      "data-appearance",
      "data-knobs-theme",
      "data-preset",
      "data-density",
    ],
  })
  s.disposers.push(() => rowsObserver.disconnect())

  s.blockedAt = (node: EventTarget | null) => {
    const at = node instanceof Element ? node : null
    if (!at || at.closest(".knobs-accessory")) return false
    const row = at.closest<HTMLElement>("[data-disabled],[data-readonly]")
    return Boolean(row && root.contains(row))
  }
}

export function attachRowHoldListeners<S extends Schema>(s: PanelState<S>) {
  const { controls, doc, html, root } = s
  let pressing = false
  let pressAt: [number, number] | undefined
  let nudgeEnd: ReturnType<typeof setTimeout> | undefined

  s.grab = (target: EventTarget | null) => {
    if (s.blockedAt(target) || (target instanceof Element && target.closest(".knobs-accessory")))
      return
    const at = s.rowAt(target as Node | null)
    for (const k of s.rows[at]?.keys ?? []) {
      s.inHand.add(k)
      controls.hold(k)
    }
  }

  s.letGo = () => {
    if (
      !s.inHand.size ||
      pressing ||
      root.querySelector(":is(.knobs-number,.knobs-cell-edit):not([hidden])")
    )
      return
    const held = [...s.inHand]
    s.inHand.clear()
    for (const k of held) controls.hold(k, false)
  }

  const endScrub = () => {
    pressAt = undefined
    if (html.hasAttribute("data-knobs-scrub")) html.removeAttribute("data-knobs-scrub")
    setTimeout(() => s.letGo())
  }
  root.addEventListener("pointerdown", (e) => (pressAt = [e.clientX, e.clientY]), true)
  root.addEventListener(
    "pointermove",
    (e) => {
      if (!pressAt || !(e.buttons & 1) || html.hasAttribute("data-knobs-scrub")) return
      if (Math.abs(e.clientX - pressAt[0]) + Math.abs(e.clientY - pressAt[1]) < 3) return
      html.setAttribute("data-knobs-scrub", "")
    },
    true,
  )
  root.addEventListener("lostpointercapture", endScrub, true)
  for (const type of ["pointerup", "pointercancel"]) doc.addEventListener(type, endScrub, true)
  doc.defaultView?.addEventListener("blur", endScrub)

  root.addEventListener(
    "pointerdown",
    (event) => {
      pressing = true
      s.grab(event.target)
    },
    true,
  )
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    root.addEventListener(type, () => setTimeout(() => s.letGo()))
  const pressEnded = () => {
    if (!pressing) return
    pressing = false
    setTimeout(() => s.letGo())
  }
  for (const type of ["pointerup", "pointercancel"]) doc.addEventListener(type, pressEnded, true)

  root.addEventListener(
    "keydown",
    (event) => {
      if (!NUDGE_KEYS.has(event.key) || event.metaKey || event.ctrlKey) return
      clearTimeout(nudgeEnd)
      s.grab(event.target)
    },
    true,
  )
  root.addEventListener("keyup", (event) => {
    if (!NUDGE_KEYS.has(event.key)) return
    clearTimeout(nudgeEnd)
    nudgeEnd = setTimeout(() => s.letGo(), NUDGE_BURST_MS)
  })
  root.addEventListener("focusout", () => {
    clearTimeout(nudgeEnd)
    setTimeout(() => s.letGo())
  })
  const isEditField = (node: EventTarget | null) =>
    node instanceof HTMLElement &&
    (node.classList.contains("knobs-number") || node.classList.contains("knobs-cell-edit"))
  root.addEventListener("focusin", (event) => {
    if (isEditField(event.target)) s.grab(event.target)
  })
  root.addEventListener("focusout", (event) => {
    if (isEditField(event.target)) setTimeout(() => s.letGo())
  })

  s.disposers.push(() => {
    for (const type of ["pointerup", "pointercancel"]) {
      doc.removeEventListener(type, pressEnded, true)
      doc.removeEventListener(type, endScrub, true)
    }
    doc.defaultView?.removeEventListener("blur", endScrub)
    endScrub()
    clearTimeout(nudgeEnd)
    for (const k of s.inHand) controls.hold(k, false)
    s.inHand.clear()
  })
}
