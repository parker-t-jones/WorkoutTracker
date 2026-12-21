// Deterministic session-design guard for generate-program.
// Pure TypeScript (no Deno APIs, erasable syntax only) so node can unit-test it:
//   node --test tests/sessionRules.test.js
//
// repairProgram() expands each day's compact `warmup` object (light cardio +
// dynamic drills) into real exercise rows — or builds a warm-up relevant to
// the day's work when the model left it out — then reorders each day into
// coach order (warm-up → power → main → secondary → accessory → core →
// conditioning), drops plyometrics that don't suit the athlete, caps
// same-pattern exercises at 2 per session and interleaves patterns so the
// same one isn't back-to-back. It never invents names: warm-ups and
// replacements come from the client's exercise catalog.

export type Tier =
  | "warmup"
  | "power"
  | "main_compound"
  | "secondary_compound"
  | "accessory"
  | "core"
  | "conditioning"

export type Pattern =
  | "squat"
  | "hinge"
  | "lunge"
  | "horizontal_push"
  | "vertical_push"
  | "horizontal_pull"
  | "vertical_pull"
  | "core"
  | "carry"
  | "biceps"
  | "triceps"
  | "cardio"
  | "other"

export type RulesCatalogEntry = {
  name: string
  modality?: string | null
  movement_pattern?: string | null
  equipment_required?: string | null
  contraindication_tags?: string[] | null
}

export type RulesContext = {
  experience_level?: unknown
  goal?: unknown
  equipment?: unknown
  /** limitations + additional_notes free text */
  limitations?: unknown
  additional_notes?: unknown
  /** adaptive mode: per-exercise performance rows (pain_flagged, athlete_edits …) */
  exercise_performance?: unknown
  /** adaptive mode: prior week (athlete_edit per exercise) */
  prior_week_program?: unknown
  /** "30 min", "45 min" … — sizes the warm-up */
  session_length?: unknown
  /**
   * adaptive mode: pain flags from the last few weeks, built by the app
   * (src/lib/painHistory.js): { name, weeks_ago, severity, areas, status }.
   * status "protected" → that exercise and those areas stay off this week.
   */
  pain_history?: unknown
}

export type RepairResult = {
  program: Record<string, unknown>
  fixes: string[]
  /** Sessions the repair left under the strength minimum (retry feedback). */
  shortfalls: string[]
}

type Ex = Record<string, unknown>

export const MAX_SAME_PATTERN = 2
export const MIN_STRENGTH_EXERCISES = 3
export const MAX_POWER_REPS = 5
export const MAX_POWER_SETS = 4

const TIER_RANK: Record<Tier, number> = {
  warmup: 0,
  power: 1,
  main_compound: 2,
  secondary_compound: 3,
  accessory: 4,
  core: 5,
  conditioning: 6,
}

/** Which tier survives a pattern cap first (main lift beats its primer). */
const KEEP_PRIORITY: Record<Tier, number> = {
  main_compound: 0,
  power: 1,
  secondary_compound: 2,
  accessory: 3,
  core: 4,
  conditioning: 5,
  warmup: 6,
}

const CAPPED_PATTERNS = new Set<Pattern>([
  "squat",
  "hinge",
  "lunge",
  "horizontal_push",
  "vertical_push",
  "horizontal_pull",
  "vertical_pull",
  "core",
  "carry",
  "biceps",
  "triceps",
])

const PATTERN_LABEL: Record<Pattern, string> = {
  squat: "squat",
  hinge: "hinge",
  lunge: "lunge/single-leg",
  horizontal_push: "horizontal push",
  vertical_push: "vertical push",
  horizontal_pull: "horizontal pull",
  vertical_pull: "vertical pull",
  core: "core",
  carry: "carry",
  biceps: "biceps",
  triceps: "triceps",
  cardio: "cardio",
  other: "other",
}

/** Patterns a dropped extra may be swapped toward (same body region). */
const REGION_GROUPS: Pattern[][] = [
  ["squat", "hinge", "lunge"],
  ["horizontal_push", "vertical_push", "horizontal_pull", "vertical_pull"],
]

// ── Name / catalog classification ──────────────────────────────────────────

const WARMUP_RE = /warm-?up|\bmobility\b|\bactivation\b/i

// ── Warm-up library (seeded by supabase/2026-12-warmups.sql) ───────────────
// Dynamic drills only — no static holds before lifting. `region` picks drills
// that suit the day: hips/legs before squats and runs, shoulders/T-spine
// before pressing and swimming.

export type WarmupRegion = "lower" | "upper" | "full"

export const WARMUP_DRILLS: Record<string, { region: WarmupRegion; reps: string; cue: string }> = {
  "Leg Swings": { region: "lower", reps: "10/side", cue: "Hold a wall; front-to-back, then side-to-side" },
  "Walking Knee Hugs": { region: "lower", reps: "8/side", cue: "Pull the knee to your chest and rise onto the toes" },
  "Hip Openers": { region: "lower", reps: "8/side", cue: "Knee up, circle it out to the side (open the gate)" },
  "Ankle Rocks": { region: "lower", reps: "10/side", cue: "Drive the knee over the toes toward a wall, heel down" },
  "90/90 Hip Switches": { region: "lower", reps: "8/side", cue: "Seated, rotate both knees side to side, chest tall" },
  "Walking Lunge with Rotation": { region: "lower", reps: "6/side", cue: "Lunge, then rotate your chest over the front leg" },
  "Squat to Stand": { region: "lower", reps: "8", cue: "Hold your toes, drop the hips, lift the chest, stand" },
  "Arm Circles": { region: "upper", reps: "10 each way", cue: "Small to big circles, forward then backward" },
  "Cross-Body Arm Swings": { region: "upper", reps: "10", cue: "Hug yourself, then swing the arms wide open" },
  "Band Pass-Throughs": { region: "upper", reps: "10", cue: "Wide grip, straight arms over the head and back" },
  "Open Book Rotation": { region: "upper", reps: "8/side", cue: "Side-lying, knees stacked; rotate the top arm open" },
  "Scapular Push-Up": { region: "upper", reps: "10", cue: "Arms straight; let the shoulder blades pinch, then spread" },
  "Wall Slides": { region: "upper", reps: "10", cue: "Back and forearms on the wall, slide up and down" },
  "World's Greatest Stretch": { region: "full", reps: "5/side", cue: "Lunge, elbow to instep, then rotate the arm to the sky" },
  "Inchworm": { region: "full", reps: "6", cue: "Walk the hands out to a plank and back" },
  "Cat-Cow": { region: "full", reps: "8", cue: "On all fours, slowly arch and round the back" },
}

/** Light cardio warm-ups, best first for a lower-body day. */
export const WARMUP_CARDIO = [
  "Air Bike Warm-up",
  "Bike Warm-up",
  "Rower Warm-up",
  "Elliptical Warm-up",
  "Treadmill Warm-up",
  "Cardio Warm-up",
]
/** …and for upper-body / full-body days (rowing warms the whole chain). */
const WARMUP_CARDIO_UPPER = [
  "Rower Warm-up",
  "Air Bike Warm-up",
  "Elliptical Warm-up",
  "Bike Warm-up",
  "Treadmill Warm-up",
  "Cardio Warm-up",
]
/** Jogging-based warm-ups, skipped for knee/ankle pain. */
const IMPACT_WARMUP_RE = /^(cardio warm-?up|treadmill warm-?up)$/i

export const MIN_WARMUP_DRILLS = 2
export const MAX_WARMUP_DRILLS = 4
export const FALLBACK_WARMUP_DRILLS = 3
export const MIN_WARMUP_CARDIO_SEC = 120
export const MAX_WARMUP_CARDIO_SEC = 600

const CONDITIONING_NAME_RE =
  /jump rope|skipping rope|jumping jacks?|high knees|burpee|\bsled\b|battle rope|assault bike|air bike|finisher|conditioning|metcon|mountain climber/i
// Plyometric / ballistic / Olympic. Kettlebell swings are deliberately NOT
// here: they're a ballistic hinge done for reps, not reactive jumping, and
// suit beginners — they stay hinge accessories.
const POWER_RE =
  /\bjump(s|ing)?\b|\bbound(s|ing)?\b|\bhops?\b|\bplyo|\bpogo|\bskater|med(icine)?[ -]?ball (throw|slam|toss|chest pass|scoop)|ball slam|wall ball|\bclean\b|\bsnatch\b|\bjerk\b|clap push/i
const OLYMPIC_RE = /\bclean\b|\bsnatch\b|\bjerk\b/i
const ISOLATION_RE =
  /\bfly\b|\bflyes?\b|\bflies\b|\braises?\b|\bcurls?\b|extension|kickback|pushdown|push-down|face pull|\bshrugs?\b|\bcalf\b|pullover|pull-apart|abduct|adduct|glute bridge|bodyweight squat|wall sit/i

const NAME_PATTERNS: Array<[RegExp, Pattern]> = [
  [/farmer|suitcase carry|\bcarry\b|\bcarries\b|yoke/i, "carry"],
  [/plank|dead bug|crunch|sit-?up|knee raise|leg raise|rollout|bird dog|pallof|hollow|russian twist|woodchop|v-?up|ab wheel|toes to bar|\bslam\b/i, "core"],
  [/split squat|lunge|step-?up|single[- ]leg|pistol|cossack|skater|\bhops?\b|\bbound/i, "lunge"],
  [/broad jump|deadlift|\brdl\b|good morning|hip thrust|glute bridge|swing|\bclean\b|\bsnatch\b|back extension|hyperextension|leg curl|hamstring curl|nordic|pull-through|med(icine)?[ -]?ball (scoop|overhead throw)/i, "hinge"],
  [/squat|leg press|hack|box jump|squat jump|jump squat|tuck jump|\bjumps?\b|leg extension|wall sit|wall ball|pogo/i, "squat"],
  [/pull-?ups?|chin-?ups?|pulldown|pull-down|muscle-?up/i, "vertical_pull"],
  [/\brows?\b|face pull|reverse fly|pull-apart|rear delt/i, "horizontal_pull"],
  [/overhead|shoulder press|military|push press|\bjerk\b|pike|handstand|arnold|lateral raise|front raise|landmine press|z press/i, "vertical_push"],
  [/bench|chest press|push-?up|\bdips?\b|chest fly|\bfly\b|\bflyes?\b|chest pass|floor press/i, "horizontal_push"],
  [/tricep|skull ?crusher|kickback|pushdown|push-down|close[- ]grip/i, "triceps"],
  [/curl/i, "biceps"],
]

const CATALOG_PATTERNS: Record<string, Pattern> = {
  squat: "squat",
  hinge: "hinge",
  lunge: "lunge",
  single_leg: "lunge",
  horizontal_push: "horizontal_push",
  vertical_push: "vertical_push",
  horizontal_pull: "horizontal_pull",
  vertical_pull: "vertical_pull",
  core: "core",
  carry: "carry",
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v)
}

function looseKey(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ")
}

const WARMUP_NAME_KEYS = new Set(
  [...Object.keys(WARMUP_DRILLS), ...WARMUP_CARDIO].map((n) => looseKey(n)),
)

export function isWarmup(ex: Ex, cat?: RulesCatalogEntry | null): boolean {
  const pattern = str(cat?.movement_pattern)
  return (
    WARMUP_RE.test(str(ex.name)) ||
    pattern === "cardio_warmup" ||
    pattern === "warmup_mobility" ||
    WARMUP_NAME_KEYS.has(looseKey(str(ex.name)))
  )
}

function isCardio(ex: Ex, cat?: RulesCatalogEntry | null): boolean {
  return (
    ex.modality === "cardio" ||
    cat?.modality === "cardio" ||
    str(cat?.movement_pattern).startsWith("cardio")
  )
}

export function isPower(ex: Ex): boolean {
  const name = str(ex.name)
  if (CONDITIONING_NAME_RE.test(name) || WARMUP_RE.test(name)) return false
  if (/\brope\b/i.test(name)) return false
  return POWER_RE.test(name)
}

/** Primary movement pattern from name first (specific), then catalog metadata. */
export function classifyPattern(ex: Ex, cat?: RulesCatalogEntry | null): Pattern {
  if (isCardio(ex, cat) || isWarmup(ex, cat)) return "cardio"
  const name = str(ex.name)
  // Single-leg work is its own pattern even when the catalog files it under
  // squat (Bulgarian Split Squat): it isn't a third bilateral squat.
  if (/split squat|lunge|step-?up|single[- ]leg|pistol/i.test(name)) return "lunge"
  const fromCatalog = CATALOG_PATTERNS[str(cat?.movement_pattern)]
  if (fromCatalog && !isPower(ex) && !ISOLATION_RE.test(name)) return fromCatalog
  for (const [re, pattern] of NAME_PATTERNS) {
    if (re.test(name)) return pattern
  }
  if (fromCatalog) return fromCatalog
  return "other"
}

function isMainLiftName(name: string): boolean {
  if (/romanian|\brdl\b|stiff|good morning|hip thrust|\brow\b|deficit push|single|split/i.test(name)) {
    return false
  }
  return /back squat|front squat|safety bar squat|box squat|(conventional |sumo |trap bar |hex bar |barbell )?deadlift|barbell bench|bench press|overhead press|military press|push press|weighted (pull|chin)-?up/i
    .test(name) && !/dumbbell|\bdb\b|machine|smith/i.test(name)
}

/** Tier from name + catalog (session context applied in repairSession). */
export function classifyTier(ex: Ex, cat?: RulesCatalogEntry | null): Tier {
  const name = str(ex.name)
  if (isWarmup(ex, cat)) return "warmup"
  if (isCardio(ex, cat) || CONDITIONING_NAME_RE.test(name)) return "conditioning"
  if (isPower(ex)) return "power"
  const pattern = classifyPattern(ex, cat)
  if (pattern === "core") return "core"
  if (pattern === "biceps" || pattern === "triceps" || pattern === "carry" || pattern === "other") return "accessory"
  if (ISOLATION_RE.test(name)) return "accessory"
  if (isMainLiftName(name)) return "main_compound"
  return "secondary_compound"
}

// ── Athlete context ────────────────────────────────────────────────────────

// Body areas: joints (a sore joint dislikes certain positions) and muscles
// (a strained muscle dislikes being loaded). The same keys are used by the
// app's pain "Where?" picker (src/lib/painAreas.js).
export type Joint = "knee" | "ankle" | "hip" | "back" | "shoulder" | "wrist" | "elbow" | "neck"
export type Muscle =
  | "chest" | "lats" | "hamstring" | "quad" | "calf" | "glute" | "groin" | "biceps" | "triceps" | "abs"
export type Area = Joint | Muscle
const JOINTS: Joint[] = ["knee", "ankle", "hip", "back", "shoulder", "wrist", "elbow", "neck"]
export const ALL_AREAS: Area[] = [
  ...JOINTS,
  "chest", "lats", "hamstring", "quad", "calf", "glute", "groin", "biceps", "triceps", "abs",
]
const AREA_SET = new Set<string>(ALL_AREAS)

const AREA_WORDS: Array<[Area, string]> = [
  ["knee", "knees?|patell\\w*|acl|mcl|menisc\\w*|jumper'?s knee"],
  ["ankle", "ankles?|achilles|shin ?splints?|plantar|feet|foot|heels?"],
  ["hip", "hips?|labrum|si joint|hip flexors?"],
  ["back", "back|spine|spinal|lumbar|discs?|sciatica|herniat\\w*"],
  ["shoulder", "shoulders?|rotator( cuff)?|labral|ac joint|delts?"],
  ["wrist", "wrists?|forearms?|carpal"],
  ["elbow", "elbows?|tennis elbow|golfer'?s elbow"],
  ["neck", "neck|cervical|traps?|trapezius"],
  ["chest", "chest|pecs?|pectorals?"],
  ["lats", "lats?|latissimus|upper back|mid back|rhomboids?"],
  ["hamstring", "hamstrings?|hammy|hammies"],
  ["quad", "quads?|quadriceps"],
  ["calf", "calf|calves|achilles"],
  ["glute", "glutes?|piriformis"],
  ["groin", "groin|adductors?|inner thigh"],
  ["biceps", "biceps?"],
  ["triceps", "triceps?"],
  ["abs", "abs|abdominals?|obliques?|hernia"],
]

const TAG_REGIONS: Record<string, Area[]> = {
  high_knee_strain: ["knee"],
  high_lower_back_load: ["back"],
  high_shoulder_strain: ["shoulder"],
  high_wrist_strain: ["wrist"],
  high_hip_strain: ["hip"],
  high_ankle_strain: ["ankle"],
  high_elbow_strain: ["elbow"],
  high_neck_load: ["neck"],
}

/**
 * Which areas an exercise loads, from its tags plus its movement pattern and
 * name — so AI-added exercises with no tags are still covered. Joints list
 * positions that commonly aggravate them; muscles list what loads them hard.
 */
const RISK_RULES: Array<{ area: Area; patterns?: Pattern[]; name?: RegExp }> = [
  { area: "knee", patterns: ["squat", "lunge"], name: /jump|hop|bound|plyo|sprint|leg extension|step-?up|pistol|wall sit|lunge/i },
  { area: "ankle", name: /jump|hop|bound|plyo|skip|rope|sprint|calf|\brun\b|jog|burpee|lunge/i },
  { area: "hip", patterns: ["lunge"], name: /sumo|cossack|pistol|lateral lunge|side lunge|jump|sprint|knee raise|leg raise|mountain climber|high knee/i },
  { area: "back", name: /deadlift|good morning|bent-?over|clean|snatch|swing|back squat|back extension|hyperextension/i },
  { area: "shoulder", patterns: ["vertical_push", "vertical_pull", "horizontal_push"], name: /\bdip|snatch|handstand|lateral raise|upright row|overhead|swim/i },
  { area: "wrist", name: /push-?up|front squat|clean|snatch|handstand|burpee|\bdip|wrist curl/i },
  { area: "elbow", patterns: ["biceps", "triceps"], name: /curl|skull|pushdown|tricep|\bdip|chin-?up|pull-?up|close[- ]grip/i },
  { area: "neck", name: /shrug|upright row|behind[- ]the[- ]neck|back squat|sit-?up|\bneck/i },
  { area: "chest", patterns: ["horizontal_push"], name: /\bfly|\bdip|\bpec/i },
  { area: "lats", patterns: ["vertical_pull", "horizontal_pull"], name: /pullover|\blat\b/i },
  { area: "hamstring", patterns: ["hinge"], name: /leg curl|hamstring|nordic|sprint/i },
  { area: "quad", patterns: ["squat", "lunge"], name: /leg extension|step-?up|wall sit|jump/i },
  { area: "calf", name: /calf|jump|hop|bound|skip|rope|sprint|\brun\b|jog/i },
  { area: "glute", patterns: ["hinge", "lunge"], name: /hip thrust|glute|bridge|kickback/i },
  { area: "groin", name: /sumo|cossack|lateral lunge|side lunge|adductor|copenhagen/i },
  { area: "biceps", patterns: ["biceps"], name: /curl|chin-?up/i },
  { area: "triceps", patterns: ["triceps"], name: /skull|pushdown|\bdip|close[- ]grip|tricep/i },
  { area: "abs", patterns: ["core"], name: /crunch|sit-?up|leg raise|knee raise|rollout|v-?up|toes[- ]to[- ]bar|russian twist/i },
]

/** Areas an exercise loads (tags ∪ inferred). Running/cardio by name only. */
export function exerciseAreas(ex: Ex, cat?: RulesCatalogEntry | null): Set<Area> {
  const out = new Set<Area>()
  const tags = Array.isArray(cat?.contraindication_tags) ? cat!.contraindication_tags! : []
  for (const t of tags) for (const a of TAG_REGIONS[t] ?? []) out.add(a)
  const name = str(ex.name)
  const pattern = classifyPattern(ex, cat)
  for (const rule of RISK_RULES) {
    if ((rule.patterns && rule.patterns.includes(pattern)) || (rule.name && rule.name.test(name))) {
      out.add(rule.area)
    }
  }
  // Hip thrusts / bridges are glute work, usually fine with a sore hamstring.
  if (/hip thrust|bridge/i.test(name)) out.delete("hamstring")
  // "Leg Curl" is hamstrings, not arms.
  if (/leg curl/i.test(name)) {
    out.delete("biceps")
    out.delete("elbow")
    out.delete("glute")
  }
  return out
}

/** Valid area keys from a stored list (the app's "Where?" picker). */
export function areasFromList(list: unknown): Set<Area> {
  const out = new Set<Area>()
  if (Array.isArray(list)) {
    for (const v of list) {
      const key = str(v).toLowerCase().trim()
      if (AREA_SET.has(key)) out.add(key as Area)
    }
  }
  return out
}

/** Body areas flagged in free text ("no knee issues" is not a flag). */
export function painRegionsFromText(text: string): Set<Area> {
  const out = new Set<Area>()
  const t = text.toLowerCase()
  if (!t.trim() || /^\s*(none|no|n\/?a|nothing|nope)\.?\s*$/.test(t)) return out
  if (/\b(arthritis|joint pain|joints? hurt|hypermobil\w*|osteopor\w*)\b/.test(t)) {
    JOINTS.forEach((r) => out.add(r))
  }
  for (const [region, words] of AREA_WORDS) {
    const re = new RegExp(`\\b(${words})\\b`, "g")
    let m: RegExpExecArray | null
    while ((m = re.exec(t)) !== null) {
      const before = t.slice(Math.max(0, m.index - 30), m.index)
      if (/\b(no|without|never|not|zero)\b(\s+\S+){0,2}\s*$/.test(before)) continue
      // "back squat" / "back day" are exercises, not a back problem;
      // "upper back" is the lats/rhomboids, not the lumbar spine.
      if (region === "back" && /^back\s+(squat|day|row|extension)/.test(t.slice(m.index))) continue
      if (region === "back" && /\b(upper|mid)\s*$/.test(before)) continue
      out.add(region)
      break
    }
  }
  return out
}

/** Severity 1 mild · 2 moderate (default for older flags) · 3 sharp. */
function severityOf(v: unknown): number {
  const n = Number(v)
  return n === 1 || n === 2 || n === 3 ? n : 2
}

type PainState = {
  /** soft: steer replacements, warm-ups and plyometrics away from these */
  pain: Set<Area>
  /** acute: recent moderate/sharp pain — exercises loading these are swapped out */
  acute: Set<Area>
  /** exercises flagged moderate/sharp, still cooling down — swapped out */
  blocked: Map<string, string>
}

export function painState(ctx: RulesContext): PainState {
  // Chronic limitations: joints from limitations + additional notes (as
  // before); muscles only from limitations, since "work on my glutes" in
  // additional notes is a goal, not an injury.
  const pain = painRegionsFromText(str(ctx.additional_notes))
  for (const a of [...pain]) if (!JOINTS.includes(a as Joint)) pain.delete(a)
  painRegionsFromText(str(ctx.limitations)).forEach((a) => pain.add(a))
  const acute = new Set<Area>()
  const blocked = new Map<string, string>()

  if (Array.isArray(ctx.exercise_performance)) {
    for (const row of ctx.exercise_performance as Ex[]) {
      if (!row || row.pain_flagged !== true) continue
      const named = areasFromList(row.pain_areas)
      painRegionsFromText(str(row.pain_note)).forEach((a) => named.add(a))
      const tags = Array.isArray(row.contraindication_tags) ? (row.contraindication_tags as string[]) : []
      for (const tag of tags) for (const r of TAG_REGIONS[tag] ?? []) pain.add(r)
      named.forEach((a) => pain.add(a))
      const serious = severityOf(row.pain_severity) >= 2 || row.decision === "substitute" || row.decision === "skip"
      if (!serious) continue
      named.forEach((a) => acute.add(a))
      blocked.set(looseKey(str(row.name)), "pain flagged last week")
    }
  }

  if (Array.isArray(ctx.pain_history)) {
    for (const h of ctx.pain_history as Ex[]) {
      if (!h || h.status !== "protected") continue
      const areas = areasFromList(h.areas)
      painRegionsFromText(str(h.note)).forEach((a) => areas.add(a))
      areas.forEach((a) => {
        acute.add(a)
        pain.add(a)
      })
      const ago = Number(h.weeks_ago)
      const key = looseKey(str(h.name))
      if (key && !blocked.has(key)) {
        blocked.set(key, `pain flagged ${ago === 1 ? "last week" : `${ago} weeks ago`}`)
      }
    }
  }
  return { pain, acute, blocked }
}

function powerRegions(ex: Ex, pattern: Pattern): Area[] {
  if (OLYMPIC_RE.test(str(ex.name))) return ["back", "knee", "wrist", "shoulder"]
  if (pattern === "squat" || pattern === "hinge" || pattern === "lunge") {
    return ["knee", "ankle", "hip", "back"]
  }
  if (pattern === "core") return ["back", "shoulder"]
  return ["shoulder", "wrist"]
}

/** Exercises the athlete swapped in / added themselves — never dropped. */
function protectedNames(ctx: RulesContext): Set<string> {
  const out = new Set<string>()
  if (Array.isArray(ctx.exercise_performance)) {
    for (const row of ctx.exercise_performance as Ex[]) {
      if (row && Array.isArray(row.athlete_edits) && row.athlete_edits.length > 0) {
        out.add(looseKey(str(row.name)))
      }
    }
  }
  const prior = ctx.prior_week_program as Ex | Ex[] | null | undefined
  const days: Ex[] = Array.isArray(prior)
    ? prior
    : Array.isArray((prior as Ex | null)?.days)
      ? ((prior as Ex).days as Ex[])
      : []
  for (const day of days) {
    for (const ex of (Array.isArray(day?.exercises) ? day.exercises : []) as Ex[]) {
      if (ex && ex.athlete_edit) out.add(looseKey(str(ex.name)))
    }
  }
  return out
}

const EQUIPMENT_BY_ACCESS: Record<string, string[]> = {
  "commercial gym": ["barbell", "dumbbell", "bodyweight", "machine", "cable", "kettlebell", "bands", "bike", "pool", "rower"],
  "home gym": ["barbell", "dumbbell", "bodyweight", "kettlebell", "bands", "bike", "rower"],
  "dumbbells only": ["dumbbell", "bodyweight", "bands", "kettlebell"],
  "bodyweight only": ["bodyweight"],
}

function allowedEquipment(equipment: unknown): Set<string> {
  const key = str(equipment).toLowerCase().trim()
  return new Set(EQUIPMENT_BY_ACCESS[key] ?? ["bodyweight"])
}

/** Why plyometrics don't fit this athlete (null = they do). */
export function plyoBlockReason(ctx: RulesContext): string | null {
  if (/beginner|novice/i.test(str(ctx.experience_level))) return "beginner"
  if (/hypertrophy/i.test(str(ctx.goal))) return "hypertrophy goal"
  return null
}

// ── Weight guidance vs equipment ───────────────────────────────────────────
// The model sometimes writes "bodyweight" for a dumbbell lift or dumbbell
// loads for a bodyweight move. Fix the guidance to match the library's
// equipment. Keep in step with swapGuidance in src/lib/workoutEditing.js.

const LOADED_EQUIPMENT = new Set(["barbell", "dumbbell", "kettlebell", "cable", "machine"])
const BODYWEIGHT_RE = /\bbody ?weight\b|\bbw\b/i
const KIT_LOAD_RE = /\d\s*(lb|lbs|kg)\b|\b(dumbbells?|barbell|kettlebells?|cable|machine|plates?)\b/i
const ADDED_LOAD_RE = /\b(add(ed)?|weighted|vest|belt|plus)\b|\+/i
const EFFORT_RE = /RPE\s*\d+(\.\d)?(\s*[-–]\s*\d+(\.\d)?)?|\d+\s*(-\s*\d+\s*)?RIR/i

export function fitGuidanceToEquipment(guidance: string, equipment: string): string {
  const g = guidance.trim()
  const eq = equipment.toLowerCase().trim()
  if (!g || !eq) return g
  const effort = g.match(EFFORT_RE)?.[0]
  if (LOADED_EQUIPMENT.has(eq) && BODYWEIGHT_RE.test(g) && !/\d\s*(lb|lbs|kg)\b/i.test(g)) {
    return effort ? `moderate, ${effort}` : "moderate, RPE 7"
  }
  if (eq === "bodyweight" && KIT_LOAD_RE.test(g) && !ADDED_LOAD_RE.test(g)) {
    return effort ? `bodyweight, ${effort}` : "bodyweight"
  }
  return g
}

function fixDayGuidance(exercises: Ex[], ctx: { catalogByKey: Map<string, RulesCatalogEntry> }, dayLabel: string, fixes: string[]): Ex[] {
  return exercises.map((ex) => {
    if (ex.modality === "cardio") return ex
    const cat = ctx.catalogByKey.get(looseKey(str(ex.name)))
    if (!cat || isWarmup(ex, cat)) return ex
    const before = str(ex.weight_guidance)
    const after = fitGuidanceToEquipment(before, str(cat.equipment_required))
    if (after === before.trim()) return ex
    fixes.push(`${dayLabel}: ${str(ex.name)} guidance "${before}" → "${after}" (it's a ${str(cat.equipment_required)} exercise)`)
    return { ...ex, weight_guidance: after }
  })
}

// ── Warm-up ────────────────────────────────────────────────────────────────

type WarmupCtx = {
  pain: Set<Area>
  protectedNames: Set<string>
  catalogByKey: Map<string, RulesCatalogEntry>
  equipment: Set<string>
  shortSession: boolean
}

function isCardioEntry(cat: RulesCatalogEntry | null | undefined): boolean {
  return cat?.modality === "cardio" || str(cat?.movement_pattern).startsWith("cardio")
}

/** Catalog warm-up entry for `name` that this athlete can do, or null + why not. */
function usableWarmup(
  name: string,
  wantCardio: boolean,
  ctx: WarmupCtx,
): { cat: RulesCatalogEntry | null; why: string | null } {
  const cat = ctx.catalogByKey.get(looseKey(name)) ?? null
  if (!cat || !isWarmup({ name: cat.name }, cat)) return { cat: null, why: "not a library warm-up" }
  if (isCardioEntry(cat) !== wantCardio) return { cat: null, why: wantCardio ? "not cardio" : "is cardio" }
  if (ctx.protectedNames.has(looseKey(cat.name))) return { cat, why: null }
  const equip = str(cat.equipment_required).toLowerCase() || "bodyweight"
  if (!ctx.equipment.has(equip)) return { cat: null, why: `needs ${equip}` }
  const hit = [...exerciseAreas({ name: cat.name }, cat)].filter((r) => ctx.pain.has(r))
  if (hit.length) return { cat: null, why: `${hit[0]} pain flag` }
  if (wantCardio && IMPACT_WARMUP_RE.test(cat.name) && (ctx.pain.has("knee") || ctx.pain.has("ankle"))) {
    return { cat: null, why: `${ctx.pain.has("knee") ? "knee" : "ankle"} pain flag` }
  }
  return { cat, why: null }
}

/** Which body regions the day's main work loads. */
function dayRegions(main: Ex[], ctx: WarmupCtx): { lower: boolean; upper: boolean } {
  let lower = false
  let upper = false
  for (const ex of main) {
    const cat = ctx.catalogByKey.get(looseKey(str(ex.name))) ?? null
    const pattern = classifyPattern(ex, cat)
    if (pattern === "cardio") {
      const name = str(ex.name)
      if (/swim/i.test(name)) upper = true
      else if (/\brow/i.test(name)) {
        lower = true
        upper = true
      } else lower = true
    } else if (pattern === "squat" || pattern === "hinge" || pattern === "lunge") {
      lower = true
    } else if (pattern !== "core" && pattern !== "carry" && pattern !== "other") {
      upper = true
    }
  }
  return { lower, upper }
}

function drillRow(cat: RulesCatalogEntry): Ex {
  const spec = WARMUP_DRILLS[cat.name]
  const band = str(cat.equipment_required).toLowerCase() === "bands"
  return {
    name: cat.name,
    modality: "strength",
    sets: 1,
    reps: spec?.reps ?? "10",
    weight_guidance: band ? "light band" : "bodyweight",
    notes: spec?.cue ?? "",
    target_duration_seconds: null,
    target_distance: null,
    distance_unit: null,
    is_interval: false,
    target_splits: null,
  }
}

function cardioWarmupRow(cat: RulesCatalogEntry, seconds: number): Ex {
  return {
    name: cat.name,
    modality: "cardio",
    sets: 1,
    reps: "—",
    weight_guidance: "easy",
    notes: "Easy pace — just getting warm",
    target_duration_seconds: seconds,
    target_distance: null,
    distance_unit: null,
    is_interval: false,
    target_splits: null,
  }
}

function warmupSeconds(minutes: unknown, ctx: WarmupCtx): number {
  const m = Number(minutes)
  const sec = Number.isFinite(m) && m > 0 ? Math.round(m * 60) : ctx.shortSession ? 180 : 300
  return Math.min(Math.max(sec, MIN_WARMUP_CARDIO_SEC), MAX_WARMUP_CARDIO_SEC)
}

/**
 * Prepend the day's warm-up: the model's `warmup` object
 * ({ cardio, cardio_minutes, drills }) expanded into rows, plus any warm-up
 * rows already in `exercises` (e.g. the Cardio Warm-up interval days get).
 * Missing pieces are filled from the catalog to suit the day's work:
 * one light cardio (not on cardio-led days, which start easy anyway) and
 * 2–4 dynamic drills. Drills that load a painful area or need missing
 * equipment are dropped.
 */
export function applyWarmup(
  day: Ex,
  dayIndex: number,
  ctx: WarmupCtx,
  dayLabel: string,
  fixes: string[],
): Ex[] {
  const exercises = (Array.isArray(day.exercises) ? day.exercises : []) as Ex[]
  const catOf = (ex: Ex) => ctx.catalogByKey.get(looseKey(str(ex.name))) ?? null
  const main = exercises.filter((ex) => !isWarmup(ex, catOf(ex)))
  if (!main.length) return exercises
  const existing = exercises.filter((ex) => isWarmup(ex, catOf(ex)))
  const spec = (day.warmup && typeof day.warmup === "object" ? day.warmup : {}) as Ex

  // ── Cardio: an existing row wins, then the model's pick, then a fallback.
  let cardio: Ex | null = null
  for (const ex of existing) {
    const cat = catOf(ex)
    const isCardioRow = ex.modality === "cardio" || isCardioEntry(cat)
    if (!isCardioRow || cardio) continue
    const name = str(ex.name)
    const { why } = cat ? usableWarmup(name, true, ctx) : { why: null }
    if (why) fixes.push(`${dayLabel}: Removed ${name} from warm-up (${why})`)
    else cardio = ex
  }
  const specCardio = str(spec.cardio).trim()
  if (!cardio && specCardio && !/^(none|null)$/i.test(specCardio)) {
    const { cat, why } = usableWarmup(specCardio, true, ctx)
    if (cat) cardio = cardioWarmupRow(cat, warmupSeconds(spec.cardio_minutes, ctx))
    else fixes.push(`${dayLabel}: Skipped warm-up ${specCardio} (${why})`)
  }

  const regions = dayRegions(main, ctx)
  const firstMain = main[0]
  const cardioLed = firstMain != null && (firstMain.modality === "cardio" || isCardioEntry(catOf(firstMain)))
  // Intervals and tempo work always get a proper 10-minute easy warm-up.
  const hard = main.find(
    (ex) => ex.is_interval === true || /interval|^tempo run$/i.test(str(ex.name)),
  )
  const added: string[] = []
  if (!cardio && (!cardioLed || hard)) {
    const hardName = str(hard?.name)
    const order = hard
      ? /\brow/i.test(hardName)
        ? ["Rower Warm-up", ...WARMUP_CARDIO]
        : /ride|bike|cycl/i.test(hardName)
          ? WARMUP_CARDIO
          : ["Cardio Warm-up", ...WARMUP_CARDIO]
      : regions.upper && !regions.lower
        ? WARMUP_CARDIO_UPPER
        : regions.lower
          ? WARMUP_CARDIO
          : WARMUP_CARDIO_UPPER
    for (const name of order) {
      const { cat } = usableWarmup(name, true, ctx)
      if (!cat) continue
      cardio = cardioWarmupRow(cat, hard ? MAX_WARMUP_CARDIO_SEC : warmupSeconds(spec.cardio_minutes, ctx))
      added.push(`${cat.name} ${Math.round(Number(cardio.target_duration_seconds) / 60)} min`)
      break
    }
  }

  // ── Drills: existing rows, then the model's list, deduped and vetted.
  const drills: Ex[] = []
  const seen = new Set<string>()
  const keep = (row: Ex) => {
    const key = looseKey(str(row.name))
    if (seen.has(key)) return
    seen.add(key)
    if (drills.length >= MAX_WARMUP_DRILLS) {
      fixes.push(`${dayLabel}: Removed ${str(row.name)} from warm-up (max ${MAX_WARMUP_DRILLS} drills)`)
      return
    }
    drills.push(row)
  }
  for (const ex of existing) {
    const cat = catOf(ex)
    if (ex.modality === "cardio" || isCardioEntry(cat)) continue
    const name = str(ex.name)
    const { why } = cat ? usableWarmup(name, false, ctx) : { why: null }
    if (why) {
      seen.add(looseKey(name))
      fixes.push(`${dayLabel}: Removed ${name} from warm-up (${why})`)
      continue
    }
    const sets = Number(ex.sets)
    keep(Number.isFinite(sets) && sets > 2 ? { ...ex, sets: 2 } : ex)
  }
  const specDrills = Array.isArray(spec.drills) ? spec.drills : []
  for (const raw of specDrills) {
    const name = str(typeof raw === "object" && raw ? (raw as Ex).name : raw).trim()
    if (!name || seen.has(looseKey(name))) continue
    const { cat, why } = usableWarmup(name, false, ctx)
    if (!cat) {
      seen.add(looseKey(name))
      fixes.push(`${dayLabel}: Skipped warm-up ${name} (${why})`)
      continue
    }
    keep(drillRow(cat))
  }

  if (drills.length < MIN_WARMUP_DRILLS) {
    const wanted: WarmupRegion[] =
      regions.lower && !regions.upper
        ? ["lower", "full", "lower", "lower"]
        : regions.upper && !regions.lower
          ? ["upper", "full", "upper", "upper"]
          : ["full", "lower", "upper", "lower"]
    const byRegion = (region: WarmupRegion) => {
      const names = Object.keys(WARMUP_DRILLS).filter((n) => WARMUP_DRILLS[n].region === region)
      // Rotate by day so the same lower day doesn't repeat one list all week.
      const shift = names.length ? dayIndex % names.length : 0
      return [...names.slice(shift), ...names.slice(0, shift)]
    }
    for (const region of wanted) {
      if (drills.length >= FALLBACK_WARMUP_DRILLS) break
      const pool = [...byRegion(region), ...byRegion("full"), ...byRegion("lower"), ...byRegion("upper")]
      for (const name of pool) {
        if (seen.has(looseKey(name))) continue
        const { cat } = usableWarmup(name, false, ctx)
        if (!cat) continue
        seen.add(looseKey(name))
        drills.push(drillRow(cat))
        added.push(cat.name)
        break
      }
    }
  }

  if (added.length) {
    fixes.push(`${dayLabel}: Added warm-up: ${added.join(", ")}`)
  }
  return [...(cardio ? [cardio] : []), ...drills, ...main]
}

// ── Session repair ─────────────────────────────────────────────────────────

type Item = {
  ex: Ex
  name: string
  orig: number
  tier: Tier
  pattern: Pattern
  labelledPair: boolean
  protected: boolean
}

type SessionCtx = {
  plyoBlock: string | null
  pain: Set<Area>
  acute: Set<Area>
  blocked: Map<string, string>
  protectedNames: Set<string>
  catalog: RulesCatalogEntry[]
  catalogByKey: Map<string, RulesCatalogEntry>
  equipment: Set<string>
}

function strengthCount(items: Item[]): number {
  return items.filter(
    (i) =>
      i.pattern !== "cardio" &&
      i.tier !== "warmup" &&
      i.tier !== "conditioning" &&
      i.tier !== "core",
  ).length
}

function makeReplacement(from: Item, cat: RulesCatalogEntry, tier: Tier, pattern: Pattern): Item {
  const sets = Math.min(Math.max(Number(from.ex.sets) || 3, 2), 3)
  const ex: Ex = {
    name: cat.name,
    modality: "strength",
    sets,
    reps: "8-10",
    weight_guidance: "moderate, RPE 7",
    notes: "",
    target_duration_seconds: null,
    target_distance: null,
    distance_unit: null,
    is_interval: false,
    target_splits: null,
  }
  return {
    ex,
    name: cat.name,
    orig: from.orig,
    tier,
    pattern,
    labelledPair: false,
    protected: false,
  }
}

/** A catalog strength exercise of one of `patterns` that fits, or null. */
function findAlternative(
  patterns: Pattern[],
  items: Item[],
  ctx: SessionCtx,
  exclude: Set<string>,
): { cat: RulesCatalogEntry; pattern: Pattern } | null {
  const inSession = new Set(items.map((i) => looseKey(i.name)))
  for (const pattern of patterns) {
    const candidates = ctx.catalog.filter((c) => {
      if (!c || typeof c.name !== "string" || c.modality === "cardio") return false
      const key = looseKey(c.name)
      if (inSession.has(key) || exclude.has(key)) return false
      const asEx: Ex = { name: c.name, modality: "strength" }
      if (isPower(asEx) || isWarmup(asEx, c)) return false
      if (classifyPattern(asEx, c) !== pattern) return false
      const tier = classifyTier(asEx, c)
      if (tier !== "secondary_compound" && tier !== "accessory") return false
      const equip = str(c.equipment_required).toLowerCase() || "bodyweight"
      if (!ctx.equipment.has(equip)) return false
      if ([...exerciseAreas(asEx, c)].some((r) => ctx.pain.has(r))) return false
      return true
    })
    candidates.sort(
      (a, b) => (a.contraindication_tags?.length ?? 0) - (b.contraindication_tags?.length ?? 0),
    )
    if (candidates[0]) return { cat: candidates[0], pattern }
  }
  return null
}

function countPattern(items: Item[], pattern: Pattern): number {
  return items.filter((i) => i.pattern === pattern).length
}

/**
 * Greedy interleave: keep the original order unless the next item would
 * repeat the previous pattern and a later item in the same group would not.
 */
function interleave(group: Item[], prevPattern: Pattern | null): Item[] {
  const rest = [...group]
  const out: Item[] = []
  let last = prevPattern
  while (rest.length) {
    let idx = rest.findIndex(
      (i) => i.labelledPair || last == null || i.pattern !== last || !CAPPED_PATTERNS.has(i.pattern),
    )
    if (idx === -1) idx = 0
    const [picked] = rest.splice(idx, 1)
    out.push(picked)
    last = picked.pattern
  }
  return out
}

const LOW_IMPACT_CARDIO = ["Steady-State Ride", "Steady Row", "Steady Swim"]

/** Bike / row / swim in place of a cardio row that hits a sore area. */
function lowImpactCardio(from: Item, ctx: SessionCtx): Item | null {
  for (const name of LOW_IMPACT_CARDIO) {
    const cat = ctx.catalogByKey.get(looseKey(name))
    if (!cat || looseKey(cat.name) === looseKey(from.name)) continue
    const equip = str(cat.equipment_required).toLowerCase() || "bodyweight"
    if (!ctx.equipment.has(equip)) continue
    if ([...exerciseAreas({ name: cat.name }, cat)].some((a) => ctx.pain.has(a))) continue
    const seconds = Number(from.ex.target_duration_seconds)
    const ex: Ex = {
      name: cat.name,
      modality: "cardio",
      sets: 1,
      reps: "—",
      weight_guidance: "easy",
      notes: `In place of ${from.name} while that heals`,
      target_duration_seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 1800,
      target_distance: null,
      distance_unit: null,
      is_interval: false,
      target_splits: null,
    }
    return { ...from, ex, name: cat.name, protected: false, labelledPair: false }
  }
  return null
}

function repairSession(
  exercises: Ex[],
  ctx: SessionCtx,
  dayLabel: string,
  fixes: string[],
): { exercises: Ex[]; shortfall: string | null } {
  let items: Item[] = exercises.map((ex, orig) => {
    const cat = ctx.catalogByKey.get(looseKey(str(ex.name))) ?? null
    return {
      ex,
      name: str(ex.name),
      orig,
      tier: classifyTier(ex, cat),
      pattern: classifyPattern(ex, cat),
      labelledPair: /superset|contrast|complex|paired with|circuit/i.test(str(ex.notes)),
      protected: ctx.protectedNames.has(looseKey(str(ex.name))),
    }
  })
  const strengthBefore = strengthCount(items)
  const dropped = new Set<string>()

  // Cardio the model put before any lifting is the day's key session (run-led
  // day); cardio after the lifting is conditioning and goes last.
  const firstLift = items.find((i) => i.tier !== "warmup" && i.pattern !== "cardio")
  for (const i of items) {
    if (i.tier === "conditioning" && i.pattern === "cardio" && (!firstLift || i.orig < firstLift.orig)) {
      i.tier = "main_compound"
    }
  }

  // One heavy main lift per pattern; later same-pattern mains become secondary.
  const mainSeen = new Set<Pattern>()
  for (const i of items) {
    if (i.tier !== "main_compound" || i.pattern === "cardio") continue
    if (mainSeen.has(i.pattern)) i.tier = "secondary_compound"
    mainSeen.add(i.pattern)
  }

  // Pain guard: an exercise flagged moderate/sharp (still cooling down), or
  // one that loads an area with recent moderate/sharp pain, is swapped for a
  // same-region exercise that avoids it — or removed. Chronic limitations
  // stay advisory (the model handles them), so "bad knees" can still squat.
  {
    const guarded: Item[] = []
    items.forEach((i, idx) => {
      if (i.tier === "warmup") return void guarded.push(i)
      const key = looseKey(i.name)
      const cat = ctx.catalogByKey.get(key) ?? null
      const blockedWhy = ctx.blocked.get(key)
      const hits = [...exerciseAreas(i.ex, cat)].filter((a) => ctx.acute.has(a))
      if (!blockedWhy && (!hits.length || i.protected)) return void guarded.push(i)
      const reason = blockedWhy ?? `${hits.join("/")} pain`
      dropped.add(key)
      // Replacements already made this pass count as "in the session".
      const others = [...guarded, ...items.slice(idx + 1)]
      if (i.pattern === "cardio") {
        const swap = lowImpactCardio(i, ctx)
        if (swap && !others.some((o) => looseKey(o.name) === looseKey(swap.name))) {
          fixes.push(`${dayLabel}: Replaced ${i.name} with ${swap.name} (${reason})`)
          return void guarded.push(swap)
        }
        fixes.push(`${dayLabel}: Removed ${i.name} (${reason})`)
        return
      }
      const group = REGION_GROUPS.find((g) => g.includes(i.pattern)) ?? []
      const patterns = [i.pattern, ...group.filter((p) => p !== i.pattern)].filter(
        (p) => p === i.pattern || countPattern(others, p) < MAX_SAME_PATTERN,
      )
      const alt = CAPPED_PATTERNS.has(i.pattern) || group.length
        ? findAlternative(patterns, others, ctx, dropped)
        : null
      if (alt) {
        fixes.push(`${dayLabel}: Replaced ${i.name} with ${alt.cat.name} (${reason})`)
        const tier = i.tier === "main_compound" ? "secondary_compound" : i.tier
        return void guarded.push(makeReplacement(i, alt.cat, tier, alt.pattern))
      }
      fixes.push(`${dayLabel}: Removed ${i.name} (${reason})`)
    })
    items = guarded
  }

  // Plyometrics that don't fit this athlete.
  items = items.flatMap((i) => {
    if (i.tier !== "power" || i.protected) return [i]
    const painHit = powerRegions(i.ex, i.pattern).filter((r) => ctx.pain.has(r))
    const reason = ctx.plyoBlock ?? (painHit.length ? `${painHit.join("/")} pain flag` : null)
    if (!reason) return [i]
    dropped.add(looseKey(i.name))
    const others = items.filter((o) => o !== i)
    if (CAPPED_PATTERNS.has(i.pattern) && countPattern(others, i.pattern) < MAX_SAME_PATTERN) {
      const alt = findAlternative([i.pattern], others, ctx, dropped)
      if (alt) {
        fixes.push(`${dayLabel}: Replaced ${i.name} with ${alt.cat.name} (plyometric not suited: ${reason})`)
        return [makeReplacement(i, alt.cat, "accessory", alt.pattern)]
      }
    }
    fixes.push(`${dayLabel}: Removed ${i.name} (plyometric not suited: ${reason})`)
    return []
  })

  // Power work that stays is low volume: ≤4 sets of ≤5 reps.
  items = items.map((i) => {
    if (i.tier !== "power" || i.protected) return i
    const reps = parseInt(str(i.ex.reps), 10)
    const sets = Number(i.ex.sets)
    const tooManyReps = Number.isFinite(reps) && reps > MAX_POWER_REPS
    const tooManySets = Number.isFinite(sets) && sets > MAX_POWER_SETS
    if (!tooManyReps && !tooManySets) return i
    fixes.push(`${dayLabel}: Cut ${i.name} to ${tooManySets ? MAX_POWER_SETS : sets}×${tooManyReps ? MAX_POWER_REPS : str(i.ex.reps)} (power work stays low volume)`)
    return {
      ...i,
      ex: {
        ...i.ex,
        ...(tooManyReps ? { reps: String(MAX_POWER_REPS) } : {}),
        ...(tooManySets ? { sets: MAX_POWER_SETS } : {}),
      },
    }
  })

  // Pattern budget: at most MAX_SAME_PATTERN per pattern.
  for (const pattern of CAPPED_PATTERNS) {
    const same = items.filter((i) => i.pattern === pattern)
    if (same.length <= MAX_SAME_PATTERN) continue
    const keep = [...same]
      .sort(
        (a, b) =>
          Number(b.protected) - Number(a.protected) ||
          KEEP_PRIORITY[a.tier] - KEEP_PRIORITY[b.tier] ||
          a.orig - b.orig,
      )
      .slice(0, MAX_SAME_PATTERN)
    const extras = same.filter((i) => !keep.includes(i) && !i.protected)
    for (const extra of extras) {
      dropped.add(looseKey(extra.name))
      const others = items.filter((o) => o !== extra)
      const group = REGION_GROUPS.find((g) => g.includes(pattern))
      const open = (group ?? []).filter((p) => p !== pattern && countPattern(others, p) === 0)
      const alt = open.length ? findAlternative(open, others, ctx, dropped) : null
      const label = PATTERN_LABEL[pattern]
      if (alt) {
        fixes.push(
          `${dayLabel}: Replaced ${extra.name} with ${alt.cat.name} (max ${MAX_SAME_PATTERN} ${label} exercises; adds ${PATTERN_LABEL[alt.pattern]})`,
        )
        const rep = makeReplacement(extra, alt.cat, "accessory", alt.pattern)
        items = items.map((o) => (o === extra ? rep : o))
      } else {
        fixes.push(`${dayLabel}: Removed ${extra.name} (max ${MAX_SAME_PATTERN} ${label} exercises per session)`)
        items = others
      }
    }
  }

  // Coach order: stable sort by tier, then interleave secondary + accessory.
  const byTier = new Map<Tier, Item[]>()
  for (const i of items) {
    const list = byTier.get(i.tier) ?? []
    list.push(i)
    byTier.set(i.tier, list)
  }
  const ordered: Item[] = []
  for (const tier of Object.keys(TIER_RANK) as Tier[]) {
    const group = (byTier.get(tier) ?? []).sort((a, b) => a.orig - b.orig)
    const prev = ordered.length ? ordered[ordered.length - 1].pattern : null
    const placed =
      tier === "secondary_compound" || tier === "accessory" ? interleave(group, prev) : group
    ordered.push(...placed)
  }

  // Describe moves: X now precedes an item that originally came before it.
  ordered.forEach((item, pos) => {
    const passed = ordered.slice(pos + 1).find((later) => later.orig < item.orig)
    if (!passed) return
    const why =
      TIER_RANK[item.tier] < TIER_RANK[passed.tier]
        ? item.tier === "power"
          ? "power work goes first, while fresh"
          : `${item.tier.replace("_", " ")} before ${passed.tier.replace("_", " ")}`
        : `avoid back-to-back ${PATTERN_LABEL[passed.pattern]}`
    fixes.push(`${dayLabel}: Moved ${item.name} before ${passed.name} (${why})`)
  })

  const strengthAfter = strengthCount(ordered)
  const shortfall =
    strengthBefore >= MIN_STRENGTH_EXERCISES && strengthAfter < MIN_STRENGTH_EXERCISES
      ? `${dayLabel}: only ${strengthAfter} strength exercise(s) left after removing rule violations; use more distinct movement patterns`
      : null

  return { exercises: ordered.map((i) => i.ex), shortfall }
}

/**
 * Repair every day of `program` in place-safe fashion (returns a new program
 * object; the input is not mutated).
 */
export function repairProgram(
  program: Record<string, unknown>,
  catalog: RulesCatalogEntry[],
  context: RulesContext = {},
): RepairResult {
  const fixes: string[] = []
  const shortfalls: string[] = []
  const cat = (Array.isArray(catalog) ? catalog : []).filter(
    (c) => c && typeof c.name === "string",
  )
  const pain = painState(context)
  const ctx: SessionCtx = {
    plyoBlock: plyoBlockReason(context),
    pain: pain.pain,
    acute: pain.acute,
    blocked: pain.blocked,
    protectedNames: protectedNames(context),
    catalog: cat,
    catalogByKey: new Map(cat.map((c) => [looseKey(c.name), c])),
    equipment: allowedEquipment(context.equipment),
  }
  const warmCtx: WarmupCtx = {
    pain: ctx.pain,
    protectedNames: ctx.protectedNames,
    catalogByKey: ctx.catalogByKey,
    equipment: ctx.equipment,
    shortSession: /\b(20|25|30)\b/.test(str(context.session_length)),
  }
  const weeks = Array.isArray(program?.weeks) ? (program.weeks as Ex[]) : []
  const newWeeks = weeks.map((week) => {
    const days = Array.isArray(week?.days) ? (week.days as Ex[]) : []
    return {
      ...week,
      days: days.map((day, dayIndex) => {
        if (!day || typeof day !== "object") return day
        const { warmup: _warmup, ...rest } = day
        const label = `Day ${str(day.day_number) || "?"}`
        const exercises = fixDayGuidance(
          applyWarmup(day, dayIndex, warmCtx, label, fixes),
          warmCtx,
          label,
          fixes,
        )
        if (!exercises.length) return rest
        const res = repairSession(exercises, ctx, label, fixes)
        if (res.shortfall) shortfalls.push(res.shortfall)
        return { ...rest, exercises: res.exercises }
      }),
    }
  })
  return { program: { ...program, weeks: newWeeks }, fixes, shortfalls }
}
