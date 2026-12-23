import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { config as loadEnvironment } from 'dotenv'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  powerMonitor,
  screen,
  session,
  shell,
  systemPreferences
} from 'electron'
import { HotkeyService } from './hotkey-service'
import { GroqTranscriptionService, TranscriptionError, transcribeWithBackup } from './groq-transcription-service'
import { logPtt } from './ptt-diagnostics'
import { PipelineTiming } from './pipeline-timing'
import { captureContextForMode } from './recording-context'
import { sanitizeRecordingDiagnostic } from '../shared/recording-diagnostics'
import { GeminiProcessingService } from './gemini-processing-service'
import { CleanupPipeline } from './cleanup-pipeline'
import { CancelKey, watchEscape } from './cancel-key'
import { findUpdate } from './update-check'
import { isPhantom } from '../shared/voice-check'
import type { ProcessingContext } from './cleanup-prompts'
import { GroqProcessingService } from './groq-processing-service'
import { ActiveAppService } from './active-app-service'
import { SelectedTextService } from './selected-text-service'
import {
  MAX_VOCABULARY_TERMS,
  normalizeVocabularyTerm
} from './developer-vocabulary'
import {
  addRecordingMetrics,
  countWords,
  EMPTY_AGGREGATE_METRICS,
  logRecordingMetrics,
  summarizeMetrics
} from './performance-metrics'
import { SettingsStore } from './settings-store'
import { APIKeyStore } from './api-key-store'
import { ProviderCredentialsService } from './provider-credentials-service'
import { MissingProviderKeyError } from './provider-errors'
import { TextInsertionService } from './text-insertion-service'
import { spaceWasStripped } from './typed-space'
import { OVERLAY_HEIGHT, OVERLAY_WIDTH, topCentered } from './notch-geometry'
import { NotchPanel, notchWindowOptions, raiseToNotch } from './notch-panel'
import { IPC } from '../shared/ipc'
import {
  copyHotkey,
  DEFAULT_HOTKEY,
  formatHotkey,
  HOTKEY_USAGE_GUIDANCE,
  normalizeHotkey,
  validateHotkey
} from '../shared/hotkey'
import type { HotkeyActionResult, HotkeyConfig } from '../shared/hotkey'
import type {
  AppState,
  AggregateMetrics,
  HotkeyMode,
  OverlayStyle,
  OverlayPhase,
  OverlaySnapshot,
  ProcessingMode,
  RecordingErrorPayload,
  RecordingPayload,
  PermissionSettingsTarget,
  ProviderId
} from '../shared/ipc'

if (!app.isPackaged) {
  loadEnvironment({ path: join(process.cwd(), '.env'), quiet: true })
}

const PRELOAD_PATH = join(__dirname, '../preload/index.js')
const MAX_RECENT_DICTATIONS = 3
const UPDATE_CHECK_EVERY_MS = 24 * 60 * 60 * 1000
const DOWNLOAD_PAGE_URL = 'https://krishadya.github.io/Voca/'
const ACCIDENTAL_TAP_MS = 700
const NOTHING_HEARD_MS = 1_600
const SETTINGS_DROP_PX = 36
const SETTINGS_DROP_MS = 200
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const RECORDING_DELIVERY_TIMEOUT_MS = 5_000
const ERROR_DISPLAY_MS = 3_200

const transcriptionService = new GroqTranscriptionService(() =>
  providerCredentialsService?.getKey('groq')
)
const cleanupPipeline = new CleanupPipeline(
  new GroqProcessingService(() => providerCredentialsService?.getKey('groq')),
  new GeminiProcessingService(() => providerCredentialsService?.getKey('gemini')),
  () => Boolean(providerCredentialsService?.getKey('gemini')),
  (service) => logPtt('cleanup-failed', { service })
)
function nativeHelperPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'voca-fn-control')
    : join(__dirname, '../../build/native/voca-fn-control')
}

const textInsertionService = new TextInsertionService(undefined, (text) => spaceWasStripped(nativeHelperPath(), text))
const activeAppService = new ActiveAppService()
const selectedTextService = new SelectedTextService()

let settingsWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let hotkeyService: HotkeyService | null = null
let settingsStore: SettingsStore | null = null
let providerCredentialsService: ProviderCredentialsService | null = null
let listening = false
let systemSleeping = false
let pendingStartToken: number | null = null
let transitionToken = 0
let hotkeyMode: HotkeyMode = 'unavailable'
let hotkeyMessage = 'Starting keyboard shortcut…'
let hotkey: HotkeyConfig = copyHotkey(DEFAULT_HOTKEY)
let hotkeyPreference: 'default' | 'custom' = 'default'
let hotkeyChangePending = false
let hotkeyCaptureActive = false
let microphoneStatus = 'unknown'
let accessibilityGranted = false
let permissionTimer: ReturnType<typeof setInterval> | null = null
const PERMISSION_POLL_MS = 2000
let onboardingComplete = false
let processingMode: ProcessingMode = 'clean'
let autoPaste = true
let overlayStyle: OverlayStyle = 'detailed'
let developerVocabulary: string[] = []
let aggregateMetrics: AggregateMetrics = { ...EMPTY_AGGREGATE_METRICS }
let recordingProcessingMode: ProcessingMode = 'clean'
let recordingAutoPaste = true
let recordingVocabulary: string[] = []
let recordingHasExternalTarget = true
let recordingSessionId = 0
let recordingContextPromise: Promise<ProcessingContext> = Promise.resolve({})
let recordingReleasedAtMs = 0
let recordingTiming: PipelineTiming | null = null
let lastSubmittedSessionId = 0
let lastMetricsSessionId = 0
let overlayPhase: OverlayPhase = 'hidden'
let overlayText = ''
let recordingDeliveryTimer: ReturnType<typeof setTimeout> | null = null
let overlayHideTimer: ReturnType<typeof setTimeout> | null = null
let overlayGeneration = 0
let overlayStateRevision = 0
let overlaySessionId: number | null = null
let overlayRendererSubscribed = false
let overlayRendererReady = false
let overlayFirstShowLogged = false
const overlayWindowMetadata = new WeakMap<
  BrowserWindow,
  { generation: number; sessionId: number; startedAtMs: number; destructionLogged: boolean }
>()
let quitting = false
let overlayDisplayId: number | null = null
let soundsEnabled = true
let openAtLogin = false
let recentDictations: string[] = []
let updateVersion: string | null = null
let updateCheckedAt = 0
const cancelKey = new CancelKey(() => {
  if (isBusyPhase(overlayPhase)) cancelInterruptedRecording()
}, (onEscape) => watchEscape(nativeHelperPath(), onEscape))
const notchPanel = new NotchPanel({
  preload: PRELOAD_PATH,
  load: (window, route) => loadRenderer(window, route),
  isEnabled: () => onboardingComplete && !listening && !systemSleeping && !quitting &&
    pendingStartToken === null && overlayPhase === 'hidden',
  onChanged: () => broadcastState()
})

function loadRenderer(window: BrowserWindow, route: string): Promise<void> {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL

  if (developmentUrl) {
    return window.loadURL(`${developmentUrl}#/${route}`)
  }

  return window.loadFile(join(__dirname, '../renderer/index.html'), { hash: `/${route}` })
}

function createSettingsWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 800,
    height: 580,
    minWidth: 720,
    minHeight: 540,
    show: false,
    title: 'Voca',
    backgroundColor: '#0d0d0e',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Short interface sounds play here while the window is hidden.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  window.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      window.hide()
      app.dock?.hide()
    }
  })

  window.on('hide', () => {
    if (hotkeyCaptureActive) cancelHotkeyCapture()
  })

  void loadRenderer(window, 'settings')
  return window
}

function createOverlayWindow(): BrowserWindow {
  const window = new BrowserWindow({
    ...notchWindowOptions(PRELOAD_PATH),
    width: OVERLAY_WIDTH,
    height: OVERLAY_HEIGHT
  })
  raiseToNotch(window)
  window.setIgnoreMouseEvents(true)
  return window
}

function currentState(): AppState {
  return {
    appVersion: app.getVersion(),
    listening,
    hotkeyMode,
    hotkeyMessage,
    hotkey: copyHotkey(hotkey),
    microphoneStatus,
    accessibilityGranted,
    onboardingComplete,
    providers: providerCredentialsService?.getStates() ?? {
      groq: { id: 'groq', status: 'missing', validation: 'not-tested', source: 'none' },
      gemini: { id: 'gemini', status: 'missing', validation: 'not-tested', source: 'none' }
    },
    processingMode,
    autoPaste,
    overlayStyle,
    developerVocabulary: [...developerVocabulary],
    stats: summarizeMetrics(aggregateMetrics),
    recordingSessionId,
    overlayPhase,
    overlayText,
    soundsEnabled,
    openAtLogin,
    updateVersion,
    notchPanelOpen: notchPanel.isOpen,
    recentDictations: [...recentDictations]
  }
}

function broadcastState(): void {
  const state = currentState()
  settingsWindow?.webContents.send(IPC.listeningChanged, state)
  if (
    overlayRendererReady &&
    overlayWindow &&
    !overlayWindow.isDestroyed() &&
    !overlayWindow.webContents.isDestroyed()
  ) {
    overlayWindow.webContents.send(IPC.listeningChanged, state)
  }
  notchPanel.send(IPC.listeningChanged, state)
}

function refreshLoginItem(): void {
  // Unpackaged builds would register Electron itself.
  if (app.isPackaged) openAtLogin = app.getLoginItemSettings().openAtLogin
}

/** Looks at most once a day, on launch, on wake, or when Settings opens. */
function checkForUpdate(): void {
  if (!app.isPackaged || Date.now() - updateCheckedAt < UPDATE_CHECK_EVERY_MS) return
  updateCheckedAt = Date.now()
  void findUpdate(app.getVersion()).then((version) => {
    if (!version || version === updateVersion) return
    updateVersion = version
    broadcastState()
  })
}

function showSettings(): void {
  checkForUpdate()
  refreshLoginItem()
  app.dock?.show()
  settingsWindow?.show()
  settingsWindow?.focus()
  broadcastState()
}

/** Opens Settings just below the notch so it reads as coming out of the panel. */
function dropSettingsFromNotch(): void {
  const window = settingsWindow
  if (!window || window.isDestroyed() || window.isVisible()) return showSettings()
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const { width, height } = window.getBounds()
  const x = Math.round(workArea.x + (workArea.width - width) / 2)
  const y = Math.round(workArea.y + Math.min(64, Math.max(0, (workArea.height - height) / 2)))
  window.setOpacity(0)
  window.setPosition(x, y - SETTINGS_DROP_PX, false)
  showSettings()
  const startedAt = performance.now()
  const step = (): void => {
    if (window.isDestroyed()) return
    const progress = Math.min(1, (performance.now() - startedAt) / SETTINGS_DROP_MS)
    const eased = 1 - (1 - progress) ** 3
    window.setOpacity(eased)
    window.setPosition(x, Math.round(y - SETTINGS_DROP_PX * (1 - eased)), false)
    if (progress < 1) setTimeout(step, 8)
  }
  step()
}

function positionOverlay(): void {
  if (!overlayWindow) return
  const display = screen.getAllDisplays().find(({ id }) => id === overlayDisplayId) ?? screen.getPrimaryDisplay()
  overlayWindow.setBounds(topCentered(display.bounds, OVERLAY_WIDTH, OVERLAY_HEIGHT), false)
}

function setProcessingMode(mode: ProcessingMode): void {
  if (processingMode === mode) return
  processingMode = mode
  saveSettings()
  console.info(`[mode] ${mode}`)
  broadcastState()
}

function setAutoPaste(enabled: boolean): void {
  if (autoPaste === enabled) return
  autoPaste = enabled
  saveSettings()
  console.info(`[auto-paste] ${enabled ? 'on' : 'off'}`)
  broadcastState()
}

function setOverlayStyle(style: OverlayStyle): void {
  if (overlayStyle === style) return
  overlayStyle = style
  saveSettings()
  console.info(`[overlay] ${style}`)

  if (overlayPhase === 'hidden') {
    broadcastState()
  } else {
    setOverlay(overlayPhase, overlayText)
  }
}

function beginHotkeyCapture(): HotkeyActionResult {
  if (hotkeyChangePending) return { success: false, message: 'A shortcut change is already in progress.' }
  if (listening || pendingStartToken !== null) {
    return { success: false, message: 'Stop listening before changing the shortcut.' }
  }
  if (!hotkeyService) return { success: false, message: 'The shortcut service is not ready.' }
  if (hotkeyCaptureActive) return { success: true, message: 'Press your new shortcut…' }

  hotkeyService.suspend()
  hotkeyCaptureActive = true
  return { success: true, message: 'Press your new shortcut…' }
}

function cancelHotkeyCapture(): HotkeyActionResult {
  if (!hotkeyCaptureActive) return { success: true, message: hotkeyMessage }
  hotkeyCaptureActive = false

  const result = hotkeyService?.resume() ?? {
    success: false,
    message: 'The shortcut service is not ready.'
  }
  hotkeyMessage = result.message
  broadcastState()
  return result
}

async function setHotkey(value: unknown, preference: 'default' | 'custom' = 'custom'): Promise<HotkeyActionResult> {
  if (hotkeyChangePending) return { success: false, message: 'A shortcut change is already in progress.' }
  if (listening || pendingStartToken !== null) {
    return { success: false, message: 'Stop listening before changing the shortcut.' }
  }

  const nextHotkey = normalizeHotkey(value)
  const validationError = nextHotkey ? validateHotkey(nextHotkey) : HOTKEY_USAGE_GUIDANCE

  if (!nextHotkey || validationError) {
    const resumeResult = cancelHotkeyCapture()
    return {
      success: false,
      message: resumeResult.success ? validationError ?? HOTKEY_USAGE_GUIDANCE : resumeResult.message
    }
  }

  if (!hotkeyService) {
    hotkeyCaptureActive = false
    return { success: false, message: 'The shortcut service is not ready.' }
  }

  hotkeyChangePending = true
  let result: HotkeyActionResult
  try {
    result = await hotkeyService.reconfigure(nextHotkey)
  } catch (error) {
    console.warn('[hotkey] Could not change shortcut:', error)
    hotkeyService.resume()
    result = { success: false, message: 'Could not change the shortcut. Try again or select F8.' }
  } finally {
    hotkeyChangePending = false
  }
  hotkeyCaptureActive = false
  hotkeyMessage = result.message

  if (result.success) {
    hotkey = copyHotkey(nextHotkey)
    hotkeyPreference = preference
    saveSettings()
    console.info(`[hotkey] Changed to ${formatHotkey(hotkey)}`)
  }

  broadcastState()
  return result
}

function resetHotkey(): Promise<HotkeyActionResult> {
  return setHotkey(copyHotkey(DEFAULT_HOTKEY), 'default')
}

function addVocabularyTerm(value: string): boolean {
  const term = normalizeVocabularyTerm(value)
  if (!term || developerVocabulary.length >= MAX_VOCABULARY_TERMS) return false
  if (
    developerVocabulary.some(
      (existing) => existing.toLocaleLowerCase('en-US') === term.toLocaleLowerCase('en-US')
    )
  ) {
    return false
  }

  developerVocabulary = [...developerVocabulary, term]
  saveSettings()
  broadcastState()
  return true
}

function removeVocabularyTerm(value: string): boolean {
  const comparisonKey = normalizeVocabularyTerm(value).toLocaleLowerCase('en-US')
  const nextVocabulary = developerVocabulary.filter(
    (term) => term.toLocaleLowerCase('en-US') !== comparisonKey
  )
  if (!comparisonKey || nextVocabulary.length === developerVocabulary.length) return false

  developerVocabulary = nextVocabulary
  saveSettings()
  broadcastState()
  return true
}

function saveSettings(): void {
  settingsStore?.save({
    processingMode,
    autoPaste,
    overlayStyle,
    developerVocabulary,
    aggregateMetrics,
    hotkey,
    hotkeyPreference,
    onboardingComplete,
    soundsEnabled
  })
}

function clearRecordingDeliveryTimer(): void {
  if (recordingDeliveryTimer) {
    clearTimeout(recordingDeliveryTimer)
    recordingDeliveryTimer = null
  }
}

function clearOverlayHideTimer(): void {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }
}

function logOverlayTiming(
  generation: number,
  sessionId: number,
  event: string,
  startedAtMs: number
): void {
  if (app.isPackaged) return
  console.info(
    `[overlay:lifecycle] generation ${generation}, session ${sessionId}: ${event} ` +
      `(+${Math.round(performance.now() - startedAtMs)}ms)`
  )
}

function currentOverlaySnapshot(): OverlaySnapshot {
  return {
    generation: overlayGeneration,
    revision: overlayStateRevision,
    state: currentState()
  }
}

function destroyOverlayPanel(reason: string): void {
  const window = overlayWindow

  overlayGeneration += 1
  overlayWindow = null
  overlaySessionId = null
  overlayRendererSubscribed = false
  overlayRendererReady = false
  overlayFirstShowLogged = false

  if (!window || window.isDestroyed()) return

  const metadata = overlayWindowMetadata.get(window)
  if (metadata && !metadata.destructionLogged) {
    metadata.destructionLogged = true
    logOverlayTiming(
      metadata.generation,
      metadata.sessionId,
      `destruction (${reason})`,
      metadata.startedAtMs
    )
  }

  window.hide()
  window.destroy()
}

function createOverlayForSession(sessionId: number): void {
  const generation = ++overlayGeneration
  overlaySessionId = sessionId
  overlayRendererSubscribed = false
  overlayRendererReady = false
  overlayFirstShowLogged = false

  setImmediate(() => {
    if (
      generation !== overlayGeneration ||
      overlaySessionId !== sessionId ||
      recordingSessionId !== sessionId ||
      overlayPhase === 'hidden'
    ) {
      return
    }

    const startedAtMs = performance.now()
    logOverlayTiming(generation, sessionId, 'creation started', startedAtMs)

    let window: BrowserWindow
    try {
      window = createOverlayWindow()
    } catch (error) {
      console.error('[overlay] Could not create overlay window:', readableError(error))
      if (generation === overlayGeneration && overlaySessionId === sessionId) {
        destroyOverlayPanel('creation failed')
      }
      return
    }

    overlayWindow = window
    overlayWindowMetadata.set(window, {
      generation,
      sessionId,
      startedAtMs,
      destructionLogged: false
    })

    window.once('closed', () => {
      const metadata = overlayWindowMetadata.get(window)
      if (metadata && !metadata.destructionLogged) {
        metadata.destructionLogged = true
        logOverlayTiming(
          metadata.generation,
          metadata.sessionId,
          'destruction (window closed)',
          metadata.startedAtMs
        )
      }

      if (overlayWindow === window && overlayGeneration === generation) {
        overlayWindow = null
        overlaySessionId = null
        overlayRendererSubscribed = false
        overlayRendererReady = false
        overlayFirstShowLogged = false
      }
    })

    overlayDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
    void loadRenderer(window, notchPanel.route('overlay', overlayDisplayId))
      .then(() => {
        if (
          overlayWindow === window &&
          overlayGeneration === generation &&
          overlaySessionId === sessionId
        ) {
          logOverlayTiming(generation, sessionId, 'navigation complete', startedAtMs)
        }
      })
      .catch((error) => {
        if (
          overlayWindow === window &&
          overlayGeneration === generation &&
          overlaySessionId === sessionId
        ) {
          console.error('[overlay] Renderer failed to load:', readableError(error))
          destroyOverlayPanel('navigation failed')
        }
      })
  })
}

/**
 * Reasserts native window properties that macOS can silently reset on panel
 * windows after hide/show cycles, Space transitions, or fullscreen changes.
 * Called immediately before every showInactive() so the overlay reliably
 * appears on the currently active Space and over fullscreen applications.
 */
function reassertOverlayNativeState(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  raiseToNotch(overlayWindow)
}

function showCurrentOverlayWindow(): void {
  const window = overlayWindow
  if (
    !overlayRendererReady ||
    !window ||
    window.isDestroyed() ||
    overlayPhase === 'hidden'
  ) {
    return
  }

  positionOverlay()
  reassertOverlayNativeState()
  window.showInactive()

  if (!overlayFirstShowLogged) {
    overlayFirstShowLogged = true
    const metadata = overlayWindowMetadata.get(window)
    if (metadata) {
      logOverlayTiming(
        metadata.generation,
        metadata.sessionId,
        'first showInactive',
        metadata.startedAtMs
      )
    }
  }
}

function setOverlay(phase: OverlayPhase, text = ''): void {
  logPtt('overlay phase', { sessionId: recordingSessionId, phase })
  overlayPhase = phase
  overlayText = text
  overlayStateRevision += 1

  if (phase === 'hidden') {
    destroyOverlayPanel('hidden')
  } else {
    showCurrentOverlayWindow()
  }

  cancelKey.update(isBusyPhase(phase), hotkey)
  broadcastState()
}

function isBusyPhase(phase: OverlayPhase): boolean {
  return phase === 'listening' || phase === 'transcribing' || phase === 'processing'
}

function scheduleOverlayHide(sessionId: number, delayMs: number): void {
  clearOverlayHideTimer()
  overlayHideTimer = setTimeout(() => {
    overlayHideTimer = null
    if (recordingSessionId === sessionId && !listening) setOverlay('hidden')
  }, delayMs)
}

function readableError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function showOperationFailure(
  sessionId: number,
  error: unknown,
  overlayMessage = "Couldn't transcribe that",
  operation = 'transcription'
): void {
  // A late failure from an older request must not open Settings over a new target.
  if (sessionId !== recordingSessionId) return
  if (error instanceof MissingProviderKeyError) {
    const name = error.provider === 'groq' ? 'Groq' : 'Gemini'
    overlayMessage = `Add your ${name} key in Settings`
    operation = `${error.provider} credentials`
    showSettings()
  }
  if (error instanceof TranscriptionError) {
    if (error.status === 429) overlayMessage = "Groq's free limit is used up\n\nTry again in a little while."
    else if (error.status === 401) overlayMessage = "Groq didn't accept your key\n\nCheck it under Keys in Settings."
    else if (error.category === 'network' || error.category === 'timeout') overlayMessage = "Couldn't reach Groq\n\nCheck your internet and try again."
    else if (error.category === 'empty-transcript') overlayMessage = "Voca didn't hear anything"
  }
  logPtt('operation-failed', {
    sessionId, operation,
    category: error instanceof TranscriptionError ? error.category :
      error instanceof MissingProviderKeyError ? 'missing-key' : 'operation-error',
    ...(error instanceof TranscriptionError && error.status !== undefined ? { status: error.status } : {})
  })
  clearRecordingDeliveryTimer()
  listening = false
  setOverlay('error', overlayMessage)
  scheduleOverlayHide(sessionId, ERROR_DISPLAY_MS)
}

async function captureRecordingContext(mode: ProcessingMode, timing: PipelineTiming): Promise<ProcessingContext> {
  // Both begin during recording. Clipboard capture never changes app focus;
  // it need not wait for the two lsappinfo subprocesses to finish.
  const context = await captureContextForMode(mode,
    () => timing.measure('active-app-capture', () => activeAppService.capture()),
    () => timing.measure('selected-text-capture', () =>
      selectedTextService.capture(() => recordingSessionId === timing.sessionId)))
  logPtt('context ready', { sessionId: timing.sessionId, selectedCharacters: context.selectedText?.length ?? 0 })
  return context
}

function setListening(next: boolean, source: string): void {
  if (listening === next) return

  listening = next
  console.info(`[listening] ${next ? 'started' : 'stopped'} by ${source}`)

  if (next) {
    clearRecordingDeliveryTimer()
    clearOverlayHideTimer()
    recordingSessionId += 1
    logPtt('recording session started', { sessionId: recordingSessionId })
    const sessionId = recordingSessionId
    const mode = processingMode
    recordingTiming = new PipelineTiming(sessionId, (stage, durationMs) =>
      logPtt('latency', { sessionId, mode, stage, durationMs }), undefined, !app.isPackaged)
    recordingProcessingMode = processingMode
    recordingAutoPaste = autoPaste
    recordingVocabulary = [...developerVocabulary]
    recordingHasExternalTarget = BrowserWindow.getFocusedWindow() === null
    recordingReleasedAtMs = 0
    recordingContextPromise = captureRecordingContext(recordingProcessingMode, recordingTiming)
    notchPanel.close()
    destroyOverlayPanel('superseded by new recording')
    setOverlay('listening')
    createOverlayForSession(recordingSessionId)
  } else {
    const stoppedSessionId = recordingSessionId
    recordingReleasedAtMs = performance.now()
    recordingTiming?.mark('release')
    recordingTiming?.span('native-observed-to-electron-release', 'native-release', 'release')
    setOverlay('transcribing')
    clearRecordingDeliveryTimer()
    recordingDeliveryTimer = setTimeout(() => {
      recordingDeliveryTimer = null
      showOperationFailure(stoppedSessionId, new Error('Recorder did not provide audio'))
    }, RECORDING_DELIVERY_TIMEOUT_MS)
  }
}

async function ensureMicrophonePermission(): Promise<boolean> {
  if (process.platform !== 'darwin') {
    microphoneStatus = 'prompted by the browser'
    return true
  }

  microphoneStatus = systemPreferences.getMediaAccessStatus('microphone')

  if (microphoneStatus === 'not-determined') {
    const granted = await systemPreferences.askForMediaAccess('microphone')
    microphoneStatus = granted ? 'granted' : systemPreferences.getMediaAccessStatus('microphone')
  }

  broadcastState()
  return microphoneStatus === 'granted'
}

async function startListening(source: string): Promise<void> {
  logPtt('recording start requested', { source, listening, pending: pendingStartToken !== null })
  if (quitting || systemSleeping || listening || pendingStartToken !== null || hotkeyCaptureActive || hotkeyChangePending) return

  const token = ++transitionToken
  pendingStartToken = token
  const permissionGranted = await ensureMicrophonePermission()

  if (pendingStartToken !== token) return
  pendingStartToken = null

  if (!permissionGranted) {
    showSettings()
    void dialog.showMessageBox(settingsWindow!, {
      type: 'warning',
      title: 'Microphone Access Required',
      message: 'Voca needs microphone access to listen.',
      detail: 'Enable Voca in System Settings → Privacy & Security → Microphone, then try again.',
      buttons: ['OK']
    })
    return
  }

  setListening(true, source)
}

function cancelInterruptedRecording(): void {
  // Invalidate before broadcasting false so neither pending getUserMedia nor
  // an old stop/blob/provider response can be mistaken for a completed session.
  ++transitionToken
  pendingStartToken = null
  recordingSessionId += 1
  listening = false
  recordingContextPromise = Promise.resolve({})
  clearRecordingDeliveryTimer()
  clearOverlayHideTimer()
  setOverlay('hidden')
  logPtt('recording cancelled by interruption', { sessionId: recordingSessionId })
}

/** macOS does not notify apps about privacy changes, so re-read them. */
function refreshPermissions(retryHotkey = false): void {
  if (process.platform !== 'darwin' || quitting || systemSleeping) return
  const microphone = systemPreferences.getMediaAccessStatus('microphone')
  const trusted = systemPreferences.isTrustedAccessibilityClient(false)
  const newlyTrusted = trusted && !accessibilityGranted
  const changed = microphone !== microphoneStatus || trusted !== accessibilityGranted
  microphoneStatus = microphone
  accessibilityGranted = trusted
  if (changed) broadcastState()
  if (newlyTrusted || (retryHotkey && hotkeyMode !== 'hold')) hotkeyService?.retryAccess()
}

function onSystemSuspend(): void {
  if (quitting || systemSleeping) return
  systemSleeping = true
  logPtt('system suspend', { shortcut: formatHotkey(hotkey) })
  cancelInterruptedRecording()
  hotkeyCaptureActive = false
  hotkeyService?.systemSuspend()
}

function onSystemResume(): void {
  if (quitting) return
  systemSleeping = false
  logPtt('system resume', { shortcut: formatHotkey(hotkey) })
  hotkeyService?.systemResume()
  void notchPanel.refresh()
  checkForUpdate()
}

function stopListening(source: string): void {
  logPtt('recording stop requested', { source, sessionId: recordingSessionId, listening })
  if (pendingStartToken !== null) {
    ++transitionToken
    pendingStartToken = null
  }

  setListening(false, source)
}

async function toggleListening(source: string): Promise<void> {
  if (listening || pendingStartToken !== null) {
    stopListening(source)
  } else {
    await startListening(source)
  }
}

function discardRecording(sessionId: number): void {
  if (sessionId !== recordingSessionId || listening) return
  logPtt('recording discarded before audio was captured', { sessionId })
  clearRecordingDeliveryTimer()
  setOverlay('hidden')
}

/** Nothing was said: write nothing. An accidental tap closes without a message. */
function finishWithoutWords(payload: RecordingPayload): void {
  if (payload.sessionId !== recordingSessionId || listening) return
  logPtt('no speech heard', { sessionId: payload.sessionId })
  if (payload.durationMs < ACCIDENTAL_TAP_MS) return setOverlay('hidden')
  setOverlay('error', "Voca didn't hear anything")
  scheduleOverlayHide(payload.sessionId, NOTHING_HEARD_MS)
}

function isRecordingPayload(value: unknown): value is RecordingPayload {
  if (!value || typeof value !== 'object') return false
  const payload = value as Partial<RecordingPayload>
  return (
    Number.isInteger(payload.sessionId) &&
    typeof payload.durationMs === 'number' &&
    Number.isFinite(payload.durationMs) && payload.durationMs >= 0 &&
    typeof payload.mimeType === 'string' &&
    payload.audioData instanceof ArrayBuffer
  )
}

async function transcribeRecording(payload: RecordingPayload): Promise<void> {
  if (payload.sessionId !== recordingSessionId || listening || lastSubmittedSessionId === payload.sessionId) {
    console.info(`[recording] Ignored stale session ${payload.sessionId}`)
    return
  }

  clearRecordingDeliveryTimer()
  lastSubmittedSessionId = payload.sessionId
  const timing = recordingTiming!
  const mode = recordingProcessingMode
  const vocabulary = recordingVocabulary
  const shouldAutoPaste = recordingAutoPaste && recordingHasExternalTarget
  const isCurrent = (): boolean => payload.sessionId === recordingSessionId && !listening
  timing.mark('audio-received')
  timing.span('release-to-audio-received', 'release', 'audio-received')
  timing.span('audio-ipc', 'buffer-ready', 'audio-received')
  const contextPromise = recordingContextPromise
  const releaseStartedAtMs = recordingReleasedAtMs || performance.now()
  const audio = Buffer.from(payload.audioData)

  if (audio.byteLength === 0) {
    discardRecording(payload.sessionId)
    return
  }

  if (audio.byteLength > MAX_AUDIO_BYTES) {
    showOperationFailure(payload.sessionId, new Error('Recording exceeds the 25 MB upload limit'))
    return
  }

  logPtt('audio received / transcription requested', {
    sessionId: payload.sessionId, durationMs: Math.round(payload.durationMs), bytes: audio.byteLength
  })

  if (payload.voice === 'none') {
    finishWithoutWords(payload)
    return
  }

  setOverlay('transcribing')

  try {
    const transcriptionStartedAtMs = performance.now()
    const rawTranscript = await timing.measure('groq-total', () => transcribeWithBackup(transcriptionService, {
      audio,
      mimeType: payload.mimeType,
      vocabulary,
      onTiming: app.isPackaged ? undefined : (stage, durationMs) =>
        logPtt('latency', { sessionId: payload.sessionId, mode, stage: `groq-${stage}`, durationMs })
    }, isCurrent))
    const transcriptionLatencyMs = performance.now() - transcriptionStartedAtMs

    if (payload.sessionId !== recordingSessionId || listening) return

    logPtt('transcription completed', { sessionId: payload.sessionId })

    if (isPhantom(rawTranscript, payload.voice ?? 'unknown', vocabulary)) {
      finishWithoutWords(payload)
      return
    }

    let finalOutput = rawTranscript
    let processingLatencyMs = 0
    let cleaned = true
    if (mode !== 'raw') {
      setOverlay('processing')
      // Losing the extra context must not lose the dictation.
      const context: ProcessingContext = mode === 'dev-prompt'
        ? await timing.measure('context-wait-after-groq', () => contextPromise.catch(() => ({})))
        : {}
      if (!isCurrent()) return

      const processingStartedAtMs = performance.now()
      const result = await timing.measure('cleanup-total', () => cleanupPipeline.run(
        rawTranscript, mode, { ...context, vocabulary }, isCurrent,
        app.isPackaged ? undefined : (stage, durationMs) =>
          logPtt('latency', { sessionId: payload.sessionId, mode, stage: `cleanup-${stage}`, durationMs })
      ))
      finalOutput = result.text
      cleaned = result.cleaned
      processingLatencyMs = performance.now() - processingStartedAtMs
    }

    if (payload.sessionId !== recordingSessionId || listening) return

    timing.mark('final-output')
    recentDictations = [finalOutput, ...recentDictations].slice(0, MAX_RECENT_DICTATIONS)
    timing.span('release-to-final-output', 'release', 'final-output')
    const recordingMetrics = {
      recordingDurationMs: payload.durationMs,
      transcriptionLatencyMs,
      processingLatencyMs,
      totalLatencyMs: performance.now() - releaseStartedAtMs,
      wordCount: countWords(finalOutput),
      usedCleanup: mode !== 'raw' && cleaned
    }

    if (lastMetricsSessionId !== payload.sessionId) {
      lastMetricsSessionId = payload.sessionId
      aggregateMetrics = addRecordingMetrics(aggregateMetrics, recordingMetrics)
      // Persist after dispatch/copy, not on the latency-critical pre-paste path.
      if (!app.isPackaged) logRecordingMetrics(recordingMetrics, payload.sessionId)
    }

    if (!onboardingComplete) {
      // The setup window shows the result itself; leave the clipboard alone.
      setOverlay('pasted', 'Pasted')
      scheduleOverlayHide(payload.sessionId, 1_400)
      saveSettings()
      return
    }

    setOverlay('transcript', finalOutput)

    timing.mark('insertion-start')
    const insertionResult = await textInsertionService.insert(
      finalOutput,
      shouldAutoPaste,
      {
        isCurrent,
        onQueueReady: () => {
          timing.mark('clipboard-ready')
          timing.span('clipboard-queue', 'insertion-start', 'clipboard-ready')
        },
        onPasted: () => {
          timing.mark('paste-dispatched')
          timing.span('text-insertion', 'insertion-start', 'paste-dispatched')
          timing.span('release-to-paste-dispatch', 'release', 'paste-dispatched')
          if (!isCurrent()) return
          if (cleaned) setOverlay('pasted', 'Pasted')
          else setOverlay('copied', "Pasted exactly as you said it\n\nVoca couldn't tidy it up this time.")
          scheduleOverlayHide(payload.sessionId, cleaned ? 1_400 : ERROR_DISPLAY_MS)
          setImmediate(() => saveSettings())
        }
      }
    )
    timing.mark('insertion-finished')
    timing.span('clipboard-transaction', 'insertion-start', 'insertion-finished')
    if (insertionResult.status !== 'pasted') {
      timing.span('text-insertion', 'insertion-start', 'insertion-finished')
      if (insertionResult.status === 'copied') timing.span('release-to-copy', 'release', 'insertion-finished')
      saveSettings()
    }

    if (payload.sessionId !== recordingSessionId || listening) return

    if (insertionResult.status === 'pasted') {
      console.info(
        `[insertion] Pasted; clipboard ${insertionResult.clipboardRestored ? 'restored' : 'not restored'}`
      )
      return
    }
    if (insertionResult.status === 'cancelled') return

    if (insertionResult.error) {
      console.error('[insertion] Auto-paste unavailable:', insertionResult.error)
    }

    const copiedMessage =
      insertionResult.status === 'copied'
        ? `Copied. Press ⌘V to paste\n\n${finalOutput}`
        : `Couldn't copy your text\n\n${finalOutput}`
    setOverlay('copied', copiedMessage)
    const displayTimeMs = Math.min(15_000, Math.max(7_000, finalOutput.length * 40))
    scheduleOverlayHide(payload.sessionId, displayTimeMs)
  } catch (error) {
    showOperationFailure(payload.sessionId, error)
  }
}

function isProviderId(value: unknown): value is ProviderId {
  return value === 'groq' || value === 'gemini'
}

function isPermissionSettingsTarget(value: unknown): value is PermissionSettingsTarget {
  return value === 'microphone' || value === 'accessibility' || value === 'input-monitoring'
}

function isSettingsSender(webContentsId: number): boolean {
  return webContentsId === settingsWindow?.webContents.id
}

function isCurrentOverlaySender(webContentsId: number): boolean {
  return (
    overlayWindow !== null &&
    !overlayWindow.isDestroyed() &&
    !overlayWindow.webContents.isDestroyed() &&
    webContentsId === overlayWindow.webContents.id
  )
}

function installIpcHandlers(): void {
  ipcMain.handle(IPC.getAppState, () => currentState())
  ipcMain.handle(IPC.overlayReady, (event) => {
    if (
      !isCurrentOverlaySender(event.sender.id) ||
      overlaySessionId !== recordingSessionId ||
      overlayPhase === 'hidden'
    ) {
      return null
    }

    if (!overlayRendererSubscribed) {
      overlayRendererSubscribed = true
      const metadata = overlayWindow ? overlayWindowMetadata.get(overlayWindow) : undefined
      if (metadata) {
        logOverlayTiming(
          metadata.generation,
          metadata.sessionId,
          'renderer ready',
          metadata.startedAtMs
        )
      }
    }

    return currentOverlaySnapshot()
  })
  ipcMain.handle(
    IPC.overlayPresented,
    (event, generation: unknown, revision: unknown, sessionId: unknown) => {
      if (
        !isCurrentOverlaySender(event.sender.id) ||
        !overlayRendererSubscribed ||
        !Number.isInteger(generation) ||
        !Number.isInteger(revision) ||
        !Number.isInteger(sessionId) ||
        overlayPhase === 'hidden'
      ) {
        return null
      }

      if (
        generation !== overlayGeneration ||
        revision !== overlayStateRevision ||
        sessionId !== overlaySessionId ||
        sessionId !== recordingSessionId
      ) {
        return currentOverlaySnapshot()
      }

      overlayRendererReady = true
      showCurrentOverlayWindow()
      return null
    }
  )
  ipcMain.handle(IPC.toggleListening, () => toggleListening('settings'))
  ipcMain.on(IPC.audioLevel, (event, level: unknown) => {
    if (!isSettingsSender(event.sender.id) || !listening || typeof level !== 'number' || !Number.isFinite(level)) return
    if (overlayRendererReady && overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send(IPC.audioLevel, Math.min(1, Math.max(0, level)))
    }
  })
  ipcMain.handle(IPC.setSoundsEnabled, (event, enabled: unknown) => {
    if (!isSettingsSender(event.sender.id) || typeof enabled !== 'boolean') return
    soundsEnabled = enabled
    saveSettings()
    broadcastState()
  })
  ipcMain.handle(IPC.setOpenAtLogin, (event, enabled: unknown) => {
    if (!isSettingsSender(event.sender.id) || typeof enabled !== 'boolean') return
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: enabled })
    refreshLoginItem()
    broadcastState()
  })
  ipcMain.handle(IPC.openDownloadPage, async (event) => {
    if (!isSettingsSender(event.sender.id) && !notchPanel.isPanelSender(event.sender.id)) return
    notchPanel.close()
    await shell.openExternal(DOWNLOAD_PAGE_URL)
  })
  ipcMain.handle(IPC.copyRecent, (event, index: unknown) => {
    if (!notchPanel.isPanelSender(event.sender.id) || !Number.isInteger(index)) return false
    const text = recentDictations[index as number]
    if (!text) return false
    clipboard.writeText(text)
    return true
  })
  ipcMain.handle(IPC.openSettings, (event) => {
    if (!notchPanel.isPanelSender(event.sender.id)) return
    notchPanel.close()
    dropSettingsFromNotch()
  })
  ipcMain.handle(IPC.quitApp, (event) => {
    if (!notchPanel.isPanelSender(event.sender.id)) return
    quitting = true
    app.quit()
  })
  ipcMain.handle(IPC.setProcessingMode, (event, mode: unknown) => {
    if (!isSettingsSender(event.sender.id) && !notchPanel.isPanelSender(event.sender.id)) return
    if (mode !== 'raw' && mode !== 'clean' && mode !== 'dev-prompt') return
    setProcessingMode(mode)
  })
  ipcMain.handle(IPC.setAutoPaste, (event, enabled: unknown) => {
    if (!isSettingsSender(event.sender.id) || typeof enabled !== 'boolean') return
    setAutoPaste(enabled)
  })
  ipcMain.handle(IPC.setOverlayStyle, (event, style: unknown) => {
    if (!isSettingsSender(event.sender.id)) return
    if (style !== 'detailed' && style !== 'minimal') return
    setOverlayStyle(style)
  })
  ipcMain.handle(IPC.addVocabularyTerm, (event, term: unknown) => {
    if (event.sender.id !== settingsWindow?.webContents.id || typeof term !== 'string') return false
    return addVocabularyTerm(term)
  })
  ipcMain.handle(IPC.removeVocabularyTerm, (event, term: unknown) => {
    if (event.sender.id !== settingsWindow?.webContents.id || typeof term !== 'string') return false
    return removeVocabularyTerm(term)
  })
  ipcMain.handle(IPC.beginHotkeyCapture, (event) => {
    if (event.sender.id !== settingsWindow?.webContents.id) {
      return { success: false, message: 'Shortcut capture is only available in Settings.' }
    }
    return beginHotkeyCapture()
  })
  ipcMain.handle(IPC.cancelHotkeyCapture, (event) => {
    if (event.sender.id !== settingsWindow?.webContents.id) {
      return { success: false, message: 'Shortcut capture is only available in Settings.' }
    }
    return cancelHotkeyCapture()
  })
  ipcMain.handle(IPC.setHotkey, (event, value: unknown) => {
    if (event.sender.id !== settingsWindow?.webContents.id) {
      return { success: false, message: 'Shortcut changes are only available in Settings.' }
    }
    return setHotkey(value)
  })
  ipcMain.handle(IPC.resetHotkey, (event) => {
    if (event.sender.id !== settingsWindow?.webContents.id) {
      return { success: false, message: 'Shortcut changes are only available in Settings.' }
    }
    return resetHotkey()
  })
  ipcMain.handle(IPC.setProviderKey, async (event, provider: unknown, key: unknown) => {
    if (!isSettingsSender(event.sender.id) || !isProviderId(provider) || typeof key !== 'string') {
      throw new Error('Invalid provider key request')
    }
    if (!providerCredentialsService) throw new Error('Credential storage is not ready')
    const result = await providerCredentialsService.setKey(provider, key)
    broadcastState()
    return result
  })
  ipcMain.handle(IPC.removeProviderKey, async (event, provider: unknown) => {
    if (!isSettingsSender(event.sender.id) || !isProviderId(provider)) {
      throw new Error('Invalid provider key request')
    }
    if (!providerCredentialsService) throw new Error('Credential storage is not ready')
    const result = await providerCredentialsService.removeKey(provider)
    broadcastState()
    return result
  })
  ipcMain.handle(IPC.validateProvider, async (event, provider: unknown) => {
    if (!isSettingsSender(event.sender.id) || !isProviderId(provider)) {
      throw new Error('Invalid provider validation request')
    }
    if (!providerCredentialsService) throw new Error('Credential storage is not ready')
    const result = await providerCredentialsService.validate(provider)
    broadcastState()
    return result
  })
  ipcMain.handle(IPC.openProviderKeyPage, async (event, provider: unknown) => {
    if (!isSettingsSender(event.sender.id) || !isProviderId(provider)) return
    const url =
      provider === 'groq'
        ? 'https://console.groq.com/keys'
        : 'https://aistudio.google.com/app/apikey'
    await shell.openExternal(url)
  })
  ipcMain.handle(IPC.requestMicrophonePermission, async (event) => {
    if (!isSettingsSender(event.sender.id)) return false
    return ensureMicrophonePermission()
  })
  ipcMain.handle(IPC.requestAccessibilityPermission, (event) => {
    if (!isSettingsSender(event.sender.id)) return false
    if (process.platform === 'darwin') {
      systemPreferences.isTrustedAccessibilityClient(true)
      refreshPermissions(true)
    } else {
      accessibilityGranted = true
      broadcastState()
    }
    return accessibilityGranted
  })
  ipcMain.handle(IPC.openPermissionSettings, async (event, target: unknown) => {
    if (!isSettingsSender(event.sender.id) || !isPermissionSettingsTarget(target)) return
    const pane =
      target === 'microphone'
        ? 'Privacy_Microphone'
        : target === 'accessibility'
          ? 'Privacy_Accessibility'
          : 'Privacy_ListenEvent'
    await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`)
  })
  ipcMain.handle(IPC.completeOnboarding, (event) => {
    if (!isSettingsSender(event.sender.id)) return false
    if (!providerCredentialsService?.hasRequiredKeys()) return false
    onboardingComplete = true
    recentDictations = []
    saveSettings()
    broadcastState()
    return true
  })

  ipcMain.handle(IPC.transcribeRecording, async (event, payload: unknown) => {
    if (event.sender.id !== settingsWindow?.webContents.id) {
      throw new Error('Audio submissions are only accepted from the recorder window')
    }

    if (!isRecordingPayload(payload)) {
      showOperationFailure(recordingSessionId, new Error('Recorder sent invalid audio data'))
      return
    }

    await transcribeRecording(payload)
  })

  ipcMain.on(IPC.recordingError, (event, payload: RecordingErrorPayload) => {
    if (event.sender.id !== settingsWindow?.webContents.id) return
    if (!payload || payload.sessionId !== recordingSessionId) return
    showOperationFailure(payload.sessionId, new Error(payload.message), "Couldn't record that", 'recording')
  })
  ipcMain.on(IPC.discardRecording, (event, sessionId: unknown) => {
    if (!isSettingsSender(event.sender.id) || !Number.isInteger(sessionId)) return
    discardRecording(sessionId as number)
  })
  ipcMain.on(IPC.recordingDiagnostic, (event, payload: unknown) => {
    if (app.isPackaged || !isSettingsSender(event.sender.id)) return
    const diagnostic = sanitizeRecordingDiagnostic(payload)
    if (diagnostic) {
      logPtt(`renderer ${diagnostic.stage}`, { ...diagnostic })
      recordingTiming?.recorder(diagnostic)
    }
  })
}

function configureMediaPermissions(): void {
  const isSettingsRenderer = (webContentsId: number): boolean =>
    settingsWindow?.webContents.id === webContentsId

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return permission === 'media' && webContents !== null && isSettingsRenderer(webContents.id)
  })

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const onlyAudioRequested =
      permission === 'media' &&
      'mediaTypes' in details &&
      Array.isArray(details.mediaTypes) &&
      !details.mediaTypes.includes('video')
    callback(Boolean(onlyAudioRequested && isSettingsRenderer(webContents.id)))
  })
}

void app.whenReady().then(async () => {
  app.setName('Voca')
  app.dock?.hide()

  settingsStore = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  const savedSettings = settingsStore.load()
  providerCredentialsService = new ProviderCredentialsService(
    new APIKeyStore(join(app.getPath('userData'), 'provider-keys.json')),
    {
      ...(process.env.GROQ_API_KEY?.trim() ? { groq: process.env.GROQ_API_KEY.trim() } : {}),
      ...(process.env.GEMINI_API_KEY?.trim() ? { gemini: process.env.GEMINI_API_KEY.trim() } : {})
    }
  )
  await providerCredentialsService.initialize()
  processingMode = savedSettings.processingMode
  autoPaste = savedSettings.autoPaste
  overlayStyle = savedSettings.overlayStyle
  soundsEnabled = savedSettings.soundsEnabled
  developerVocabulary = savedSettings.developerVocabulary
  aggregateMetrics = savedSettings.aggregateMetrics
  hotkey = savedSettings.hotkey
  hotkeyPreference = savedSettings.hotkeyPreference
  onboardingComplete = savedSettings.onboardingComplete
  if (!savedSettings.onboardingStateWasPresent) {
    // Existing development installs with both .env keys stay configured after this migration.
    onboardingComplete = providerCredentialsService.hasRequiredKeys()
  }
  // Persist the default/custom marker so future migrations preserve explicit choices.
  saveSettings()
  console.info(`[mode] ${processingMode}`)
  console.info(`[auto-paste] ${autoPaste ? 'on' : 'off'}`)
  console.info(`[overlay] ${overlayStyle}`)
  console.info(`[vocabulary] ${developerVocabulary.length} terms loaded`)

  settingsWindow = createSettingsWindow()
  settingsWindow.once('ready-to-show', () => {
    // Voca has no Dock or menu bar icon, so opening it by hand must show something.
    if (!onboardingComplete || !app.getLoginItemSettings().wasOpenedAtLogin) showSettings()
    else checkForUpdate()
  })
  // The user is often returning from System Settings.
  settingsWindow.on('focus', () => refreshPermissions(true))
  void notchPanel.start()
  installIpcHandlers()
  configureMediaPermissions()

  hotkeyService = new HotkeyService({
    shortcut: hotkey,
    onPressed: () => void startListening('hotkey press'),
    onReleased: () => stopListening('hotkey release'),
    onInterrupted: () => {
      if (listening || pendingStartToken !== null) cancelInterruptedRecording()
    },
    onNativeReleaseObserved: (atMs) => recordingTiming?.mark('native-release', atMs),
    onToggle: () => void toggleListening('hotkey toggle'),
    onStatusChanged: (status) => {
      hotkeyMode = status.mode
      hotkeyMessage = status.message
      broadcastState()
    }
  })

  if (process.platform === 'darwin') {
    powerMonitor.on('suspend', onSystemSuspend)
    powerMonitor.on('resume', onSystemResume)
  }
  const status = await hotkeyService.start()
  hotkeyMode = status.mode
  hotkeyMessage = status.message
  console.info(`[hotkey] ${status.message}`)
  microphoneStatus =
    process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'unknown'
  accessibilityGranted =
    process.platform === 'darwin' ? systemPreferences.isTrustedAccessibilityClient(false) : true
  broadcastState()
  if (process.platform === 'darwin') {
    if (onboardingComplete && !accessibilityGranted) {
      // Returning user whose access is missing: explain it instead of failing silently.
      // F8-style shortcuts already prompt while starting; Fn + Control does not.
      if (hotkey.key === 'FnControl') systemPreferences.isTrustedAccessibilityClient(true)
      showSettings()
    }
    permissionTimer = setInterval(() => {
      if (!accessibilityGranted || microphoneStatus !== 'granted') refreshPermissions()
    }, PERMISSION_POLL_MS)
  }
})

app.on('before-quit', () => {
  quitting = true
  if (permissionTimer) clearInterval(permissionTimer)
  powerMonitor.removeListener('suspend', onSystemSuspend)
  powerMonitor.removeListener('resume', onSystemResume)
  // Cancel before stopping the hook; shutdown is never a normal PTT release.
  cancelInterruptedRecording()
  clearRecordingDeliveryTimer()
  clearOverlayHideTimer()
  destroyOverlayPanel('app quit')
  cancelKey.update(false, hotkey)
  notchPanel.stop()
  hotkeyService?.stop()
})

// Opening Voca again while it runs is another way back to Settings.
app.on('activate', () => { if (settingsWindow && !settingsWindow.isVisible()) showSettings() })

// Keep Voca running when the settings window is hidden.
app.on('window-all-closed', () => {})
