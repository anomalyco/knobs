import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"

const SRC_ROOT = resolve(import.meta.dirname, "../src")

/**
 * Strict topological layer order for `src/`:
 * shared (0) -> tokens (1) -> core (2) -> themes (3) -> ui (4) -> panel (5) -> review (6) -> {react, solid} (7) -> index.ts (8)
 */
const LAYER_RANK: Readonly<Record<string, number>> = {
  shared: 0,
  tokens: 1,
  core: 2,
  themes: 3,
  ui: 4,
  panel: 5,
  review: 6,
  react: 7,
  solid: 7,
  "index.ts": 8,
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...collectSourceFiles(full))
    else if (/\.tsx?$/.test(entry)) out.push(full)
  }
  return out.sort()
}

function resolveRelativeTs(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null
  const base = resolve(dirname(fromFile), spec.replace(/\.jsx?$/, ""))
  for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    try {
      if (statSync(base + ext).isFile()) return base + ext
    } catch {}
  }
  return null
}

const STATIC_IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g

describe("src/ acyclic layer DAG", () => {
  const files = collectSourceFiles(SRC_ROOT)

  it("assigns every src/ directory to a known layer rank and forbids upward cross-layer static imports", () => {
    const violations: string[] = []
    for (const file of files) {
      const rel = relative(SRC_ROOT, file).replaceAll("\\", "/")
      const fromLayer = rel.split("/")[0]!
      const fromRank = LAYER_RANK[fromLayer]
      if (fromRank === undefined) {
        violations.push(`Unknown layer "${fromLayer}" for ${rel}`)
        continue
      }
      const text = readFileSync(file, "utf8")
      for (const match of text.matchAll(STATIC_IMPORT_RE)) {
        const target = resolveRelativeTs(file, match[1]!)
        if (!target) continue
        const targetRel = relative(SRC_ROOT, target).replaceAll("\\", "/")
        const toLayer = targetRel.split("/")[0]!
        const toRank = LAYER_RANK[toLayer]
        if (toRank === undefined) {
          violations.push(`Unknown target layer "${toLayer}" for ${targetRel}`)
          continue
        }
        if (fromLayer !== toLayer && fromRank <= toRank) {
          violations.push(
            `${rel} (${fromLayer}:${fromRank}) -> ${targetRel} (${toLayer}:${toRank})`,
          )
        }
      }
    }
    expect(violations).toEqual([])
  })

  it("contains zero runtime static module cycles anywhere in src/", () => {
    const graph = new Map<string, string[]>()
    for (const file of files) {
      const text = readFileSync(file, "utf8")
      const deps: string[] = []
      for (const match of text.matchAll(STATIC_IMPORT_RE)) {
        if (/^(?:import|export)\s+type\b/.test(match[0].trim())) continue
        const target = resolveRelativeTs(file, match[1]!)
        if (target) deps.push(target)
      }
      graph.set(file, deps)
    }

    const state = new Map<string, 0 | 1 | 2>()
    const stack: string[] = []
    const cycles: string[] = []

    const visit = (node: string) => {
      state.set(node, 1)
      stack.push(node)
      for (const dep of graph.get(node) ?? []) {
        const s = state.get(dep) ?? 0
        if (s === 0) visit(dep)
        else if (s === 1) {
          const idx = stack.indexOf(dep)
          const cycle = [...stack.slice(idx), dep].map((p) => relative(SRC_ROOT, p))
          cycles.push(cycle.join(" -> "))
        }
      }
      stack.pop()
      state.set(node, 2)
    }

    for (const file of files) if (!state.has(file)) visit(file)
    expect(cycles).toEqual([])
  })
})
