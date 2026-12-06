/**
 * Pain detail an athlete can attach to a pain note: how bad (severity) and
 * where (body areas). The area keys must match `Area` in
 * supabase/functions/generate-program/sessionRules.ts and the check
 * constraint in supabase/2026-12-pain-detail.sql.
 */

export const PAIN_SEVERITIES = [
  { value: 1, label: 'Mild', hint: 'A twinge — kept going' },
  { value: 2, label: 'Moderate', hint: 'Had to ease off' },
  { value: 3, label: 'Sharp', hint: 'Had to stop' },
]

export const DEFAULT_PAIN_SEVERITY = 2

/** Grouped for the "Where?" picker: joints first, then muscles. */
export const PAIN_AREA_GROUPS = [
  {
    label: 'Joint',
    areas: [
      { key: 'knee', label: 'Knee' },
      { key: 'ankle', label: 'Ankle / foot' },
      { key: 'hip', label: 'Hip' },
      { key: 'back', label: 'Lower back' },
      { key: 'shoulder', label: 'Shoulder' },
      { key: 'elbow', label: 'Elbow' },
      { key: 'wrist', label: 'Wrist' },
      { key: 'neck', label: 'Neck' },
    ],
  },
  {
    label: 'Muscle',
    areas: [
      { key: 'chest', label: 'Chest' },
      { key: 'lats', label: 'Lats / upper back' },
      { key: 'hamstring', label: 'Hamstring' },
      { key: 'quad', label: 'Quad' },
      { key: 'calf', label: 'Calf' },
      { key: 'glute', label: 'Glute' },
      { key: 'groin', label: 'Groin' },
      { key: 'biceps', label: 'Biceps' },
      { key: 'triceps', label: 'Triceps' },
      { key: 'abs', label: 'Abs' },
    ],
  },
]

export const PAIN_AREA_KEYS = PAIN_AREA_GROUPS.flatMap((g) => g.areas.map((a) => a.key))
const LABELS = Object.fromEntries(
  PAIN_AREA_GROUPS.flatMap((g) => g.areas.map((a) => [a.key, a.label])),
)

/** Known keys only, in picker order, no duplicates. */
export function cleanPainAreas(list) {
  const set = new Set((list ?? []).map((v) => String(v).toLowerCase().trim()))
  return PAIN_AREA_KEYS.filter((k) => set.has(k))
}

/** 1–3, or null when not set. */
export function cleanPainSeverity(value) {
  const n = Number(value)
  return n === 1 || n === 2 || n === 3 ? n : null
}

/** "Sharp · Knee, Quad" style summary (empty string when nothing set). */
export function painDetailLabel(severity, areas) {
  const sev = PAIN_SEVERITIES.find((s) => s.value === cleanPainSeverity(severity))
  const where = cleanPainAreas(areas).map((k) => LABELS[k])
  return [sev?.label, where.join(', ')].filter(Boolean).join(' · ')
}
