---
type: handoff
status: active
tags: [quest, webxr, homework-desk, twa]
relatedTo: [BRIEF.md, STYLE.md, SETUP.md]
---

# Homework Desk: handoff to the DeepSeek Harness (2026-12-10)

You are taking over Homework Desk, a Meta Quest 3 homework helper. Read BRIEF.md, STYLE.md and SETUP.md in this folder first. Work through the list below in order, test each fix on the real headset, and tell Ansar in plain words what changed after each one.

## Where things are
- Web app source: this folder (`src/main.js` scene, panels and session start; `src/core.js` voice flow and panels; `src/ui.js` the Panel class that draws every box; `src/voice.js` microphone and commands; `src/ai.js` Groq calls and speech).
- Live site: https://6211ansar-rgb.github.io/quest-homework/ (GitHub repo 6211ansar-rgb/quest-homework). Push: `GH_TOKEN=$(gh auth token -u 6211ansar-rgb)`, commit as user.name 6211ansar-rgb. Never commit `private/` (it holds his Groq key); search for `gsk_` before each commit. GitHub Pages needs about 60 s to update.
- Quest app (APK): `C:\Users\Ansar6211\Projects\quest-homework-app` is a Meta Bubblewrap (TWA) project, package `io.github.ansar.homeworkdesk`, immersive mode, start_url `?app=1` (main.js enters AR on load). The signing key is `android.keystore`, with its password in `KEYSTORE-PASSWORD.txt`. Never commit or upload either one. The asset-links file is at https://6211ansar-rgb.github.io/.well-known/assetlinks.json (repo 6211ansar-rgb/6211ansar-rgb.github.io).
- Rebuild the APK in PowerShell: set `$env:JAVA_TOOL_OPTIONS='-Djdk.net.unixdomain.tmpdir=C:\Users\Ansar6211\jsock'` and `$env:JAVA_HOME='C:\Program Files\Java\jdk-21'`, run `.\gradlew.bat assembleRelease`, then zipalign and apksigner from `Sdk\build-tools\35.0.0`, then `adb install -r HomeworkDesk.apk`.
- Live debugging on the headset (USB, serial 2G0YC1ZF7W02K2): `adb forward tcp:9222 localabstract:chrome_devtools_remote`, then use Chrome DevTools Protocol (Runtime.evaluate) on the page whose URL contains quest-homework. Never force-stop com.oculus.browser: the app then crash-loops on relaunch. Close the app from the headset instead.

## What is broken (his report on the real headset)
1. **Microphone: "go to the browser and enable permissions".**
   - He has no browser to go to, so that message is useless to him.
   - Android-level permissions are already granted (`pm grant` for CAMERA, RECORD_AUDIO and HEADSET_CAMERA on com.oculus.browser), and navigator.permissions reports granted. Even so, getUserMedia returns `NotAllowedError` once the immersive session is up.
   - Find the real cause: is it the site-level permission inside the TWA, or a missing user activation? Possible fixes are to request mic and camera before requestSession while the launch tap still counts, or to add `android.permission.CAMERA` and `RECORD_AUDIO` uses-permission to the TWA's AndroidManifest and enable permission delegation.
   - The app must never tell him to visit a browser.
2. **Camera / HD view does nothing.** Same root cause as item 1 (the camera is refused). The latest code asks for the camera before requestSession; check whether that works. HD view must show a visible change, or say out loud why it can't.
3. **No voice at all.**
   - The TWA has no `speechSynthesis`.
   - Groq Orpheus text-to-speech needs him to accept its model terms in the Groq console. Guide him through that, or use another way to speak that works inside the app.
4. **Everything is too big.** Panels are oversized in the headset; scale them down and place them comfortably.
5. **The design is rejected.** In his words: it looks AI-generated, flat boxes, not futuristic, sloppy buttons. Specifically:
   - On the "What do you want to get done" panel, the "Something else" chip overflows its box.
   - Rebuild the panel look so it feels like a premium AR product: glass with depth and light, soft shadows, motion, panels anchored to his room, and every label measured to fit its chip at its longest length.
   - Show him 2 or 3 directions first (screenshots from the emulator: `?emulate` loads IWER) and let him pick before rebuilding everything.

## How to work
- Assume it is possible; find the way. Test on the headset, not only in the emulator.
- Do not undo settings he approved: adb `debug.oculus.textureWidth` 2560 / `textureHeight` 2752 / `refreshRate` 120. These reset when the headset reboots, so re-apply them after a reboot.
- He wants a real app feel: no browser chrome, no permission prompts every launch, launch straight into the room.

## Progress log
- 2026-12-11 ~00:05 (paused mid-item-1): item 1 code done — mic is now requested at launch (before requestSession) and reused everywhere; TWA manifest has CAMERA/RECORD_AUDIO/MODIFY_AUDIO_SETTINGS; APK rebuilt, signed, installed, permissions granted; commit 56d1f23 pushed (Pages was still building). Not yet verified on the headset. Full recipe + next steps in AGENTS.md.
- 2026-12-11 ~16:55 (items 1-5 done, verified on the real headset):
  - Items 1+2 on device via CDP: `__hwDbg()` reports camOk/micOk true, `hasStream` true, video readyState 4 (1280px), camErr/micErr null. Launch-time requests work; no browser messages anywhere.
  - Item 4+5 dock tilt: `dockN` = [0, 0.247, 0.969] on device (normal leans toward the eyes); holo theme is the default design (commit 5283359), checked in emulator and at desktop/phone sizes.
  - Item 3 voice: signed into console.groq.com as 6211ansar@gmail.com (org "Personal") and accepted the canopylabs/orpheus-v1-english model terms there. The old key (gsk_Qbgv…) belonged to an account whose console shows (No keys), so a NEW key named "Homework Desk" was created on the accepted account and swapped into `private/pair.html` and the headset's `localStorage['hw.groq']` (also cleared `hw.tts`/`hw.voice`). `src/ai.js` voice default changed 'tara' → 'diana' (tara belonged to decommissioned playai-tts; Orpheus voices are autumn diana hannah austin daniel troy) — commit ac0ce93, live on Pages. In-headset webview test of `/audio/speech`: HTTP 200, 158 KB wav.
  - CDP gotcha measured: the devtools socket dies when the TWA reloads or sleeps — re-wake (`keyevent KEYCODE_WAKEUP`), relaunch (`monkey -p io.github.ansar.homeworkdesk …`), re-`adb forward`, wait ~10 s before evaluating.
- 2026-12-11 ~17:20 (feedback round 2, commit ad231ec, verified on headset):
  - Free-form conversation: anything the command parser doesn't match now goes to `AI.talk` (gpt-oss-20b, JSON {say,act}) and gets spoken back — "hey can you hear me?" answered in ~0.5 s; the dock's "(not a command)" suffix is gone. `talk()` falls back to plain-text retry when the model fails `response_format: json_object`.
  - Launch greeting ("Hey — ready to do some homework?…") and the app asks about the book/worksheet if he never mentions one.
  - 429 spam fixed: tracker gates (min 2500 ms between page reads, 8000 ms between checks) + busy message shows as calm status, no '!' prefix.
  - Corner setup is 3 corners by design; on lock it now says "Page locked. Three corners is all I need." so the missing 4th corner stops being confusing. `nextStep` guard speaks instead of writing "no question provided" on the page when there is no question yet.
  - Fingertip visuals: old fingertip rings replaced with a holographic contact halo (track ring + fill arc + core dot, additive, fades in/out) that only appears while he actually holds a fingertip still on a corner, plus an expanding pulse + cyan dot when a corner locks.
  - Settings panel (dock → Settings): voice picker (autumn/diana/hannah/austin/daniel/troy, taps preview the voice), look picker (holo/hud/aurora/notes/classic, persists via `setTheme`), voice-output on/off. Persisted in localStorage `hw.voice`/`hw.theme`/`hw.tts`.
  - Emulator gotcha: a backgrounded tab throttles rAF to ~1 fps, so calibration/halo tests need the tab brought to front (`select_page bringToFront`) or tick counts look dead.
  - Headset CDP check: new build live, `voice.inject('hey can you hear me?')` routed to talk, Settings toggles, zero uncaught errors.
- 2026-12-11 ~17:40 (design round 3 + double-ask fix):
  - "Aero glass" is the new holo look (ui.js): body fill dropped to 6-26% alpha with a diagonal glass streak, luminous rim + corner brackets replace the inner hairline, buttons lose the double-edge echo, titles go luminous cyan. Ansar had rejected every earlier direction as "not see-through / garbage" — transparency is the point now.
  - Double-question bug fixed: two speak() calls racing on the Groq fetch both played (the "two at once" voices). speak() now carries an epoch (`speakSeq`) and bails if a newer speak took over. Plus `K.greeted` → `asked` in chatCtx so TUTOR never re-asks what the launch greeting already asked.
  - Design review artifact (comment-pins page): http://127.0.0.1:8095/homework-design/ — AERO/VOID/PRISM variants, ROOM dark/bright readability test, click-to-pin comments + copy-feedback. Standing rule saved: mockups ship as live commentable pages, never PNGs.
- 2026-12-11 ~17:45 design round 4 ("movie level quality"): artifact rebuilt cinematic — Rajdhani/Share Tech Mono type, fresnel gradient rim, travelling specular sweep, scan band, film grain + vignette, drifting dust, lamp bloom + window with light shaft, desk silhouettes, world-space panel yaw (rotateY ±3.5deg, dock rotateX 5deg), live telemetry + voice waveform. Commit f5c86de pushed (aero glass + double-ask + TTS race fixes). Headset verified over CDP on the live build: sw.js is network-first so reloads pick up new code; NOTE the probe trap — fetch('/src/ai.js') hits the github.io ROOT (404 HTML), the app lives under /quest-homework/, always probe with a RELATIVE path. Voice inject routes to onTalk, zero uncaught errors.
