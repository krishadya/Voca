<p align="center">
  <img src="build/voca-icon-source.png" width="128" alt="Voca app icon">
</p>

<h1 align="center">Voca</h1>

<p align="center">
  <strong>Voice to intent, instantly.</strong>
</p>

<p align="center">
  <img alt="macOS Apple Silicon and Intel" src="https://img.shields.io/badge/macOS-Apple_Silicon_%2B_Intel-19191C?style=flat-square&logo=apple&logoColor=E8BC68">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-19191C?style=flat-square&logo=electron&logoColor=E8BC68">
  <img alt="React" src="https://img.shields.io/badge/React-19191C?style=flat-square&logo=react&logoColor=E8BC68">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-19191C?style=flat-square&logo=typescript&logoColor=E8BC68">
  <img alt="Groq Whisper" src="https://img.shields.io/badge/Groq-Whisper-19191C?style=flat-square">
  <a href="https://github.com/krishadya/Voca/releases/latest">
    <img alt="Latest Release" src="https://img.shields.io/github/v/release/krishadya/Voca?style=flat-square&color=E8BC68&labelColor=19191C">
  </a>
</p>

<p align="center">
  Voca is a macOS app that lives in your notch and turns natural speech into raw transcripts,
  polished text, or structured developer prompts and inserts the result directly
  into the app you're already using.
</p>

<p align="center">
  <a href="https://krishadya.github.io/Voca/"><strong>Website</strong></a>
  ·
  <a href="https://github.com/krishadya/Voca/releases/latest"><strong>Download</strong></a>
  ·
  <a href="https://github.com/krishadya/Voca"><strong>GitHub</strong></a>
</p>

<p align="center">
  <img src="docs/assets/voca-demo.png" width="960" alt="Voca on a MacBook, turning a rambling sentence into: Can we move the meeting to Friday?">
</p>

## Demo

See Voca go from **speech → transcription → developer intent → automatic insertion**.

[Watch the Voca demo](https://youtu.be/BrCJY8J4uFc)

## Features

- Configurable global hold-to-talk shortcut with a Fn + Control default; F8 remains selectable
- Fast Groq transcription and cleanup; only a free Groq key is required
- Raw, Clean, and Dev Prompt processing modes
- Active-app and selected-text context for developer prompts
- Automatic insertion into the active application
- Custom developer vocabulary for technical names and casing
- Lives in the notch: switch modes, copy your last three dictations, or open settings
- A small pill at the top of the screen on Macs without a notch
- Press Esc to cancel while recording or processing
- First-run onboarding with encrypted API-key storage
- A notice when a new version is available

## Modes

| Mode | Behavior |
| --- | --- |
| **Raw** | Returns the Groq transcript unchanged, with no cleanup step. |
| **Clean** | Removes filler and repetition while correcting punctuation, capitalization, and obvious grammar without changing meaning. If you correct yourself, only the final version stays. |
| **Dev Prompt** | Turns spoken developer intent into a concise coding-agent prompt using active-app and selected-text context when relevant. |

## A closer look

### It lives in the notch

Rest your mouse on the notch to switch modes, copy your last three dictations, or open settings.

<p align="center">
  <img src="docs/assets/voca-notch.png" width="920" alt="The Voca panel open under the notch, with modes, recent dictations and settings">
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/voca-settings.png" width="100%" alt="Voca settings, showing the shortcut, writing modes and switches">
      <br>
      <sub><strong>Simple settings</strong><br>Pick your shortcut and what Voca writes.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/voca-words.png" width="100%" alt="Voca's word list with names such as Supabase and Next.js">
      <br>
      <sub><strong>Your words</strong><br>Names and terms Voca always spells right.</sub>
    </td>
  </tr>
</table>

## How it works

```text
Voice
  → Groq Whisper transcription
  → optional selected-text + active-app context
  → Groq cleanup (Gemini as an optional backup)
  → clipboard + native paste
  → active application
```

Raw mode skips cleanup. If cleanup is unavailable, Voca inserts your exact words instead. Selected-text and active-app context are used only in Dev Prompt mode.

## Architecture

```mermaid
flowchart LR
    User["Push-to-talk shortcut"]
    Hotkey["HotkeyService<br/>uiohook-napi"]
    Main["Electron main process<br/>workflow orchestration"]
    Preload["Context-isolated preload<br/>narrow IPC bridge"]
    Renderer["React renderer<br/>UI + MediaRecorder"]
    Groq["Groq transcription"]
    Context["ActiveAppService<br/>SelectedTextService"]
    Cleanup["Cleanup<br/>Groq, optional Gemini backup"]
    Insert["TextInsertionService<br/>clipboard + Command-V"]
    Target["Active macOS application"]
    Settings["Local settings"]
    Keys["Electron safeStorage"]

    User --> Hotkey
    Hotkey --> Main
    Main <--> Preload
    Preload <--> Renderer
    Renderer -->|audio ArrayBuffer| Main
    Main -->|audio in memory| Groq
    Groq --> Main
    Context --> Main
    Main -->|Clean or Dev Prompt| Cleanup
    Main --> Insert
    Insert --> Target
    Settings <--> Main
    Keys <--> Main
```

The renderer runs with `contextIsolation` enabled and without Node integration. Provider credentials and API requests remain in the main process behind a narrowly scoped preload bridge.

## Privacy & Security

- Your Groq key, and a Gemini key if you add one, are encrypted locally with Electron `safeStorage`.
- Audio is processed in memory and is not saved to disk by Voca.
- Transcripts are not saved to disk. The last three stay in memory until you quit.
- Transcript logging is disabled in packaged builds.
- Only aggregate counts and latency data are stored locally.
- Voca asks GitHub once a day whether a new version exists and sends no information about you.
- Gemini receives text only if you add a Gemini key and Groq cannot process it.
- Voca has no accounts, backend, analytics service, or database.

Relevant audio, text, and context are still sent to the configured provider APIs when required and are subject to their respective policies.

## Installation

The latest release, **Voca v0.2.0**, is available for Apple Silicon and Intel Macs running macOS 13 or later:

- Apple Silicon Macs: `Voca-0.2.0-arm64.dmg`
- Intel Macs: `Voca-0.2.0-x64.dmg`

1. Download the latest DMG from [GitHub Releases](https://github.com/krishadya/Voca/releases/latest).
2. Open it and drag **Voca** into **Applications**.
3. Launch Voca and complete onboarding with your own free Groq API key.
4. Grant **Microphone** and **Accessibility** permission. Some Macs may also require **Input Monitoring**.

### Push-to-talk shortcut

Hold **Fn + Control** to record, then release either key to stop. Either Control key works,
and F8 does not need to be held. The Fn shortcut is hold-only: it never falls back to toggling.
Select **Fn + Control (default)**, **Use F8**, or **Change** in settings or onboarding.
If your keyboard does not expose macOS Fn/Globe events, use F8 or another supported shortcut.
F8 and custom shortcuts retain their existing Accessibility-dependent hold/toggle fallback.

Fn + Control uses a passive macOS keyboard listener. If access is unavailable, Voca shows
a permission message instead of registering a toggle. Enable Accessibility/Input Monitoring
for Voca (or the development app/helper if macOS lists it), then select **Fn + Control (default)**
to retry. macOS Fn/Globe actions remain active; set “Press Fn/Globe key to” to “Do Nothing”
in Keyboard settings if its system action interferes.

New profiles use Fn + Control. Settings without a shortcut, or explicitly marked as using
the default, migrate automatically. Legacy saved F8 choices are ambiguous because older
versions did not record whether they were customized; they are preserved. Select the new
default once to switch. Explicit custom shortcuts, including F8, stay saved across restarts.

### Gatekeeper

Voca is signed with its own certificate but is not notarized by Apple, so macOS blocks the first launch:

1. Drag **Voca** into **Applications** and open it from there.
2. When macOS says it could not verify Voca, choose **Done**.
3. Open **System Settings → Privacy & Security**, scroll down, and choose **Open Anyway**.
4. Confirm with your password. This is only needed the first time you open a downloaded version.

After an update, macOS may ask to use **voca Safe Storage**, which protects your saved API keys. Enter
your Mac password and choose **Always Allow**; Voca finishes opening once you answer.

If Accessibility is already on for Voca but Voca still says it is not enabled, select Voca in that
list, remove it with **−**, and add it again from Applications. Updating from v0.1.4 or earlier may
require this once. macOS 27.3 and later call this setting **System & App Protection Override**.

## Development

Requires macOS, Node.js 22.12 or newer, npm, and Xcode Command Line Tools (`xcode-select --install`).
`npm run dev` and `npm run build` compile the passive Fn listener for both arm64 and x64;
packaging includes this universal executable alongside the app.

```bash
git clone https://github.com/krishadya/Voca.git
cd Voca

npm install
npm run dev
```

Validation:

```bash
npm run typecheck
npm run build
```

Shortcut regression checks: `npm run test:hotkeys`. On Apple Silicon with Rosetta,
`npm run test:hotkeys -- --x64` also executes the tests as x64. This is not a substitute
for testing real keyboards on an Intel Mac.

Before releasing the new default, manually test on both Apple Silicon and Intel:
Fn-first and Control-first presses, release either key first, short taps, repeated
dictations, fullscreen apps, permission denial/recovery, and switching between
Fn + Control, F8, and a custom shortcut. Verify a fresh profile defaults to Fn + Control
and a saved custom shortcut survives restarting. Test an external keyboard without
macOS Fn events using the F8 alternative.

## Known limitations

- macOS only
- The app is signed with a self-signed certificate and is not notarized; the first launch needs **Open Anyway**
- Requires internet access and your own Groq API key; Groq's free plan has a daily limit
- Fn + Control requires a keyboard that exposes macOS Fn events; Fn alone and arbitrary chords such as `Space + P` are unsupported

## Tech stack

| Area | Technology |
| --- | --- |
| Desktop | Electron, Electron Builder |
| UI | React, TypeScript, CSS |
| Build | electron-vite, Vite, npm |
| Speech-to-text | Groq API, `whisper-large-v3-turbo` |
| Cleanup | Groq API (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`), optional Gemini API |
| Global input | `uiohook-napi`, Electron `globalShortcut` fallback |
| Secure storage | Electron `safeStorage` |

## Author

**Krish Adya**

- GitHub: [github.com/krishadya](https://github.com/krishadya)
- Portfolio: [krish.copasite.in](https://krish.copasite.in)
- LinkedIn: [linkedin.com/in/krish-adya-91a4822b3](https://www.linkedin.com/in/krish-adya-91a4822b3/)
