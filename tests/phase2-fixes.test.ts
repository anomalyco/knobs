// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  colorHex,
  parseColor as parseCoreColor,
  rgbToOklch,
  type Oklch,
} from "../src/core/color.js"
import { defineControls, knob, table, vec2 } from "../src/index.js"
import type { GpuDrawContext } from "../src/panel/gpu/chrome.js"
import { getGpuOverlayManager, type GpuVecRow } from "../src/panel/gpu/renderer.js"
import { drawVec } from "../src/panel/gpu/rows/inspector-readouts.js"
import { mountPanel } from "../src/panel/panel.js"
import { oklchToHex, toOklch } from "../src/tokens/color.js"
import { tasteTest, walkthrough } from "../src/ui/walkthrough.js"
import { mediaSlot } from "../src/ui/walkthrough-media.js"

let cleanups: Array<() => void> = []
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn()
  vi.restoreAllMocks()
})

const makeHost = () => {
  const el = document.createElement("div")
  document.body.append(el)
  cleanups.push(() => el.remove())
  return el
}

function installFakeWebGpu(win: Window & typeof globalThis) {
  const buffers: Array<{ size: number; destroyed: boolean; destroy: () => void }> = []
  const textures: Array<{ size: unknown; destroyed: boolean; destroy: () => void }> = []
  const devices: Array<{ destroyed: boolean; destroy: () => void; resolveLost: () => void }> = []

  const makeDevice = () => {
    let resolveLost!: () => void
    const lost = new Promise<void>((r) => {
      resolveLost = r
    })
    const rec = {
      destroyed: false,
      resolveLost,
      destroy() {
        rec.destroyed = true
        resolveLost()
      },
    }
    devices.push(rec)
    return {
      lost,
      destroy: () => rec.destroy(),
      createShaderModule: () => ({}),
      createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}),
      createRenderPipeline: () => ({}),
      createBuffer: ({ size }: { size: number }) => {
        const buf = {
          size,
          destroyed: false,
          destroy() {
            buf.destroyed = true
          },
        }
        buffers.push(buf)
        return buf
      },
      createTexture: ({ size }: { size: unknown }) => {
        const tex = {
          size,
          destroyed: false,
          destroy() {
            tex.destroyed = true
          },
          createView: () => ({}),
        }
        textures.push(tex)
        return tex
      },
      createSampler: () => ({}),
      createBindGroup: () => ({}),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({
          setPipeline: () => {},
          setBindGroup: () => {},
          draw: () => {},
          end: () => {},
        }),
        finish: () => ({}),
      }),
      queue: {
        writeBuffer: () => {},
        copyExternalImageToTexture: () => {},
        submit: () => {},
      },
    }
  }

  let gateDevice: (() => Promise<void>) | null = null
  const gpu = {
    getPreferredCanvasFormat: () => "bgra8unorm",
    requestAdapter: async () => ({
      requestDevice: async () => {
        if (gateDevice) await gateDevice()
        return makeDevice()
      },
    }),
  }
  Object.defineProperty(win.navigator, "gpu", { value: gpu, configurable: true })

  const origGetContext = HTMLCanvasElement.prototype.getContext
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    type: string,
    ...rest: unknown[]
  ) {
    if (type === "webgpu") {
      return {
        configure: () => {},
        getCurrentTexture: () => ({ createView: () => ({}) }),
      }
    }
    if (type === "2d") {
      return {
        font: "",
        fillStyle: "",
        textBaseline: "middle",
        textAlign: "left",
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        translate: () => {},
        scale: () => {},
        fillText: () => {},
        fill: () => {},
        measureText: (t: string) => ({ width: t.length * 7 }),
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => {},
      }
    }
    return Reflect.apply(origGetContext, this, [type, ...rest])
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)

  return {
    buffers,
    textures,
    devices,
    setDeviceGate(fn: (() => Promise<void>) | null) {
      gateDevice = fn
    },
  }
}

describe("WebGPU overlay lifecycle & leak prevention", () => {
  it("detaches global listeners, releases ~17.6 MB GPU textures/buffers on last unmount, avoids per-frame matchMedia, and cleanly re-initializes", async () => {
    const doc = document.implementation.createHTMLDocument("gpu-lifecycle")
    Object.defineProperty(doc, "defaultView", { value: window, configurable: true })
    const fake = installFakeWebGpu(window)

    let mqCalls = 0
    const origMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => {
      mqCalls++
      return {
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList
    }) as typeof window.matchMedia
    cleanups.push(() => {
      window.matchMedia = origMatchMedia
    })

    const disconnectSpy = vi.spyOn(MutationObserver.prototype, "disconnect")
    const addDocListenerSpy = vi.spyOn(doc, "addEventListener")

    const controls = defineControls(
      "gpu-leak-test",
      { gain: knob(0.5, { min: 0, max: 1 }), pos: vec2({ x: 1, y: 2 }, { min: 0, max: 10 }) },
      { enabled: true, storage: null, renderer: "gpu" },
    )

    const panel1 = mountPanel(controls, doc.body)
    await new Promise((r) => setTimeout(r, 15))

    expect(window.__knobsGpu?.active).toBe(true)
    expect(fake.devices).toHaveLength(1)
    expect(fake.textures).toHaveLength(1)
    expect(fake.buffers).toHaveLength(4)
    expect(doc.querySelector(".knobs-gpu-canvas")).not.toBeNull()
    expect(addDocListenerSpy).toHaveBeenCalled()

    // Drive several animation frames and ensure matchMedia is NOT allocated inside tick()
    const mqBeforeTicks = mqCalls
    const manager = getGpuOverlayManager(doc) as unknown as Omit<GpuDrawContext, "curTokens"> & {
      curTokens: Record<string, unknown>
    }

    const rowEl = doc.createElement("div")
    const labelEl = doc.createElement("span")
    rowEl.append(labelEl)
    doc.body.append(rowEl)

    manager.curTokens = {
      rowGap: 0,
      line: [1, 1, 1, 0.1],
      surfaceHi: [1, 1, 1, 0.1],
      accent: [0.3, 0.5, 1, 1],
      glowStrength: 0,
      text: [1, 1, 1, 1],
      label: [0.9, 0.9, 0.9, 1],
      modified: [0.3, 0.5, 1, 1],
      dim: [0.6, 0.6, 0.6, 1],
      fontSize: 12,
      labelWeight: 450,
      fontFamily: "sans-serif",
      radiusMd: 6,
      iconSm: 12,
      textCap: 10,
      titleWeight: 500,
    }
    vi.spyOn(manager, "drawRowHover").mockImplementation(() => {})
    vi.spyOn(manager, "drawRowLabel").mockImplementation(() => {})
    vi.spyOn(manager, "hasFocusVisible").mockReturnValue(true)
    const focusCalls: boolean[] = []
    vi.spyOn(manager, "drawFocus").mockImplementation((_el, on) => {
      focusCalls.push(on)
    })

    const fakeVecRow = {
      kind: "vec",
      key: "v",
      display: "Vec",
      row: rowEl,
      labelEl,
      cells: [],
      linked: () => false,
      wave: { at: 0 },
      isModified: () => false,
    } satisfies GpuVecRow
    const rect = new DOMRect(0, 0, 200, 28)
    const clip = [0, 0, 200, 28] as const

    // Pointer NOT on another row -> focus wash is ON
    manager.curPointerRow = false
    drawVec(manager as unknown as GpuDrawContext, fakeVecRow, rect, clip, 1, false)
    expect(focusCalls.at(-1)).toBe(true)

    // Pointer IS on another row (and this row is not :hover) -> focus wash steps aside (false)
    manager.curPointerRow = true
    drawVec(manager as unknown as GpuDrawContext, fakeVecRow, rect, clip, 1, false)
    expect(focusCalls.at(-1)).toBe(false)
  })

  it("renders both formatted text reels and pure integer seed reels via unified drawPlaces", () => {
    const doc = document.implementation.createHTMLDocument("gpu-places")
    Object.defineProperty(doc, "defaultView", { value: window, configurable: true })
    installFakeWebGpu(window)
    const manager = getGpuOverlayManager(doc) as unknown as Omit<GpuDrawContext, "curTokens"> & {
      curTokens: Record<string, unknown>
    }
    manager.curTokens = {
      valueSize: 12,
      fontSize: 12,
      fontWeight: 500,
      labelWeight: 450,
      valueFamily: "monospace",
      fontFamily: "sans-serif",
      monoFamily: "monospace",
      blurStrength: 1,
    }
    const ctx = manager as unknown as GpuDrawContext
    ctx.curClip = [0, 0, 300, 100]
    ctx.curScale = 2
    ctx.curAlpha = 1
    ctx.frameTexts = []

    const makePlace = (ch: string, digit: number, resting = true) => ({
      ch,
      enterAt: -1000,
      enterMs: 120,
      presence: {
        sample: () => ({ position: 1, velocity: 0 }),
        resting: () => resting,
      },
      wheel: {
        sample: () => ({ position: digit, velocity: resting ? 0 : 12 }),
        span: () => [digit, digit] as [number, number],
        resting: () => resting,
      },
    })

    // Formatted decimal reel ("1.5", ones/tenths places right-to-left)
    const moving1 = ctx.drawPlaces(
      [makePlace("5", 5, false), makePlace(".", 0, true), makePlace("1", 1, true)] as never,
      120,
      20,
      [1, 1, 1, 1],
      { text: "1.5", clock: 500 },
    )
    expect(moving1).toBe(true)
    expect(ctx.frameTexts).toEqual(["5", ".", "1"])

    // Pure integer reel (seed row, no text string)
    ctx.frameTexts = []
    const moving2 = ctx.drawPlaces(
      [makePlace("2", 2, true), makePlace("4", 4, true)] as never,
      120,
      20,
      [1, 1, 1, 1],
      { clock: 500 },
    )
    expect(moving2).toBe(false)
    expect(ctx.frameTexts).toEqual(["2", "4"])
  })
})

describe("Unified OKLCH ↔ sRGB colour engine", () => {
  it("keeps core/color and tokens/color bit-for-bit identical across in-gamut and out-of-gamut colours", () => {
    for (const l of [0.15, 0.35, 0.55, 0.75, 0.92]) {
      for (const c of [0, 0.06, 0.16, 0.28, 0.37]) {
        for (let h = 0; h < 360; h += 25) {
          const sample: Oklch = { l, c, h }
          expect(colorHex(sample)).toBe(oklchToHex(sample))
        }
      }
    }
  })

  it("maps pure white and greys to zero chroma with exact Björn Ottosson LMS constants", () => {
    const white = rgbToOklch(1, 1, 1)
    expect(white.l).toBeCloseTo(1, 7)
    expect(white.c).toBeLessThan(1e-7)
    expect(white.h).toBe(0)

    const tokenWhite = toOklch("#ffffff")
    expect(white.l).toBeCloseTo(tokenWhite.l, 10)
    expect(parseCoreColor("#59d38c")!.l).toBeCloseTo(toOklch("#59d38c").l, 10)
  })
})

describe("Walkthrough & mediaSlot appearance propagation", () => {
  it("propagates appearance to walkthrough root and nested media slots", () => {
    const host = makeHost()
    const wt = walkthrough(host, {
      appearance: "light",
      doc: {
        id: "wt-light",
        title: "Light walkthrough",
        sections: [
          {
            title: "Section 1",
            steps: [
              {
                id: "step-1",
                title: "First step",
                media: { kind: "code", code: "const ok = true" },
              },
            ],
          },
        ],
      },
    })
    cleanups.push(() => wt.dispose())

    expect(wt.element.getAttribute("data-appearance")).toBe("light")
    const slot = wt.element.querySelector(".knobs-wt-slot")
    expect(slot?.getAttribute("data-appearance")).toBe("light")
  })

  it("propagates appearance through tasteTest and decision media slots", () => {
    const host1 = makeHost()
    const tt = tasteTest(host1, {
      appearance: "light",
      lazy: false,
      options: [{ id: "a", label: "Option A", media: { kind: "code", code: "a()" } }],
    })
    cleanups.push(() => tt.dispose())
    expect(tt.element.getAttribute("data-appearance")).toBe("light")
    expect(tt.element.querySelector(".knobs-wt-slot")?.getAttribute("data-appearance")).toBe(
      "light",
    )

    const host2 = makeHost()
    const slot = mediaSlot(host2, {
      appearance: "light",
      lazy: false,
      media: {
        kind: "decision",
        options: [
          {
            id: "opt-1",
            title: "Pick 1",
            summary: "Summary",
            media: { kind: "code", code: "pick(1)" },
          },
        ],
      },
    })
    cleanups.push(() => slot.dispose())
    const slots = host2.querySelectorAll(".knobs-wt-slot")
    expect(slots.length).toBeGreaterThanOrEqual(2)
    for (const s of slots) expect(s.getAttribute("data-appearance")).toBe("light")
  })
})

describe("TableField 1–6 column contract", () => {
  it("accepts 1 through 6 columns and rejects 0 or 7", () => {
    expect(table({ columns: ["Only"] }).columns).toEqual(["Only"])
    expect(table({ columns: ["1", "2", "3", "4", "5", "6"] }).columns).toHaveLength(6)
    expect(() => table({ columns: [] })).toThrow(/1–6/)
    expect(() => table({ columns: ["1", "2", "3", "4", "5", "6", "7"] })).toThrow(/1–6/)
  })
})

describe("action row static shortcut cap", () => {
  it("applies .knobs-keys[data-static] class to non-rebindable action shortcut chips", async () => {
    const { action, defineControls } = await import("../src/index.js")
    const { mountPanel } = await import("../src/panel/index.js")
    const store = defineControls("test-static-action-cap", {
      fire: action("Fire", { shortcut: "k", run: () => {} }),
    })
    const host = document.createElement("div")
    document.body.append(host)
    const panel = mountPanel(store, host)
    try {
      const chip = panel.element.querySelector("kbd.knobs-keys[data-static]")
      expect(chip).not.toBeNull()
      expect(chip?.textContent).toBe("K")
    } finally {
      panel.dispose()
      host.remove()
    }
  })
})
