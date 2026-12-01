import {
  type Field,
  hasValue,
  normalize,
  normalizeField,
  same,
  type Schema,
  type ValueField,
  type Values,
  valueKeys,
  type variantsOf,
} from "./schema.js"

export type VariantsChoice = NonNullable<ReturnType<typeof variantsOf>>
import type { ControlsOptions, GroupPreset, PresetRef } from "./store-types.js"
import type { Variant } from "./variants.js"

/** Single-entry reference-equality cache keyed by `getKey()` (replaces hand-rolled schema caches). */
export function memoBySchema<K, V>(getKey: () => K, compute: (key: K) => V): () => V {
  let cached: { key: K; value: V } | undefined
  return () => {
    const key = getKey()
    if (!cached || cached.key !== key) cached = { key, value: compute(key) }
    return cached.value
  }
}

/** The default chip's label for `scope` (see `LabelOptions.defaultLabel`). */
export const defaultLabelOf = (
  label: string | Readonly<Record<string, string>> | undefined,
  scope: string,
): string | undefined => (typeof label === "object" ? label[scope] : label)

/**
 * The active presets: the panel's (a preset or saved variant), each scope's (see
 * `scopedPresets`) and each group's numbered one.
 */
export interface Base {
  readonly preset: PresetRef | null
  readonly groups: Readonly<Record<string, number>>
  readonly scopes: Readonly<Record<string, PresetRef>>
}

export const NO_BASE: Base = Object.freeze({
  preset: null,
  groups: Object.freeze({}),
  scopes: Object.freeze({}),
})

export const makeBase = (
  preset: PresetRef | null,
  groups: Readonly<Record<string, number>>,
  scopes: Readonly<Record<string, PresetRef>> = {},
): Base =>
  preset === null && Object.keys(groups).length === 0 && Object.keys(scopes).length === 0
    ? NO_BASE
    : Object.freeze({
        preset,
        groups: Object.freeze({ ...groups }),
        scopes: Object.freeze({ ...scopes }),
      })

/** `scopes` with `scope`'s active preset set to `ref` (or forgotten). */
export const withScope = (
  scopes: Readonly<Record<string, PresetRef>>,
  scope: string,
  ref: PresetRef | undefined,
): Readonly<Record<string, PresetRef>> => {
  const { [scope]: _, ...others } = scopes
  return ref ? { ...others, [scope]: ref } : others
}

export const sameRef = (
  a: PresetRef | null | undefined,
  b: PresetRef | null | undefined,
): boolean => a?.kind === b?.kind && a?.id === b?.id

export const sameBase = (a: Base, b: Base): boolean =>
  a === b ||
  (sameRef(a.preset, b.preset) &&
    Object.keys(a.groups).length === Object.keys(b.groups).length &&
    Object.entries(a.groups).every(([g, i]) => b.groups[g] === i) &&
    Object.keys(a.scopes).length === Object.keys(b.scopes).length &&
    Object.entries(a.scopes).every(([s, ref]) => sameRef(ref, b.scopes[s])))

export interface ScopingInfo {
  readonly of: ReadonlyMap<string, string>
  readonly named: readonly string[]
  readonly variants?: string
}

/**
 * Which scope's presets move each value key: a tab or group named in `scopedPresets` (or
 * holding the variants choice), else `""`, the panel's own `presets`. Keys presets leave alone
 * (pinned ones, `inPresets: false`) have none, unless their group has a scope of its own.
 */
export function computeScoping<S extends Schema>(
  schema: S,
  scopedPresets: ControlsOptions<S>["scopedPresets"],
  presetFree: ReadonlySet<string>,
  variantsChoice: VariantsChoice | undefined,
): ScopingInfo {
  const fields = schema as Record<string, Field>
  const groupTab = new Map<string, string>()
  for (const f of Object.values(fields))
    if (f.group !== undefined && f.tab !== undefined && !groupTab.has(f.group))
      groupTab.set(f.group, f.tab)
  const tabOf = (f: Field) => f.tab ?? (f.group !== undefined ? groupTab.get(f.group) : undefined)
  const named = new Set(Object.keys(scopedPresets ?? {}))
  if (named.has("")) throw new Error("A scope needs a nonempty tab or group id.")
  const group = variantsChoice?.field.group
  const variants = variantsChoice
    ? (tabOf(variantsChoice.field) ?? (group !== undefined && named.has(group) ? group : ""))
    : undefined
  if (variants) named.add(variants)
  const of = new Map<string, string>()
  for (const k of valueKeys(schema)) {
    const f = fields[k]!
    if (presetFree.has(k)) {
      if (f.inPresets !== false && f.group !== undefined && named.has(f.group)) of.set(k, f.group)
      continue
    }
    const tab = tabOf(f)
    of.set(
      k,
      tab !== undefined && named.has(tab)
        ? tab
        : f.group !== undefined && named.has(f.group)
          ? f.group
          : "",
    )
  }
  return { of, named: [...named], variants }
}

/** `values` with every key outside `scope` at its default: what its presets and variants hold. */
export function withinScope<S extends Schema>(
  values: Values<S>,
  locked: Values<S>,
  scopeOfKey: ReadonlyMap<string, string>,
  scope: string,
): Values<S> {
  let out: Record<string, unknown> | undefined
  for (const k of Object.keys(locked))
    if (scopeOfKey.get(k) !== scope && !same(values[k], locked[k])) {
      out ??= { ...values }
      out[k] = locked[k]
    }
  return out ? (Object.freeze(out) as Values<S>) : values
}

/** Only `scope`'s keys of `values`: what applying one of its presets or variants writes. */
export function patchInScope<S extends Schema>(
  values: Values<S>,
  scopeOfKey: ReadonlyMap<string, string>,
  scope: string,
): Partial<Values<S>> {
  return Object.fromEntries(
    Object.entries(values).filter(([k]) => scopeOfKey.get(k) === scope),
  ) as Partial<Values<S>>
}

export function buildPresetsForScope<S extends Schema>(
  schema: S,
  locked: Values<S>,
  scoping: ScopingInfo,
  variantsChoice: VariantsChoice | undefined,
  options: Pick<ControlsOptions<S>, "presets" | "scopedPresets">,
  scope: string,
): Readonly<Record<string, Values<S>>> {
  const own = (scope === "" ? options.presets : options.scopedPresets?.[scope]) ?? {}
  const v = scoping.variants === scope ? variantsChoice : undefined
  if (v && Object.hasOwn(own, v.field.value))
    throw new Error(
      `The default variant (${v.field.value}) is the schema's defaults; set its values there.`,
    )
  const ids = [
    ...(v ? v.field.options.filter((o) => o !== v.field.value) : []),
    ...Object.keys(own).filter((id) => !v?.field.options.includes(id)),
  ]
  return Object.freeze(
    Object.fromEntries([
      ["default", locked],
      ...ids.map((id) => {
        if (id === "default" || id === "custom") throw new Error(`Reserved preset id: ${id}`)
        const variant = v?.field.options.includes(id) ? { [v.key]: id } : {}
        return [
          id,
          withinScope(
            normalize(schema, { ...locked, ...variant, ...own[id] }),
            locked,
            scoping.of,
            scope,
          ),
        ]
      }),
    ]),
  ) as Readonly<Record<string, Values<S>>>
}

export function buildGroupPresetsMap<S extends Schema>(
  schema: S,
  locked: Values<S>,
  rawGroupPresets: ControlsOptions<S>["groupPresets"],
): Readonly<Record<string, readonly GroupPreset<Values<S>>[]>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(rawGroupPresets ?? {}).map(([group, list]) => {
        const named = list.flatMap((p) =>
          Object.keys(p.values).filter((k) => Object.hasOwn(schema, k)),
        )
        const covered = new Set(
          (named.length
            ? named
            : Object.keys(schema).filter((k) => schema[k]!.group === group)
          ).filter((k) => hasValue(schema[k]!)),
        )
        return [
          group,
          Object.freeze(
            list.map((p) =>
              Object.freeze({
                name: p.name,
                values: Object.freeze(
                  Object.fromEntries(
                    [...covered].map((k) => [
                      k,
                      normalizeField(
                        schema[k] as ValueField,
                        (p.values as Record<string, unknown>)[k] ?? locked[k],
                      ),
                    ]),
                  ),
                ) as Partial<Values<S>>,
              }),
            ),
          ),
        ]
      }),
    ),
  ) as Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>
}

export interface FieldLabels {
  readonly group: ReadonlyMap<string, string>
  readonly section: ReadonlyMap<string, string>
  readonly groupText: ReadonlyMap<string, string>
  readonly sectionText: ReadonlyMap<string, string>
}

export function collectFieldLabels(schema: Schema): FieldLabels {
  const group = new Map<string, string>()
  const section = new Map<string, string>()
  const groupText = new Map<string, string>()
  const sectionText = new Map<string, string>()
  const first = (map: Map<string, string>, id: string | undefined, text: string | undefined) => {
    if (id !== undefined && text !== undefined && !map.has(id)) map.set(id, text)
  }
  for (const f of Object.values(schema) as Field[]) {
    first(group, f.group, f.groupLabel)
    first(section, f.section, f.sectionLabel)
    first(groupText, f.group, f.groupDescription)
    first(sectionText, f.section, f.sectionDescription)
  }
  return { group, section, groupText, sectionText }
}

export function groupsOutsideScope<S extends Schema>(
  groups: Readonly<Record<string, number>>,
  groupPresets: Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>,
  scopeOfKey: ReadonlyMap<string, string>,
  scope: string,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(groups).filter(
      ([g]) =>
        !(groupPresets[g] ?? []).some((p) =>
          Object.keys(p.values).some((k) => scopeOfKey.get(k) === scope),
        ),
    ),
  )
}

export function validateBase<S extends Schema>(
  b: Base,
  presets: Readonly<Record<string, Values<S>>>,
  scopePresets: ReadonlyMap<string, Readonly<Record<string, Values<S>>>>,
  groupPresets: Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>,
): Base {
  const known = (ref: PresetRef, scope: string) =>
    ref.kind === "variant" ||
    (ref.id !== "default" && Object.hasOwn(scopePresets.get(scope) ?? {}, ref.id))
  const preset =
    b.preset?.kind === "preset" &&
    !(b.preset.id !== "default" && Object.hasOwn(presets, b.preset.id))
      ? null
      : b.preset
  const groups = Object.fromEntries(
    Object.entries(b.groups).filter(([g, i]) => groupPresets[g]?.[i] !== undefined),
  )
  const scopes = Object.fromEntries(
    Object.entries(b.scopes).filter(([s, ref]) => scopePresets.has(s) && known(ref, s)),
  )
  const next = makeBase(preset, groups, scopes)
  return sameBase(next, b) ? b : next
}

const readRef = (raw: unknown): PresetRef | null =>
  raw &&
  typeof raw === "object" &&
  ((raw as PresetRef).kind === "preset" || (raw as PresetRef).kind === "variant") &&
  typeof (raw as PresetRef).id === "string"
    ? Object.freeze({ kind: (raw as PresetRef).kind, id: (raw as PresetRef).id })
    : null

export function parseStoredBase<S extends Schema>(
  raw: unknown,
  presets: Readonly<Record<string, Values<S>>>,
  scopePresets: ReadonlyMap<string, Readonly<Record<string, Values<S>>>>,
  groupPresets: Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>,
  seedsScopes: boolean,
  hasScopeVariant: (scope: string, id: string) => boolean,
): Base {
  if (!raw || typeof raw !== "object") return NO_BASE
  const { preset, groups, scopes } = raw as {
    preset?: unknown
    groups?: unknown
    scopes?: unknown
  }
  let ref = readRef(preset)
  const byGroup =
    groups && typeof groups === "object"
      ? Object.fromEntries(
          Object.entries(groups as Record<string, unknown>).filter((e): e is [string, number] =>
            Number.isInteger(e[1]),
          ),
        )
      : {}
  const byScope: Record<string, PresetRef> = {}
  if (scopes && typeof scopes === "object")
    for (const [s, r] of Object.entries(scopes as Record<string, unknown>)) {
      const found = readRef(r)
      if (found) byScope[s] = found
    }
  if (ref?.kind === "preset" && !Object.hasOwn(presets, ref.id)) {
    for (const [s, list] of scopePresets)
      if (!byScope[s] && ref.id !== "default" && Object.hasOwn(list, ref.id)) byScope[s] = ref
    ref = null
  } else if (ref?.kind === "variant" && seedsScopes) {
    const id = ref.id
    for (const s of scopePresets.keys()) if (!byScope[s] && hasScopeVariant(s, id)) byScope[s] = ref
    ref = null
  }
  return validateBase(makeBase(ref, byGroup, byScope), presets, scopePresets, groupPresets)
}

export function computeBaseValues<S extends Schema>(
  b: Base,
  schema: S,
  locked: Values<S>,
  scopeOfKey: ReadonlyMap<string, string>,
  presetsIn: (scope: string) => Readonly<Record<string, Values<S>>>,
  groupPresets: Readonly<Record<string, readonly GroupPreset<Values<S>>[]>>,
  lists: readonly (readonly Variant<Values<S>>[] | null)[],
): Values<S> {
  const valuesOf = (ref: PresetRef, scope: string, list: readonly Variant<Values<S>>[] | null) => {
    if (ref.kind === "preset") return presetsIn(scope)[ref.id]
    const found = list?.find((v) => v.id === ref.id)
    return found
      ? withinScope(normalize(schema, found.values), locked, scopeOfKey, scope)
      : undefined
  }
  let out: Record<string, unknown> = locked
  if (b.preset) out = valuesOf(b.preset, "", lists[0]!) ?? locked
  const scoped = Object.entries(b.scopes)
  if (scoped.length) {
    out = { ...out }
    scoped.forEach(([s, ref], i) =>
      Object.assign(out, patchInScope(valuesOf(ref, s, lists[i + 1]!) ?? locked, scopeOfKey, s)),
    )
  }
  const groups = Object.entries(b.groups)
  if (groups.length) {
    out = { ...out }
    for (const [g, i] of groups) Object.assign(out, groupPresets[g]?.[i]?.values)
  }
  return Object.freeze(out) as Values<S>
}

export function baseWithoutKeys<S extends Schema>(
  b: Base,
  schema: S,
  scopeOfKey: ReadonlyMap<string, string>,
  keys: readonly string[],
): Base | undefined {
  if (b === NO_BASE) return undefined
  const hit = new Set(keys)
  const allValueKeys = valueKeys(schema)
  const covered = (inside: (k: string) => boolean) => {
    const own = allValueKeys.filter(inside)
    return own.length > 0 && own.every((k) => hit.has(k))
  }
  const fields = schema as Record<string, Field>
  const groups = Object.fromEntries(
    Object.entries(b.groups).filter(([g]) => !covered((k) => fields[k]!.group === g)),
  )
  const kept = Object.fromEntries(
    Object.entries(b.scopes).filter(([s]) => !covered((k) => scopeOfKey.get(k) === s)),
  )
  const preset = b.preset && covered((k) => scopeOfKey.get(k) === "") ? null : b.preset
  const next = makeBase(preset, groups, kept)
  return sameBase(next, b) ? undefined : next
}
