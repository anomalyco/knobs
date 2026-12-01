/**
 * Shared OKLCH ↔ linear/gamma sRGB maths (Björn Ottosson's OKLab M1/M2 matrices and chroma-bisection
 * gamut clamping) used by both `src/core/color.ts` and `src/tokens/color.ts`.
 */

/** An OKLCH colour: lightness 0…1, chroma 0…0.37, hue in degrees, and an optional alpha 0…1. */
export interface Oklch {
  readonly l: number
  readonly c: number
  readonly h: number
  /** Opacity 0…1; absent means opaque in `core/color`. */
  readonly alpha?: number
}

/** Linear-light sRGB, each channel 0–1, plus straight (not premultiplied) alpha. */
export type LinearRgba = readonly [r: number, g: number, b: number, a: number]

export const CHROMA_MAX = 0.37

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** Gamma-encoded sRGB channel (0…1) → linear-light sRGB (0…1). */
export const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** Linear-light sRGB channel (0…1) → gamma-encoded sRGB (0…1). */
export const linearToSrgb = (c: number) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055

/** Linear-light sRGB → OKLCH. */
export function linearRgbToOklch(
  r: number,
  g: number,
  b: number,
  alpha?: number,
  achromaticEps = 1e-7,
): Oklch {
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const l = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  const c = Math.hypot(a, bb)
  const h = c < achromaticEps ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360
  return alpha === undefined ? { l, c, h } : { l, c, h, alpha }
}

/** OKLCH → unclamped linear-light sRGB `[r, g, b]`. */
export function oklchToLinearRgb({ l, c, h }: Oklch): [number, number, number] {
  const hr = (h * Math.PI) / 180
  const a = c * Math.cos(hr)
  const b = c * Math.sin(hr)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
}

export const GAMUT_EPS = 1e-4

export const inSrgbGamut = (
  rgb: readonly [number, number, number] | LinearRgba,
  eps = GAMUT_EPS,
): boolean =>
  rgb[0] >= -eps &&
  rgb[0] <= 1 + eps &&
  rgb[1] >= -eps &&
  rgb[1] <= 1 + eps &&
  rgb[2] >= -eps &&
  rgb[2] <= 1 + eps

/** Maximum chroma at `(l, h)` inside `[0, upper]` that fits linear sRGB. */
export function maxSrgbChroma(l: number, h: number, upper = CHROMA_MAX, eps = GAMUT_EPS): number {
  if (l <= 0 || l >= 1 || upper <= 0) return 0
  if (inSrgbGamut(oklchToLinearRgb({ l, c: upper, h }), eps)) return upper
  let lo = 0
  let hi = upper
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (inSrgbGamut(oklchToLinearRgb({ l, c: mid, h }), eps)) lo = mid
    else hi = mid
  }
  return lo
}

/** OKLCH → gamut-clamped linear-light sRGB `[r, g, b, a]` (reducing chroma at constant `l`, `h`). */
export function oklchToGamutLinearRgba(color: Oklch, eps = GAMUT_EPS): LinearRgba {
  const a = clamp01(color.alpha ?? 1)
  let rgb = oklchToLinearRgb(color)
  if (!inSrgbGamut(rgb, eps)) {
    const c = maxSrgbChroma(color.l, color.h, Math.max(0, color.c), eps)
    rgb = oklchToLinearRgb({ l: color.l, c, h: color.h })
  }
  return [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2]), a]
}
