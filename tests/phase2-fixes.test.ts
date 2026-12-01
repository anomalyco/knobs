// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  colorHex,
  parseColor as parseCoreColor,
  rgbToOklch,
  type Oklch,
} from "../src/core/color.js"
import { defineControls, knob, table, vec2 } from "../src/index.js"
import { getGpuOverlayManager } from "../src/panel/gpu/renderer.js"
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
    const manager = getGpuOverlayManager(doc) as unknown as {
      tick: (now: number) => void
      wake: () => void
    }
    manager.wake()
    manager.tick(100)
    manager.tick(116)
    manager.tick(132)
    expect(mqCalls).toBe(mqBeforeTicks)

    // Unmount the last panel: GPU resources & global listeners must be released
    const disconnectsBefore = disconnectSpy.mock.calls.length
    panel1.dispose()

    expect(window.__knobsGpu?.active).toBe(false)
    expect(window.__knobsGpu?.panelCount).toBe(0)
    expect(doc.querySelector(".knobs-gpu-canvas")).toBeNull()
    expect(fake.textures[0]!.destroyed).toBe(true)
    for (const buf of fake.buffers) expect(buf.destroyed).toBe(true)
    expect(fake.devices[0]!.destroyed).toBe(true)
    // Both panel MO and document/head MO disconnected
    expect(disconnectSpy.mock.calls.length).toBeGreaterThanOrEqual(disconnectsBefore + 2)

    // Aborted global listeners no longer wake or react to document events
    const wakeSpy = vi.spyOn(manager, "wake")
    doc.dispatchEvent(new Event("keydown", { bubbles: true }))
    doc.dispatchEvent(new Event("knobs-layout"))
    expect(wakeSpy).not.toHaveBeenCalled()

    // Mounting a new panel later cleanly re-initializes WebGPU & listeners
    const panel2 = mountPanel(controls, doc.body)
    await new Promise((r) => setTimeout(r, 15))

    expect(window.__knobsGpu?.active).toBe(true)
    expect(fake.devices).toHaveLength(2)
    expect(fake.devices[1]!.destroyed).toBe(false)
    expect(fake.textures).toHaveLength(2)
    expect(fake.textures[1]!.destroyed).toBe(false)
    expect(doc.querySelector(".knobs-gpu-canvas")).not.toBeNull()

    panel2.dispose()
    expect(fake.devices[1]!.destroyed).toBe(true)
    expect(fake.textures[1]!.destroyed).toBe(true)
  })

  it("destroys an in-flight WebGPU device if the panel unmounts before requestDevice resolves", async () => {
    const doc = document.implementation.createHTMLDocument("gpu-race")
    Object.defineProperty(doc, "defaultView", { value: window, configurable: true })
    const fake = installFakeWebGpu(window)

    let releaseDevice!: () => void
    fake.setDeviceGate(
      () =>
        new Promise<void>((r) => {
          releaseDevice = r
        }),
    )

    const controls = defineControls(
      "gpu-race-test",
      { gain: knob(0.5, { min: 0, max: 1 }) },
      { enabled: true, storage: null, renderer: "gpu" },
    )
    const panel = mountPanel(controls, doc.body)
    await new Promise((r) => setTimeout(r, 10))
    panel.dispose()

    releaseDevice()
    await new Promise((r) => setTimeout(r, 15))

    expect(fake.devices).toHaveLength(1)
    expect(fake.devices[0]!.destroyed).toBe(true)
    expect(fake.textures).toHaveLength(0)
    expect(doc.querySelector(".knobs-gpu-canvas")).toBeNull()
  })

  it("applies focusWashed in drawVec so pointer-hovered sibling rows suppress vec focus wash", () => {
    const doc = document.implementation.createHTMLDocument("gpu-vec-focus")
    Object.defineProperty(doc, "defaultView", { value: window, configurable: true })
    installFakeWebGpu(window)
    const manager = getGpuOverlayManager(doc) as unknown as {
      drawVec: (
        row: unknown,
        rRect: DOMRect,
        cardClip: readonly [number, number, number, number],
        rowAlpha: number,
        hovered: boolean,
      ) => void
      drawFocus: (
        el: HTMLElement,
        on: boolean,
        rRect: DOMRect,
        cardClip: readonly [number, number, number, number],
      ) => void
      drawRowLabel: (...args: unknown[]) => void
      drawRowHover: (...args: unknown[]) => void
      hasFocusVisible: (el: Element) => boolean
      curPointerRow: boolean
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
      wave: 0,
      isModified: () => false,
    }
    const rect = new DOMRect(0, 0, 200, 28)
    const clip = [0, 0, 200, 28] as const

    // Pointer NOT on another row -> focus wash is ON
    manager.curPointerRow = false
    manager.drawVec(fakeVecRow, rect, clip, 1, false)
    expect(focusCalls.at(-1)).toBe(true)

    // Pointer IS on another row (and this row is not :hover) -> focus wash steps aside (false)
    manager.curPointerRow = true
    manager.drawVec(fakeVecRow, rect, clip, 1, false)
    expect(focusCalls.at(-1)).toBe(false)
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
