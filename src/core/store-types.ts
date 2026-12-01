import type { Theme } from "../tokens/theme-types.js"
import type { Appearance, ThemeMode } from "./appearance.js"
import type { CodeFormat } from "./code.js"
import type { ReadoutInput, ReadoutKeys, Schema, State, Values } from "./schema.js"
import type { StoragePort } from "./storage.js"
import type { TokenPreset } from "./theme.js"
import type { Variants } from "./variants.js"

export type { Appearance, ThemeMode } from "./appearance.js"
export type DensityMode = "compact" | "default" | "comfortable"
export type RendererMode = "gpu" | "dom" | "auto"
/** When a store's chip shows; see `ChipOptions.reveal`. */
export type RevealMode = "hover" | "shortcut" | "always"
/** The floating chip `attach` puts on an element, which grows into its panel. */
export interface ChipOptions {
  /** Text beside the cog, e.g. `"knobs"`. Just the cog by default. */
  readonly label?: string
  /**
   * When the chip shows. `"hover"`: while the element is hovered or focused. `"shortcut"`: hidden
   * until `shortcut` turns on knobs mode (remembered for the tab), then on hover. `"always"`:
   * whenever its panel is closed. `"hover"` in development (and on a page someone unlocked),
   * `"shortcut"` for a shipped store in production builds.
   */
  readonly reveal?: RevealMode
  /** The key that toggles knobs mode for `"shortcut"` chips: `"Alt+Shift+D"` (⌥⇧D) by default. */
  readonly shortcut?: string
}
export type ChangeSource =
  | "local"
  | "remote"
  | "reset"
  | "preset"
  | "variant"
  | "undo"
  | "redo"
  | "randomize"
  | "mutate"
  | "compare"
/**
 * A key going into the hand and out of it: a drag or a press on its row, an inline edit, or a
 * burst of arrow keys. Changes between a key's `start` and `end` are one gesture, so a host can
 * open one undo entry at `start` and close it at `end`.
 */
export interface GestureEvent {
  readonly key: string
  readonly phase: "start" | "end"
}
export interface ChangeMeta {
  readonly source: ChangeSource
  readonly coalesce?: boolean
  readonly key?: string
  readonly group?: string
  /** A reset that went back to the active preset (see `Controls.activePreset`), not the defaults. */
  readonly base?: boolean
}
/**
 * The preset last applied from the strip: a schema preset (by id) or a saved variant. It's the
 * base Reset returns to and Random explores around.
 */
export interface PresetRef {
  readonly kind: "preset" | "variant"
  readonly id: string
}
/**
 * A preset strip that belongs to one tab or group (see `ControlsOptions.scopedPresets`): its
 * presets and saved variants move only its own keys, and it keeps its own active preset.
 */
export interface PresetScope<V = State> {
  /** The tab or group it's named for. */
  readonly id: string
  /** The keys it moves: the tab's or group's, pinned ones aside. */
  readonly keys: readonly string[]
  /** By id, `default` first; keys outside the scope sit at their defaults. */
  readonly presets: Readonly<Record<string, V>>
  readonly variants: Variants<V>
}
export interface ControlAction<V = State> {
  readonly id?: string
  readonly label: string
  readonly group?: string
  readonly shortcut?: string
  run(values: V, controls: Controls<any>): void | string | Promise<void | string>
}
/** One of a group's numbered presets; keys it leaves out sit at their defaults (see `groupPresets`). */
export interface GroupPreset<V = State> {
  readonly name: string
  readonly values: Partial<V>
}
/**
 * How a page card shows its group presets: `names` as segments ("Native · Tight · Airy"), `menu`
 * as a compact drop-down showing the selected one's name, `numbers` as 1, 2, 3…; `auto` (the
 * default) shows names while they fit beside the title, else the menu.
 */
export type GroupPresetDisplay = "auto" | "names" | "numbers" | "menu"
/** Display labels, kept apart from the ids that identify groups, sections and presets. */
export interface LabelOptions {
  /** By group id: what its header shows (verbatim). Ids stay identity everywhere else. */
  readonly groupLabels?: Readonly<Record<string, string>>
  /** By section id: what its heading shows. */
  readonly sectionLabels?: Readonly<Record<string, string>>
  /** By preset id: what the preset strip shows, e.g. `{ default: "Native" }`. */
  readonly presetLabels?: Readonly<Record<string, string>>
  /**
   * Shorthand for `presetLabels.default`; by scope, `{ "": "Empty", Motion: "Shipped" }` names each
   * strip's default chip on its own (`""` is the panel's, a tab or group's id one of `scopedPresets`).
   */
  readonly defaultLabel?: string | Readonly<Record<string, string>>
  /** How a page card shows its group presets (see `GroupPresetDisplay`). */
  readonly groupPresetDisplay?: GroupPresetDisplay
  /** By group id: one muted line under its card's title, over fields' `groupDescription`. */
  readonly groupDescriptions?: Readonly<Record<string, string>>
  /** By section id: one muted line under its heading on a page, over fields' `sectionDescription`. */
  readonly sectionDescriptions?: Readonly<Record<string, string>>
}
/**
 * How a page's sections start: `true` folds every section to its heading, or by section id. A
 * section neither names keeps its fields' `sectionFolded`, else starts open.
 */
export type SectionFolded = boolean | Readonly<Record<string, boolean>>
/** Panel commands with a key binding; see `MountPanelOptions.keys`. */
export type PanelCommand =
  | "random"
  | "mutate"
  | "reset"
  | "resetAll"
  | "compare"
  | "hint"
  | "undo"
  | "redo"
  | "copy"
  | "save"
  | "lock"
  | "presets"
  | "group"
  | "first"
  | "help"
  | "menu"
  | "leave"
/**
 * Remaps (a single character, or a key name such as `"F2"`) or turns off (`false`) a panel's key
 * bindings. Unlisted commands keep their default key. `true` keeps the default.
 */
export type PanelKeys = { readonly [C in PanelCommand]?: string | boolean } & {
  /** `false` drops the j/k aliases: only the arrows move; the letters reach the page. */
  readonly vim?: boolean
  /**
   * `false` stops digits, `.`, `-` and Enter from opening a slider's inline number editor (they
   * reach the page); clicking the readout still edits.
   */
  readonly edit?: boolean
  /** What ⇧ multiplies an arrow's step by; 10 by default. */
  readonly bigStep?: number
  /** `false` stops ↑/↓ at the first and last rows instead of wrapping around. */
  readonly wrap?: boolean
}
/** `glass` (the default): ticks with a faint ring. `mech`: drier, the rings all but gone. */
export type SoundTheme = "glass" | "mech"
/** A mount's `sound`, beyond `true`. */
export interface SoundOptions {
  /** This panel's level, 0–1 (times `sound.volume`). */
  readonly volume?: number
  readonly theme?: SoundTheme
}
/** A header button (see `MountPanelOptions.header`). */
export type HeaderButton = "random" | "reset" | "copy" | "undo" | "redo" | "help" | "close"
export interface HeaderOptions {
  /** `false` hides the title; the buttons stay at the right. */
  readonly title?: boolean
  /**
   * Which buttons show (of those that are on). All but `help` by default: its `?` key opens the
   * shortcuts either way, and the title's tooltip says so. List `"help"` to bring the button back.
   */
  readonly buttons?: readonly HeaderButton[]
}
/** What's active in a panel (see `MountPanelOptions.onActive`): a card, or one of its rows. */
export interface PanelActive {
  readonly group: string
  readonly key?: string
}
/** What a folded card's or section's summary is made of (see `MountPanelOptions.groupSummary`). */
export interface FoldSummaryInfo {
  /** The group preset its values match (its name), "Custom" when none does; null without any. */
  readonly preset: string | null
  /** How many of its rows differ from their defaults (a spring's two keys count once). */
  readonly changed: number
  /** Its value keys. */
  readonly keys: readonly string[]
}
export interface MountPanelOptions extends LabelOptions {
  readonly title?: string | false
  /**
   * Key bindings. An inline panel only ever hears keys while focus is inside it; pass this to remap
   * or turn off commands so they don't shadow the host's own keys, e.g.
   * `{ random: false, mutate: false, compare: false, hint: false, undo: false }` or `{ hint: "f" }`.
   * The `?` popover and hint badges list only what's enabled.
   */
  readonly keys?: PanelKeys
  /**
   * Hint mode's reach. `"page"` (the default): `s` labels every visible control in every panel
   * and knobs/ui piece on the page (and the host's `data-hint` elements), so pressed here or
   * anywhere outside a text field it jumps across all of them; with nothing else on the page it's
   * this panel's alone, as always. `"panel"`: `s` here labels only this panel's controls, and they
   * don't join the page's. `keys: { hint: false }` turns hint mode off here either way. As an
   * object, `reach` is that choice and `digits: "always"` keeps the preset strips' digits on their
   * chips all the time, quietly, rather than only while you use keys.
   */
  readonly hints?:
    | "page"
    | "panel"
    | { readonly reach?: "page" | "panel"; readonly digits?: "keys" | "always" }
  /**
   * The key that shows and hides every panel and chip on the page that listens for it, outside
   * text fields and without modifiers; remembered per store. The store's `toggleKey` by default
   * (a backtick), `false` on a full page (`mountPage`). `false`: this panel always shows.
   */
  readonly toggleKey?: string | false
  /**
   * `false` hides what says a value differs from its default: modified dots and readout marks,
   * group reset icons and the header's Reset. For panels whose values belong to someone else
   * (a prototype's settings), where "default" means nothing. The store's `marks` by default.
   */
  readonly marks?: boolean
  /** @deprecated Token values to style the panel with (see `TokenPreset`); use `theme`. */
  readonly preset?: TokenPreset
  /**
   * `false` drops the header (title and buttons) for a host that draws its own. An object keeps
   * it and chooses what shows: `{ title: false, buttons: ["random", "undo", "redo"] }`. A button
   * left out keeps its key; a command that's off (`keys`) loses its button either way. Without a
   * list, every button but `help` shows (see `HeaderOptions`).
   */
  readonly header?: boolean | HeaderOptions
  /**
   * How groups draw. `"cards"` (the default): a card per group. `"flat"`: one surface; a group's
   * title is a small heading over a hairline, its rows on hairlines. `"indent"`: one surface; a
   * titled group is a fold, its rows indented under its title.
   */
  readonly surface?: "cards" | "flat" | "indent"
  /**
   * `true` shows a scope line beside the title (`Shape › Cohesion`, where keys go, and a faint
   * `esc ↑ Shape` for where Esc goes). Off by default; the focus lens and the armed frame show
   * either way.
   */
  readonly crumbs?: boolean
  /**
   * `false`: no per-tab session, so a rebuilt panel doesn't take focus back to the row it last
   * had or reopen editors and folded groups. On while the store has storage.
   */
  readonly session?: boolean
  /** Groups folded (`true`) or open (`false`) at first, over their fields' `folded`. */
  readonly groupFolded?: Readonly<Record<string, boolean>>
  /** Sub-headings (fields' `subsection`) that start folded (`true`), by name; `true` folds them all. */
  readonly subsectionFolded?: boolean | Readonly<Record<string, boolean>>
  /**
   * Where a panel remembers its folded groups and sub-headings across reloads (folds only, under
   * `knobs:<id>:folds:v1`), whatever `session` says. Without it they're kept in the store's own
   * storage (off with `session: false` or `persist: "none"`); `null` keeps them to the tab's
   * session. What the user last chose wins over `groupFolded`, fields' `folded` and
   * `subsectionFolded`. Pages have their own `foldStorage`.
   */
  readonly foldStorage?: StoragePort | null
  /**
   * The tab strip's order and labels: tab ids, or `{ id, label }`. Tabs the fields name that
   * aren't listed follow in the order they first appear.
   */
  readonly tabs?: readonly (string | { readonly id: string; readonly label?: string })[]
  /** The tab shown first; otherwise the one last shown for these controls, else the first. */
  readonly tab?: string
  /** Called when the shown tab changes (by a click, a key or `panel.tab()`). */
  readonly onTab?: (tab: string) => void
  /**
   * A search field under the header that filters rows by label, key or group as you type, with
   * filter chips (`"modified"`, with its count, by default). `/` focuses it.
   */
  readonly search?: boolean | SearchOptions
  /**
   * A group's Random (its die, `g`, ⌥ for Mutate) asks the host first: returning `true` means the
   * host rolled the group itself (its own seeded "Randomize <group>"), and the panel only tumbles
   * the die.
   */
  readonly groupRandom?: (group: string, mode: "random" | "mutate") => boolean | void
  /**
   * A node for a row's accessory slot, just after its label (a pin, a marker), or null. Called
   * with the row's key when the row is built; `panel.updateAccessories()` asks again. The node
   * stays the host's: style it, listen on it. With the WebGPU renderer it stays DOM (see README).
   */
  readonly rowAccessory?: (key: string) => Node | null
  /**
   * Light haptic ticks on phones (a stepped slider crossing a stop, the default's magnet, a
   * choice changing mid-pan, a switch flipping); on by default, `false` turns them off.
   * Reduced motion turns them off too.
   */
  readonly haptics?: boolean
  /**
   * Magnetic detents on slider drags and pans (the default, the active preset's value, the middle
   * and zero); on by default, `false` turns them off for the whole panel.
   */
  readonly detents?: boolean
  /**
   * Sound effects: quiet, short ticks and clicks synthesized live for the panel's moments (a
   * slider's detents, a switch, Random, Copy…). Off by default; `true` turns them on, or
   * `{ volume, theme }`. The page's switch (`sound.enable(false)` from `knobs/panel`) mutes every
   * panel, and the `?` popover offers it as Sounds, kept in the store's storage.
   */
  readonly sound?: boolean | SoundOptions
  /** Called once the panel is mounted, with a handle to focus it (a host's "Tune" key). */
  readonly onReady?: (panel: PanelHandle) => void
  /**
   * Called when the card or row under the pointer or focus changes: `{ group }` for a card's
   * header or body, `{ group, key }` for one of its rows, `null` for nothing (and once more when
   * the panel goes). Whichever of pointer and focus moved last wins; at most once a frame, never
   * the same value twice. For outlining the part of the app a card changes.
   */
  readonly onActive?: (at: PanelActive | null) => void
  /**
   * What a folded group card's header says on its right. In a panel, by default, a one-row card's
   * value ("CSS orb"); otherwise its matching group preset, else its first changed value, else
   * its first choice, then "· N changed". On a page, "<matching preset, or Custom> · N changed".
   * Each part shows only where it applies; `null` shows nothing.
   */
  readonly groupSummary?: (group: string, info: FoldSummaryInfo) => string | Node | null
  /** What Copy (and ⇧C) puts on the clipboard; `controls.code()` by default. */
  readonly copy?: () => string
  /**
   * Format for every Copy action (header, rows and groups). Swift and Rust require remote
   * controls. A callback receives selected keys (undefined for all), then the group id when
   * copying a group. Takes precedence over `copy`; TypeScript is the default.
   */
  readonly copyAs?: "ts" | "swift" | "rust" | ((keys?: readonly string[], group?: string) => string)
  /**
   * A theme from `defineTheme` (`themes.knobs`, `themes.void`); the store's by default. The old
   * `"dark" | "light" | "auto"` still sets the appearance.
   */
  readonly theme?: Theme | ThemeMode
  /** dark | light | system | inherit (the default: follow the page, else the OS). */
  readonly appearance?: Appearance
  readonly density?: DensityMode
  readonly renderer?: RendererMode
  readonly variants?: boolean
  /**
   * The presets as chips in a tray (`"chips"`) or as rows like a menu's (`"list"`). `"auto"` (the
   * default) shows chips while they fit on two lines and the list once they'd take more.
   */
  readonly presetDisplay?: "auto" | "list" | "chips"
  /** Shown in the panel's quiet style while it has no rows (`"This story has no controls"`). */
  readonly empty?: string
  readonly history?: boolean
  readonly footer?: boolean
  readonly actions?: readonly ControlAction<any>[]
  /**
   * Buttons for each group's own action row: its header in a panel (icons alone, their labels as
   * tooltips), the row above its presets when embedded (icon and label). Called once per group
   * as its header is built; return `[]` for none.
   */
  readonly groupActions?: (group: string) => readonly GroupAction[]
  /**
   * `true` renders the panel into its host as part of the host's page: no frame, header, title,
   * footer or toggle key, and compact rows unless `density` says otherwise. Each group leads with
   * its action row (`groupActions`, its Reset and die) and its own presets (`scopedPresets`).
   * Inline only (`mountPanel`, `KnobsPanel`); keys still work while focus is inside.
   */
  readonly embed?: boolean
  /**
   * Show only these groups' rows, in this order (`["Sidebars · Peek"]`), e.g. one feature's
   * page of a host's settings. Rows outside every group never show while it's set.
   */
  readonly groups?: readonly string[]
  readonly onClose?: () => void
}
/** A button in a group's action row (`MountPanelOptions.groupActions`). */
export interface GroupAction {
  readonly label: string
  /** A built-in icon (`retrigger`, `target`, `reset`, `play`, …) or SVG path data on a 256 grid. */
  readonly icon?: string
  /** Its tooltip; the label by default. */
  readonly title?: string
  run(): void | string | Promise<void | string>
}
/** A search field's filter chip: it narrows the rows to those `test` accepts. */
export interface SearchChip {
  readonly id: string
  readonly label: string
  /** Shows how many rows it would keep beside its label. */
  readonly count?: boolean
  test(key: string, controls: Controls<any>): boolean
}
export interface SearchOptions {
  readonly placeholder?: string
  /** `"modified"` (rows off their defaults) or chips of your own; `["modified"]` by default. */
  readonly chips?: readonly ("modified" | SearchChip)[]
}
/**
 * An undo stack the host owns (an editor's ⌘Z that covers more than these values). The panel's
 * undo and redo buttons and keys call it; compare (hold `\`) still previews knobs' own last entry.
 */
export interface HostHistory {
  undo(): void
  redo(): void
  canUndo(): boolean
  canRedo(): boolean
  /** Called when `canUndo` or `canRedo` may have changed; returns an unsubscribe. */
  subscribe?(cb: () => void): () => void
}
/**
 * What `storage` keeps: `"all"` (values, locks and saved variants; the default), `"variants"`
 * (only saved variants, for values the host owns) or `"none"`.
 */
export type PersistMode = "all" | "variants" | "none"
export interface SyncOptions {
  /** Keys missing from `values` return to their defaults. */
  readonly replace?: boolean
  /**
   * Keys whose values differ across what the host is showing (a multi-selection): they show an
   * indeterminate "—" until edited. Replaces the store's mixed keys (see `Controls.setMixed`).
   */
  readonly mixed?: readonly string[]
  /**
   * A different item arrived: panels place the values without springing or rolling, and undo
   * history starts over (it belonged to the previous item).
   */
  readonly land?: boolean
}
/** A mounted panel: what `mount` hands `onReady`. */
export interface PanelHandle {
  readonly element: HTMLElement
  focus(): void
  dispose(): void
}
/**
 * The panel module a shipped store mounts with: `() => import("knobs/panel")`. Structural, so the
 * core never imports the panel itself.
 */
export interface PanelModule {
  mountPanel(
    controls: Controls<any>,
    container: HTMLElement,
    options?: MountPanelOptions,
  ): PanelHandle
  attach(controls: Controls<any>, element: HTMLElement, chip?: ChipOptions): () => void
  /** A brief status at the bottom of the page ("knobs unlocked"). */
  status?(text: string): void
}
export interface ControlsOptions<S extends Schema> extends LabelOptions {
  enabled?: boolean | (() => boolean)
  /**
   * Ships this store as product UI: it stays live in production builds (where stores are
   * otherwise locked to their defaults) and mounts panels from the module this loads, e.g.
   * `ship: () => import("knobs/panel")`. `enabled` defaults to true. Stores without it stay
   * dev-only and ship constants.
   */
  ship?: () => Promise<PanelModule>
  /** The chip `attach` shows: its label, when it shows and the knobs-mode key (see `ChipOptions`). */
  chip?: ChipOptions
  /**
   * The key that shows and hides this store's panels and chips, with every other panel on the
   * page that listens for it (see `MountPanelOptions.toggleKey`). A backtick by default; `false`
   * for a shipped store (`ship`), whose panels are product UI. `false`: always shown.
   */
  toggleKey?: string | false
  /**
   * The longest (ms) a key changed here outranks incoming values for it (see `sync`), so an echo
   * of an older value still in flight can't pull it back. The hold ends early once the remote
   * reports the value that was sent (for numbers, within half a step). 0 by default; remote
   * controls use 600. Raise it for peers that acknowledge slowly.
   */
  echo?: number
  storage?: StoragePort | null
  /** What `storage` keeps: everything, only saved variants, or nothing (see `PersistMode`). */
  persist?: PersistMode
  /**
   * The source Random and Mutate draw from, `[0, 1)` like `Math.random` (the default). Pass a
   * seeded generator to make a roll reproducible.
   */
  random?: () => number
  /**
   * Whether Random and Mutate may change a key, beside locks and each field's `random: false`
   * (e.g. never seeds or structural pickers).
   */
  tunable?: (key: keyof S & string, values: Values<S>) => boolean
  /** An undo stack the host owns; undo and redo call it (see `HostHistory`). */
  history?: HostHistory
  presets?: Readonly<Record<string, Partial<Values<S>>>>
  /**
   * Presets that belong to one tab or group, keyed by its id: `{ Sidebars: { snappy: {…} } }`.
   * Each shows its own strip on that tab (a tab without any shows none), moves only that tab's
   * or group's keys, and has its own active preset, modified mark and saved variants. A variants
   * choice on a tab adds its options to that tab's. `presets` then covers only the keys no scope
   * holds; leave it out and only the scoped strips show.
   */
  scopedPresets?: Readonly<Record<string, Readonly<Record<string, Partial<Values<S>>>>>>
  /**
   * Groups pinned to the top of a panel, under the header and above the tab strip, on every tab
   * (as fields' `pinned: true` pins theirs). Presets and saved variants leave them alone: applying
   * one keeps their values, saving one keeps them out, and they're modified against their defaults.
   * A scope keyed by the group's own name (`scopedPresets`) still moves it.
   */
  pinned?: readonly string[]
  /**
   * Groups presets leave alone, where they are: `{ Motion: false }`. As with pinned groups,
   * applying a preset or variant keeps their values, saving one leaves them out, and a preset's chip
   * doesn't drift when they change; but their rows stay in place. A scope keyed by the group's own
   * name (`scopedPresets: { Motion: … }`) still moves it: only other scopes' presets leave it
   * alone. A field says it alone with `inPresets: false`, and then no scope moves it.
   */
  inPresets?: Readonly<Record<string, boolean>>
  /**
   * Numbered presets per group, shown as 1, 2, 3… on the group's card in a page. A group's
   * presets cover every key any of them names; keys a preset leaves out are at their defaults,
   * so `{ name: "Today", values: {} }` is the shipped look.
   */
  groupPresets?: Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>
  actions?: readonly ControlAction<Values<S>>[]
  /** Its panels' theme (see `MountPanelOptions.theme`). */
  theme?: Theme | ThemeMode
  /** Its panels' appearance (see `MountPanelOptions.appearance`). */
  appearance?: Appearance
  density?: DensityMode
  renderer?: RendererMode
  /** Default key bindings for this store's panels (see `MountPanelOptions.keys`). */
  keys?: PanelKeys
  /** `false`: its panels show no modified marks or resets (see `MountPanelOptions.marks`). */
  marks?: boolean
  /** How its groups start, folded or open, under the mount's `groupFolded` (see there). */
  groupFolded?: Readonly<Record<string, boolean>>
  /** How a page's sections start, under the mount's `sectionFolded` (see `SectionFolded`). */
  sectionFolded?: SectionFolded
  /**
   * Keeps a roll valid: after Random or Mutate, it gets the values they'd land on and the keys
   * they rolled, and returns fixes to apply in the same step; fixes to locked, disabled or
   * read-only keys are dropped (`fitTracks(tracks)` keeps a timeline's clips in order and inside
   * it).
   */
  constrain?: (
    values: Values<S>,
    rolled: readonly string[],
  ) => Readonly<Record<string, unknown>> | void
  onChange?: (patch: Partial<Values<S>>, values: Values<S>, meta: ChangeMeta) => void
  /** A key went into the hand or out of it (see `GestureEvent`). */
  onGesture?: (event: GestureEvent) => void
  onReset?: (target: { key?: keyof S & string; group?: string }) => void
  /** An action row was pressed (after its own `run`), or a toolbar button (with its item's id). */
  onAction?: (key: string) => void
  /** A group's numbered preset was applied (after its values are set). */
  onPreset?: (target: { group: string; index: number; name: string }) => void
}
export interface Controls<S extends Schema = Schema> {
  readonly id: string
  readonly schema: S
  readonly locked: Values<S>
  readonly enabled: boolean
  readonly storage: StoragePort | null
  /** What `storage` keeps (see `PersistMode`). */
  readonly persist: PersistMode
  readonly presets: Readonly<Record<string, Values<S>>>
  readonly variants: Variants<Values<S>>
  /** The tabs and groups with presets of their own, by id (see `ControlsOptions.scopedPresets`). */
  readonly scopes: Readonly<Record<string, PresetScope<Values<S>>>>
  /**
   * The scope `key`'s presets come from: a tab or group's id, `""` for `presets`, or undefined
   * when presets leave it alone (pinned, `inPresets: false`, without a scope of its group's own).
   */
  scopeOf(key: string): string | undefined
  readonly actions: readonly ControlAction<Values<S>>[]
  /** Its panels' theme, as given (see `ControlsOptions.theme`). */
  readonly theme: Theme | ThemeMode | undefined
  readonly appearance: Appearance | undefined
  readonly density: DensityMode
  readonly renderer: RendererMode
  readonly keys: PanelKeys | undefined
  readonly marks: boolean
  /** The chip's options, with `reveal` and `shortcut` resolved. */
  readonly chip: ChipOptions & { readonly reveal: RevealMode; readonly shortcut: string }
  /** The key that shows and hides its panels and chips, or `false` (see `ControlsOptions.toggleKey`). */
  readonly toggleKey: string | false
  /** How page cards show group presets (`groupPresetDisplay`, `auto` by default). */
  readonly groupPresetDisplay: GroupPresetDisplay
  /** A group's display label (`groupLabels`, else its fields' `groupLabel`), if it has one. */
  groupLabel(group: string): string | undefined
  /** A section's display label (`sectionLabels`, else its fields' `sectionLabel`), if it has one. */
  sectionLabel(section: string): string | undefined
  /** A group's description (`groupDescriptions`, else its fields' `groupDescription`), if any. */
  groupDescription(group: string): string | undefined
  /** A section's description (`sectionDescriptions`, else its fields' `sectionDescription`), if any. */
  sectionDescription(section: string): string | undefined
  /** How groups start (`groupFolded`), as given; panels read it under their own `groupFolded`. */
  readonly groupFolded: Readonly<Record<string, boolean>> | undefined
  /** How a page's sections start (`sectionFolded`), as given. */
  readonly sectionFolded: SectionFolded | undefined
  /** A preset's display label (`presetLabels`, `defaultLabel`), else its id; `scope` as in `preset`. */
  presetLabel(id: string, scope?: string): string
  /** Whether `key` is pinned (its group is, see `ControlsOptions.pinned`), outside the presets. */
  isPinned(key: string): boolean
  /**
   * Whether presets move `key`: false when it's pinned or says `inPresets: false` (or its group
   * does). Its group's own scope may still move it (see `scopeOf`).
   */
  inPresets(key: string): boolean
  readonly error: string | null
  get(): Values<S>
  getServerSnapshot(): Values<S>
  /** Apply a change. `coalesce` folds it into the previous history entry (used while dragging). */
  set(patch: Partial<Values<S>>, options?: Partial<Omit<ChangeMeta, "base">>): void
  /**
   * Apply external state (props, a server, a peer) without recording undo history or emitting a
   * local change. A key that is held (in hand, or changed here within `echo` ms) keeps its value;
   * the newest incoming value for it lands when the hold ends.
   */
  sync(values: Partial<Values<S>>, options?: SyncOptions): void
  /**
   * Marks a key as in hand (a drag, an inline edit) or lets it go. While held, `sync` doesn't
   * touch it; letting go applies the newest value that arrived meanwhile. Panels call this.
   */
  hold(key: string, held?: boolean): void
  /** Whether incoming values for `key` are held back right now (see `sync`). */
  isHeld(key: string): boolean
  /**
   * Presses an action row: its `run`, then `onAction(key)`. For a toolbar, `item` names the
   * button (its id, else its label) and `onAction` gets the item's id.
   */
  action(key: keyof S & string, item?: string): void
  /**
   * Shows a live value in a readout row (`watch`, `sparkline`, `graph`, `meter`, `table`, `log`):
   * a number or text, a sample for a history, `{ [series]: number }` for a graph, rows for a
   * table, an entry for a log. `null` clears it. Rows redraw at most once a frame and sleep
   * when nothing arrives; nothing is recorded in the values, history or storage.
   */
  watch<K extends ReadoutKeys<S>>(key: K, value: ReadoutInput<S[K]>): void
  /** The latest value pushed to a readout (`undefined` before any). */
  watched(key: ReadoutKeys<S>): unknown
  /** True while the change being notified landed (`sync(…, { land: true })`): place, don't animate. */
  readonly landing: boolean
  undo(): void
  redo(): void
  readonly canUndo: boolean
  readonly canRedo: boolean
  subscribe(cb: () => void): () => void
  /**
   * Back to the active preset (see `activePreset`) while anything differs from it, else to the
   * defaults: every field, or only `keys`. Reaching the defaults with every field also forgets
   * the active preset. Locks don't apply; disabled and read-only fields keep their values.
   */
  reset(keys?: readonly (keyof S & string)[]): void
  /** One key, as `reset` does: to the active preset's value, else (already there) its default. */
  resetKey(key: keyof S & string): void
  /**
   * A group, as `reset` does: to its active group preset (or the panel's active preset) while it
   * differs from it, else to its defaults, which forgets the group's preset.
   */
  resetGroup(group: string): void
  /** Whether the key (or anything) differs from the active preset; the defaults without one. */
  isModified(key?: keyof S & string): boolean
  /** Whether `reset` (of every field, or `keys`) would change anything. */
  canReset(keys?: readonly (keyof S & string)[]): boolean
  /** What differs from the defaults (the values `code()` and Swift export care about). */
  modified(): Partial<Values<S>>
  /**
   * Random values for every field that can roll (see `canRoll`), or those among `keys`, drawn
   * from `random`. With an active preset, they land near its values (see `AROUND`) instead of
   * anywhere in range. One undo step.
   */
  randomize(keys?: readonly (keyof S & string)[]): void
  /** Small changes around the current values instead of a re-roll; skips what can't roll. */
  mutate(keys?: readonly (keyof S & string)[]): void
  /** Keeps fields out of Random and Mutate (or lets them back in). Saved with the values. */
  lock(keys: (keyof S & string) | readonly (keyof S & string)[], locked?: boolean): void
  /** Lets locked fields back into Random and Mutate (shorthand for `lock(keys, false)`). */
  unlock(keys: (keyof S & string) | readonly (keyof S & string)[]): void
  isLocked(key: keyof S & string): boolean
  /**
   * The combination that presses an action row now, or a toolbar's button (`item`, its id or
   * label): the user's rebinding, else the declared `shortcut`; `""` when cleared, undefined
   * when there's none.
   */
  shortcut(key: keyof S & string, item?: string): string | undefined
  /**
   * Rebinds an action row's shortcut (or a toolbar button's): a combination, `""` for none, or
   * undefined to restore the declared one. Not undoable; saved with the values, as locks are.
   */
  rebind(key: keyof S & string, combo: string | undefined, item?: string): void
  /**
   * Whether Random and Mutate may change `key`: it holds a value and isn't locked, `random:
   * false`, refused by `tunable`, disabled or read-only.
   */
  canRoll(key: keyof S & string): boolean
  /** Whether the field is disabled now (`disabled`, static or from the values). */
  isDisabled(key: keyof S & string): boolean
  /** Whether the field is read-only now (`readOnly`, static or from the values). */
  isReadOnly(key: keyof S & string): boolean
  /**
   * Asks panels to read again what they derive without new values: function `disabled` and
   * `readOnly` flags (which may read state elsewhere, another store's say) and row accessories.
   */
  refresh(): void
  /**
   * Marks keys as mixed (a multi-selection whose items differ): panels show "—" until the key is
   * edited, and the first edit reaches `onChange` even when it picks the value shown.
   */
  setMixed(keys: (keyof S & string) | readonly (keyof S & string)[], mixed?: boolean): void
  isMixed(key: keyof S & string): boolean
  /**
   * While held, `get()` shows the values from before the last change (the previous undo entry);
   * releasing restores the current ones. Nothing is recorded or stored; `onChange` reports
   * `source: "compare"` both ways.
   */
  compare(hold?: boolean): void
  /** Ends an active before/after preview (shorthand for `compare(false)`). */
  endCompare(): void
  readonly comparing: boolean
  /**
   * Applies a preset and makes it the active one (`"default"` clears it); one undo step, or
   * folded into the last with `coalesce` (a pan across the strip). With `scope`, one of that tab
   * or group's presets, which moves only its keys.
   */
  preset(id: string, options?: { coalesce?: boolean; scope?: string }): void
  /** The preset the current values match (in `scope`, over its keys), else `"custom"`. */
  matchingPreset(scope?: string): string
  /**
   * The preset (or saved variant) last applied, which Reset returns to and Random explores
   * around, or null. Kept with the values; forgotten by a reset to the defaults. With `scope`,
   * that tab or group's.
   */
  activePreset(scope?: string): PresetRef | null
  /** The group preset last applied to `group` (0-based), or -1. */
  activeGroupPreset(group: string): number
  /** The values Reset returns to first: the active presets over the defaults. */
  baseValues(): Values<S>
  /** Each group's numbered presets, complete over the keys they cover. */
  readonly groupPresets: Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>
  /**
   * Applies a group's preset (0-based) and makes it the group's active one, one undo step;
   * `coalesce` folds it into the previous one (a pan across a card's presets).
   */
  groupPreset(group: string, index: number, options?: { coalesce?: boolean }): void
  /** The group preset the current values match, or -1. */
  matchingGroupPreset(group: string): number
  code(format?: CodeFormat, values?: Values<S>): string
  /** Shows the floating chip on `element`; `chip` overrides the store's chip options. */
  attach(element: HTMLElement, chip?: ChipOptions): () => void
  mount(container: HTMLElement, options?: MountPanelOptions): () => void
}
