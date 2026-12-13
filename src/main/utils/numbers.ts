/**
 * 数值边界安全工具：统一防御 NaN / ±Infinity 穿透 Math.max/Math.min/Math.round
 * 导致 better-sqlite3 将 NaN 绑定为 NULL 触发 NOT NULL 约束崩溃。
 */
export function clampFinite(
  value: number,
  min: number,
  max: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback
  if (value < min) return min
  if (value > max) return max
  return value
}

export function clampInt(
  value: number,
  min: number,
  max: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback
  const rounded = Math.round(value)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}

export function round1(val: number): number {
  return Math.round(val * 10) / 10
}

export function round1Nullable(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return null
  return Math.round(val * 10) / 10
}
