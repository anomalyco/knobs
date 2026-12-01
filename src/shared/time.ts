/** Formats a non-negative integer second count as `m:ss` (or `h:mm:ss` at an hour and above). */
export function formatClockSeconds(wholeSeconds: number): string {
  const t = Math.max(0, Math.trunc(wholeSeconds))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = String(t % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}

/** Formats seconds as `m:ss.s` (tenths of a second). */
export function formatTenthsClock(seconds: number): string {
  const t = Math.max(0, Math.round(seconds * 10) / 10)
  const m = Math.floor(t / 60)
  const s = (t - m * 60).toFixed(1).padStart(4, "0")
  return `${m}:${s}`
}
