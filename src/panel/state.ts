import { panelLook } from "../core/adapter.js"
import { applyLook } from "../core/appearance.js"
import { letterOf } from "../core/keys.js"
import { READOUT, type ReadoutPort } from "../core/readout.js"
import type { ActionField, Field, Knob, Schema, Values } from "../core/schema.js"
import type {
  ControlAction,
  Controls,
  GroupPresetDisplay,
  HeaderButton,
  MountPanelOptions,
  PanelCommand,
} from "../core/store.js"
import { toast } from "../ui/toast.js"
import type { ChoiceControl } from "./choice.js"
import { copyFormatter } from "./copy.js"
import type { createCrumbs } from "./crumbs.js"
import type { HeaderDie } from "./die.js"
import type { EditorRow, SubTrack } from "./editors.js"
import { type FoldMemory, foldMemory } from "./folds.js"
import type { GpuGroupBinding, GpuRowBinding } from "./gpu/renderer.js"
import { trackHas } from "./has.js"
import type { createHintController } from "./hints.js"
import type { IconName } from "./icons.js"
import type { ToolbarRow } from "./inspector.js"
import type { createLens } from "./lens.js"
import type { Menu } from "./menu.js"
import type { Edges } from "./motion.js"
import type {
  CustomCardFold,
  MountPageOptions,
  PageFoldSource,
  PageLayout,
  PageSectionInfo,
  Panel,
  PanelSearch,
} from "./page.js"
import { DEFAULT_PREFS, type KeyPrefs, keyLabel, resolveKeys, setKeyPrefs } from "./prefs.js"
import type { PresetStrip } from "./presets.js"
import type { ReadoutRow } from "./readout-row.js"
import { reveal } from "./reveal.js"
import type { CommandScope, FocusLevel } from "./scope.js"
import type { SearchBar } from "./search.js"
import { readSession, writeSession } from "./session.js"
import type { Slider } from "./slider.js"
import { cue, resolveSound, SOUND_PREF, sound, soundPanel } from "./sound.js"
import { injectStyles } from "./styles.js"
import type { tabTransition } from "./tab-transition.js"
import type { TabStrip } from "./tabs.js"

export type { Panel, PanelSearch }

export interface InternalPanelOptions extends MountPanelOptions {
  readonly inline?: boolean
  readonly anchor?: HTMLElement
  readonly close?: () => void
  /** Reopened after a reload: no entrance, and focus returns where it was. */
  readonly restored?: boolean
  /** The chip a floating panel grows out of and collapses back into. */
  readonly chip?: HTMLElement
  /** A full page: sections of group cards under a sticky header (see `mountPage`). */
  readonly page?: MountPageOptions
}

export interface Block {
  group: string | undefined
  head?: HTMLElement
  card: HTMLElement
  gpuGroup?: GpuGroupBinding
  leaving?: boolean
}

export interface GroupPresetUi {
  head: HTMLElement
  seg: HTMLElement
  buttons: readonly HTMLButtonElement[]
  pill: Edges
  /** Numbered chips (`groupPresetDisplay: "numbers"`): a hovered one peeks its name. */
  numbers?: boolean
  menu?: HTMLButtonElement
  menuValue?: HTMLElement
  isMenu?: () => boolean
  show(value: string): void
  dispose(): void
}

export interface RowSpec {
  id: string
  keys: string[]
  field: Field
  parts?: { duration: Knob; bounce: Knob }
  group: string | undefined
  section: string | undefined
}

export interface Row {
  /** The row's identity: its key, or `spring:<id>` for a flat spring's pair of keys. */
  id: string
  /** The value keys it shows (two for a flat spring, none for an action). */
  keys: string[]
  key: string
  display: string
  field: Field
  /** What must match for a descriptor swap to keep this row's DOM. */
  shape: string
  group: string | undefined
  section: string | undefined
  wave: { at: number; until: number }
  row: HTMLElement
  labelEl: HTMLElement
  input: HTMLElement
  number?: HTMLInputElement
  slider?: Slider
  buttons?: HTMLButtonElement[]
  editor?: EditorRow
  choice?: ChoiceControl
  /** Lets go of observers and open menus when the row leaves. */
  dispose?(): void
  gpu: GpuRowBinding[]
  /** This row's value, from the store's values (a flat spring composes its two keys). */
  value(values: Record<string, unknown>): unknown
  set(value: unknown, options?: { coalesce?: boolean }): void
  /** Takes a compatible field change in place (a new range, label or unit). */
  retune(spec: RowSpec): void
  /** Set while it plays its exit, before it leaves the DOM. */
  leaving?: boolean
  /** The row accessory's slot (`rowAccessory`). */
  accessory?: HTMLElement
  /** Shown as mixed ("—") at the last update. */
  mixed?: boolean
  /** The sub-heading it sits under (a `subhead` id). */
  subhead?: string
  /** Catches up with what isn't a value (a rebound shortcut), on every store change. */
  refresh?(): void
}

export interface Subhead {
  id: string
  name: string
  el: HTMLElement
  gpu: GpuRowBinding
}

export interface PanelStop {
  contains(node: Node): boolean
  focus(options?: FocusOptions): void
}

/** How long Copy holds its check (drawn by about 0.2 s) before turning back. */
export const COPIED_MS = 1000
/** The tab each panel last showed, by controls id, so a panel mounted again opens on it. */
export const lastTab = new Map<string, string>()
/** A highlight's reveal waits this long (ms) after the user last scrolled, typed or touched. */
export const REVEAL_QUIET_MS = 2000
/** Arrow keys pressed again within this long (ms) of the last one coming up are one gesture. */
export const NUDGE_BURST_MS = 300

let layerCounter = 2147480001
export const nextLayerZ = () => String(++layerCounter)

/** "synth-voice" → "Synth voice", "knobsTokens" → "Knobs tokens"; titles with spaces are kept. */
export function readableTitle(id: string): string {
  if (/\s/.test(id)) return id
  const words = id
    .replace(/([a-z0-9])([A-Z][a-z])/g, "$1-$2")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => (/^[A-Z][a-z0-9]*$/.test(word) ? word.toLowerCase() : word))
  const first = words[0] ?? ""
  if (/^[a-z0-9]+$/.test(first)) words[0] = first.charAt(0).toUpperCase() + first.slice(1)
  return words.join(" ")
}

export const ariaKeys = (keys: readonly string[]) =>
  keys.map((k) => (/^[A-Z]$/.test(k) ? `Shift+${k.toLowerCase()}` : k)).join(" ")

export const visible = (node: HTMLElement) =>
  node.isConnected && !node.closest("[hidden],[data-leaving]") && node.getClientRects().length > 0

/** Copies `value` with the document's copy command, focus going back where it was. */
export function copyByCommand(doc: Document, value: string): boolean {
  const was = doc.activeElement as HTMLElement | null
  const area = doc.createElement("textarea")
  area.value = value
  area.setAttribute("readonly", "")
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none"
  doc.body.append(area)
  area.select()
  let ok = false
  try {
    ok = doc.execCommand("copy")
  } catch {
    ok = false
  }
  area.remove()
  was?.focus({ preventScroll: true })
  return ok
}

export interface PanelState<S extends Schema = Schema> {
  readonly controls: Controls<S>
  readonly host: HTMLElement
  readonly options: InternalPanelOptions
  readonly doc: Document
  readonly win: Window | null
  readonly html: HTMLElement
  readonly copyText: (keys?: readonly string[], group?: string) => string
  readonly el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ) => HTMLElementTagNameMap[K]
  readonly inline: boolean
  readonly page: MountPageOptions | undefined
  readonly close: (() => void) | undefined
  readonly embed: boolean
  readonly surface: MountPanelOptions["surface"]
  readonly shownGroups: readonly string[] | undefined
  readonly titleText: string
  readonly toggleKey: string | false | undefined
  readonly soundOptions: ReturnType<typeof resolveSound>
  readonly showVariants: boolean
  readonly showHistory: boolean
  readonly showFooter: boolean
  readonly marks: boolean
  readonly hintReach: "page" | "panel"
  readonly stripDigitsShown: boolean
  readonly presetDisplay: GroupPresetDisplay
  readonly keys: ReturnType<typeof resolveKeys>
  readonly prefs: KeyPrefs
  readonly remember: boolean
  readonly session: ReturnType<typeof readSession>
  readonly foldsKept: FoldMemory | null
  readonly foldsOwn: boolean
  readonly panelFolds: FoldMemory | null
  readonly allActions: readonly ControlAction<Values<S>>[]
  readonly panelActions: readonly ControlAction<Values<S>>[]
  readonly readoutPort: ReadoutPort | undefined

  readonly root: HTMLElement
  readonly header: HTMLElement
  readonly headActions: HTMLElement
  readonly tools: HTMLElement
  readonly filterEl: HTMLInputElement
  readonly popover: HTMLElement
  readonly pinnedBody: HTMLElement
  readonly body: HTMLElement
  readonly customActions: HTMLElement
  readonly descriptions: HTMLElement
  readonly emptyEl: HTMLParagraphElement
  readonly text: HTMLTextAreaElement
  readonly apply: HTMLButtonElement
  readonly status: HTMLParagraphElement
  readonly live: HTMLSpanElement

  readonly untrackHas: () => void
  readonly disposers: Array<() => void>
  wakeGpu: () => void
  readonly reducedMotion: () => boolean
  readonly say: (message: string, linger?: number) => void
  readonly announce: (message: string) => void
  readonly run: (action: () => unknown) => void
  readonly button: (label: string, action: () => unknown) => HTMLButtonElement
  readonly bound: (command: PanelCommand) => boolean
  readonly pressed: (command: PanelCommand, event: KeyboardEvent) => boolean
  readonly pressedAlt: (command: PanelCommand, event: KeyboardEvent) => boolean
  readonly showKey: (command: PanelCommand, alt?: boolean) => string
  readonly pinnedRow: (r: { readonly id: string; readonly keys: readonly string[] }) => boolean
  readonly hoisted: (r: { readonly id: string; readonly keys: readonly string[] }) => boolean
  readonly readFold: (kind: "groups" | "subsections", id: string) => boolean | undefined
  readonly saveFold: (kind: "groups" | "subsections", id: string, folded: boolean) => void

  // Header & popover state
  titleEl: HTMLElement
  readonly headerButtons: { button: HTMLButtonElement; icon: IconName }[]
  die: HeaderDie
  randomButton: HTMLButtonElement
  resetBtn: HTMLButtonElement
  copyButton: HTMLButtonElement
  undoButton: HTMLButtonElement
  redoButton: HTMLButtonElement
  helpButton: HTMLButtonElement | undefined
  dismiss: HTMLButtonElement | undefined
  undock: (() => void) | undefined
  positioned: { constrain(): void; dispose(): void } | undefined

  // Strips, tabs, search, groups
  presetStrip: PresetStrip
  readonly groupStrips: Map<string, PresetStrip>
  tabStrip: TabStrip
  tabMotion: ReturnType<typeof tabTransition>
  activeTab: string | undefined
  search: SearchBar | undefined
  readonly chipTests: Map<string, (key: string) => boolean>
  nav: TabStrip | undefined
  readonly blocks: Block[]
  readonly cards: HTMLElement[]
  readonly tiles: Map<string, HTMLElement>
  readonly gpuTiles: HTMLElement[]
  readonly gpuGroups: GpuGroupBinding[]
  readonly gpuRows: GpuRowBinding[]
  readonly gpuActionButtons: HTMLButtonElement[]
  readonly groupResetButtons: Map<string, HTMLButtonElement>
  readonly groupDice: Map<string, { button: HTMLButtonElement; die: HeaderDie }>
  readonly groupChips: Map<string, GroupPresetUi>
  readonly peekTimers: Map<string, ReturnType<typeof setTimeout>>
  readonly groupDescs: Map<string, HTMLElement>
  readonly groupSummaries: Map<string, HTMLElement>

  // Rows, folds, page layout
  rows: Row[]
  readonly leavingRows: Set<Row>
  presenceRuns: number
  readonly subheads: Map<string, Subhead>
  readonly subFolds: Map<string, boolean>
  readonly folds: Map<string, boolean>
  readonly foldMotions: Map<HTMLElement, ReturnType<typeof setTimeout>>
  readonly shifting: Set<HTMLElement>
  readonly auto: {
    sections: Set<string>
    groups: Set<string>
    cards: Set<CustomCardFold>
  }
  readonly customFolds: Set<CustomCardFold>
  readonly tracks: Map<HTMLElement, SubTrack>
  readonly toolbars: Map<string, ToolbarRow>
  readonly keyedActions: Map<string, { row: Row; button: HTMLButtonElement }>
  readonly readouts: Map<string, ReadoutRow>
  readonly lockIcons: Map<HTMLElement, HTMLElement>
  readonly inHand: Set<string>
  layout: PageLayout | undefined
  layoutTick: number
  built: boolean
  foldSource: PageFoldSource | null
  userFolding: boolean
  navForced: string | undefined
  jumping: boolean
  wholeCard: boolean
  scrollGoal: number | undefined
  hintScrollY: number
  touchedAt: number
  pointersDown: number
  readonly sectionListeners: Set<
    (sections: readonly PageSectionInfo[], source: PageFoldSource | null) => void
  >
  readonly activeListeners: Set<(section: string | undefined) => void>

  // Selection, menu, keyboard, lens, hints
  readonly selected: Set<number>
  anchor: number
  head: number
  menu: Menu | undefined
  hintCtrl: ReturnType<typeof createHintController>
  lens: ReturnType<typeof createLens>
  crumbs: ReturnType<typeof createCrumbs> | undefined

  // Cross-module methods
  shows(button: HeaderButton): boolean
  iconButton(
    icon: IconName,
    label: string,
    shortcut: string,
    action: () => unknown,
  ): HTMLButtonElement
  bloom(node: HTMLButtonElement, on: boolean): boolean
  headerShown(): boolean
  syncBand(animate: boolean): void
  describeScope(from?: Node | null): void
  togglePopover(open?: boolean): void
  copy(value: string, inPlace?: boolean): Promise<void>
  copyValues(): void
  shownKeys(): (keyof S & string)[] | undefined
  reroll(keys: readonly string[] | undefined, nudge: boolean, roller?: HeaderDie): void
  tumble(roller: HeaderDie, nudge: boolean): void
  turn(button: HTMLButtonElement): void
  resetAll(): void
  undo(): void
  redo(): void

  presetLabel(id: string, scope?: string): string
  sectionTitle(section: string): string
  sectionDescription(section: string): string | undefined
  groupTitle(group: string, section?: string): string
  groupDescription(group: string): string | undefined
  describeGroup(group: string): void
  groupStripFor(group: string): PresetStrip | undefined
  updateStrips(): void
  groupHead(groupName: string, section?: string): HTMLElement
  peek(group: string, name: string | null, linger?: number): void
  applyGroupPreset(group: string, index: number, coalesce?: boolean): void
  groupKeys(group: string): string[]
  mayRoll(key: string): boolean
  rerollGroup(group: string, nudge: boolean): void
  groupTab(group: string): string | undefined
  tabOf(r: Row): string | undefined
  stripScope(): string | null
  stripVariants(): Controls<S>["variants"]
  syncTabs(): void
  selectTab(id: string, animate?: boolean): void
  cycleTab(direction: -1 | 1): boolean

  actionKey(
    key: string,
    field: ActionField,
  ): { key: string; scope: "page" | "panel" | "none" } | undefined
  planRows(schema: Schema): RowSpec[]
  shapeOf(spec: RowSpec): string
  buildRow(spec: RowSpec): Row
  decorate(row: Row): void
  fillAccessory(row: Row): void
  describe(row: Row): void
  undescribe(row: Row): void
  applyState(row: Row): void
  subId(group: string | undefined, name: string): string
  subheadFor(group: string | undefined, name: string): Subhead
  subModified(id: string): boolean
  anyMarked(inside: (r: Row) => boolean): boolean
  lockIcon(label: HTMLElement, animate: boolean): HTMLElement
  syncRows(): void
  blockedAt(node: EventTarget | null): boolean
  grab(target: EventTarget | null): void
  letGo(): void

  noteFold(source: PageFoldSource): void
  byUser(act: () => void): void
  foldDefault(group: string): boolean | undefined
  sectionStart(section: string): boolean | undefined
  fold(group: string, next?: boolean, animate?: boolean, remember?: boolean): void
  foldSub(id: string, next?: boolean, keep?: boolean): void
  foldSection(
    section: string,
    next: boolean,
    how?: { readonly remember?: boolean; readonly animate?: boolean },
  ): void
  sectionState(section: string): boolean
  layoutRows(animate: boolean): void
  dropGpu(row: Row): void
  applyVisibility(mode: "instant" | "reveal" | "tab"): void
  applyFilter(): void
  refreshFolds(): void
  claim(event: Event): void
  describeSections(): PageSectionInfo[]
  announceSections(): void
  syncNav(): void
  sectionInView(): string | undefined
  trackSection(): void
  glideTo(node: HTMLElement, tries?: number, since?: number): void
  jumpTo(section: string, focus?: boolean): void
  stepSection(direction: -1 | 1): void
  syncResets(): void
  update(): void

  rowAt(node: Node | null): number
  keysOf(indices: readonly number[]): (keyof S & string)[]
  paintSelection(): void
  selectRange(from: number, to: number): void
  clearSelection(): void
  groupIndices(group: string): number[]
  headGroup(node: EventTarget | null): string | undefined
  targets(): number[]
  selectionKeys(): (keyof S & string)[] | undefined
  toggleLock(indices?: readonly number[]): void
  copyKeys(keys: readonly string[], group?: string): void
  focusRow(i: number): void
  showMenu(at: { x: number; y: number }, keyboard: boolean, from?: number, group?: string): void
  menuFromKeyboard(): void

  cardOf(node: Node | null): HTMLElement | null
  focusLevel(node: Node | null): FocusLevel
  scopeAt(node: Node | null): CommandScope
  cardKeys(card: HTMLElement): string[]
  stopHints(): void
  pageStops(): HTMLElement[]
  stops(): PanelStop[]
  raise(): void
}

export function createPanelState<S extends Schema>(
  controls: Controls<S>,
  host: HTMLElement,
  options: InternalPanelOptions,
): PanelState<S> {
  if (!controls.enabled) throw new Error("Controls are disabled.")
  const copyText = copyFormatter(controls, options)
  const doc = host.ownerDocument
  const win = doc.defaultView
  const html = doc.documentElement
  injectStyles(doc)
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const node = doc.createElement(tag)
    if (text) node.textContent = text
    return node
  }
  const inline = Boolean(options.inline)
  const page = options.page
  const close = options.close ?? options.onClose
  const root: HTMLElement = el(page ? "div" : "aside")
  root.className = page
    ? "knobs-root knobs-panel knobs-inline knobs-page"
    : inline
      ? "knobs-root knobs-panel knobs-inline"
      : "knobs-root knobs-panel"
  root.dataset.controls = controls.id
  const untrackHas = trackHas(root)
  applyLook(root, panelLook(controls, options))
  const embed = !page && inline && options.embed === true
  if (embed) root.dataset.embed = ""
  root.dataset.density = options.density ?? (embed ? "compact" : controls.density)
  const surface = page ? undefined : options.surface
  if (surface && surface !== "cards") root.dataset.surface = surface
  const shownGroups = page ? undefined : options.groups
  const titleText =
    options.title === undefined
      ? embed && shownGroups?.length
        ? shownGroups.join(", ")
        : controls.id
      : options.title
  const toggleKey =
    options.toggleKey !== undefined ? options.toggleKey : page || embed ? false : controls.toggleKey
  if (options.restored) root.dataset.restored = ""
  if (options.haptics === false) root.dataset.haptics = "off"
  if (options.detents === false) root.dataset.detents = "off"
  const soundOptions = resolveSound(options.sound)
  if (soundOptions) {
    soundPanel(root, soundOptions)
    try {
      const kept = controls.storage?.getItem(SOUND_PREF)
      if (kept === "on" || kept === "off") sound.enable(kept === "on")
    } catch {}
  }
  root.setAttribute("role", inline ? "region" : "dialog")
  root.setAttribute("aria-label", `${titleText || controls.id} controls`)
  host.append(root)

  const disposers: Array<() => void> = []

  const status = el("p")
  status.className = "knobs-status"
  status.setAttribute("role", "status")
  status.hidden = true
  let statusTimer: ReturnType<typeof setTimeout> | undefined
  disposers.push(() => clearTimeout(statusTimer))
  const say = (message: string, linger = 3200) => {
    if (page) {
      toast(message, { within: root, linger, ...(linger > 3200 ? { tone: "error" as const } : {}) })
      return
    }
    clearTimeout(statusTimer)
    status.textContent = message
    reveal(status, true)
    statusTimer = setTimeout(() => reveal(status, false), linger)
  }

  const live = el("span")
  live.className = "knobs-sr"
  live.setAttribute("aria-live", "polite")
  const announce = (message: string) => {
    live.textContent = ""
    queueMicrotask(() => (live.textContent = message))
  }

  const showVariants = (options.variants ?? !embed) !== false
  const showHistory = options.history !== false
  const showFooter = (options.footer ?? !embed) !== false
  const given = options.keys ?? controls.keys
  const marks = (options.marks ?? controls.marks) !== false
  const keys = resolveKeys(given, Boolean(page))
  if (!keys.random.length && !keys.mutate.length) keys.lock = keys.group = []
  if (![keys.lock, keys.random, keys.reset, keys.copy].some((k) => k.length)) keys.menu = []
  const prefs: KeyPrefs = {
    vim: given?.vim !== false,
    edit: given?.edit !== false,
    bigStep:
      typeof given?.bigStep === "number" && given.bigStep > 0
        ? given.bigStep
        : DEFAULT_PREFS.bigStep,
    wrap: given?.wrap !== false,
  }
  setKeyPrefs(root, prefs)

  const bound = (command: PanelCommand) => keys[command].length > 0
  const pressed = (command: PanelCommand, event: KeyboardEvent) => keys[command].includes(event.key)
  const pressedAlt = (command: PanelCommand, event: KeyboardEvent) =>
    keys[command].some((k) => k.length === 1 && letterOf(event) === k.toUpperCase())
  const showKey = (command: PanelCommand, alt = false) =>
    keys[command].map((k) => keyLabel(k, alt)).join(" / ")

  const hintReach =
    (typeof options.hints === "object" ? options.hints.reach : options.hints) ?? "page"
  const stripDigitsShown = typeof options.hints === "object" && options.hints.digits === "always"
  const presetDisplay: GroupPresetDisplay =
    options.groupPresetDisplay ?? controls.groupPresetDisplay

  const remember = options.session ?? controls.storage !== null
  const session = remember ? readSession(controls.id) : {}
  const storePort = controls.persist === "none" ? null : controls.storage
  const foldPort = page?.foldStorage !== undefined ? page.foldStorage : storePort
  const foldsKept: FoldMemory | null =
    page && foldPort ? foldMemory(controls.id, () => foldPort) : null
  const foldsOwn = !page && options.foldStorage != null
  const panelPort = foldsOwn
    ? options.foldStorage!
    : !page && remember && options.foldStorage === undefined
      ? storePort
      : null
  const panelFolds: FoldMemory | null = panelPort ? foldMemory(controls.id, () => panelPort) : null

  const readFold = (kind: "groups" | "subsections", id: string): boolean | undefined => {
    if (page) return foldsKept?.get(kind, id)
    if (foldsOwn) return panelFolds?.get(kind, id)
    return session[kind]?.[id] ?? panelFolds?.get(kind, id)
  }

  const saveFold = (kind: "groups" | "subsections", id: string, folded: boolean) => {
    if (page) {
      foldsKept?.set(kind, id, folded)
    } else if (foldsOwn) {
      panelFolds?.set(kind, id, folded)
    } else if (remember) {
      writeSession(controls.id, {
        [kind]: { ...readSession(controls.id)[kind], [id]: folded },
      })
      panelFolds?.set(kind, id, folded)
    }
  }

  const allActions: readonly ControlAction<Values<S>>[] = [
    ...(controls.actions ?? []),
    ...((options.actions as readonly ControlAction<Values<S>>[]) ?? []),
  ]
  const panelActions = allActions.filter((a) => !a.group)
  const readoutPort = (controls as unknown as { [READOUT]?: ReadoutPort })[READOUT]

  const header = el("header")
  const headActions = el("div")
  headActions.className = "knobs-head-actions"
  const tools = el("div")
  tools.className = "knobs-page-tools"
  const filterEl = el("input")
  const popover = el("div")
  const pinnedBody = el("div")
  pinnedBody.className = "knobs-pinned"
  const body = el("div")
  const customActions = el("div")
  customActions.className = "knobs-custom-actions"
  const descriptions = el("div")
  descriptions.hidden = true
  root.append(descriptions)
  const emptyEl = el("p", options.empty)
  emptyEl.className = "knobs-empty"
  emptyEl.hidden = true
  const text = el("textarea")
  text.hidden = true
  text.name = "variant-json"
  text.spellcheck = false
  text.setAttribute("aria-label", "Import or copy text")

  const pinnedRow = (r: { readonly id: string; readonly keys: readonly string[] }) =>
    !page && controls.isPinned(r.keys[0] ?? r.id)
  const hoisted = (r: { readonly id: string; readonly keys: readonly string[] }) =>
    !embed && !shownGroups && pinnedRow(r)
  const reducedMotion = () =>
    doc.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches ?? false

  const state = {
    controls,
    host,
    options,
    doc,
    win,
    html,
    copyText,
    el,
    inline,
    page,
    close,
    embed,
    surface,
    shownGroups,
    titleText,
    toggleKey,
    soundOptions,
    showVariants,
    showHistory,
    showFooter,
    marks,
    hintReach,
    stripDigitsShown,
    presetDisplay,
    keys,
    prefs,
    remember,
    session,
    foldsKept,
    foldsOwn,
    panelFolds,
    allActions,
    panelActions,
    readoutPort,
    root,
    header,
    headActions,
    tools,
    filterEl,
    popover,
    pinnedBody,
    body,
    customActions,
    descriptions,
    emptyEl,
    text,
    apply: null as unknown as HTMLButtonElement,
    status,
    live,
    untrackHas,
    disposers,
    wakeGpu: () => {},
    reducedMotion,
    say,
    announce,
    run: (action: () => unknown) => {
      try {
        const result = action()
        if (typeof result === "string") say(result)
        else if (result instanceof Promise)
          void result
            .then((msg) => {
              if (typeof msg === "string") say(msg)
              state.wakeGpu()
            })
            .catch((cause) => {
              say(cause instanceof Error ? cause.message : String(cause), 6000)
              state.wakeGpu()
            })
      } catch (cause) {
        say(cause instanceof Error ? cause.message : String(cause), 6000)
      }
      state.wakeGpu()
    },
    button: (label: string, action: () => unknown) => {
      const node = el("button", label)
      node.type = "button"
      node.onclick = () => state.run(action)
      return node
    },
    bound,
    pressed,
    pressedAlt,
    showKey,
    pinnedRow,
    hoisted,
    readFold,
    saveFold,

    headerButtons: [],
    helpButton: undefined,
    dismiss: undefined,
    undock: undefined,
    positioned: undefined,

    groupStrips: new Map(),
    activeTab: undefined,
    search: undefined,
    chipTests: new Map(),
    nav: undefined,
    blocks: [],
    cards: [],
    tiles: new Map(),
    gpuTiles: [],
    gpuGroups: [],
    gpuRows: [],
    gpuActionButtons: [],
    groupResetButtons: new Map(),
    groupDice: new Map(),
    groupChips: new Map(),
    peekTimers: new Map(),
    groupDescs: new Map(),
    groupSummaries: new Map(),

    rows: [],
    leavingRows: new Set(),
    presenceRuns: 0,
    subheads: new Map(),
    subFolds: new Map(),
    folds: new Map(),
    foldMotions: new Map(),
    shifting: new Set(),
    auto: { sections: new Set(), groups: new Set(), cards: new Set() },
    customFolds: new Set(),
    tracks: new Map(),
    toolbars: new Map(),
    keyedActions: new Map(),
    readouts: new Map(),
    lockIcons: new Map(),
    inHand: new Set(),
    layout: undefined,
    layoutTick: 0,
    built: false,
    foldSource: null,
    userFolding: false,
    navForced: undefined,
    jumping: false,
    wholeCard: false,
    scrollGoal: undefined,
    hintScrollY: 0,
    touchedAt: -Infinity,
    pointersDown: 0,
    sectionListeners: new Set(),
    activeListeners: new Set(),

    selected: new Set(),
    anchor: -1,
    head: -1,
    menu: undefined,
    crumbs: undefined,
  } as unknown as PanelState<S>

  const apply = state.button("Apply import", () => {
    state.stripVariants().import(text.value)
    say("Presets imported.")
    reveal(text, false)
    reveal(apply, false)
    state.positioned?.constrain()
  })
  apply.className = "knobs-apply-btn"
  apply.setAttribute("aria-label", "Import JSON")
  apply.hidden = true
  ;(state as { apply: HTMLButtonElement }).apply = apply

  for (const act of panelActions) {
    const b = state.button(act.label, () => {
      cue(root, "press")
      return act.run(controls.get(), controls)
    })
    if (act.shortcut) b.setAttribute("aria-keyshortcuts", act.shortcut)
    customActions.append(b)
    state.gpuActionButtons.push(b)
  }

  return state
}
