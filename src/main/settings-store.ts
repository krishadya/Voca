import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AggregateMetrics, OverlayStyle, ProcessingMode } from '../shared/ipc'
import { copyHotkey, DEFAULT_HOTKEY, normalizeHotkey, validateHotkey } from '../shared/hotkey'
import type { HotkeyConfig } from '../shared/hotkey'
import { normalizeVocabulary } from './developer-vocabulary'
import { EMPTY_AGGREGATE_METRICS, sanitizeAggregateMetrics } from './performance-metrics'

export interface AppSettings {
  processingMode: ProcessingMode
  autoPaste: boolean
  overlayStyle: OverlayStyle
  developerVocabulary: string[]
  aggregateMetrics: AggregateMetrics
  hotkey: HotkeyConfig
  hotkeyPreference: 'default' | 'custom'
  onboardingComplete: boolean
  soundsEnabled: boolean
}

export interface LoadedAppSettings extends AppSettings {
  onboardingStateWasPresent: boolean
}

const DEFAULT_SETTINGS: AppSettings = {
  processingMode: 'clean',
  autoPaste: true,
  overlayStyle: 'detailed',
  developerVocabulary: [],
  aggregateMetrics: EMPTY_AGGREGATE_METRICS,
  hotkey: DEFAULT_HOTKEY,
  hotkeyPreference: 'default',
  onboardingComplete: false,
  soundsEnabled: true
}

function isProcessingMode(value: unknown): value is ProcessingMode {
  return value === 'raw' || value === 'clean' || value === 'dev-prompt'
}

function isOverlayStyle(value: unknown): value is OverlayStyle {
  return value === 'detailed' || value === 'minimal'
}

function loadHotkey(value: unknown): HotkeyConfig {
  const hotkey = normalizeHotkey(value)
  return hotkey && !validateHotkey(hotkey) ? hotkey : copyHotkey(DEFAULT_HOTKEY)
}

export class SettingsStore {
  constructor(private readonly filePath: string) {}

  load(): LoadedAppSettings {
    try {
      const settings = JSON.parse(readFileSync(this.filePath, 'utf8')) as {
        processingMode?: unknown
        autoPaste?: unknown
        overlayStyle?: unknown
        developerVocabulary?: unknown
        aggregateMetrics?: unknown
        hotkey?: unknown
        hotkeyPreference?: unknown
        onboardingComplete?: unknown
        soundsEnabled?: unknown
      }
      const savedHotkey = normalizeHotkey(settings.hotkey)
      const followsDefault = settings.hotkey === undefined || (
        settings.hotkeyPreference === 'default' && savedHotkey?.modifiers.length === 0 &&
        (savedHotkey.key === 'F8' || savedHotkey.key === DEFAULT_HOTKEY.key)
      )
      return {
        processingMode: isProcessingMode(settings.processingMode)
          ? settings.processingMode
          : DEFAULT_SETTINGS.processingMode,
        autoPaste:
          typeof settings.autoPaste === 'boolean' ? settings.autoPaste : DEFAULT_SETTINGS.autoPaste,
        overlayStyle: isOverlayStyle(settings.overlayStyle)
          ? settings.overlayStyle
          : DEFAULT_SETTINGS.overlayStyle,
        developerVocabulary: normalizeVocabulary(settings.developerVocabulary),
        aggregateMetrics: sanitizeAggregateMetrics(settings.aggregateMetrics),
        // Old versions saved F8 without recording whether it was a deliberate
        // choice. Preserve that ambiguous value; migrate only identifiable defaults.
        hotkey: followsDefault
          ? copyHotkey(DEFAULT_HOTKEY)
          : loadHotkey(settings.hotkey),
        hotkeyPreference: followsDefault ? 'default' : 'custom',
        onboardingComplete:
          typeof settings.onboardingComplete === 'boolean'
            ? settings.onboardingComplete
            : DEFAULT_SETTINGS.onboardingComplete,
        soundsEnabled: typeof settings.soundsEnabled === 'boolean' ? settings.soundsEnabled : DEFAULT_SETTINGS.soundsEnabled,
        onboardingStateWasPresent: typeof settings.onboardingComplete === 'boolean'
      }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      if (code !== 'ENOENT') console.warn('[settings] Could not load saved settings:', error)
      return {
        ...DEFAULT_SETTINGS,
        developerVocabulary: [],
        aggregateMetrics: { ...EMPTY_AGGREGATE_METRICS },
        hotkey: copyHotkey(DEFAULT_HOTKEY),
        onboardingStateWasPresent: false
      }
    }
  }

  save(settings: AppSettings): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporaryPath = `${this.filePath}.tmp`
      writeFileSync(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
      renameSync(temporaryPath, this.filePath)
    } catch (error) {
      console.error('[settings] Could not save settings:', error)
    }
  }
}
