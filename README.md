# knobs

Embeddable, keyboard-first tuning controls, workspace primitives, and review surfaces for plain DOM, React, and Solid.

Give a component a schema of knobs, springs, OKLCH colors, curves, or live readouts. Attach a hover chip that unfolds into a floating glass panel, mount an inline inspector column, or render a multi-column tuning dashboard. Explore variations with presets, Random, and Mutate; copy modified values back into TypeScript, Swift, or Rust; and ship zero panel code in production by default.

## Contents

- [Install](#install)
- [Quick Start](#quick-start)
- [Fields and Readouts](#fields-and-readouts)
- [Presets, Variants, and Keyboard](#presets-variants-and-keyboard)
- [Remote Controls and App Embedding](#remote-controls-and-app-embedding)
- [Workspaces and Review](#workspaces-and-review)
- [Themes, Tokens, and Production](#themes-tokens-and-production)
- [Store API](#store-api)
- [Develop](#develop)

## Install

```sh
bun add knobs@npm:@kitlangton/knobs
```

Published as `@kitlangton/knobs` (aliasing to `knobs` keeps every subpath short). To build from source instead:

```sh
git clone https://github.com/anomalyco/knobs
cd knobs && bun install && bun run build
```

| Subpath | Purpose |
| --- | --- |
| `knobs` | Schema constructors, `defineControls`, `createRemoteControls`, sampling/CSS helpers, `unlock` |
| `knobs/panel` | `mountPanel`, `mountPage`, `createPanel`, page-wide `hints`, `sound`, WebGPU overlay |
| `knobs/react` · `knobs/solid` | `useControls`, `useValue` / `useValues`, `useModified`, `<Knobs>`, `<KnobsPanel>`, `<VariantSwitcher>` |
| `knobs/themes` | `themes` (`knobs`, `void`, `review`), `defineTheme`, `labPreset`, `problemsPreset` |
| `knobs/ui` (`/react`, `/solid`) | `split`, virtualized `tree`, overlays, `timeline`, `tracks`, `bento`, `canvas`, `activity`, `readout` |
| `knobs/review` (`/react`, `/solid`) | `walkthrough`, `compare`, `player`, `codeDiff`, `diffReview`, `history`, `facts`, `decision` |

React, Solid, and `@pierre/diffs` (used lazily by `codeDiff` / `diffReview`) are optional peer dependencies.

## Quick Start

### Plain DOM

```ts
import { choice, defineControls, knob, toggle } from "knobs"

export const splat = defineControls(
  "splat",
  {
    seed: knob(22, { min: 1, max: 99, step: 1, shortcut: "s" }),
    count: knob(98, { min: 0, max: 300, step: 1, shortcut: "c" }),
    size: knob(7, { min: 1, max: 30, step: 0.5, unit: "px" }),
    flavor: choice("inked", ["inked", "clean"]),
    grain: toggle(true),
  },
  {
    presets: { subtle: { count: 40, size: 4 } },
  },
)

// Floating hover chip + anchored panel:
const detach = splat.attach(document.querySelector<HTMLElement>("#splat")!)

// Or inline inside a container:
const unmount = splat.mount(document.querySelector<HTMLElement>("#sidebar")!, {
  appearance: "system",
  density: "compact",
})

const unsubscribe = splat.subscribe(() => render(splat.get()))
render(splat.get())
```

### React (`knobs/react`)

```tsx
import { Knobs, KnobsPanel, useControls, VariantSwitcher } from "knobs/react"

export function Splatter() {
  const values = useControls(splat) // Values<typeof splat.schema>
  return (
    <Knobs controls={splat}>
      <section>
        <Canvas {...values} />
        <VariantSwitcher controls={splat} field="flavor" />
      </section>
    </Knobs>
  )
}

export function Inspector() {
  return <KnobsPanel controls={splat} appearance="dark" density="compact" />
}
```

`<Knobs>` attaches to its single native child element without adding wrapper DOM (or use `const ref = useKnobs(splat)`). `useValue(splat, "count")` subscribes to a single key.

### Solid (`knobs/solid`)

```tsx
import { Knobs, useControls } from "knobs/solid"

export function Splatter() {
  const values = useControls(splat) // Accessor<Values<typeof splat.schema>>
  return (
    <Knobs controls={splat}>
      <section>{values().count} particles</section>
    </Knobs>
  )
}
```

`useKnobs(splat)` works as `ref={useKnobs(splat)}`, and `knobs` works as `use:knobs={splat}`.

## Fields and Readouts

```ts
import {
  bezierCss, color, curve, defineControls, easing, gradient,
  graph, meter, point, sampleCurve, sampleGradient, spring, springCss, watch,
} from "knobs"

const fx = defineControls("fx", {
  travel: spring({ duration: 0.55, bounce: 0.3 }),
  ease: easing("ease-out"),
  origin: point({ x: 0.5, y: 0 }, { min: -1, max: 1, step: 0.01 }),
  tint: color("#ef774b"), // stored as sRGB-safe "oklch(L C H)"
  ramp: gradient([{ at: 0, color: "#fff2c4" }, { at: 1, color: "#2a2a2c" }]),
  falloff: curve("inverse²"),
  fps: watch({ label: "FPS", decimals: 0 }),
  frame: graph({ label: "Frame", series: [{ id: "cpu", area: true }, { id: "gpu" }], unit: "ms" }),
  vram: meter({ label: "VRAM", max: 512, unit: "MB", warn: 384, critical: 470 }),
})

const v = fx.get()
const { duration, easing: linearFn } = springCss(v.travel)
el.style.transition = `transform ${duration}ms ${linearFn}, opacity 240ms ${bezierCss(v.ease)}`
el.style.background = sampleGradient(v.ramp, 0.5)
const gain = sampleCurve(v.falloff, 0.25, fx.schema.falloff)
fx.watch("fps", 60)
```

| Constructor | Value / Behavior |
| --- | --- |
| `knob(value, { min, max, step?, unit?, decimals?, detents? })` | Slider with rolling digits, distance-based precision drag, trackpad pan, inline edit, and detents |
| `choice(value, ["a", "b"], { labels?, display?, variants? })` | Literal-typed segmented or menu picker (`variants: true` moves options into the preset strip) |
| `toggle(value, { random? })` | Boolean switch (excluded from Random/Mutate unless `random: true`) |
| `spring({ duration?, bounce? }?, meta?)` · `flatSpring(...)` | SwiftUI-style spring (`0.05–2s`, bounce `-0.5–1`) with live step-response curve; `springCss` / `springMotion` |
| `color(input, meta?)` | Hex / `oklch()` / `{ l, c, h }` normalized to sRGB-safe `oklch()`; `colorHex`, `parseColor` |
| `point({ x, y }, { min?, max?, step? }?)` | 2D XY pad (`0..1` default bounds; scalar or per-axis bounds) |
| `easing(bezierOrName, meta?)` | Cubic bezier `[x1, y1, x2, y2]` + named presets (`EASINGS`); `bezierCss`, `bezierPoint` |
| `gradient(stops, { space?, presets? })` | 2–32 stop ramp in `oklab` or `srgb`; `sampleGradient`, `gradientCss` |
| `curve(pointsOrShape, { range?, interp?, shapes?, presets? })` | 1D curve (`smooth` monotone cubic, `linear`, `step`); `sampleCurve`, `CURVE_SHAPES` |
| `vec2` / `vec3` · `range` · `angle` · `seed` · `keybind` · `text` | Linked/unlinked vector cells, dual-thumb range, wrapping dial, die-rolled integer, key recorder, 1-line/multiline text |
| `action(label, { run?, shortcut?, global?, rebind? })` · `toolbar(items)` | Button rows and multi-action icon/shortcut bars with optional user keycap rebinding |
| `watch` · `sparkline` · `graph` · `meter` · `table` · `log` | Zero-state live readouts driven via `controls.watch(key, value)` (sleep when off-screen or idle) |

Every field also accepts `label`, `group`, `groupLabel`, `groupDescription`, `section`, `sectionLabel`, `sectionDescription`, `subsection`, `tab`, `shortcut`, `folded`, `pinned`, `inPresets`, `random`, `disabled`, and `readOnly`.

## Presets, Variants, and Keyboard

Shipped `presets` and user-saved `variants` share the top strip. Applying a preset makes it the **active base**:
- **Reset climbs a ladder:** first back to the active preset, then to schema defaults.
- **Modified tracks the base:** dots and filters compare against the active preset.
- **Random explores nearby:** `r` samples within ~35% around the active preset (`AROUND`); `⌥R` mutates ~8–12% around current values.
- **Design variants:** `choice("Stand up", ["Stand up", "Roll", "Trace"], { variants: true })` turns options into preset-strip chips with no separate row.

| Key | Action |
| --- | --- |
| `↑` / `↓` (`j` / `k`), `←` / `→` | Navigate controls; adjust value, choice, or switch (`⇧` ×10, `⌥` fine) |
| `Enter` / `Space` / `0–9` | Open compound editor or inline-edit numeric readout |
| `Esc` | Climb focus scope: editor → row → card → panel → close floating panel |
| `[` / `]` · `1–9` · `⌥1–9` | Cycle presets/variants; pick Nth option or preset chip; switch tabs |
| `r` · `⌥R` · `⇧R` · `g` / `⌥G` | Randomize, Mutate, or Reset (scoped to selection, row, card, or panel; `g` targets current group) |
| `L` · `⌫` · Hold `\` | Lock/unlock from Random; reset row/selection; hold to compare previous values |
| `u` / `⌘Z` · `⇧U` / `⇧⌘Z` | Undo / redo (drags and trackpad pans coalesce into one entry) |
| `⇧C` · `⇧S` · `/` · `?` | Copy code; save current values as variant; search fields; shortcuts help |
| `s` · `` ` `` | Page-wide hint badges across panels & `knobs/ui` pieces; toggle all panels/chips on the page |

Register custom host targets in `s` hint mode via `hints.register(root, () => elements)` (from `knobs/panel` or `knobs/ui`) or `data-hint` attributes in HTML.

## Remote Controls and App Embedding

Drive values over WebSockets or embed panels directly as product inspector UI with `createRemoteControls`:

```ts
import { createRemoteControls, type ControlDescriptor } from "knobs"
import { mountPage, mountPanel } from "knobs/panel"

const remote = createRemoteControls("iphone", descriptors as ControlDescriptor[], {
  ship: () => import("knobs/panel"), // keep live in production builds
  values: initialValues,
  onSet: (key, value) => ws.send(JSON.stringify({ type: "set", key, value })),
  onSetBatch: (changes) => ws.send(JSON.stringify({ type: "setMany", changes })),
  onReset: ({ key, group }) => ws.send(JSON.stringify({ type: "reset", key, group })),
})

// Incoming state skips keys currently dragged or edited within the 600ms echo window:
ws.onmessage = (e) => remote.sync(JSON.parse(e.data).values, { replace: true })

// Swap schemas in place without remounting the panel:
remote.update(nextDescriptors, nextValues, { land: switchedDocument })

// Mount an inline column or a full multi-column section dashboard:
mountPanel(remote, sidebarEl, { header: false, copyAs: "swift" })
mountPage(remote, pageEl, { title: "Tune", sections: ["Layout", "Motion"], copyAs: "rust" })
```

`remote.swift(group?)` emits `Tunable<...>` / `TunableSpring` declarations; `remote.rust(group?)` (and standalone `formatSwift` / `formatRust`) emits `rune::tune!(...)` macros with `// was ...` comments.

## Workspaces and Review

`knobs/ui` provides framework-neutral workspace primitives (with React and Solid wrappers in `knobs/ui/react` and `knobs/ui/solid`) sharing the `--k-*` token system:
- **Layout & navigation:** `split` (persisted resizable panes that spring-collapse to rails), `tree` (virtualized 10k-row outliner with drag reorder, rename, filter, and typeahead), `bento` (zoomable ideas grid), `canvas` (pan/zoom infinite board), `optionPicker`, and `selectionPill`.
- **Overlays:** `popover`, `tooltip` / `tooltips`, `menu` / `contextMenu` (safe-triangle submenus), `commandPalette` + `commandsFrom(controls)`, `confirm`, and `toast`.
- **Time & telemetry:** `timeline`, `tracks` (keyframe/stagger lanes paired with `track()` / `sampleTracks()` in core), `activity`, and standalone `readout`.

`knobs/review` (`knobs/review/react`, `knobs/review/solid`) packages the agent review surfaces under `themes.review` (see [`docs/review-design.md`](docs/review-design.md)):
- **`walkthrough(container, { doc, review?, onFeedback? })`** — structured JSON walkthroughs of sections and steps with sticky rail, PR/issue chips, `qa`/`updates` feed, and typed/voice/ink feedback export (`w.markdown()`).
- **Standalone review blocks:** `compare` & `compareStrip` (frame-accurate WebGPU/WebCodecs before/after video & image wipe/side/diff), `player` (chaptered video), `codeDiff` & `diffReview` (lazy `@pierre/diffs` viewer + file tree), `history`, `facts`, `decision`, `tasteTest`, and `mediaSlot`.

## Themes, Tokens, and Production

Three themes ship in `knobs/themes`: `themes.knobs` (default frosted dark/light), `themes.void` (flat true-black OLED), and `themes.review` (APCA-calibrated hairlines and page type scale). Build custom themes with `defineTheme({ name, accent, gray, contrast, radius, density, material, tokens })` and re-theme live subtrees with `restyle(target, { theme, appearance, density })`.

- **Appearance:** `"inherit"` (default: follows ancestor `color-scheme`, `.dark`/`.light`, or `[data-theme]`), `"dark"`, `"light"`, or `"system"`.
- **Renderer:** `renderer: "auto" | "gpu" | "dom"` (or `?gpu` in the URL).
- **CSS tokens:** override `--k-bg`, `--k-accent`, `--k-radius`, `--k-density`, `--k-frame: flat`, or any token on `:root` or `.knobs-panel`. Full generated token table: [`docs/tokens.md`](docs/tokens.md).

**Zero-cost production by default.** `package.json` maps `knobs` to `dist/dev/index.js` under the `development` condition and `dist/index.js` in production. Production stores freeze `get()` to `locked` constants and tree-shake the panel completely.
- **Ship as product UI:** pass `ship: () => import("knobs/panel")` on `defineControls` or `createRemoteControls`.
- **Secret live-site unlock:** call `unlock({ panel: () => import("knobs/panel") })` so visitors download zero panel code until someone types `knobs`, opens `?knobs`, or triple-taps the top-right corner.

## Store API

- **Read & subscribe:** `get()`, `getServerSnapshot()`, `locked`, `enabled`, `subscribe(fn)`, `code("ts" | "json" | "jsx", values?)`
- **Mutate & sync:** `set(patch, { coalesce?, source?, key?, group? })`, `sync(values, { replace?, land?, mixed? })`, `hold(key, on?)`, `setMixed(keys, on?)`, `refresh()`
- **History & compare:** `undo()`, `redo()`, `canUndo`, `canRedo`, `compare(hold?)`, `endCompare()`, `comparing`
- **Reset, random & locks:** `reset(keys?)`, `resetKey(key)`, `resetGroup(group)`, `canReset(keys?)`, `isModified(key?)`, `modified()`, `randomize(keys?)`, `mutate(keys?)`, `lock(keys, on?)`, `unlock(keys)`, `isLocked(key)`
- **Presets & variants:** `preset(id, { coalesce?, scope? })`, `activePreset(scope?)`, `matchingPreset(scope?)`, `baseValues()`, `groupPreset(group, index)`, `variants.{list,save,load,rename,remove,export,import}`
- **Actions, readouts & DOM:** `action(key, item?)`, `shortcut(key, item?)`, `rebind(key, combo, item?)`, `watch(key, value)`, `watched(key)`, `attach(el, chip?)`, `mount(el, options?)`

## Develop

```sh
bun install
bun run typecheck       # TypeScript strict check across src, tests, examples, scripts, site
bun run test            # Vitest unit & contract suite
bun run build           # Build dist/ + .d.ts + production-leak & unlock bundle checks
bun run format          # Format with Biome
bun run example         # Interactive examples dev server (http://127.0.0.1:5178)
bun run site            # Documentation site dev server (site/)
bun run site:build      # Build static docs site into site/dist
bun run test:browser    # Build + Playwright browser suite (run `bunx playwright install chromium` once)
bun run test:site       # Playwright suite for site/
```

MIT © Kit Langton.
