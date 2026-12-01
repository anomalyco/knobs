import type { Rgba } from "./color.js"
import type { ColorTokenName, TokenName } from "./schema.js"

export type Appearance = "dark" | "light"
export type Density = "compact" | "default" | "comfortable"
export type Material = "glass" | "solid" | "flat"
export type TokenOverrides = Partial<Record<TokenName, string>>

/** What `defineTheme` takes. Everything but `name` is optional and deep-merges over `extends`. */
export interface ThemeSpec {
  readonly name: string
  readonly extends?: Theme
  /** Tint of the neutral ladder. Chroma 0–0.02; 0.004 reads as neutral with a hint of hue. */
  readonly gray?: { readonly hue?: number; readonly chroma?: number }
  /** The accent: one colour (its dark-appearance value; light is derived) or one per appearance. */
  readonly accent?: string | { readonly dark: string; readonly light: string }
  /** 0–100, 50 by default: spreads the surface ladder and text tiers, scales fills and borders. */
  readonly contrast?: number
  /** Control radius in px. */
  readonly radius?: number
  readonly density?: Density
  readonly material?: Material
  readonly font?: { readonly sans?: string; readonly mono?: string }
  /** Escape hatch: any token's value, per appearance. Applied after generation. */
  readonly tokens?: { readonly dark?: TokenOverrides; readonly light?: TokenOverrides }
}

/** A spec with every dial filled in. */
export interface ThemeInputs {
  readonly gray: { readonly hue: number; readonly chroma: number }
  readonly accent: string | { readonly dark: string; readonly light: string }
  readonly contrast: number
  readonly radius: number
  readonly density: Density
  readonly material: Material
  readonly font: { readonly sans: string; readonly mono: string }
  readonly tokens: { readonly dark: TokenOverrides; readonly light: TokenOverrides }
}

export type ResolvedTokens = Readonly<Record<TokenName, string>>
export type GpuColors = Readonly<Record<ColorTokenName, Rgba>>

export interface Theme {
  readonly name: string
  readonly inputs: ThemeInputs
  /**
   * Every token for each appearance. Colours are fully resolved hex (`#rrggbb` or `#rrggbbaa`);
   * other tokens carry their CSS value or derivation.
   */
  readonly dark: ResolvedTokens
  readonly light: ResolvedTokens
  /** What the theme itself declares (generated values plus overrides); the CSS is built from it. */
  readonly declared: { readonly dark: TokenOverrides; readonly light: TokenOverrides }
  /** Every colour token as linear-light sRGB floats `[r, g, b, a]` (straight alpha), for WebGPU. */
  readonly gpu: { readonly dark: GpuColors; readonly light: GpuColors }
  /**
   * The theme's CSS in `@layer knobs.tokens`. With no selector, the full default sheet (its values
   * on `:root`, every token resolved on `.knobs-root`, appearance rules). With a selector, one
   * block of what this theme declares, to scope it to part of a page.
   */
  css(options?: { readonly selector?: string }): string
}
