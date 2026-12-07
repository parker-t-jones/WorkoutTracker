import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { Calendar, Clock, TrendingUp, Trophy, User, Users } from 'lucide-react'
import CalendarView from './components/CalendarView'
import WorkoutDetail from './components/WorkoutDetail'
import HistoryView from './components/HistoryView'
import LogSet from './components/LogSet'
import LogCardio from './components/LogCardio'
import OnboardingForm from './components/OnboardingForm'
import ProgressView from './components/ProgressView'
import LeaderboardView from './components/LeaderboardView'
import TabBar from './components/TabBar'
import AuthScreen from './components/AuthScreen'
import AccountView from './components/AccountView'
import WeekAdaptationSummary from './components/WeekAdaptationSummary'
import ProposedSubstitutionsView from './components/ProposedSubstitutionsView'
import AthletesView from './components/AthletesView'
import ModeSwitcher from './components/ModeSwitcher'
import DemoBanner from './components/DemoBanner'
import {
  CoachInviteScreen,
  NoCoachNotice,
  TrainingChoice,
} from './components/TrainingGate'
import { DemoChip, HowToDoIt } from './components/ExerciseDemo'
import { useExerciseMedia } from './lib/useExerciseMedia'
import { supabase, authLanding } from './lib/supabase'
import { stripInviteParams } from './lib/inviteLink'
import { pendingInvites, trainingGate } from './lib/trainingGate'
import {
  chooseTrainingMode,
  fetchTrainingMode,
  getAwaitingCoach,
  setAwaitingCoach,
  updateMyName,
} from './lib/trainingMode'
import {
  loadProgramData,
  generateAndSaveProgram,
  generateAndSaveNextWeek,
  canGenerateNextWeek,
  filterScheduledForCalendar,
  GENERATE_ERROR,
} from './lib/program'
import {
  saveSetLog,
  updateSetLog,
  deleteSetLog,
  finishScheduledWorkout,
  saveCardioLog,
  saveIntervalSplit,
  updateExerciseRpe,
  updateExercisePain,
  isCardioExercise,
  parsePrescribedReps,
} from './lib/logging'
import { getDistanceUnit } from './lib/units'
import {
  saveExerciseNote,
  deleteExerciseNote,
  isMissingNotesTable,
} from './lib/notes'
import {
  onAuthStateChange,
  signOut,
  signInDemo,
  ensureProfile,
  getSession,
} from './lib/auth'
import {
  demo,
  DEMO_LANDING_VIEW,
  DEMO_READ_ONLY_MESSAGE,
  isDemoEmail,
  isDemoRequest,
  stripDemoParam,
} from './lib/demo'
import {
  getIntendedRole,
  setIntendedRole,
  clearIntendedRole,
  getStoredAppMode,
  setStoredAppMode,
  clearStoredAppMode,
} from './lib/roles'
import { signOutDeletedAccount } from './lib/account'
import { workoutExerciseIndex } from './lib/progress'
import { buildScheduledProgress } from './lib/schedule'
import { listMyCoachLinks, respondToCoachInvite, todayIso } from './lib/coach'
import { equipmentAllowedForAccess } from './lib/adapt'
import {
  hasActiveCoach,
  isWorkoutWeekLocked,
  sortWorkoutExercises,
} from './lib/workoutEditing'
import {
  deleteWorkoutExercise,
  fetchExerciseLibrary,
  insertWorkoutExercise,
  updateWorkoutExercise,
} from './lib/workoutEditApi'

const TRAINING_TABS = [
  { id: 'calendar', label: 'Calendar', Icon: Calendar },
  { id: 'history', label: 'History', Icon: Clock },
  { id: 'progress', label: 'Progress', Icon: TrendingUp },
  { id: 'leaderboard', label: 'Leaderboard', Icon: Trophy },
  { id: 'account', label: 'Account', Icon: User },
]

// Coaching mode (users.is_coach only): the coach's athletes — invites, their
// calendars, the workout builder, logs/notes and demo media — plus Account.
const COACHING_TABS = [
  { id: 'athletes', label: 'Athletes', Icon: Users },
  { id: 'account', label: 'Account', Icon: User },
]

export default function App() {
  const [bootstrapping, setBootstrapping] = useState(true)
  const [session, setSession] = useState(null)
  const [authScreenMode, setAuthScreenMode] = useState('login')
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  // Opened from a coach's invite email: the new account has no password yet,
  // so "Set your password" comes first (see src/lib/inviteLink.js).
  const [inviteSetup, setInviteSetup] = useState(
    () => authLanding.invite && !authLanding.error,
  )
  // Shown on the auth screen after the user deletes their account, or when an
  // email link (invite / reset) was expired or already used.
  const [authNotice, setAuthNotice] = useState(() => authLanding.error)
  const [authNoticeTone, setAuthNoticeTone] = useState(() =>
    authLanding.error ? 'error' : 'success',
  )
  const [loadError, setLoadError] = useState(null)
  const [needsOnboarding, setNeedsOnboarding] = useState(false)
  const [onboardingError, setOnboardingError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [generatingNextWeek, setGeneratingNextWeek] = useState(false)
  const generatingNextWeekRef = useRef(false)
  const [nextWeekError, setNextWeekError] = useState(null)
  const [adaptationSummary, setAdaptationSummary] = useState(null)

  const [scheduledWorkouts, setScheduledWorkouts] = useState([])
  const [workoutsById, setWorkoutsById] = useState({})
  const [workoutDetails, setWorkoutDetails] = useState({})
  const [userId, setUserId] = useState(null)
  // users.is_coach from ensureProfile — gates Coaching mode (RLS/RPCs enforce
  // the real permission server-side; the app can't grant it).
  const [isCoach, setIsCoach] = useState(false)
  // The public read-only demo account (users.is_demo). The server refuses
  // its writes; the UI hides editing and shows DemoBanner.
  const [isDemo, setIsDemo] = useState(false)
  // Opened with ?demo=1 and the demo is configured: sign in before showing
  // the auth screen (see the effect below).
  const [demoAutoSignIn, setDemoAutoSignIn] = useState(
    () =>
      demo.enabled &&
      typeof window !== 'undefined' &&
      isDemoRequest(window.location.search),
  )
  const demoAutoStartedRef = useRef(false)
  const [logs, setLogs] = useState([])
  const [logSplits, setLogSplits] = useState([])
  // exercise_notes rows; notesAvailable = false until
  // 2026-11-notes-and-editing.sql is run (then notes fall back to logs.pain_*).
  const [exerciseNotes, setExerciseNotes] = useState([])
  const [notesAvailable, setNotesAvailable] = useState(true)
  // Athlete-side coach status, from list_my_coach_links: 'self' (AI trainer,
  // may edit own workouts), 'coached' (active coach — no edit controls) or
  // 'unknown' (still loading / failed to load — no edit controls either).
  const [coachStatus, setCoachStatus] = useState('unknown')
  // users.training_mode: 'ai' | 'coached' | null (not chosen) | undefined
  // (column missing — 2026-12-coach-invites.sql not run: behave as before).
  const [trainingMode, setTrainingMode] = useState(undefined)
  const [profileName, setProfileName] = useState('')
  // This user's coach links where they are the athlete; null = failed to load.
  const [athleteLinks, setAthleteLinks] = useState(null)
  // Picked "I have a coach" (device-only; training_mode stays NULL).
  const [awaitingCoach, setAwaitingCoachState] = useState(() => getAwaitingCoach())
  const [equipmentAccess, setEquipmentAccess] = useState(null)
  // Exercise library for the workout editor (loaded on first use).
  const [exerciseLibrary, setExerciseLibrary] = useState(null)
  const [libraryError, setLibraryError] = useState(null)
  // Edits to workout_exercises run one at a time (optimistic UI first).
  const editQueueRef = useRef(Promise.resolve())

  const [view, setView] = useState('calendar') // calendar | history | progress | leaderboard | account | athletes | workout | log | week-summary | proposals
  // Sign-in split: the role picked on the auth landing ('athlete' | 'coach'),
  // and which side of the app a coach is using ('training' | 'coaching').
  const [intendedRole, setIntendedRoleState] = useState(() => getIntendedRole())
  const [appMode, setAppMode] = useState('training')
  // Picked "Sign in as a Coach" but users.is_coach is false.
  const [coachDenied, setCoachDenied] = useState(false)
  const roleRoutedRef = useRef(false)
  // Bumped when the Athletes tab is tapped so AthletesView returns to the roster.
  const [rosterNonce, setRosterNonce] = useState(0)
  // Where "back" from a workout goes (it can be opened from the history list).
  const [workoutReturnView, setWorkoutReturnView] = useState('calendar')
  // Month shown in the calendar grid — kept here so it survives opening a workout.
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [scheduledId, setScheduledId] = useState(null)
  const [workoutExerciseId, setWorkoutExerciseId] = useState(null)
  const [editLogId, setEditLogId] = useState(null)
  const [logShowRpe, setLogShowRpe] = useState(false)
  const [savingLog, setSavingLog] = useState(false)
  const [savingRpe, setSavingRpe] = useState(false)
  const [savingNoteId, setSavingNoteId] = useState(null)
  const [logError, setLogError] = useState(null)
  const [justCompleted, setJustCompleted] = useState(false)
  const [finishingWorkout, setFinishingWorkout] = useState(false)
  const [quickLoggingId, setQuickLoggingId] = useState(null)
  const [signOutError, setSignOutError] = useState(null)
  // User id whose data is loaded/loading. Auth events for the same user
  // (SIGNED_IN re-emitted on tab refocus, USER_UPDATED) must not remount the
  // app — that would unmount LogSet mid-entry.
  const loadedUserIdRef = useRef(null)

  // coached: athletes with an active coach get their workouts from the coach,
  // so an empty schedule doesn't send them through AI onboarding.
  const applyProgramData = useCallback((data, coached = false) => {
    setUserId(data.userId)
    setScheduledWorkouts(data.scheduledWorkouts)
    setWorkoutsById(
      Object.fromEntries((data.workouts ?? []).map((w) => [w.id, w])),
    )
    setWorkoutDetails(data.workoutDetails)
    setLogs(data.logs ?? [])
    setLogSplits(data.logSplits ?? [])
    setExerciseNotes(data.exerciseNotes ?? [])
    setNotesAvailable(data.notesAvailable !== false)
    setNeedsOnboarding(data.scheduledWorkouts.length === 0 && !coached)
  }, [])

  /** Resolves to the new status; never throws. */
  const loadCoachStatus = useCallback(async () => {
    let status
    try {
      const links = await listMyCoachLinks()
      status = hasActiveCoach(links) ? 'coached' : 'self'
      setAthleteLinks(links.filter((l) => l.role === 'athlete'))
    } catch (err) {
      // Coach RPCs not migrated → nobody can have a coach yet.
      if (/aren.t set up yet/i.test(err?.message || '')) {
        status = 'self'
        setAthleteLinks([])
      } else {
        console.warn('[coach] could not load coach status', err)
        status = 'unknown'
        setAthleteLinks(null)
      }
    }
    setCoachStatus(status)
    return status
  }, [])

  /** Athlete accepted / declined / ended a coach link (Account → Coach). */
  const handleCoachLinksChange = useCallback(async () => {
    const status = await loadCoachStatus()
    if (status === 'coached') {
      // Accepting a coach sets training_mode 'coached' server-side.
      setNeedsOnboarding(false)
      setTrainingMode((m) => (m === undefined ? m : 'coached'))
      setAwaitingCoach(false)
      setAwaitingCoachState(false)
    }
  }, [loadCoachStatus])

  const refresh = useCallback(
    async (authUser) => {
      if (!supabase) {
        setLoadError(
          'Missing Supabase config. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env',
        )
        setBootstrapping(false)
        return
      }

      const user = typeof authUser === 'string' ? { id: authUser } : authUser
      if (!user?.id) {
        setBootstrapping(false)
        return
      }

      try {
        setLoadError(null)
        const profile = await ensureProfile(user)
        const coach = Boolean(profile?.is_coach)
        const demoAccount = profile?.is_demo === true
        if (!demoAccount && isDemoEmail(user.email)) {
          // The demo's password is public; without users.is_demo the server
          // wouldn't stop its writes (demo SQL not run yet), so don't use it.
          await signOut({ local: true })
          setAuthNotice('The demo isn’t available right now — sign in or create an account.')
          setAuthNoticeTone('error')
          return null
        }
        setIsCoach(coach)
        setIsDemo(demoAccount)
        setProfileName(profile?.name ?? '')
        setTrainingMode(
          profile && Object.hasOwn(profile, 'training_mode')
            ? profile.training_mode
            : undefined,
        )
        setEquipmentAccess(profile?.equipment_access ?? null)

        // Route once per sign-in: the role picked on the landing screen wins;
        // otherwise a coach resumes their last mode (default Coaching), so a
        // coach who doesn't train with the app never sees onboarding.
        if (!roleRoutedRef.current && demoAccount) {
          // The demo opens on its most telling screen, as an athlete.
          roleRoutedRef.current = true
          setCoachDenied(false)
          setAppMode('training')
          setStoredAppMode('training')
          setView(DEMO_LANDING_VIEW)
          clearIntendedRole()
        } else if (!roleRoutedRef.current) {
          roleRoutedRef.current = true
          const intended = getIntendedRole()
          if (intended === 'coach' && !coach) {
            setCoachDenied(true)
            setIntendedRoleState('coach')
            return null
          }
          setCoachDenied(false)
          let mode = 'training'
          if (intended === 'coach') mode = 'coaching'
          else if (intended === 'athlete') mode = 'training'
          else if (coach) mode = getStoredAppMode() ?? 'coaching'
          if (!coach) mode = 'training'
          setAppMode(mode)
          setStoredAppMode(mode)
          setView(mode === 'coaching' ? 'athletes' : 'calendar')
          clearIntendedRole()
        }

        // Coach status decides onboarding (coached athletes skip it); it
        // never throws ('unknown' on failure → edit controls stay hidden).
        const [status, data] = await Promise.all([
          loadCoachStatus(),
          loadProgramData(user.id),
        ])
        applyProgramData(data, status === 'coached')
        return data
      } catch (err) {
        console.error(err)
        setLoadError(err.message || 'Failed to load program data')
        return null
      } finally {
        setBootstrapping(false)
      }
    },
    [applyProgramData, loadCoachStatus],
  )

  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  useEffect(() => {
    localStorage.removeItem('gym_user_id')

    if (!supabase) {
      setLoadError(
        'Missing Supabase config. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env',
      )
      setBootstrapping(false)
      return
    }

    const unsubscribe = onAuthStateChange((nextSession, event) => {
      setSession(nextSession)

      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true)
        setAuthScreenMode('recovery')
        setBootstrapping(false)
        // Load data in the background so "Continue" after the new password
        // lands on a ready app (and USER_UPDATED is then a same-user no-op).
        const user = nextSession?.user
        if (user?.id && loadedUserIdRef.current !== user.id) {
          loadedUserIdRef.current = user.id
          setTimeout(() => {
            refreshRef.current(user)
          }, 0)
        }
        return
      }

      // Don't remount the app on token refresh — that unmounts onboarding
      // mid-generate and re-enables the submit button.
      if (event === 'TOKEN_REFRESHED') return

      if (nextSession?.user) {
        setAuthNotice(null)
        // Same user (SIGNED_IN on refocus, USER_UPDATED, …): nothing to reload.
        if (loadedUserIdRef.current === nextSession.user.id) return
        loadedUserIdRef.current = nextSession.user.id
        if (!submittingRef.current) setBootstrapping(true)
        // Defer DB calls — awaiting inside onAuthStateChange can deadlock the auth lock.
        setTimeout(() => {
          refreshRef.current(nextSession.user)
        }, 0)
      } else {
        loadedUserIdRef.current = null
        setUserId(null)
        setIsCoach(false)
        setIsDemo(false)
        setCoachStatus('unknown')
        setTrainingMode(undefined)
        setProfileName('')
        setAthleteLinks(null)
        setInviteSetup(false)
        setAwaitingCoach(false)
        setAwaitingCoachState(false)
        setEquipmentAccess(null)
        setExerciseLibrary(null)
        setLibraryError(null)
        setLoadError(null)
        setAdaptationSummary(null)
        setSignOutError(null)
        setScheduledWorkouts([])
        setWorkoutsById({})
        setWorkoutDetails({})
        setLogs([])
        setLogSplits([])
        setExerciseNotes([])
        setNotesAvailable(true)
        setNeedsOnboarding(false)
        setView('calendar')
        setWorkoutReturnView('calendar')
        setAuthScreenMode('login')
        setPasswordRecovery(false)
        setIntendedRoleState(null)
        setAppMode('training')
        setCoachDenied(false)
        roleRoutedRef.current = false
        setRosterNonce(0)
        clearIntendedRole()
        clearStoredAppMode()
        setBootstrapping(false)
      }
    })

    return unsubscribe
  }, [])

  // ?demo=1 (the portfolio link): sign in as the demo unless someone is
  // already signed in on this device, then drop the parameter. The session
  // listener above loads the data and routes to DEMO_LANDING_VIEW.
  useEffect(() => {
    if (!demoAutoSignIn || demoAutoStartedRef.current) return
    demoAutoStartedRef.current = true
    try {
      window.history.replaceState(null, '', stripDemoParam(window.location.href))
    } catch {
      /* ignore */
    }
    ;(async () => {
      try {
        if (!(await getSession())) await signInDemo()
      } catch (err) {
        console.error('[demo] sign-in failed', err)
        setAuthNotice('Couldn’t open the demo — try again in a moment.')
        setAuthNoticeTone('error')
      } finally {
        setDemoAutoSignIn(false)
      }
    })()
  }, [demoAutoSignIn])

  // Which training-side screen applies (AI trainer, coach, invite, choice…).
  const hasProgram = scheduledWorkouts.length > 0
  const gate = trainingGate({
    trainingMode,
    metaTrainingMode: session?.user?.user_metadata?.training_mode ?? null,
    links: athleteLinks,
    hasProgram,
    awaitingCoach,
  })

  /** The server refused the AI (403): re-read mode + coach links. */
  async function reloadTrainingState() {
    const uid = session?.user?.id
    if (!uid) return
    try {
      const [mode] = await Promise.all([fetchTrainingMode(uid), loadCoachStatus()])
      setTrainingMode(mode)
    } catch (err) {
      console.warn('[training] could not reload training mode', err)
    }
  }

  /** Explicit opt-in to the AI trainer (nothing is generated yet). */
  async function handleChooseAi() {
    if (isDemo) throw new Error(DEMO_READ_ONLY_MESSAGE)
    await chooseTrainingMode('ai')
    setTrainingMode('ai')
    setAwaitingCoach(false)
    setAwaitingCoachState(false)
    setNeedsOnboarding(scheduledWorkouts.length === 0)
    setView('calendar')
  }

  /** "I have a coach": wait for an invite (also from onboarding's first step). */
  async function handleHaveCoach() {
    if (isDemo) throw new Error(DEMO_READ_ONLY_MESSAGE)
    if (trainingMode === 'ai') {
      await chooseTrainingMode('coached')
      setTrainingMode('coached')
    }
    setAwaitingCoach(true)
    setAwaitingCoachState(true)
    setView('calendar')
  }

  async function handleCheckInvites() {
    const status = await loadCoachStatus()
    if (status === 'unknown') throw new Error('Couldn’t check for invites — try again')
  }

  /** Accept / decline from the invite screen (accept also saves the name). */
  async function handleRespondToInvite(link, accept, name) {
    const uid = session?.user?.id
    if (accept && uid && name && name.trim() !== profileName) {
      setProfileName(await updateMyName(uid, name))
    }
    await respondToCoachInvite(link.id, accept)
    const status = await loadCoachStatus()
    if (accept && status === 'coached') {
      setTrainingMode((m) => (m === undefined ? m : 'coached'))
      setAwaitingCoach(false)
      setAwaitingCoachState(false)
      setNeedsOnboarding(false)
      if (uid) {
        try {
          applyProgramData(await loadProgramData(uid), true)
        } catch (err) {
          console.warn('[coach] reload after accept failed', err)
        }
      }
    }
    setView('calendar')
  }

  async function handleOnboardingSubmit(answers) {
    if (submittingRef.current) return
    const user = session?.user
    if (!user?.id || isDemo) return

    submittingRef.current = true
    setSubmitting(true)
    setOnboardingError(null)

    try {
      await generateAndSaveProgram(answers, user.id)
      await refreshRef.current(user)
      // Generation inserted rows — leave onboarding even if a reload races.
      setNeedsOnboarding(false)
      setView('calendar')
    } catch (err) {
      console.error(err)
      setOnboardingError(err?.message || GENERATE_ERROR)
      if (err?.code === 'ai_not_enabled' || err?.code === 'coach_active') {
        await reloadTrainingState()
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  async function handleGenerateNextWeek() {
    if (generatingNextWeekRef.current || !userId || isDemo) return
    // Coach-managed athletes get their weeks from the coach, not the AI
    // (generateAndSaveNextWeek re-checks against the database, and
    // generate-program refuses anyone whose training_mode isn't 'ai').
    if (coachStatus === 'coached' || gate !== 'ai') return
    generatingNextWeekRef.current = true
    setGeneratingNextWeek(true)
    setNextWeekError(null)

    try {
      const result = await generateAndSaveNextWeek({
        userId,
        scheduledWorkouts,
        workouts: Object.values(workoutsById),
        workoutDetails,
        logs,
        logSplits,
        exerciseNotes,
      })

      if (result?.skipped) {
        // A coach link became active since the app loaded.
        await loadCoachStatus()
        return
      }

      // Always reload calendar data after insert — don't rely on pre-generate state.
      const data = await loadProgramData(userId)
      applyProgramData(data, false)

      setAdaptationSummary({
        weekNumber: result.weekNumber,
        decisions: result.decisions ?? [],
      })
      setView('week-summary')
    } catch (err) {
      console.error(err)
      setNextWeekError(err?.message || GENERATE_ERROR)
      if (err?.code === 'ai_not_enabled' || err?.code === 'coach_active') {
        await reloadTrainingState()
      }
    } finally {
      generatingNextWeekRef.current = false
      setGeneratingNextWeek(false)
    }
  }

  async function handleSignOut() {
    setSignOutError(null)
    try {
      // The demo is shared: a global sign-out would end every visitor's session.
      await signOut({ local: isDemo })
    } catch (err) {
      console.error(err)
      // Server sign-out failed (e.g. offline) — still clear this device.
      try {
        await supabase?.auth.signOut({ scope: 'local' })
      } catch (localErr) {
        console.error(localErr)
        setSignOutError(err?.message || 'Could not sign out — try again')
        return
      }
    }
    setLoadError(null)
    setAdaptationSummary(null)
  }

  /** "Try the demo" on the sign-in screen. Throws so AuthScreen can show it. */
  async function handleTryDemo() {
    setIntendedRoleState(null)
    setIntendedRole(null)
    setAuthNotice(null)
    await signInDemo()
  }

  /**
   * Leave the demo (this device only). 'signup' opens the create-account
   * form as an athlete; anything else returns to the sign-in landing.
   */
  async function handleLeaveDemo(next = 'landing') {
    try {
      await signOut({ local: true })
    } catch (err) {
      console.error(err)
    }
    // The SIGNED_OUT listener has reset the auth screen by now.
    if (next === 'signup') {
      setIntendedRole('athlete')
      setIntendedRoleState('athlete')
      setAuthScreenMode('signup')
    }
  }

  function handleSelectRole(role) {
    setIntendedRoleState(role)
    setIntendedRole(role)
    // Denied as coach → continue as an athlete with the same session.
    if (coachDenied && role === 'athlete') {
      setCoachDenied(false)
      setAppMode('training')
      setStoredAppMode('training')
      setView('calendar')
      clearIntendedRole()
      const user = session?.user
      if (user) {
        loadedUserIdRef.current = user.id
        setBootstrapping(true)
        refreshRef.current(user)
      }
    }
  }

  function handleBackToRoles() {
    setIntendedRoleState(null)
    setIntendedRole(null)
    setAuthScreenMode('login')
  }

  function handleModeChange(next) {
    if (next === appMode) return
    setAppMode(next)
    setStoredAppMode(next)
    setScheduledId(null)
    setWorkoutExerciseId(null)
    setEditLogId(null)
    setLogShowRpe(false)
    setJustCompleted(false)
    setWorkoutReturnView('calendar')
    if (next === 'coaching') {
      setView((v) => (v === 'account' ? 'account' : 'athletes'))
    } else {
      setView((v) => (v === 'account' ? 'account' : 'calendar'))
    }
  }

  async function handleAccountDeleted() {
    setAuthNotice('Your account has been deleted.')
    setAuthNoticeTone('success')
    await signOutDeletedAccount()
  }

  function handleRetryLoad() {
    const user = session?.user
    if (!user?.id) {
      setLoadError(null)
      return
    }
    loadedUserIdRef.current = user.id
    setBootstrapping(true)
    refreshRef.current(user)
  }

  const getWorkout = useCallback(
    (workoutId) => workoutsById[workoutId],
    [workoutsById],
  )

  function getScheduledBundle(id) {
    const sw = scheduledWorkouts.find((s) => s.id === id)
    if (!sw) return null
    const detail = workoutDetails[sw.workout_id]
    if (!detail) return null
    return {
      ...sw,
      workout: detail.workout,
      exercises: detail.exercises,
    }
  }

  function openWorkout(id) {
    setWorkoutReturnView(view === 'history' ? 'history' : 'calendar')
    setScheduledId(id)
    setWorkoutExerciseId(null)
    setEditLogId(null)
    setLogShowRpe(false)
    setJustCompleted(false)
    setLogError(null)
    setView('workout')
  }

  function openLog(weId, options = {}) {
    if (isDemo) return // read-only: the workout screen shows everything logged
    setWorkoutExerciseId(weId)
    setEditLogId(options.editLogId ?? null)
    setLogShowRpe(Boolean(options.showRpe))
    setLogError(null)
    setView('log')
  }

  function backToCalendar() {
    setView(workoutReturnView === 'history' ? 'history' : 'calendar')
    setScheduledId(null)
    setWorkoutExerciseId(null)
    setEditLogId(null)
    setLogShowRpe(false)
    setJustCompleted(false)
    setLogError(null)
  }

  function backToWorkout() {
    setView('workout')
    setWorkoutExerciseId(null)
    setEditLogId(null)
    setLogShowRpe(false)
    setLogError(null)
  }

  function mergeUpdatedLogs(updatedRows) {
    if (!updatedRows?.length) return
    const byId = Object.fromEntries(updatedRows.map((row) => [row.id, row]))
    setLogs((prev) => prev.map((row) => byId[row.id] ?? row))
  }

  async function handleSaveLog({
    set_number,
    actual_reps,
    actual_weight,
    weight_unit,
    load_basis,
  }) {
    const scheduled = getScheduledBundle(scheduledId)
    if (!scheduled || !workoutExerciseId) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }

    setSavingLog(true)
    setLogError(null)
    try {
      const { log, completed, warning } = await saveSetLog({
        scheduledWorkoutId: scheduled.id,
        workoutExerciseId,
        setNumber: set_number,
        actualReps: actual_reps,
        actualWeight: actual_weight,
        weightUnit: weight_unit,
        loadBasis: load_basis,
        exercises: scheduled.exercises,
        existingLogs: logs,
        logSplits,
      })

      setLogs((prev) => [...prev.filter((l) => l.id !== log.id), log])
      if (warning) setLogError(warning)

      // Stay on the log screen so the optional post-exercise RPE prompt can show.
      if (completed) {
        setScheduledWorkouts((prev) =>
          prev.map((sw) =>
            sw.id === scheduled.id ? { ...sw, status: 'completed' } : sw,
          ),
        )
        setJustCompleted(true)
      }
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not save set — try again')
    } finally {
      setSavingLog(false)
    }
  }

  async function handleSaveCardioSteady({
    actualDurationSeconds,
    actualDistance,
    distanceUnit,
  }) {
    const scheduled = getScheduledBundle(scheduledId)
    if (!scheduled || !workoutExerciseId) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }
    setSavingLog(true)
    setLogError(null)
    try {
      const existing = logs.find(
        (l) => l.workout_exercise_id === workoutExerciseId,
      )
      const { log, completed, warning } = await saveCardioLog({
        scheduledWorkoutId: scheduled.id,
        workoutExerciseId,
        actualDurationSeconds,
        actualDistance,
        distanceUnit,
        exercises: scheduled.exercises,
        existingLogs: logs,
        logSplits,
        existingLogId: existing?.id ?? null,
      })
      setLogs((prev) => [...prev.filter((l) => l.id !== log.id), log])
      if (warning) setLogError(warning)
      if (completed) {
        setScheduledWorkouts((prev) =>
          prev.map((sw) =>
            sw.id === scheduled.id ? { ...sw, status: 'completed' } : sw,
          ),
        )
        setJustCompleted(true)
      }
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not save cardio — try again')
    } finally {
      setSavingLog(false)
    }
  }

  async function handleSaveIntervalSplit({
    splitNumber,
    durationSeconds,
    distance,
    distanceUnit,
  }) {
    const scheduled = getScheduledBundle(scheduledId)
    if (!scheduled || !workoutExerciseId) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }
    setSavingLog(true)
    setLogError(null)
    try {
      const existing = logs.find(
        (l) => l.workout_exercise_id === workoutExerciseId,
      )
      const {
        log,
        completed,
        warning,
        logSplits: nextSplits,
      } = await saveIntervalSplit({
        scheduledWorkoutId: scheduled.id,
        workoutExerciseId,
        splitNumber,
        distance,
        distanceUnit,
        durationSeconds,
        exercises: scheduled.exercises,
        existingLogs: logs,
        logSplits,
        parentLogId: existing?.id ?? null,
      })
      setLogs((prev) =>
        prev.some((l) => l.id === log.id) ? prev : [...prev, log],
      )
      setLogSplits(nextSplits)
      if (warning) setLogError(warning)
      if (completed) {
        setScheduledWorkouts((prev) =>
          prev.map((sw) =>
            sw.id === scheduled.id ? { ...sw, status: 'completed' } : sw,
          ),
        )
        setJustCompleted(true)
      }
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not save split — try again')
    } finally {
      setSavingLog(false)
    }
  }

  async function handleUpdateLog({
    log_id,
    actual_reps,
    actual_weight,
    weight_unit,
    load_basis,
  }) {
    if (!log_id) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }

    setSavingLog(true)
    setLogError(null)
    try {
      const log = await updateSetLog({
        logId: log_id,
        actualReps: actual_reps,
        actualWeight: actual_weight,
        weightUnit: weight_unit,
        loadBasis: load_basis,
      })
      mergeUpdatedLogs([log])
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not update set — try again')
      throw err
    } finally {
      setSavingLog(false)
    }
  }

  async function handleDeleteLog(logId) {
    const target = logs.find((l) => l.id === logId)
    if (!target) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }
    setSavingLog(true)
    setLogError(null)
    try {
      const { updated } = await deleteSetLog({
        logId,
        workoutExerciseId: target.workout_exercise_id,
      })
      const byId = Object.fromEntries(updated.map((row) => [row.id, row]))
      setLogs((prev) =>
        prev.filter((l) => l.id !== logId).map((l) => byId[l.id] ?? l),
      )
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not delete set — try again')
      throw err
    } finally {
      setSavingLog(false)
    }
  }

  /**
   * One-tap "Done" for a warm-up row: logs it as prescribed (every drill set
   * at the prescribed reps with no weight; cardio at its target time or
   * distance). Tapping the logged row later opens the normal logger to edit.
   */
  async function handleQuickLogWarmup(we) {
    const scheduled = getScheduledBundle(scheduledId)
    if (!scheduled || !we?.id || quickLoggingId || isDemo) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }
    if (isCardioExercise(we) && we.is_interval) {
      openLog(we.id)
      return
    }
    setQuickLoggingId(we.id)
    setLogError(null)
    let current = logs
    let completedNow = false
    const keep = ({ log, completed, warning }) => {
      current = [...current.filter((l) => l.id !== log.id), log]
      setLogs((prev) => [...prev.filter((l) => l.id !== log.id), log])
      if (warning) setLogError(warning)
      if (completed) completedNow = true
    }
    try {
      if (isCardioExercise(we)) {
        const existing = current.find((l) => l.workout_exercise_id === we.id)
        const distance = we.target_distance != null ? Number(we.target_distance) : null
        keep(
          await saveCardioLog({
            scheduledWorkoutId: scheduled.id,
            workoutExerciseId: we.id,
            actualDurationSeconds:
              we.target_duration_seconds != null
                ? Number(we.target_duration_seconds)
                : distance == null
                  ? 300
                  : null,
            actualDistance: distance,
            distanceUnit: we.distance_unit || getDistanceUnit(),
            exercises: scheduled.exercises,
            existingLogs: current,
            logSplits,
            existingLogId: existing?.id ?? null,
          }),
        )
      } else {
        const reps = parsePrescribedReps(we.reps)
        const sets = Math.max(1, Number(we.sets) || 1)
        for (let setNumber = 1; setNumber <= sets; setNumber++) {
          const done = current.some(
            (l) => l.workout_exercise_id === we.id && l.set_number === setNumber,
          )
          if (done) continue
          keep(
            await saveSetLog({
              scheduledWorkoutId: scheduled.id,
              workoutExerciseId: we.id,
              setNumber,
              actualReps: reps,
              actualWeight: null,
              exercises: scheduled.exercises,
              existingLogs: current,
              logSplits,
            }),
          )
        }
      }
      if (completedNow) {
        setScheduledWorkouts((prev) =>
          prev.map((sw) =>
            sw.id === scheduled.id ? { ...sw, status: 'completed' } : sw,
          ),
        )
        setJustCompleted(true)
      }
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not save the warm-up — try again')
    } finally {
      setQuickLoggingId(null)
    }
  }

  async function handleFinishWorkout() {
    const scheduled = getScheduledBundle(scheduledId)
    if (!scheduled || finishingWorkout || isDemo) return
    setFinishingWorkout(true)
    setLogError(null)
    try {
      await finishScheduledWorkout(scheduled.id)
      setScheduledWorkouts((prev) =>
        prev.map((sw) =>
          sw.id === scheduled.id ? { ...sw, status: 'completed' } : sw,
        ),
      )
      setJustCompleted(true)
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not finish workout — try again')
    } finally {
      setFinishingWorkout(false)
    }
  }

  async function handleSaveRpe(rpe) {
    if (!workoutExerciseId) return
    if (!session?.user?.id) {
      setLogError('Not signed in')
      return
    }
    setSavingRpe(true)
    setLogError(null)
    try {
      const updated = await updateExerciseRpe({
        workoutExerciseId,
        rpe,
      })
      mergeUpdatedLogs(updated)
    } catch (err) {
      console.error(err)
      setLogError(err.message || 'Could not save RPE — try again')
      throw err
    } finally {
      setSavingRpe(false)
    }
  }

  /**
   * Save (or clear, with an empty note and no pain) the athlete's note on one
   * exercise. The pain checkbox is also mirrored onto logs.pain_flag /
   * pain_note when sets exist, so older readers and adaptation keep working.
   * Without the exercise_notes table this falls back to the old behaviour:
   * pain notes on logs only, which needs at least one logged set.
   * Throws (with a user-facing message) so the note sheet can stay open.
   */
  async function handleSaveNote({
    workoutExerciseId: weId,
    note,
    isPain,
    painSeverity = null,
    painAreas = [],
  }) {
    if (!weId) return
    if (isDemo) throw new Error(DEMO_READ_ONLY_MESSAGE)
    if (!session?.user?.id) throw new Error('Not signed in')
    const text = String(note ?? '').trim()
    const pain = Boolean(isPain)
    const hasLogs = logs.some((l) => l.workout_exercise_id === weId)
    const existing = exerciseNotes.find((n) => n.workout_exercise_id === weId)

    setSavingNoteId(weId)
    setLogError(null)
    try {
      let useNotesTable = notesAvailable
      if (useNotesTable) {
        try {
          if (text) {
            const row = await saveExerciseNote({
              workoutExerciseId: weId,
              note: text,
              isPain: pain,
              painSeverity,
              painAreas,
            })
            setExerciseNotes((prev) => [
              ...prev.filter((n) => n.workout_exercise_id !== weId),
              row,
            ])
          } else {
            if (pain && !hasLogs) {
              throw new Error('Add a few words about the pain so it can be saved.')
            }
            if (existing) {
              await deleteExerciseNote({ workoutExerciseId: weId })
              setExerciseNotes((prev) =>
                prev.filter((n) => n.workout_exercise_id !== weId),
              )
            }
          }
        } catch (err) {
          if (!isMissingNotesTable(err)) throw err
          setNotesAvailable(false)
          useNotesTable = false
        }
      }

      if (!useNotesTable) {
        if (!hasLogs) {
          throw new Error('Log a set first — notes before the first set need a database update.')
        }
        if (text && !pain) {
          throw new Error(
            'Only pain / discomfort notes can be saved until the database is updated — tick the box or clear the note.',
          )
        }
      }

      if (hasLogs) {
        const loggedPain = logs.some(
          (l) => l.workout_exercise_id === weId && l.pain_flag,
        )
        if (pain || loggedPain) {
          try {
            const updated = await updateExercisePain({
              workoutExerciseId: weId,
              painFlag: pain,
              painNote: pain ? text : null,
            })
            mergeUpdatedLogs(updated)
          } catch (err) {
            if (!useNotesTable) throw err
            console.error(err)
            throw new Error(
              'Note saved, but the pain flag on your logged sets could not be updated — try again.',
            )
          }
        }
      }
    } catch (err) {
      console.error(err)
      throw new Error(err?.message || 'Could not save note — try again')
    } finally {
      setSavingNoteId(null)
    }
  }

  async function handleDeleteNote(weId) {
    return handleSaveNote({ workoutExerciseId: weId, note: '', isPain: false })
  }

  async function handleLoadLibrary() {
    setLibraryError(null)
    try {
      setExerciseLibrary(await fetchExerciseLibrary())
    } catch (err) {
      console.error(err)
      setLibraryError(err?.message || 'Could not load the exercise library')
    }
  }

  /** Replace one workout's exercise list (kept in display order). */
  function setWorkoutExercises(workoutId, fn) {
    setWorkoutDetails((prev) => {
      const detail = prev[workoutId]
      if (!detail) return prev
      return {
        ...prev,
        [workoutId]: {
          ...detail,
          exercises: sortWorkoutExercises(fn(detail.exercises)),
        },
      }
    })
  }

  function enqueueEdit(task) {
    const run = editQueueRef.current.then(task)
    editQueueRef.current = run.catch(() => {})
    return run
  }

  /**
   * Athlete edits to their own workout, persisted immediately. Each op is
   * applied to workoutDetails at once (so LogSet / progress see it) and
   * rolled back if the write fails; writes are serialised so rapid taps
   * land in order. Rejects with a user-facing message.
   *   { type: 'update', workoutId, weId, patch, exercise? }
   *   { type: 'add', workoutId, row, exercise }
   *   { type: 'remove', workoutId, weId }
   *   { type: 'reorder', workoutId, patches: [{ id, sort_order }] }
   */
  function handleEditWorkout(op) {
    if (isDemo) return Promise.reject(new Error(DEMO_READ_ONLY_MESSAGE))
    const detail = workoutDetails[op.workoutId]
    if (!detail) return Promise.reject(new Error('Workout not found'))
    const { workoutId } = op

    if (op.type === 'update') {
      const before = detail.exercises.find((we) => we.id === op.weId)
      if (!before) return Promise.reject(new Error('Exercise not found'))
      const optimistic = {
        ...op.patch,
        ...(op.exercise ? { exercise: op.exercise } : {}),
      }
      setWorkoutExercises(workoutId, (list) =>
        list.map((we) => (we.id === op.weId ? { ...we, ...optimistic } : we)),
      )
      return enqueueEdit(() => updateWorkoutExercise(op.weId, op.patch)).then(
        (row) => {
          setWorkoutExercises(workoutId, (list) =>
            list.map((we) => (we.id === row.id ? { ...we, ...row } : we)),
          )
        },
        (err) => {
          setWorkoutExercises(workoutId, (list) =>
            list.map((we) => (we.id === op.weId ? before : we)),
          )
          throw err
        },
      )
    }

    if (op.type === 'add') {
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`
      const hasSortOrder = detail.exercises.every((we) => we.sort_order != null)
      const maxOrder = Math.max(0, ...detail.exercises.map((we) => we.sort_order ?? 0))
      setWorkoutExercises(workoutId, (list) => [
        ...list,
        {
          ...op.row,
          id: tempId,
          exercise: op.exercise,
          ...(hasSortOrder ? { sort_order: maxOrder + 1 } : {}),
        },
      ])
      return enqueueEdit(() => insertWorkoutExercise(op.row)).then(
        (row) => {
          setWorkoutExercises(workoutId, (list) =>
            list.map((we) => (we.id === tempId ? row : we)),
          )
        },
        (err) => {
          setWorkoutExercises(workoutId, (list) =>
            list.filter((we) => we.id !== tempId),
          )
          throw err
        },
      )
    }

    if (op.type === 'remove') {
      const before = detail.exercises.find((we) => we.id === op.weId)
      if (!before) return Promise.reject(new Error('Exercise not found'))
      if (logs.some((l) => l.workout_exercise_id === op.weId)) {
        return Promise.reject(
          new Error('This exercise has logged sets — delete them before removing it.'),
        )
      }
      setWorkoutExercises(workoutId, (list) => list.filter((we) => we.id !== op.weId))
      return enqueueEdit(() => deleteWorkoutExercise(op.weId)).then(
        () => {
          // ON DELETE CASCADE removed the note too.
          setExerciseNotes((prev) =>
            prev.filter((n) => n.workout_exercise_id !== op.weId),
          )
        },
        (err) => {
          setWorkoutExercises(workoutId, (list) =>
            list.some((we) => we.id === before.id) ? list : [...list, before],
          )
          throw err
        },
      )
    }

    if (op.type === 'reorder') {
      const previous = new Map(detail.exercises.map((we) => [we.id, we.sort_order]))
      const byId = new Map(op.patches.map((p) => [p.id, p.sort_order]))
      setWorkoutExercises(workoutId, (list) =>
        list.map((we) => (byId.has(we.id) ? { ...we, sort_order: byId.get(we.id) } : we)),
      )
      return enqueueEdit(async () => {
        const done = []
        try {
          for (const p of op.patches) {
            await updateWorkoutExercise(p.id, { sort_order: p.sort_order })
            done.push(p.id)
          }
        } catch (err) {
          // Best effort: put back the rows that already moved.
          for (const id of done) {
            try {
              await updateWorkoutExercise(id, { sort_order: previous.get(id) })
            } catch (revertErr) {
              console.error('Could not revert reorder:', revertErr)
            }
          }
          throw err
        }
      }).catch((err) => {
        setWorkoutExercises(workoutId, (list) =>
          list.map((we) =>
            previous.has(we.id) ? { ...we, sort_order: previous.get(we.id) } : we,
          ),
        )
        throw err
      })
    }

    return Promise.reject(new Error('Unknown edit'))
  }

  // workout_exercise id → { exerciseId, date, … } for "last time" / PRs.
  const weIndex = useMemo(
    () => workoutExerciseIndex(scheduledWorkouts, workoutDetails),
    [scheduledWorkouts, workoutDetails],
  )

  // scheduled id → { done, total, exerciseCount } for calendar/history status.
  const progressById = useMemo(
    () =>
      buildScheduledProgress(scheduledWorkouts, workoutDetails, logs, logSplits),
    [scheduledWorkouts, workoutDetails, logs, logSplits],
  )

  // Coach demo media for the open workout — fetched lazily (one query per
  // workout), never in the global loader. Errors / missing table → no media.
  const mediaBundle =
    (view === 'workout' || view === 'log') && scheduledId != null
      ? getScheduledBundle(scheduledId)
      : null
  const { media: exerciseMedia } = useExerciseMedia(mediaBundle?.exercises, {
    enabled: Boolean(mediaBundle),
  })

  function changeTab(tab) {
    setView(tab)
    if (tab === 'athletes') setRosterNonce((n) => n + 1)
    setWorkoutReturnView('calendar')
    setScheduledId(null)
    setWorkoutExerciseId(null)
    setEditLogId(null)
    setLogShowRpe(false)
    setJustCompleted(false)
  }

  // Before the loading screen: a background reload must not unmount the
  // recovery form (or its "Password updated" confirmation).
  if (passwordRecovery) {
    return (
      <AuthScreen
        key="recovery"
        mode="recovery"
        onAuthed={() => {
          setPasswordRecovery(false)
          setAuthScreenMode('login')
        }}
        onCancel={async () => {
          await handleSignOut()
          setPasswordRecovery(false)
          setAuthScreenMode('login')
        }}
      />
    )
  }

  // Coach invite link: set a password first (same form as recovery). Data
  // loads in the background; "Continue" then lands on the invite screen.
  if (inviteSetup && session?.user) {
    return (
      <AuthScreen
        key="invite"
        mode="invite"
        inviterName={session.user.user_metadata?.coach_name ?? null}
        onAuthed={() => {
          setInviteSetup(false)
          try {
            window.history.replaceState(null, '', stripInviteParams(window.location.href))
          } catch {
            /* ignore */
          }
        }}
        onCancel={async () => {
          await handleSignOut()
          setInviteSetup(false)
        }}
      />
    )
  }

  if ((bootstrapping && !submitting) || (demoAutoSignIn && !session)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center text-muted">
        {demoAutoSignIn ? 'Opening the demo…' : 'Loading…'}
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <p role="alert" className="text-danger">
          {loadError}
        </p>
        {supabase ? (
          <div className="mt-6 space-y-3">
            {session?.user ? (
              <button
                type="button"
                onClick={handleRetryLoad}
                className="w-full rounded bg-orange py-3 text-sm font-medium text-on-orange hover:bg-orange-dim"
              >
                Retry
              </button>
            ) : null}
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full rounded border border-orange-dim/50 bg-surface py-3 text-sm font-medium text-ink hover:bg-surface-alt"
            >
              Sign out
            </button>
            {signOutError ? (
              <p role="alert" className="text-sm text-danger">
                {signOutError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  if (!session || coachDenied) {
    return (
      <AuthScreen
        key={authScreenMode}
        mode={authScreenMode}
        notice={authNotice}
        noticeTone={authNoticeTone}
        selectedRole={intendedRole}
        onSelectRole={handleSelectRole}
        onBackToRoles={handleBackToRoles}
        roleDenied={coachDenied}
        onUseDifferentAccount={coachDenied ? handleSignOut : undefined}
        onTryDemo={demo.enabled ? handleTryDemo : undefined}
        onAuthed={() => {
          /* session listener loads data */
        }}
      />
    )
  }

  const coaching = isCoach && appMode === 'coaching'
  const demoBanner = isDemo ? (
    <DemoBanner
      onCreateAccount={() => handleLeaveDemo('signup')}
      onSignOut={() => handleLeaveDemo('landing')}
    />
  ) : null
  const modeSwitcher = isCoach ? (
    <ModeSwitcher mode={coaching ? 'coaching' : 'training'} onChange={handleModeChange} />
  ) : null

  // AI onboarding: only for the AI trainer (training_mode 'ai', or the
  // pre-migration behaviour). Coaching mode, coached athletes, invitees and
  // people who haven't chosen never see it — and never call the AI.
  if (
    needsOnboarding &&
    !coaching &&
    gate === 'ai' &&
    view !== 'account' &&
    view !== 'proposals'
  ) {
    const form = (
      <OnboardingForm
        onSubmit={handleOnboardingSubmit}
        error={onboardingError}
        submitting={submitting}
        onSignOut={handleSignOut}
        signOutError={signOutError}
        onAccountDeleted={handleAccountDeleted}
        onHaveCoach={trainingMode === 'ai' && !hasProgram ? handleHaveCoach : undefined}
      />
    )
    if (!isCoach) return form
    return (
      <>
        {modeSwitcher}
        {form}
      </>
    )
  }

  if (view === 'week-summary' && adaptationSummary) {
    return (
      <WeekAdaptationSummary
        weekNumber={adaptationSummary.weekNumber}
        decisions={adaptationSummary.decisions}
        onDismiss={() => {
          setAdaptationSummary(null)
          setView('calendar')
        }}
      />
    )
  }

  if (view === 'proposals') {
    return (
      <ProposedSubstitutionsView onBack={() => setView('account')} />
    )
  }

  const scheduled =
    scheduledId != null ? getScheduledBundle(scheduledId) : null

  const nextWeekEligibility = canGenerateNextWeek(
    scheduledWorkouts,
    workoutsById,
    workoutDetails,
  )
  const calendarScheduled = filterScheduledForCalendar(scheduledWorkouts)

  if (view === 'log' && scheduled && workoutExerciseId) {
    const we = scheduled.exercises.find((e) => e.id === workoutExerciseId)
    if (we) {
      const existingLogs = logs.filter(
        (l) => l.workout_exercise_id === workoutExerciseId,
      )
      if (isCardioExercise(we)) {
        return (
          <LogCardio
            key={we.id}
            workoutExercise={we}
            existingLogs={existingLogs}
            logSplits={logSplits}
            onBack={backToWorkout}
            onSaveSteady={handleSaveCardioSteady}
            onSaveSplit={handleSaveIntervalSplit}
            onSaveRpe={handleSaveRpe}
            saving={savingLog}
            savingRpe={savingRpe}
            error={logError}
            initialShowRpe={logShowRpe}
          />
        )
      }
      const exerciseHistory = we.exercise_id
        ? logs.filter(
            (l) =>
              weIndex.get(l.workout_exercise_id)?.exerciseId === we.exercise_id,
          )
        : existingLogs
      return (
        <LogSet
          key={we.id}
          workoutExercise={we}
          existingLogs={existingLogs}
          exerciseHistory={exerciseHistory}
          weIndex={weIndex}
          scheduledDate={scheduled.date}
          onBack={backToWorkout}
          onSave={handleSaveLog}
          onUpdate={handleUpdateLog}
          onDelete={handleDeleteLog}
          onSaveRpe={handleSaveRpe}
          saving={savingLog}
          savingRpe={savingRpe}
          error={logError}
          initialEditLogId={editLogId}
          initialShowRpe={logShowRpe}
          headerExtras={<HowToDoIt items={exerciseMedia[we.id]} />}
        />
      )
    }
  }

  if (view === 'workout' && scheduled) {
    // Editing: only athletes WITHOUT an active coach ("AI trainer"), only
    // workouts they built themselves (created_by; absent before the
    // migration), and not once the week is done with (see
    // isWorkoutWeekLocked). The server enforces the coach rule as well.
    const w = scheduled.workout
    const weekScheduled = scheduledWorkouts.filter(
      (sw) => workoutsById[sw.workout_id]?.week_number === w.week_number,
    )
    const canEditWorkout =
      !isDemo &&
      coachStatus === 'self' &&
      (w.created_by == null || w.created_by === userId) &&
      !isWorkoutWeekLocked({
        weekNumber: w.week_number,
        maxWeekNumber: nextWeekEligibility.maxWeek,
        weekScheduled,
        todayKey: todayIso(),
      })
    return (
      <>
        {demoBanner}
        <WorkoutDetail
          scheduled={scheduled}
          logs={logs}
          logSplits={logSplits}
          onBack={backToCalendar}
          backLabel={workoutReturnView === 'history' ? 'History' : 'Calendar'}
          onLogExercise={openLog}
          onQuickLogWarmup={isDemo ? null : handleQuickLogWarmup}
          quickLoggingId={quickLoggingId}
          exerciseNotes={exerciseNotes}
          onSaveNote={isDemo ? null : handleSaveNote}
          onDeleteNote={isDemo ? null : handleDeleteNote}
          savingNoteId={savingNoteId}
          onFinishWorkout={isDemo ? undefined : handleFinishWorkout}
          finishingWorkout={finishingWorkout}
          justCompleted={justCompleted}
          error={logError}
          renderExerciseExtras={(we) => <DemoChip items={exerciseMedia[we.id]} />}
          canEdit={canEditWorkout}
          onEditWorkout={handleEditWorkout}
          exerciseLibrary={exerciseLibrary}
          libraryError={libraryError}
          onLoadLibrary={handleLoadLibrary}
          equipmentAllowed={
            equipmentAccess ? equipmentAllowedForAccess(equipmentAccess) : null
          }
          readOnly={isDemo}
        />
      </>
    )
  }

  const topTab = coaching
    ? view === 'account'
      ? 'account'
      : 'athletes'
    : view === 'progress'
      ? 'progress'
      : view === 'leaderboard'
        ? 'leaderboard'
        : view === 'account'
          ? 'account'
          : view === 'history'
            ? 'history'
            : 'calendar'

  const accountView = (
    <AccountView
      email={session.user.email}
      onSignOut={handleSignOut}
      signOutError={signOutError}
      onOpenProposals={() => setView('proposals')}
      onCoachLinksChange={handleCoachLinksChange}
      isCoach={isCoach}
      showProposals={isCoach || gate === 'ai'}
      onAccountDeleted={handleAccountDeleted}
      readOnly={isDemo}
      onCreateAccount={isDemo ? () => handleLeaveDemo('signup') : null}
    />
  )

  return (
    <>
      {demoBanner}
      {modeSwitcher}
      <div className="pb-tab-bar">
        {coaching ? (
          view === 'account' ? (
            accountView
          ) : (
            <AthletesView
              coachId={userId ?? session.user.id}
              rosterNonce={rosterNonce}
            />
          )
        ) : view === 'progress' ? (
          <ProgressView
            scheduledWorkouts={scheduledWorkouts}
            workoutDetails={workoutDetails}
            logs={logs}
          />
        ) : view === 'leaderboard' ? (
          <LeaderboardView currentUserId={userId ?? session.user.id} readOnly={isDemo} />
        ) : view === 'account' ? (
          accountView
        ) : view === 'history' ? (
          <HistoryView
            scheduledWorkouts={scheduledWorkouts}
            progressById={progressById}
            getWorkout={getWorkout}
            workoutDetails={workoutDetails}
            onSelectScheduled={openWorkout}
          />
        ) : gate === 'invite' ? (
          <CoachInviteScreen
            invites={pendingInvites(athleteLinks)}
            profileName={profileName}
            onRespond={handleRespondToInvite}
          />
        ) : gate === 'choose' ? (
          <TrainingChoice
            variant="choose"
            email={session.user.email}
            onChooseAi={handleChooseAi}
            onHaveCoach={handleHaveCoach}
            onCheckInvites={handleCheckInvites}
          />
        ) : (gate === 'waiting' || gate === 'no-coach') && !hasProgram ? (
          <TrainingChoice
            variant={gate === 'waiting' || awaitingCoach ? 'waiting' : 'no-coach'}
            email={session.user.email}
            onChooseAi={handleChooseAi}
            onHaveCoach={handleHaveCoach}
            onCheckInvites={handleCheckInvites}
          />
        ) : (
          <CalendarView
            scheduledWorkouts={scheduledWorkouts}
            upcomingWorkouts={calendarScheduled}
            progressById={progressById}
            getWorkout={getWorkout}
            onSelectScheduled={openWorkout}
            onOpenHistory={() => setView('history')}
            month={calendarMonth}
            onMonthChange={setCalendarMonth}
            canGenerateNextWeek={
              !isDemo &&
              (gate === 'ai' || gate === 'coached') &&
              nextWeekEligibility.ready
            }
            coachManagesTraining={gate === 'coached' || coachStatus === 'coached'}
            notice={
              gate === 'no-coach' || gate === 'waiting' ? (
                <NoCoachNotice email={session.user.email} onChooseAi={handleChooseAi} />
              ) : null
            }
            emptyMessage={
              gate === 'coached' ? 'Your coach hasn’t assigned workouts yet.' : undefined
            }
            onGenerateNextWeek={handleGenerateNextWeek}
            generatingNextWeek={generatingNextWeek}
            generateNextWeekError={nextWeekError}
          />
        )}
      </div>
      <TabBar
        active={topTab}
        onChange={changeTab}
        tabs={coaching ? COACHING_TABS : TRAINING_TABS}
      />
    </>
  )
}
