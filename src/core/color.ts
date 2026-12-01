import {
  CHROMA_MAX,
  clamp01,
  inSrgbGamut,
  linearRgbToOklch,
  linearToSrgb,
  maxSrgbChroma,
  oklchToGamutLinearRgba,
  oklchToLinearRgb,
  srgbToLinear,
  type Oklch,
} from "../shared/color-math.js"

export { CHROMA_MAX, type Oklch }

const round = (n: number, places: number) => Number(n.toFixed(places))

/** OKLCH → linear-light sRGB (unclamped). */
export function oklchToLinear(color: Oklch): [number, number, number] {
  return oklchToLinearRgb(color)
}

/** The most chroma this lightness and hue can carry inside sRGB. */
export function maxChroma(l: number, h: number): number {
  return maxSrgbChroma(l, h, CHROMA_MAX)
}

/**
 * Gamut-mapped sRGB channels 0…1: a colour inside sRGB (any hex, as the string keeps it) converts
 * as it is; one outside drops chroma until it fits, keeping lightness and hue.
 */
export function oklchToRgb(color: Oklch): [number, number, number] {
  const [r, g, b] = oklchToGamutLinearRgba(color)
  return [clamp01(linearToSrgb(r)), clamp01(linearToSrgb(g)), clamp01(linearToSrgb(b))]
}

export function rgbToOklch(r: number, g: number, b: number): Oklch {
  return linearRgbToOklch(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b))
}

const withAlpha = (color: Oklch, alpha: number | undefined): Oklch =>
  alpha === undefined || alpha >= 1 ? color : { ...color, alpha: clamp01(alpha) }

/**
 * Reads `oklch(L C H)` or `oklch(L C H / A)` (L and A as 0…1 or a percentage), `#rgb`, `#rgba`,
 * `#rrggbb`, `#rrggbbaa`, or `{ l, c, h, alpha? }`. Opaque colours carry no `alpha`.
 */
export function parseColor(input: unknown): Oklch | undefined {
  if (typeof input === "object" && input !== null) {
    const { l, c, h, alpha } = input as Record<string, unknown>
    if (![l, c, h].every((n) => typeof n === "number" && Number.isFinite(n))) return undefined
    if (alpha !== undefined && !(typeof alpha === "number" && Number.isFinite(alpha)))
      return undefined
    return withAlpha({ l: l as number, c: c as number, h: h as number }, alpha)
  }
  if (typeof input !== "string") return undefined
  const s = input.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((d) => d + d).join("") : hex
    const [r, g, b, a] = [0, 2, 4, 6].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    return withAlpha(rgbToOklch(r!, g!, b!), full.length === 8 ? a : undefined)
  }
  const m =
    /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?)\s*)?\)$/.exec(s)
  if (!m) return undefined
  const l = Number(m[1]) / (m[2] ? 100 : 1)
  const alpha = m[5] === undefined ? undefined : Number(m[5]) / (m[6] ? 100 : 1)
  const parts = [l, Number(m[3]), Number(m[4]), alpha ?? 1]
  return parts.every(Number.isFinite)
    ? withAlpha({ l: parts[0]!, c: parts[1]!, h: parts[2]! }, alpha)
    : undefined
}

/**
 * Clamps into range and into sRGB (by chroma), rounded to what the string keeps: five places for
 * lightness and chroma and three for hue, enough for every hex to come back exactly.
 */
export function fitColor({ l, c, h, alpha }: Oklch): Oklch {
  const L = round(clamp01(l), 5)
  const H = round(((h % 360) + 360) % 360, 3) % 360
  const C0 = round(Math.min(CHROMA_MAX, Math.max(0, c)), 5)
  // Four places keep every 8-bit alpha exact.
  const A = alpha === undefined ? undefined : round(clamp01(alpha), 4)
  // Colours already inside sRGB (within 5-decimal string rounding) keep their chroma, as rounded.
  if (inSrgbGamut(oklchToLinearRgb({ l: L, c: C0, h: H }), 1e-4))
    return withAlpha({ l: L, c: C0, h: H }, A)
  const max = Math.min(CHROMA_MAX, maxChroma(L, H))
  return withAlpha({ l: L, c: Math.min(C0, Math.floor(max * 1e5) / 1e5), h: H }, A)
}

/** `oklch(L C H)`, or `oklch(L C H / A)` when translucent. */
export function formatColor({ l, c, h, alpha }: Oklch): string {
  const a = alpha === undefined || alpha >= 1 ? "" : ` / ${round(clamp01(alpha), 4)}`
  return `oklch(${round(l, 5)} ${round(c, 5)} ${round(h, 3)}${a})`
}

const byte = (v: number) => Math.round(clamp01(v) * 255)
const hex2 = (n: number) => n.toString(16).padStart(2, "0")

/** Gamut-mapped sRGB and alpha as 8-bit channels, or undefined when `value` isn't a colour. */
export function colorBytes(value: unknown): [number, number, number, number] | undefined {
  const color = parseColor(value)
  if (!color) return undefined
  const [r, g, b] = oklchToRgb(color).map(byte)
  return [r!, g!, b!, byte(color.alpha ?? 1)]
}

/** A colour field's value as `#rrggbb` (sRGB), ignoring alpha. */
export function colorHex(value: string | Oklch): string {
  const bytes = colorBytes(value)
  return bytes ? `#${bytes.slice(0, 3).map(hex2).join("")}` : "#000000"
}

/** `#rrggbb`, or `#rrggbbaa` when the colour is translucent; undefined when it isn't a colour. */
export function colorHexAlpha(value: unknown): string | undefined {
  const bytes = colorBytes(value)
  if (!bytes) return undefined
  return `#${(bytes[3] === 255 ? bytes.slice(0, 3) : bytes).map(hex2).join("")}`
}

/** Whether two colours, in any syntax, land on the same 8-bit sRGB and alpha. */
export function sameColor(a: unknown, b: unknown): boolean {
  if (a === b) return true
  const x = colorBytes(a)
  const y = colorBytes(b)
  return x !== undefined && y !== undefined && x.every((v, i) => v === y[i])
}
