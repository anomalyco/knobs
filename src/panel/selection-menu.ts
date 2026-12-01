import type { Schema } from "../core/schema.js"
import { openMenu } from "./menu.js"
import { keyLabel } from "./prefs.js"
import { cue } from "./sound.js"
import type { PanelState } from "./state.js"

export function initSelectionMethods<S extends Schema>(s: PanelState<S>) {
  const { controls, doc, root, page, keys, bound, showKey } = s

  s.rowAt = (node: Node | null) => (node ? s.rows.findIndex((r) => r.row.contains(node)) : -1)
  s.keysOf = (indices: readonly number[]) =>
    indices.flatMap((i) => s.rows[i]?.keys ?? []) as (keyof S & string)[]

  s.paintSelection = () => {
    s.rows.forEach((r, i) => {
      const on = s.selected.has(i)
      if (r.row.classList.contains("knobs-selected") !== on)
        r.row.classList.toggle("knobs-selected", on)
    })
    s.wakeGpu()
  }

  s.selectRange = (from: number, to: number) => {
    s.selected.clear()
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) s.selected.add(i)
    s.paintSelection()
  }

  s.clearSelection = () => {
    s.anchor = s.head = -1
    if (s.selected.size === 0) return
    s.selected.clear()
    s.paintSelection()
  }

  s.groupIndices = (group: string) =>
    s.rows.flatMap((r, i) => (r.group === group && r.keys.length ? [i] : []))

  s.headGroup = (node: EventTarget | null) =>
    node instanceof Element
      ? node.closest<HTMLElement>(".knobs-group-head")?.dataset.group
      : undefined

  s.targets = () => {
    if (s.selected.size) return [...s.selected].sort((a, b) => a - b)
    const at = s.rowAt(doc.activeElement)
    if (at >= 0) return [at]
    const group = s.headGroup(doc.activeElement)
    return group ? s.groupIndices(group) : []
  }

  s.selectionKeys = () =>
    s.selected.size ? s.keysOf([...s.selected].sort((a, b) => a - b)) : undefined

  s.toggleLock = (indices = s.targets()) => {
    const targetKeys = s.keysOf(indices)
    if (targetKeys.length)
      controls.lock(
        targetKeys,
        targetKeys.some((k) => !controls.isLocked(k)),
      )
  }

  s.copyKeys = (targetKeys: readonly string[], group?: string) =>
    void s.copy(s.copyText(targetKeys, group))

  s.focusRow = (i: number) =>
    s.rows[i]?.input.focus({ preventScroll: Boolean(page), focusVisible: false } as FocusOptions)

  s.showMenu = (at: { x: number; y: number }, keyboard: boolean, from?: number, group?: string) => {
    const indices = group ? s.groupIndices(group) : s.targets()
    if (!indices.length) return
    if (group) {
      s.selected.clear()
      for (const i of indices) s.selected.add(i)
      s.anchor = indices[0]!
      s.head = indices.at(-1)!
      s.paintSelection()
    } else if (!s.selected.size) {
      s.anchor = s.head = indices[0]!
      s.selectRange(s.anchor, s.head)
    }
    const chosen = s.keysOf(indices)
    if (!chosen.length) return
    const locked = chosen.every((k) => controls.isLocked(k))
    const active = doc.activeElement as HTMLElement | null
    const returnTo = active && root.contains(active) ? active : s.rows[from ?? indices[0]!]!.input
    const of = group ? " group" : ""
    s.menu?.close(false)
    s.menu = openMenu(
      doc,
      root,
      [
        ...(bound("lock")
          ? [
              {
                label: locked ? `Unlock${of}` : `Lock${of} from Random`,
                shortcut: showKey("lock"),
                run: () => s.toggleLock(indices),
              },
            ]
          : []),
        ...(bound("random")
          ? [
              {
                label: `Randomize${of}`,
                shortcut: showKey(group ? "group" : "random"),
                disabled: locked,
                run: () =>
                  s.run(() =>
                    group && s.groupDice.has(group)
                      ? s.rerollGroup(group, false)
                      : s.reroll(chosen, false),
                  ),
              },
            ]
          : []),
        ...(bound("reset")
          ? [
              {
                label: `Reset${of}`,
                shortcut: keyLabel(keys.reset[0]!),
                disabled: !controls.canReset(chosen),
                run: () => {
                  cue(root, "reset")
                  s.run(() => controls.reset(chosen))
                },
              },
            ]
          : []),
        ...(bound("copy")
          ? [
              {
                label: "Copy",
                shortcut: showKey("copy"),
                separated: true,
                run: () => s.copyKeys(chosen, group),
              },
            ]
          : []),
      ],
      at,
      { keyboard, returnTo, onClose: () => (s.menu = undefined) },
    )
  }

  s.menuFromKeyboard = () => {
    const group = s.selected.size ? undefined : s.headGroup(doc.activeElement)
    if (group) {
      const r = (doc.activeElement as HTMLElement).getBoundingClientRect()
      return s.showMenu({ x: r.left, y: r.bottom + 4 }, true, undefined, group)
    }
    const at = s.targets()[0]
    const row = at === undefined ? undefined : s.rows[at]
    if (!row) return
    const r = row.labelEl.getBoundingClientRect()
    s.showMenu({ x: r.left, y: r.bottom + 4 }, true)
  }

  s.disposers.push(() => s.menu?.close(false))
}

export function attachSelectionListeners<S extends Schema>(s: PanelState<S>) {
  const { doc, root, bound } = s
  let swallowClick = false

  root.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return
      const at = s.rowAt(event.target as Node)
      if (at < 0 || !(event.shiftKey || event.metaKey)) {
        if (!event.shiftKey && !event.metaKey) s.clearSelection()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      swallowClick = true
      if (event.metaKey) {
        if (s.selected.has(at)) s.selected.delete(at)
        else {
          const focused = s.rowAt(doc.activeElement)
          if (!s.selected.size && focused >= 0 && focused !== at) s.selected.add(focused)
          s.selected.add(at)
        }
        s.anchor = s.head = at
        s.paintSelection()
      } else {
        if (s.anchor < 0 || !s.selected.size) {
          const focused = s.rowAt(doc.activeElement)
          s.anchor = focused >= 0 ? focused : at
        }
        s.head = at
        s.selectRange(s.anchor, s.head)
      }
      s.focusRow(at)
    },
    true,
  )

  root.addEventListener(
    "click",
    (event) => {
      if (!swallowClick) return
      swallowClick = false
      event.preventDefault()
      event.stopPropagation()
    },
    true,
  )

  root.addEventListener("contextmenu", (event) => {
    const group = s.headGroup(event.target)
    if (group && bound("menu") && s.groupIndices(group).length) {
      event.preventDefault()
      s.showMenu({ x: event.clientX, y: event.clientY }, false, undefined, group)
      return
    }
    const at = s.rowAt(event.target as Node)
    if (at < 0 || !bound("menu") || !s.rows[at]!.keys.length) return
    event.preventDefault()
    if (!s.selected.has(at)) {
      s.anchor = s.head = at
      s.selectRange(at, at)
    }
    s.showMenu({ x: event.clientX, y: event.clientY }, false, at)
  })
}
