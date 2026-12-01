import { roundOf, stretchOf, thinOf } from "../feel.js"
import { clamp, type Edges, FILL, Spring } from "../motion.js"
import { isRevealing } from "../reveal.js"
import { ATLAS_SIZE, LabelAtlas } from "./atlas.js"
import { cssMix, type PanelThemeTokens, type Rgba } from "./color.js"
import { FLOATS_PER_PRIM, panelWgsl } from "./shader.wgsl.js"
import {
  type Clip,
  type Corners,
  type GpuPanelBinding,
  LAYOUT_TOKENS,
  MASK_FLOATS,
  MAX_MASKS,
  MAX_POINTS,
  MAX_PRIMS,
  type PrimOpts,
  type ShapeOpts,
  shownSibling,
  SNAP_OMEGA,
} from "./types.js"

/**
 * WebGPU device, pipeline, instance/polyline/mask buffers, global listener lifecycle,
 * per-frame layout caching, springs, morphs, and primitive emission.
 */
export abstract class GpuSurface {
  protected readonly panels = new Set<GpuPanelBinding>()
  private canvas: HTMLCanvasElement | null = null
  private device: any = null
  private context: any = null
  private format = "bgra8unorm"
  private pipeline: any = null
  private primBuffer: any = null
  private viewBuffer: any = null
  private labelTexture: any = null
  private bindGroup: any = null
  readonly atlas: LabelAtlas

  private readonly data = new Float32Array(MAX_PRIMS * FLOATS_PER_PRIM)
  private readonly prevData = new Float32Array(MAX_PRIMS * FLOATS_PER_PRIM)
  private primCount = 0
  private prevPrimCount = -1
  /** Polyline vertices (viewport px) that line primitives index into. */
  private readonly points = new Float32Array(MAX_POINTS * 2)
  private readonly prevPoints = new Float32Array(MAX_POINTS * 2)
  private pointCount = 0
  private prevPointCount = -1
  private pointBuffer: any = null
  private maskBuffer: any = null
  private readonly masks = new Float32Array(MAX_MASKS * MASK_FLOATS)
  private maskCount = 0

  /** Index + 1 of the mask clipping the current panel's content; 0 for none. */
  curMask = 0
  /** This frame's time, so the overlay and the DOM sample a morph at the same moment. */
  frameNow = 0

  /** Point lists easing from where they were toward new targets, like the DOM's `d` and transform transitions. */
  private readonly morphs = new WeakMap<
    object,
    { from: number[]; to: number[]; shown: number[]; p: Spring; w: number; h: number }
  >()
  private prevCanvasW = 0
  private prevCanvasH = 0

  private initializing: Promise<boolean> | null = null
  private supported = false
  private failed = false
  private rafId = 0
  private sleeping = true
  private dirty = true
  private settleFrames = 0
  private lastTick = 0
  private frameCount = 0
  private skippedFrames = 0
  private listenersAttached = false
  private listenerAbort: AbortController | null = null
  private docMo: MutationObserver | null = null
  protected reducedMotion = false
  private readonly viewData = new Float32Array(4)

  protected styleVersion = 1
  protected layoutVersion = 1
  /** Token transitions running on each panel, by property (`transitionrun` minus end/cancel). */
  protected readonly tokenRuns = new Map<GpuPanelBinding, Map<string, number>>()
  protected tokenEventAt = 0
  private readonly pillAnchors = new WeakMap<
    Edges,
    { el: Element; left: number; right: number; top: number }
  >()
  protected readonly openUntil = new WeakMap<GpuPanelBinding, number>()
  private readonly rectCache = new WeakMap<
    Element,
    { ox: number; oy: number; w: number; h: number; key: number; subKey: number }
  >()

  curActiveEl: Element | null = null
  curFocusVisible = false
  curPanelHovered = false
  curSubHovered = false
  /** Whether the pointer has one of the panel's rows (and keys haven't taken over since). */
  curPointerRow = false
  /** The panel being drawn marks focus with its lens: the per-level washes step aside. */
  curLens = false

  protected curPanelRect: DOMRect | null = null
  protected curPanelScrollTop = 0
  curLayoutKey = 0
  curBypassRectCache = false

  curClip: Clip = [0, 0, 0, 0]
  curScale = 2
  curTokens!: PanelThemeTokens
  /** Panel opacity (CSS open/close fades), applied to every primitive of the current panel. */
  curAlpha = 1
  /** Text drawn this frame, and in the last one finished (see `KnobsGpuDiagnostics.lastTexts`). */
  frameTexts: string[] = []
  lastTexts: readonly string[] = []
  curDt = 0
  curReduced = false
  curLocks: ReadonlyMap<HTMLElement, HTMLElement> | undefined
  /** The current row's selection wash (0…1), which its hover wash gives way to. */
  curSelected = 0
  /** Small eased scalars keyed by an object and a slot (e.g. a row's "hover" or "focus"). */
  protected readonly eased = new WeakMap<object, Map<string, Spring>>()
  easeMoving = false
  private readonly backdrops = new Map<GpuPanelBinding, HTMLElement>()

  constructor(readonly doc: Document) {
    this.atlas = new LabelAtlas(doc)
    this.publishDiagnostics()
  }

  protected get win(): Window {
    return this.doc.defaultView!
  }

  protected abstract buildScene(dt: number, scale: number, reducedGlobal: boolean): boolean

  protected resetFrame(scale: number) {
    this.primCount = 0
    this.pointCount = 0
    this.maskCount = 0
    this.curScale = scale
    this.atlas.beginFrame()
    this.frameTexts = []
  }

  canPushMask(): boolean {
    return this.maskCount < MAX_MASKS
  }

  pushMask(values: readonly number[]): number {
    if (this.maskCount >= MAX_MASKS) return 0
    this.masks.set(values, this.maskCount * MASK_FLOATS)
    return ++this.maskCount
  }

  private publishDiagnostics() {
    if (!this.doc.defaultView) return
    const s = this
    const isActive = () => s.supported && !s.failed && s.panels.size > 0 && Boolean(s.device)
    this.doc.defaultView.__knobsGpu = {
      get supported() {
        return s.supported
      },
      get active() {
        return isActive()
      },
      get backend() {
        return isActive() ? "webgpu" : "dom"
      },
      get panelCount() {
        return s.panels.size
      },
      get frameCount() {
        return s.frameCount
      },
      get skippedFrames() {
        return s.skippedFrames
      },
      get sleeping() {
        return s.sleeping
      },
      get lastInstanceCount() {
        return s.primCount
      },
      get lastTexts() {
        return [...s.lastTexts]
      },
      forceDeviceLoss: () => {
        try {
          s.device?.destroy()
        } catch {}
      },
      wake: () => s.wake(),
    }
  }

  register(panel: GpuPanelBinding): () => void {
    this.panels.add(panel)
    if (!panel.inline && !("restored" in panel.root.dataset) && !("morphing" in panel.root.dataset))
      this.openUntil.set(panel, performance.now() + 220)
    panel.root.dataset.renderer = "gpu"
    this.attachGlobalListeners()
    const ro = new ResizeObserver(() => {
      this.wake()
    })
    ro.observe(panel.root)
    ro.observe(panel.body)
    if (panel.pinned) ro.observe(panel.pinned)
    ro.observe(panel.presetStrip.track)
    const mo = new MutationObserver(() => {
      this.styleVersion++
      this.wake()
    })
    mo.observe(panel.root, {
      attributes: true,
      attributeFilter: [
        "data-knobs-theme",
        "data-appearance",
        "data-density",
        "data-preset",
        "style",
      ],
    })
    // Token changes glide as CSS transitions on the panel; while any runs, every frame reads the
    // in-between tokens and fresh rects, then the loop can sleep again.
    const onTokenEvent = (event: TransitionEvent) => {
      const name = event.propertyName
      if (event.target !== panel.root || !name.startsWith("--kt-")) return
      this.tokenEventAt = performance.now()
      let runs = this.tokenRuns.get(panel)
      if (!runs) this.tokenRuns.set(panel, (runs = new Map()))
      const n = (runs.get(name) ?? 0) + (event.type === "transitionrun" ? 1 : -1)
      if (n > 0) runs.set(name, n)
      else runs.delete(name)
      if (runs.size === 0) {
        this.tokenRuns.delete(panel)
        this.styleVersion++
        if (LAYOUT_TOKENS.has(name)) this.layoutVersion++
      }
      this.wake()
    }
    const tokenEvents = ["transitionrun", "transitionend", "transitioncancel"] as const
    for (const type of tokenEvents) panel.root.addEventListener(type, onTokenEvent)
    void this.ensureInitialized().then((ok) => {
      if (!this.panels.has(panel)) return
      panel.root.dataset.gpuActive = ok ? "true" : "false"
      this.publishDiagnostics()
      if (ok) this.wake()
    })
    return () => {
      ro.disconnect()
      mo.disconnect()
      for (const type of tokenEvents) panel.root.removeEventListener(type, onTokenEvent)
      this.tokenRuns.delete(panel)
      this.panels.delete(panel)
      this.backdrops.get(panel)?.remove()
      this.backdrops.delete(panel)
      delete panel.root.dataset.gpuActive
      delete panel.root.dataset.renderer
      if (this.panels.size === 0) {
        if (this.rafId) this.win.cancelAnimationFrame(this.rafId)
        this.rafId = 0
        this.sleeping = true
        this.detachGlobalListeners()
        this.teardownGpu()
        this.publishDiagnostics()
      } else {
        this.publishDiagnostics()
        this.wake()
      }
    }
  }

  wake = () => {
    this.dirty = true
    this.settleFrames = 0
    if (!this.rafId && this.panels.size > 0 && this.device && !this.failed) {
      this.sleeping = false
      this.lastTick = performance.now()
      this.rafId = this.win.requestAnimationFrame(this.tick)
    }
  }

  private attachGlobalListeners() {
    if (this.listenersAttached) return
    this.listenersAttached = true
    const abort = new AbortController()
    this.listenerAbort = abort
    const { signal } = abort
    const win = this.win
    const bumpLayout = () => {
      this.layoutVersion++
      this.wake()
    }
    win.addEventListener("scroll", this.wake, { capture: true, passive: true, signal })
    win.addEventListener("resize", bumpLayout, { passive: true, signal })
    // knobs/ui splits announce panes resizing, collapsing and sliding.
    this.doc.addEventListener("knobs-layout", bumpLayout, { signal })
    win.visualViewport?.addEventListener("resize", bumpLayout, { passive: true, signal })
    win.visualViewport?.addEventListener("scroll", this.wake, { passive: true, signal })
    this.doc.addEventListener("pointermove", this.onDocPointer, { passive: true, signal })
    for (const ev of ["pointerdown", "pointerup", "focusin", "focusout", "keydown"] as const) {
      this.doc.addEventListener(ev, this.wake, { capture: true, passive: true, signal })
    }
    const mq = win.matchMedia?.("(prefers-reduced-motion: reduce)")
    this.reducedMotion = mq?.matches ?? false
    mq?.addEventListener?.(
      "change",
      () => {
        this.reducedMotion = mq.matches
        this.wake()
      },
      { signal },
    )
    const docMo = new MutationObserver(() => {
      this.styleVersion++
      this.wake()
    })
    docMo.observe(this.doc.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-knobs-theme", "style", "class"],
    })
    if (this.doc.head) {
      docMo.observe(this.doc.head, {
        childList: true,
        subtree: true,
        characterData: true,
      })
    }
    this.docMo = docMo
  }

  private detachGlobalListeners() {
    if (!this.listenersAttached) return
    this.listenersAttached = false
    this.listenerAbort?.abort()
    this.listenerAbort = null
    this.docMo?.disconnect()
    this.docMo = null
  }

  private teardownGpu() {
    this.canvas?.remove()
    this.canvas = null
    this.context = null
    this.atlas.detach()
    const dev = this.device
    this.device = null
    this.pipeline = null
    this.bindGroup = null
    for (const res of [
      this.primBuffer,
      this.viewBuffer,
      this.pointBuffer,
      this.maskBuffer,
      this.labelTexture,
    ]) {
      try {
        res?.destroy?.()
      } catch {}
    }
    this.primBuffer = null
    this.viewBuffer = null
    this.pointBuffer = null
    this.maskBuffer = null
    this.labelTexture = null
    try {
      dev?.destroy?.()
    } catch {}
    this.prevPrimCount = -1
    this.prevPointCount = -1
    this.prevCanvasW = 0
    this.prevCanvasH = 0
  }

  private onDocPointer = (e: PointerEvent) => {
    if (!this.sleeping && this.rafId) {
      this.dirty = true
      this.settleFrames = 0
      return
    }
    for (const p of this.panels) {
      const r = p.root.getBoundingClientRect()
      if (
        e.clientX >= r.left - 24 &&
        e.clientX <= r.right + 24 &&
        e.clientY >= r.top - 24 &&
        e.clientY <= r.bottom + 24
      ) {
        this.wake()
        return
      }
    }
  }

  private async ensureInitialized(): Promise<boolean> {
    if (this.device && !this.failed) {
      this.ensureCanvas()
      return true
    }
    if (this.initializing) return this.initializing
    this.initializing = this.initWebGpu()
    const ok = await this.initializing
    this.initializing = null
    return ok
  }

  private ensureCanvas() {
    if (!this.canvas || !this.doc.body.contains(this.canvas)) {
      const c = this.doc.createElement("canvas")
      c.className = "knobs-gpu-canvas"
      c.dataset.knobsGpu = ""
      c.setAttribute("aria-hidden", "true")
      c.style.cssText =
        "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147480002;display:block;"
      this.doc.body.append(c)
      this.canvas = c
      this.context = null
    }
    // After a lost device the canvas stays, but its context must be configured for the new one.
    if (this.device && !this.context) {
      const ctx = (this.canvas as any).getContext("webgpu")
      ctx?.configure({ device: this.device, format: this.format, alphaMode: "premultiplied" })
      this.context = ctx
    }
  }

  private async initWebGpu(): Promise<boolean> {
    try {
      const nav = this.win.navigator as any
      const adapter = await nav?.gpu?.requestAdapter({ powerPreference: "high-performance" })
      if (!adapter) throw new Error("No WebGPU adapter")
      this.supported = true
      this.failed = false
      if (this.panels.size === 0) return false
      const device = await adapter.requestDevice()
      if (this.panels.size === 0) {
        try {
          device.destroy?.()
        } catch {}
        return false
      }
      this.device = device

      device.lost.then(() => {
        if (this.device !== device) return
        this.device = null
        this.context = null
        this.setAllPanelsActive(false)
        if (this.rafId) this.win.cancelAnimationFrame(this.rafId)
        this.rafId = 0
        this.sleeping = true
        this.publishDiagnostics()
        if (this.panels.size > 0) {
          setTimeout(() => {
            if (this.panels.size > 0)
              void this.ensureInitialized().then((ok) => {
                this.setAllPanelsActive(ok)
                if (ok) this.wake()
              })
          }, 150)
        }
      })

      this.format = nav.gpu.getPreferredCanvasFormat?.() ?? "bgra8unorm"
      const shaderModule = device.createShaderModule({ code: panelWgsl })
      const bindGroupLayout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: 1 | 2, buffer: { type: "read-only-storage" } },
          { binding: 1, visibility: 1 | 2, buffer: { type: "uniform" } },
          { binding: 2, visibility: 2, texture: { sampleType: "float" } },
          { binding: 3, visibility: 2, sampler: { type: "filtering" } },
          { binding: 4, visibility: 2, buffer: { type: "read-only-storage" } },
          { binding: 5, visibility: 1 | 2, buffer: { type: "read-only-storage" } },
        ],
      })
      this.pipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
        vertex: { module: shaderModule, entryPoint: "vs_main" },
        fragment: {
          module: shaderModule,
          entryPoint: "fs_main",
          targets: [
            {
              format: this.format,
              blend: {
                color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
              },
            },
          ],
        },
        primitive: { topology: "triangle-list" },
      })

      this.primBuffer = device.createBuffer({
        size: MAX_PRIMS * FLOATS_PER_PRIM * 4,
        usage: 0x80 | 0x08,
      })
      this.viewBuffer = device.createBuffer({ size: 16, usage: 0x40 | 0x08 })
      this.pointBuffer = device.createBuffer({ size: MAX_POINTS * 8, usage: 0x80 | 0x08 })
      this.maskBuffer = device.createBuffer({
        size: MAX_MASKS * MASK_FLOATS * 4,
        usage: 0x80 | 0x08,
      })
      this.labelTexture = device.createTexture({
        size: [ATLAS_SIZE, ATLAS_SIZE],
        format: "rgba8unorm",
        usage: 0x04 | 0x02 | 0x10,
      })
      const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" })
      this.bindGroup = device.createBindGroup({
        layout: bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: this.primBuffer } },
          { binding: 1, resource: { buffer: this.viewBuffer } },
          { binding: 2, resource: this.labelTexture.createView() },
          { binding: 3, resource: sampler },
          { binding: 4, resource: { buffer: this.pointBuffer } },
          { binding: 5, resource: { buffer: this.maskBuffer } },
        ],
      })

      this.atlas.clear()
      this.dirty = true
      this.ensureCanvas()
      this.setAllPanelsActive(true)
      this.publishDiagnostics()
      this.wake()
      return true
    } catch {
      this.supported = false
      this.failed = true
      this.setAllPanelsActive(false)
      this.publishDiagnostics()
      return false
    }
  }

  private setAllPanelsActive(active: boolean) {
    for (const p of this.panels) p.root.dataset.gpuActive = active ? "true" : "false"
  }

  pushPrim(o: PrimOpts) {
    if (this.primCount >= MAX_PRIMS) return
    let { x, y, w, h } = o
    // Boxes land on whole device pixels, as Chrome snaps layout boxes when it paints them.
    if (o.kind <= 4 && w >= 1 && h >= 1) {
      const s = this.curScale
      const x0 = Math.round(x * s) / s
      const y0 = Math.round(y * s) / s
      w = Math.round((x + w) * s) / s - x0
      h = Math.round((y + h) * s) / s - y0
      x = x0
      y = y0
    }
    const clip = o.clip ?? this.curClip
    const uv = o.corners ?? o.uv
    const c2 = o.color2
    const c3 = o.aux2
    const aux = o.aux
    const d = this.data
    const b = this.primCount++ * FLOATS_PER_PRIM
    d[b] = x
    d[b + 1] = y
    d[b + 2] = w
    d[b + 3] = h
    d[b + 4] = clip[0]
    d[b + 5] = clip[1]
    d[b + 6] = clip[2]
    d[b + 7] = clip[3]
    d[b + 8] = uv ? uv[0] : 0
    d[b + 9] = uv ? uv[1] : 0
    d[b + 10] = uv ? uv[2] : 1
    d[b + 11] = uv ? uv[3] : 1
    d[b + 12] = o.color[0]
    d[b + 13] = o.color[1]
    d[b + 14] = o.color[2]
    d[b + 15] = o.color[3] * this.curAlpha
    d[b + 16] = c2 ? c2[0] : 1
    d[b + 17] = c2 ? c2[1] : 1
    d[b + 18] = c2 ? c2[2] : 1
    d[b + 19] = (c2 ? c2[3] : 0) * this.curAlpha
    d[b + 20] = o.radius ?? 0
    d[b + 21] = o.strokeWidth ?? 0
    d[b + 22] = o.glowOrBlur ?? 0
    d[b + 23] = o.kind
    d[b + 24] = o.blurX ?? 0
    d[b + 25] = o.blurY ?? 0
    d[b + 26] = o.turn ?? 0
    d[b + 27] = (o.corners ? 1 : 0) + 2 * this.curMask
    d[b + 28] = o.p0 ?? 0
    d[b + 29] = o.p1 ?? 0
    d[b + 30] = o.p2 ?? 0
    d[b + 31] = o.p3 ?? 0
    d[b + 32] = aux ? aux[0] : 0
    d[b + 33] = aux ? aux[1] : 0
    d[b + 34] = aux ? aux[2] : 0
    d[b + 35] = aux ? aux[3] : 0
    d[b + 36] = c3 ? c3[0] : 1
    d[b + 37] = c3 ? c3[1] : 1
    d[b + 38] = c3 ? c3[2] : 1
    d[b + 39] = (c3 ? c3[3] : 0) * this.curAlpha
    const more = o.more
    d[b + 40] = more ? more[0] : 0
    d[b + 41] = more ? more[1] : 0
    d[b + 42] = more ? more[2] : 0
    d[b + 43] = more ? more[3] : 0
  }

  /** A stroke through `pts` (x,y pairs in viewport px), round-capped like SVG's. */
  pushLine(pts: readonly number[], color: Rgba, width: number, clip?: Clip, blur = 0) {
    const n = pts.length >> 1
    if (n < 2 || this.pointCount + n > MAX_POINTS) return
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i]!)
      x1 = Math.max(x1, pts[i]!)
      y0 = Math.min(y0, pts[i + 1]!)
      y1 = Math.max(y1, pts[i + 1]!)
    }
    this.points.set(pts, this.pointCount * 2)
    const pad = width + 1
    this.pushPrim({
      x: x0 - pad,
      y: y0 - pad,
      w: x1 - x0 + pad * 2,
      h: y1 - y0 + pad * 2,
      clip,
      color,
      strokeWidth: width,
      kind: 8,
      blurX: blur,
      p0: this.pointCount,
      p1: n,
    })
    this.pointCount += n
  }

  /** A filled area under `pts` down to `baseY`, fading vertically by `fade` (shader kind 12). */
  pushArea(
    pts: readonly number[],
    topY: number,
    baseY: number,
    fade: number,
    color: Rgba,
    clip?: Clip,
  ): boolean {
    const n = pts.length >> 1
    if (n < 2 || this.pointCount + n > MAX_POINTS) return false
    this.points.set(pts, this.pointCount * 2)
    this.pushPrim({
      x: pts[0]!,
      y: topY,
      w: pts[pts.length - 2]! - pts[0]!,
      h: baseY - topY,
      clip,
      color,
      kind: 12,
      p0: this.pointCount,
      p1: n,
      p2: baseY,
      p3: fade,
    })
    this.pointCount += n
    return true
  }

  /** A gradient strip from its samples (see shader kind 13), `inset` in from each end. */
  pushRamp(
    r: DOMRect,
    samples: readonly number[],
    inset: number,
    radius: number,
    alpha: number,
    rim: Rgba,
    clip?: Clip,
  ) {
    const n = Math.floor(samples.length / 3)
    if (n < 2 || this.pointCount + n * 2 > MAX_POINTS) return
    const base = this.pointCount
    const pts = this.points
    for (let i = 0; i < n; i++) {
      const o = (base + i * 2) * 2
      pts[o] = samples[i * 3]!
      pts[o + 1] = samples[i * 3 + 1]!
      pts[o + 2] = samples[i * 3 + 2]!
      pts[o + 3] = 0
    }
    this.pointCount += n * 2
    this.pushPrim({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      clip,
      color: [1, 1, 1, alpha],
      color2: rim,
      radius,
      kind: 13,
      p0: base,
      p1: n,
      p2: inset,
    })
  }

  /** A shape with an outer (ring > 0) or inner (ring < 0) ring, drop shadow and glow. */
  shape(o: ShapeOpts) {
    this.pushPrim({
      x: o.x,
      y: o.y,
      w: o.w,
      h: o.h,
      clip: o.clip,
      color: o.fill,
      color2: o.ringColor ?? [0, 0, 0, 0],
      radius: o.radius,
      strokeWidth: o.ring ?? 0,
      glowOrBlur: o.glow ?? 0,
      kind: 10,
      blurX: o.smear?.[0] ?? 0,
      blurY: o.smear?.[1] ?? 0,
      p0: (o.shadow?.[0] ?? 0) * this.curAlpha,
      p1: o.shadow?.[1] ?? 0,
      p2: o.shadow?.[2] ?? 0,
      aux2: o.glowColor,
    })
  }

  /**
   * Eases a list of numbers toward `target` on the fill spring, the way the DOM transitions the
   * same geometry (`d`, `transform`, `left`); snaps on drags, resizes and reduced motion.
   */
  morph(
    key: object,
    target: readonly number[],
    delay: number,
    snap: boolean,
    box: DOMRect,
  ): number[] {
    let m = this.morphs.get(key)
    const resized = m && (Math.abs(m.w - box.width) > 0.5 || Math.abs(m.h - box.height) > 0.5)
    if (!m || snap || resized || this.curReduced || m.to.length !== target.length) {
      const fresh = [...target]
      m ??= {
        from: fresh,
        to: fresh,
        shown: fresh,
        p: new Spring(1, FILL.omega, FILL.zeta),
        w: 0,
        h: 0,
      }
      m.from = m.to = m.shown = fresh
      m.p.snap(1)
      m.w = box.width
      m.h = box.height
      this.morphs.set(key, m)
      return m.shown
    }
    if (target.some((v, i) => v !== m.to[i])) {
      m.from = m.shown
      m.to = [...target]
      m.p.snap(0).set(1, delay)
    }
    m.p.omega = this.curTokens.fillOmega / clamp(this.curTokens.blurStrength, 0.1, 2)
    m.p.zeta = this.curTokens.fillZeta
    m.p.step(this.curDt)
    if (!m.p.resting) this.easeMoving = true
    const k = m.p.x
    const { from, to } = m
    m.shown = to.map((v, i) => from[i]! + (v - from[i]!) * k)
    return m.shown
  }

  /** How fast each of a morph's points moves now (its units per second), 0 at rest. */
  morphVelocity(key: object, i: number): number {
    const m = this.morphs.get(key)
    if (!m || m.p.resting) return 0
    return ((m.to[i] ?? 0) - (m.from[i] ?? 0)) * m.p.v
  }

  /** --k-rim-width in CSS px, on whole device pixels (at least one), so hairlines stay crisp. */
  hairline(tokens: PanelThemeTokens = this.curTokens): number {
    return Math.max(1, Math.round(tokens.rimWidth * this.curScale)) / this.curScale
  }

  /**
   * The canvas can't sample the page, so each panel gets a backdrop-filter element just under the
   * canvas, kept on the panel's rect: the blur shows through the translucent card drawn above it.
   */
  placeBackdrop(
    panel: GpuPanelBinding,
    rect?: DOMRect,
    clip?: Clip,
    radius = 0,
    glass = 0,
    tone = 1,
  ) {
    let el = this.backdrops.get(panel)
    if (!el) {
      if (!rect || glass <= 0.001) return
      el = this.doc.createElement("div")
      el.className = "knobs-gpu-backdrop"
      el.setAttribute("aria-hidden", "true")
      this.backdrops.set(panel, el)
    }
    if (!el.isConnected) {
      if (this.canvas?.isConnected) this.canvas.before(el)
      else this.doc.body.append(el)
    }
    let css = "display:none"
    if (rect && clip && glass > 0.001) {
      const inset = [
        clip[1] - rect.top,
        rect.right - clip[2],
        rect.bottom - clip[3],
        clip[0] - rect.left,
      ]
      const filter = `blur(${(glass * 24).toFixed(2)}px) saturate(${(1 + glass * 0.8).toFixed(3)}) brightness(${(1 + (tone - 1) * glass).toFixed(3)})`
      css =
        `position:fixed;left:0;top:0;z-index:2147480002;pointer-events:none;` +
        `width:${rect.width}px;height:${rect.height}px;transform:translate(${rect.left}px,${rect.top}px);` +
        `border-radius:${radius}px;opacity:${this.curAlpha.toFixed(3)};` +
        `clip-path:inset(${inset.map((v) => `${Math.max(0, v)}px`).join(" ")});` +
        `-webkit-backdrop-filter:${filter};backdrop-filter:${filter};`
    }
    if (el.dataset.css !== css) {
      el.dataset.css = css
      el.style.cssText = css
    }
  }

  /** Springs a per-object scalar toward `target`; keeps the frame loop awake until it settles. */
  ease(key: object, slot: string, target?: number, omega = 28, zeta = 1, eps = 0.005): number {
    let slots = this.eased.get(key)
    if (!slots) this.eased.set(key, (slots = new Map()))
    let sp = slots.get(slot)
    if (!sp) {
      sp = new Spring(target ?? 0, omega, zeta, eps)
      slots.set(slot, sp)
    }
    target ??= sp.target
    if (omega >= SNAP_OMEGA) {
      sp.snap(target)
      return sp.x
    }
    sp.omega = omega
    sp.zeta = zeta
    sp.eps = eps
    sp.set(target).step(this.curDt)
    if (!sp.resting) this.easeMoving = true
    return sp.x
  }

  /**
   * Carries a pill along when layout moves its selected button (a token transition, a resize), so
   * only a change of selection animates, as in the DOM, which snaps its pills on resize.
   */
  carry(pe: Edges, el: Element, left: number, right: number, y?: Spring, top = 0) {
    const prev = this.pillAnchors.get(pe)
    this.pillAnchors.set(pe, { el, left, right, top })
    if (!prev || prev.el !== el) return
    if (left !== prev.left || right !== prev.right) pe.shift(left - prev.left, right - prev.right)
    if (y && top !== prev.top) {
      y.x += top - prev.top
      y.target += top - prev.top
    }
  }

  rectOf(el: HTMLElement | SVGElement, subKey = 0): DOMRect {
    const pRect = this.curPanelRect
    if (
      !pRect ||
      this.curBypassRectCache ||
      (el instanceof HTMLElement && el.style.transform !== "")
    ) {
      return el.getBoundingClientRect()
    }
    const key = this.curLayoutKey
    const hit = this.rectCache.get(el)
    if (hit && hit.key === key && hit.subKey === subKey) {
      const left = pRect.left + hit.ox
      const top = pRect.top + hit.oy - this.curPanelScrollTop
      return {
        left,
        top,
        right: left + hit.w,
        bottom: top + hit.h,
        width: hit.w,
        height: hit.h,
        x: left,
        y: top,
        toJSON() {},
      } as DOMRect
    }
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) {
      this.rectCache.set(el, {
        ox: r.left - pRect.left,
        oy: r.top - pRect.top + this.curPanelScrollTop,
        w: r.width,
        h: r.height,
        key,
        subKey,
      })
    }
    return r
  }

  isHovered(el: Element): boolean {
    return this.curSubHovered && el.matches(":hover")
  }

  isFocused(el: Element): boolean {
    return this.curFocusVisible && this.curActiveEl === el
  }

  hasFocusVisible(el: Element): boolean {
    return this.curFocusVisible && this.curActiveEl !== null && el.contains(this.curActiveEl)
  }

  /** From `from` (label) to `to` (text) as `el` turns hot, eased like the DOM's 0.15 s colour transitions. */
  hot(el: object, on: boolean, from = this.curTokens.label, to = this.curTokens.text): Rgba {
    return cssMix(to, from, this.ease(el, "hot", on ? 1 : 0, 30))
  }

  /** Hint mode dims what the typed code no longer matches, over the DOM's 0.1 s. */
  missed(el: Element, hinting: boolean): number {
    return this.ease(
      el,
      "hint",
      hinting && el.classList.contains("knobs-hint-miss") ? this.curTokens.disabledOpacity : 1,
      40,
    )
  }

  /** How far an arriving or leaving node has revealed (its opacity while the reveal runs). */
  presence(el: HTMLElement): number {
    if (el.dataset.tabOpacity !== undefined) return Number(el.dataset.tabOpacity)
    if (el.dataset.presence === undefined && !isRevealing(el)) return 1
    return Number(getComputedStyle(el).opacity) || 0
  }

  /** A control's hover/press wash, faded in and out over the DOM's 0.15 s. */
  wash(el: object, on: boolean): number {
    return this.ease(el, "wash", on ? 1 : 0, this.hoverOmega(on))
  }

  /** A spring as quick as the hover tokens: --k-hover-in on the way in, --k-hover-out out. */
  hoverOmega(on: boolean): number {
    const ms = on ? this.curTokens.hoverIn : this.curTokens.hoverOut
    return ms <= 1 ? SNAP_OMEGA : 4500 / ms
  }

  /** Square inside its card, except the card's own rounded corners on the first and last rows. */
  rowCorners(row: HTMLElement, open = false): Corners {
    const r = this.curTokens.flat ? 0 : this.curTokens.radius
    if (this.curTokens.rowGap > 0) return open ? [r, r, 0, 0] : [r, r, r, r]
    // A spring's sliders sit inside its row, beside the curve: only their left corners can round.
    const item = row.parentElement?.classList.contains("knobs-card")
      ? row
      : row.closest<HTMLElement>(".knobs-card > *")
    if (!item) return [0, 0, 0, 0]
    const inner = item !== row
    const first = !shownSibling(item, -1) && !(inner && shownSibling(row, -1)) ? r : 0
    const last = !shownSibling(item, 1) && !(inner && shownSibling(row, 1)) && !open ? r : 0
    return inner ? [first, 0, 0, last] : [first, first, last, last]
  }

  /**
   * A box stretched `x` px past an end across and `y` px down or up, about the far ends, and
   * (`thin`, stretched along x) thinner down, as drawStretch scales it in the DOM.
   */
  stretchRect(r: DOMRect, x: number, y: number, thin: boolean): DOMRect {
    if (x === 0 && y === 0) return r
    const sx = stretchOf(x, r.width)
    const w = r.width * sx.scale
    if (thin) {
      const h = r.height * thinOf(sx.scale)
      return new DOMRect(sx.anchor ? r.right - w : r.left, r.top + (r.height - h) / 2, w, h)
    }
    const sy = stretchOf(y, r.height)
    const h = r.height * sy.scale
    return new DOMRect(sx.anchor ? r.right - w : r.left, sy.anchor ? r.bottom - h : r.top, w, h)
  }

  stretch(row: HTMLElement, r: DOMRect, give: number, clip: Clip, body: Clip) {
    const corners = this.rowCorners(row)
    if (give === 0 || r.width <= 0) return { rect: r, corners, clip, sx: 1 }
    const { scale } = stretchOf(give, r.width)
    const round = roundOf(give) * (this.curTokens.flat ? 0 : this.curTokens.radius)
    const c: Corners = [...corners]
    if (give > 0) {
      c[1] = Math.max(c[1], round)
      c[2] = Math.max(c[2], round)
    } else {
      c[0] = Math.max(c[0], round)
      c[3] = Math.max(c[3], round)
    }
    return {
      rect: this.stretchRect(r, give, 0, true),
      corners: c,
      clip: (give > 0
        ? [clip[0], clip[1], Math.max(clip[2], body[2]), clip[3]]
        : [Math.min(clip[0], body[0]), clip[1], clip[2], clip[3]]) as Clip,
      sx: scale,
    }
  }

  /** Whether `el` shows its focus wash: one wash at a time, the pointer's row's while it has one. */
  focusWashed(el: HTMLElement): boolean {
    return this.hasFocusVisible(el) && !(this.curPointerRow && !el.matches(":hover"))
  }

  private isDataUnchanged(canvasW: number, canvasH: number): boolean {
    if (
      this.primCount !== this.prevPrimCount ||
      canvasW !== this.prevCanvasW ||
      canvasH !== this.prevCanvasH ||
      this.atlas.isDirty
    )
      return false
    const len = this.primCount * FLOATS_PER_PRIM
    for (let i = 0; i < len; i++) if (this.data[i] !== this.prevData[i]) return false
    if (this.pointCount !== this.prevPointCount) return false
    for (let i = 0; i < this.pointCount * 2; i++)
      if (this.points[i] !== this.prevPoints[i]) return false
    return true
  }

  protected tick = (now: number) => {
    this.rafId = 0
    if (!this.device || !this.canvas || !this.context || this.panels.size === 0) {
      this.sleeping = true
      this.publishDiagnostics()
      return
    }

    const dt = Math.min(0.05, Math.max(1 / 240, (now - this.lastTick) / 1000))
    this.lastTick = now

    const win = this.win
    const dpr = Math.min(3, Math.max(1, win.devicePixelRatio || 1))
    const cssW = Math.max(1, win.innerWidth)
    const cssH = Math.max(1, win.innerHeight)
    const pixelW = Math.max(1, Math.round(cssW * dpr))
    const pixelH = Math.max(1, Math.round(cssH * dpr))

    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW
      this.canvas.height = pixelH
    }

    this.frameNow = now
    const anyMoving = this.buildScene(dt, dpr, this.reducedMotion)

    if (!this.dirty && !anyMoving && this.isDataUnchanged(pixelW, pixelH)) {
      this.skippedFrames++
      if (++this.settleFrames < 2) this.rafId = win.requestAnimationFrame(this.tick)
      else this.sleeping = true
      this.publishDiagnostics()
      return
    }

    this.dirty = false
    this.settleFrames = 0
    this.frameCount++

    const floatLen = this.primCount * FLOATS_PER_PRIM
    this.prevData.set(this.data.subarray(0, floatLen))
    this.prevPrimCount = this.primCount
    this.prevPoints.set(this.points.subarray(0, this.pointCount * 2))
    this.prevPointCount = this.pointCount
    this.prevCanvasW = pixelW
    this.prevCanvasH = pixelH

    try {
      this.atlas.flush(this.device, this.labelTexture)
      if (floatLen > 0) {
        this.device.queue.writeBuffer(
          this.primBuffer,
          0,
          this.data.buffer,
          this.data.byteOffset,
          floatLen * 4,
        )
      }
      if (this.maskCount > 0)
        this.device.queue.writeBuffer(
          this.maskBuffer,
          0,
          this.masks.buffer,
          this.masks.byteOffset,
          this.maskCount * MASK_FLOATS * 4,
        )
      if (this.pointCount > 0)
        this.device.queue.writeBuffer(
          this.pointBuffer,
          0,
          this.points.buffer,
          this.points.byteOffset,
          this.pointCount * 8,
        )
      this.viewData[0] = cssW
      this.viewData[1] = cssH
      this.viewData[2] = dpr
      this.viewData[3] = now / 1000
      this.device.queue.writeBuffer(this.viewBuffer, 0, this.viewData)

      const encoder = this.device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.context.getCurrentTexture().createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      })
      if (this.primCount > 0) {
        pass.setPipeline(this.pipeline)
        pass.setBindGroup(0, this.bindGroup)
        pass.draw(6, this.primCount, 0, 0)
      }
      pass.end()
      this.device.queue.submit([encoder.finish()])
    } catch {}

    this.publishDiagnostics()
    this.rafId = win.requestAnimationFrame(this.tick)
  }
}
