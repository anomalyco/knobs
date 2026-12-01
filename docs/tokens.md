# Tokens

Every `--k-*` custom property resolved on `.knobs-root` (panels, chips, overlays, and `knobs/ui` / `knobs/review` pieces), with defaults from `themes.knobs` in dark and light appearances. Regenerate after editing `src/tokens/schema.ts` with `bun run scripts/tokens-table.ts`.

<!-- tokens:start -->

### Accent

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-accent` | input | `#ffffff` | `#1c1c1e` | The one accent: primary actions, handles, focus. Hover, soft and selection derive from it in CSS. |
| `--k-accent-hover` | semantic | `#e5e5e5` | `#2e2e30` | Hovered accent. Derived: `color-mix(in oklch,var(--k-accent) 90%,var(--k-bg))`. |
| `--k-accent-soft` | semantic | `#ffffff26` | `#1c1c1e26` | Accent tint behind accent content. Derived: `color-mix(in oklch,var(--k-accent) 15%,transparent)`. |
| `--k-accent-fg` | semantic | `#ffffff` | `#1c1c1e` | Accent as text on bg (≥ Lc 60). |
| `--k-on-accent` | semantic | `#111111` | `#ffffff` | Content placed on a solid accent. |

### Inputs

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-contrast` | input | `1` | `1` | Contrast multiplier for fills and alpha borders (1 = default; the theme's 0–100 dial maps 50 → 1). |

### Shape

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-radius` | input | `8px` | `8px` | Control corner radius. 0 squares everything, including capsules. Scales with density. |
| `--k-radius-panel` | semantic | `calc(var(--k-radius) + var(--k-unit))` | `calc(var(--k-radius) + var(--k-unit))` | Panel and card radius, concentric with controls. Derived: `calc(var(--k-radius) + var(--k-unit))`. |
| `--k-radius-frame` | semantic | `calc(var(--k-radius) + min(var(--k-radius) * 999, var(--_k-pad) + 1px))` | `calc(var(--k-radius) + min(var(--k-radius) * 999, var(--_k-pad) + 1px))` | A tuning panel's outer corners: its cards' radius plus its padding and border, so the cards, the preset strip and the focus lens inside run concentric. Squares when --k-radius is 0. Derived: `calc(var(--k-radius) + min(var(--k-radius) * 999, var(--_k-pad) + 1px))`. |
| `--k-round` | semantic | `calc(var(--k-radius) * 999)` | `calc(var(--k-radius) * 999)` | Capsule radius that squares when --k-radius is 0. Use instead of 999px. Derived: `calc(var(--k-radius) * 999)`. |

### Size

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-density` | input | `1` | `1` | Size multiplier: compact .875, default 1, comfortable 1.1875. |
| `--k-unit` | semantic | `4px` | `4px` | The spacing unit. |
| `--k-row` | semantic | `round(calc(32px * var(--k-density)),2px)` | `round(calc(32px * var(--k-density)),2px)` | Row height. Derived: `round(calc(32px * var(--k-density)),2px)`. |
| `--k-width` | semantic | `288px` | `288px` | Panel width. |

### Type

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-font` | input | `system-ui,-apple-system,"SF Pro Text",sans-serif` | `system-ui,-apple-system,"SF Pro Text",sans-serif` | UI font stack. |
| `--k-mono` | input | `"SF Mono",SFMono-Regular,ui-monospace,Menlo,monospace` | `"SF Mono",SFMono-Regular,ui-monospace,Menlo,monospace` | Monospace font stack. |
| `--k-type-heading` | semantic | `20px` | `20px` | A page's title, weight 500. |
| `--k-leading-heading` | semantic | `28px` | `28px` | Line height for type-heading. |
| `--k-type-title` | semantic | `16px` | `16px` | Section titles (under their kicker), weight 500. |
| `--k-leading-title` | semantic | `24px` | `24px` | Line height for type-title. |
| `--k-type-body` | semantic | `13px` | `13px` | Prose, questions, list rows, step titles; 400, or 500 for emphasis. |
| `--k-leading-body` | semantic | `20px` | `20px` | Line height for type-body. |
| `--k-type-label` | semantic | `12px` | `12px` | Mono inside body text: code and paths. |
| `--k-leading-label` | semantic | `16px` | `16px` | Line height for type-label. |
| `--k-type-small` | semantic | `11px` | `11px` | Meta, controls, keys, timestamps; mono inside labels. |
| `--k-leading-small` | semantic | `16px` | `16px` | Line height for type-small. |
| `--k-font-size` | semantic | `round(calc(12px * (1 + (var(--k-density) - 1) * .5)),1px)` | `round(calc(12px * (1 + (var(--k-density) - 1) * .5)),1px)` | Body size; a 5-step scale derives privately. Derived: `round(calc(12px * (1 + (var(--k-density) - 1) * .5)),1px)`. |
| `--k-value-font` | semantic | `var(--k-font)` | `var(--k-font)` | Font for readouts and values (labPreset: mono). Derived: `var(--k-font)`. |

### Surfaces

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-bg-page` | semantic | `#0a0a0b` | `#e6e6e8` | The page behind panels; workspace backdrops. |
| `--k-bg-inset` | semantic | `#151516` | `#ededef` | Wells sunk into a panel: tracks, inputs, segmented backgrounds. |
| `--k-bg` | semantic | `#1c1c1d` | `#f5f5f7` | The panel surface. |
| `--k-bg-raised` | semantic | `#232324` | `#ffffff` | Raised within a panel: the active segment, cards on a panel. |
| `--k-bg-overlay` | semantic | `#29292a` | `#ffffff` | Floating surfaces: menus, popovers, tooltips. |

### Fills

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-fill` | semantic | `#f4f5f90e` | `#1a1a1d0e` | Resting fill for controls. Derived: `color-mix(in oklch,var(--k-fg) calc(5.5% * var(--k-contrast)),transparent)`. |
| `--k-fill-hover` | semantic | `#f4f5f914` | `#1a1a1d14` | Hovered fill. Derived: `color-mix(in oklch,var(--k-fg) calc(8% * var(--k-contrast)),transparent)`. |
| `--k-fill-selected` | semantic | `#f4f5f91c` | `#1a1a1d1c` | Pressed or selected fill. Derived: `color-mix(in oklch,var(--k-fg) calc(11% * var(--k-contrast)),transparent)`. |

### Foreground

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-fg` | semantic | `#f4f5f9` | `#1a1a1d` | Primary text and icons (≥ Lc 90 on bg). |
| `--k-fg-2` | semantic | `#d0d0d5` | `#59595d` | Secondary text: labels (≥ Lc 75). |
| `--k-fg-3` | semantic | `#9e9ea3` | `#96969b` | Tertiary text: metadata, units, captions (≥ Lc 45). |
| `--k-fg-4` | semantic | `#7d7e81` | `#b4b5b9` | Placeholder and disabled text (≥ Lc 30). |

### Borders

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-border-subtle` | semantic | `#f4f5f90f` | `#1a1a1d0f` | Hairline edges and dividers (below Lc 15 by design). Derived: `color-mix(in oklch,var(--k-fg) calc(6% * var(--k-contrast)),transparent)`. |
| `--k-border` | semantic | `#f4f5f91a` | `#1a1a1d1a` | Default borders. Derived: `color-mix(in oklch,var(--k-fg) calc(10% * var(--k-contrast)),transparent)`. |
| `--k-border-strong` | semantic | `#58585c` | `#d3d3d7` | Interactive edges (≥ Lc 15; solid). |

### Status

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-ok` | semantic | `#59d38c` | `#0a7e3a` | Success. |
| `--k-warn` | semantic | `#f7bc50` | `#b66c00` | Warning. |
| `--k-danger` | semantic | `#fa6863` | `#cc2827` | Error, destructive. Put text on danger-soft rather than bare bg. |
| `--k-info` | semantic | `#55b8f8` | `#0071b3` | Informational. |
| `--k-ok-soft` | semantic | `#59d38c26` | `#0a7e3a26` | Success tint. Derived: `color-mix(in oklch,var(--k-ok) 15%,transparent)`. |
| `--k-warn-soft` | semantic | `#f7bc5026` | `#b66c0026` | Warning tint. Derived: `color-mix(in oklch,var(--k-warn) 15%,transparent)`. |
| `--k-danger-soft` | semantic | `#fa686326` | `#cc282726` | Danger tint. Derived: `color-mix(in oklch,var(--k-danger) 15%,transparent)`. |
| `--k-info-soft` | semantic | `#55b8f826` | `#0071b326` | Info tint. Derived: `color-mix(in oklch,var(--k-info) 15%,transparent)`. |

### Interaction

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-focus` | semantic | `#ffffff` | `#1c1c1e` | Focus ring colour (drawn as a 2px bg gap, then 2px of focus). Derived: `var(--k-accent)`. |
| `--k-selection` | semantic | `#ffffff3d` | `#1c1c1e3d` | Selected rows and ranges. Derived: `color-mix(in oklch,var(--k-accent) 24%,transparent)`. |
| `--k-scrim` | semantic | `#00000099` | `#00000040` | Dimming behind modal layers. |

### Data

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-diff-add` | semantic | `#59d38c` | `#0a7e3a` | Added lines; line and word tints derive privately (12% / 38%). Derived: `var(--k-ok)`. |
| `--k-diff-del` | semantic | `#fa6863` | `#cc2827` | Deleted lines. Derived: `var(--k-danger)`. |
| `--k-diff-mod` | semantic | `#f7bc50` | `#b66c00` | Modified lines. Derived: `var(--k-warn)`. |
| `--k-before` | semantic | `#9e9ea3` | `#96969b` | Before in a comparison, and only Before: its label and side of the seam. Neutral unless a theme gives it a colour. Derived: `var(--k-fg-3)`. |
| `--k-after` | semantic | `#f4f5f9` | `#1a1a1d` | After in a comparison, and only After. Derived: `var(--k-fg)`. |
| `--k-series-1` | semantic | `#6db0f4` | `#2378c2` | Chart series 1. |
| `--k-series-2` | semantic | `#66c189` | `#008b4f` | Chart series 2. |
| `--k-series-3` | semantic | `#d79f4c` | `#9c6900` | Chart series 3. |
| `--k-series-4` | semantic | `#ed8c84` | `#b84d49` | Chart series 4. |
| `--k-series-5` | semantic | `#bc97e8` | `#885cb5` | Chart series 5. |
| `--k-series-6` | semantic | `#25c2c2` | `#008686` | Chart series 6. |

### Space

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-space-inside` | semantic | `var(--k-unit)` | `var(--k-unit)` | Parts of one thing: an icon and its label, a meta line and its title. Derived: `var(--k-unit)`. |
| `--k-space-sibling` | semantic | `calc(var(--k-unit) * 2)` | `calc(var(--k-unit) * 2)` | Siblings in a group: buttons in a row, a list item's lines. Derived: `calc(var(--k-unit) * 2)`. |
| `--k-space-title` | semantic | `calc(var(--k-unit) * 3)` | `calc(var(--k-unit) * 3)` | A heading and what it heads. Derived: `calc(var(--k-unit) * 3)`. |
| `--k-space-group` | semantic | `calc(var(--k-unit) * 12)` | `calc(var(--k-unit) * 12)` | Groups inside a section (prose, video, diff), stacked media, feed items (a hairline in the middle). Derived: `calc(var(--k-unit) * 12)`. |
| `--k-space-section` | semantic | `calc(var(--k-unit) * 24)` | `calc(var(--k-unit) * 24)` | Sections of a page (the intro, the updates, each PR), a hairline in the middle. Derived: `calc(var(--k-unit) * 24)`. |
| `--k-space-column` | semantic | `calc(var(--k-unit) * 6)` | `calc(var(--k-unit) * 6)` | Columns: a contents rail and the page, media side by side. Derived: `calc(var(--k-unit) * 6)`. |
| `--k-pad-page` | semantic | `calc(var(--k-unit) * 6)` | `calc(var(--k-unit) * 6)` | A page's edge; 16px under 640px wide. Derived: `calc(var(--k-unit) * 6)`. |
| `--k-pad-card` | semantic | `calc(var(--k-unit) * 3)` | `calc(var(--k-unit) * 3)` | Inside a card or popover. Derived: `calc(var(--k-unit) * 3)`. |

### Material

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-shadow-raised` | semantic | `0 1px 2px light-dark(#0000001f,#00000029)` | `0 1px 2px light-dark(#0000001f,#00000029)` | Small lift for raised controls. |
| `--k-shadow-overlay` | semantic | `0 12px 36px light-dark(#00000024,#00000085),0 1px 2px light-dark(#00000014,#0000004d)` | `0 12px 36px light-dark(#00000024,#00000085),0 1px 2px light-dark(#00000014,#0000004d)` | Floating panels, menus, popovers. |
| `--k-glass` | semantic | `0.6` | `0.6` | Backdrop glass amount (0 = opaque). |
| `--k-glow` | semantic | `0.5` | `0.5` | Specular glow amount. |
| `--k-rim` | semantic | `#ffffff1a` | `#ffffff99` | Top-edge highlight hairline. |

### Motion

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-spring` | semantic | `0.3 0` | `0.3 0` | Default spring as `duration bounce` (the motion module's `default`). |
| `--k-hover-in` | semantic | `0` | `0` | Hover wash fade-in, unitless milliseconds. |
| `--k-hover-out` | semantic | `120` | `120` | Hover wash fade-out, unitless milliseconds. |
| `--k-z` | semantic | `2147480000` | `2147480000` | Base of knobs' stacking ladder; layers add small offsets. |

### Hooks

| Token | Tier | Dark | Light | |
|---|---|---|---|---|
| `--k-slider-track` | hook | `#f4f5f90e` | `#1a1a1d0e` | Slider track. Derived: `var(--k-fill)`. |
| `--k-slider-fill` | hook | `#fcfcfd49` | `#1b1b1e49` | Slider value fill. Derived: `color-mix(in oklch,var(--k-accent) 20%,var(--k-fill-selected))`. |
| `--k-slider-handle` | hook | `#ffffff` | `#1c1c1e` | Slider handle and range thumbs. Derived: `var(--k-accent)`. |
| `--k-toggle-thumb-off` | hook | `#ffffff` | `#ffffff` | A switch's thumb while off, and the ring around colour and gradient thumbs. Derived: `#ffffff`. |
| `--k-toggle-track` | hook | `#f4f5f91c` | `#1a1a1d1c` | Toggle track, off. Derived: `var(--k-fill-selected)`. |
| `--k-toggle-track-on` | hook | `#ffffff` | `#1c1c1e` | Toggle track, on. Derived: `var(--k-accent)`. |
| `--k-toggle-thumb` | hook | `#111111` | `#ffffff` | Toggle thumb. Derived: `var(--k-on-accent)`. |
| `--k-segmented-track` | hook | `#151516` | `#ededef` | Segmented control background. Derived: `var(--k-bg-inset)`. |
| `--k-segmented-active` | hook | `#232324` | `#ffffff` | Active segment. Derived: `var(--k-bg-raised)`. |
| `--k-timeline-playhead` | hook | `#ffffff` | `#1c1c1e` | Timeline playhead. Derived: `var(--k-accent)`. |
| `--k-split-gutter` | hook | `#f4f5f90f` | `#1a1a1d0f` | Split pane divider. Derived: `var(--k-border-subtle)`. |
| `--k-compare-divider` | hook | `#f4f5f9` | `#1a1a1d` | Before/after divider line. Derived: `var(--k-fg)`. |
| `--k-compare-stage` | hook | `#f4f5f90e` | `#1a1a1d0e` | Compare stage background. Derived: `var(--k-fill)`. |
| `--k-activity-rail` | hook | `#58585c` | `#d3d3d7` | Activity rail line. Derived: `var(--k-border-strong)`. |
| `--k-picker-card` | hook | `#f4f5f90e` | `#1a1a1d0e` | Picker card. Derived: `var(--k-fill)`. |
| `--k-pane-bg` | hook | `#1c1c1d` | `#f5f5f7` | knobs/ui pane card. Derived: `var(--k-bg)`. |
| `--k-button-bg` | hook | `#f4f5f90e` | `#1a1a1d0e` | Button fill. Derived: `var(--k-fill)`. |
| `--k-button-border` | hook | `#00000000` | `#00000000` | Button border. Derived: `transparent`. |
| `--k-button-fg` | hook | `#f4f5f9` | `#1a1a1d` | Button text. Derived: `var(--k-fg)`. |
| `--k-row-hover` | hook | `#f4f5f907` | `#1a1a1d07` | Row hover wash. Derived: `color-mix(in oklch,var(--k-fill) 50%,transparent)`. |
| `--k-group-label` | hook | `#9e9ea3` | `#96969b` | Folder and group headings. Derived: `var(--k-fg-3)`. |
| `--k-modified` | hook | `#9e9ea3` | `#96969b` | Marker for values changed from their default. Derived: `var(--k-fg-3)`. |

### Renamed

| Old | New |
|---|---|
| `--ku-accent` | `--k-accent` |
| `--ku-radius` | `--k-radius` |
| `--ku-font` | `--k-font` |
| `--ku-mono` | `--k-mono` |
| `--k-page` | `--k-bg-page` |
| `--ku-page` | `--k-bg-page` |
| `--ku-bg` | `--k-bg` |
| `--k-surface` | `--k-fill` |
| `--ku-surface` | `--k-fill` |
| `--k-surface-hi` | `--k-fill-selected` |
| `--ku-surface-hi` | `--k-fill-selected` |
| `--k-text` | `--k-fg` |
| `--ku-text` | `--k-fg` |
| `--k-label` | `--k-fg-2` |
| `--ku-label` | `--k-fg-2` |
| `--k-dim` | `--k-fg-3` |
| `--ku-dim` | `--k-fg-3` |
| `--k-edge` | `--k-border-subtle` |
| `--k-line` | `--k-border` |
| `--ku-line` | `--k-border` |
| `--k-line-hi` | `--k-border-strong` |
| `--ku-line-hi` | `--k-border-strong` |
| `--ku-warn` | `--k-warn` |
| `--k-critical` | `--k-danger` |
| `--ku-critical` | `--k-danger` |
| `--k-ui-select` | `--k-selection` |
| `--ku-select` | `--k-selection` |
| `--k-panel-radius` | `--k-radius-panel` |
| `--ku-panel-radius` | `--k-radius-panel` |
| `--ku-row` | `--k-row` |
| `--ku-font-size` | `--k-font-size` |
| `--ku-value-font` | `--k-value-font` |
| `--k-lift-shadow` | `--k-shadow-raised` |
| `--k-shadow` | `--k-shadow-overlay` |
| `--ku-shadow` | `--k-shadow-overlay` |
| `--ku-rim` | `--k-rim` |
| `--ku-hover-in` | `--k-hover-in` |
| `--ku-hover-out` | `--k-hover-out` |
| `--k-fill-rest` | `--k-slider-fill` |
| `--k-handle` | `--k-slider-handle` |
| `--k-thumb` | `--k-toggle-thumb-off` |
| `--k-seg-bg` | `--k-segmented-track` |
| `--ku-seg-bg` | `--k-segmented-track` |
| `--k-seg-active` | `--k-segmented-active` |
| `--k-ui-divider` | `--k-split-gutter` |
| `--ku-divider` | `--k-split-gutter` |
| `--k-compare-line` | `--k-compare-divider` |
| `--k-activity-line` | `--k-activity-rail` |
| `--k-ui-pane` | `--k-pane-bg` |
| `--ku-pane-bg` | `--k-pane-bg` |
| `--k-button-line` | `--k-button-border` |
| `--k-button-color` | `--k-button-fg` |
| `--k-group-ink` | `--k-group-label` |
| `--k-group-color` | `--k-group-label` |
| `--k-tray-pad` | `--_k-tray-pad` |
| `--k-pad` | `--_k-pad` |
| `--k-inset` | `--_k-inset` |
| `--ku-inset` | `--_k-inset` |
| `--k-gap` | `--_k-gap` |
| `--k-radius-md` | `--_k-radius-md` |
| `--k-radius-sm` | `--_k-radius-sm` |
| `--k-control-h` | `--_k-control-h` |
| `--ku-control-h` | `--_k-control-h` |
| `--k-value-size` | `--_k-value-size` |
| `--ku-value-size` | `--_k-value-size` |
| `--k-text-title` | `--_k-text-title` |
| `--k-text-body` | `--_k-text-body` |
| `--k-text-control` | `--_k-text-control` |
| `--k-text-meta` | `--_k-text-meta` |
| `--ku-text-meta` | `--_k-text-meta` |
| `--k-text-cap` | `--_k-text-cap` |
| `--k-font-weight` | `--_k-weight` |
| `--ku-font-weight` | `--_k-weight` |
| `--k-label-weight` | `--_k-weight-label` |
| `--ku-label-weight` | `--_k-weight-label` |
| `--k-title-weight` | `--_k-weight-title` |
| `--ku-title-weight` | `--_k-weight-title` |

<!-- tokens:end -->
