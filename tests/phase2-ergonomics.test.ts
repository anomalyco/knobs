import { createRoot } from "solid-js"
import { describe, expect, it } from "vitest"
import { colorHexAlpha } from "../src/core/color.js"
import {
  colorHex,
  createRemoteControls,
  defineControls,
  gradient,
  knob,
  point,
  range,
  type ChangeMeta,
} from "../src/index.js"
import { useControls, useValues } from "../src/solid/index.js"
import { themes } from "../src/themes/index.js"

describe("0.4.x non-breaking API ergonomics", () => {
  it("inherits Theme objects, appearance, and store options in createRemoteControls", () => {
    const remote = createRemoteControls(
      "remote-look",
      [{ key: "gain", kind: "number", default: 0.5, min: 0, max: 1 }],
      {
        theme: themes.void,
        appearance: "light",
        density: "compact",
      },
    )
    expect(remote.theme).toBe(themes.void)
    expect(remote.appearance).toBe("light")
    expect(remote.density).toBe("compact")
  })

  it("derives controls.set() options from ChangeMeta without exposing internal base", () => {
    const seen: ChangeMeta[] = []
    const controls = defineControls(
      "set-meta",
      { gain: knob(0.2, { min: 0, max: 1 }) },
      {
        enabled: true,
        storage: null,
        onChange: (_patch, _values, meta) => seen.push(meta),
      },
    )
    controls.set({ gain: 0.8 }, { source: "local", coalesce: true, key: "gain", group: "Audio" })
    expect(seen).toEqual([{ source: "local", coalesce: true, key: "gain", group: "Audio" }])
  })

  it("defaults point() and range() bounds to 0..1 while preserving explicit bounds", () => {
    const pDefault = point({ x: 0.25, y: 1.5 })
    expect(pDefault.min).toEqual({ x: 0, y: 0 })
    expect(pDefault.max).toEqual({ x: 1, y: 1 })
    expect(pDefault.step).toEqual({ x: 0.01, y: 0.01 })
    expect(pDefault.value).toEqual({ x: 0.25, y: 1 })

    const pExplicit = point({ x: -2, y: 4 }, { min: -5, max: 5, step: 0.5 })
    expect(pExplicit.min).toEqual({ x: -5, y: -5 })
    expect(pExplicit.max).toEqual({ x: 5, y: 5 })
    expect(pExplicit.step).toEqual({ x: 0.5, y: 0.5 })
    expect(pExplicit.value).toEqual({ x: -2, y: 4 })

    const rDefault = range([-0.2, 0.75])
    expect(rDefault.min).toBe(0)
    expect(rDefault.max).toBe(1)
    expect(rDefault.step).toBe(0.01)
    expect(rDefault.value).toEqual([0, 0.75])

    const rExplicit = range([10, 80], { min: 0, max: 100, step: 5, unit: "%" })
    expect(rExplicit.min).toBe(0)
    expect(rExplicit.max).toBe(100)
    expect(rExplicit.step).toBe(5)
    expect(rExplicit.unit).toBe("%")
    expect(rExplicit.value).toEqual([10, 80])
  })

  it("accepts Oklch objects (including alpha) in gradient() stops and presets", () => {
    const g = gradient(
      [
        { at: 0, color: { l: 0.2, c: 0.05, h: 250, alpha: 0.5 } },
        { at: 1, color: { l: 0.9, c: 0.1, h: 90 } },
      ],
      {
        presets: {
          dawn: [
            { at: 0, color: { l: 0.3, c: 0.12, h: 20, alpha: 0.75 } },
            { at: 1, color: "#ffd29d" },
          ],
        },
      },
    )
    expect(colorHexAlpha(g.value[0]!.color)).toHaveLength(9)
    expect(colorHex(g.value[1]!.color)).toMatch(/^#[0-9a-f]{6}$/)
    expect(g.presets?.dawn).toHaveLength(2)
    expect(colorHexAlpha(g.presets!.dawn![0]!.color)?.endsWith("bf")).toBe(true)
  })

  it("supports controls.unlock(keys), controls.compare(), controls.endCompare(), and Solid useValues", () => {
    const c = defineControls(
      "intent-aliases",
      {
        a: knob(1, { min: 0, max: 10, step: 1 }),
        b: knob(2, { min: 0, max: 10, step: 1 }),
      },
      { enabled: true, storage: null },
    )

    c.lock(["a", "b"])
    expect(c.isLocked("a")).toBe(true)
    expect(c.isLocked("b")).toBe(true)

    c.unlock("a")
    expect(c.isLocked("a")).toBe(false)
    expect(c.isLocked("b")).toBe(true)

    c.unlock(["b"])
    expect(c.isLocked("b")).toBe(false)

    c.set({ a: 9 })
    expect(c.get().a).toBe(9)
    c.compare()
    expect(c.comparing).toBe(true)
    expect(c.get().a).toBe(1)
    c.endCompare()
    expect(c.comparing).toBe(false)
    expect(c.get().a).toBe(9)

    expect(useValues).toBe(useControls)
    createRoot((dispose) => {
      const vals = useValues(c)
      expect(vals().a).toBe(9)
      c.set({ a: 4 })
      expect(vals().a).toBe(4)
      dispose()
    })
  })
})
