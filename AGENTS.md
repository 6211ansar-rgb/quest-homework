# Homework Desk — project notes for the agent

## Live debugging on the Quest 3 (USB, serial 2G0YC1ZF7W02K2)
- `adb forward tcp:9222 localabstract:chrome_devtools_remote` then CDP Runtime.evaluate on the page whose URL contains quest-homework.
- Helper script: `%TEMP%\lugnut-tests\quest-hw\cdp.mjs` — `node cdp.mjs "<js expr>" [--url substr] [--timeout ms]` (Node 24, built-in WebSocket).
- WebView debugging is enabled in the TWA (Application.java calls `WebView.setWebContentsDebuggingEnabled(true)`), added 2026-12-11. Before that the socket only belonged to the system panel and came and went.
- Never force-stop com.oculus.browser (crash-loop). Close the app from the headset instead. `adb install -r` kills the old TWA process fine.

## Rebuild + install the APK (quest-homework-app folder)
1. `$env:JAVA_TOOL_OPTIONS='-Djdk.net.unixdomain.tmpdir=C:\Users\Ansar6211\jsock'; $env:JAVA_HOME='C:\Program Files\Java\jdk-21'; .\gradlew.bat assembleRelease` (~25 s; exit code 1 can be just javac warnings on stderr — check for BUILD SUCCESSFUL).
2. Output: `app\build\outputs\apk\release\app-release-unsigned.apk`.
3. zipalign + apksigner from `C:\Users\Ansar6211\AppData\Local\Android\Sdk\build-tools\35.0.0`, keystore `android.keystore` alias `android`, password in `KEYSTORE-PASSWORD.txt`, output `HomeworkDesk.apk`.
4. `adb install -r HomeworkDesk.apk`, then `adb shell pm grant io.github.ansar.homeworkdesk android.permission.CAMERA` (and RECORD_AUDIO).
- Never commit/upload android.keystore or KEYSTORE-PASSWORD.txt.

## Web app (this folder)
- Publish: commit as 6211ansar-rgb, `GH_TOKEN=$(gh auth token -u 6211ansar-rgb)`, push main. Pages takes 1-5 min; check with `gh api repos/6211ansar-rgb/quest-homework/pages/builds/latest`.
- Never commit `private/` (Groq key). `git grep gsk_` before each commit (placeholder mentions are fine, real keys are not).
- TWA loads the LIVE site, so APK tests need the push deployed first.
- `?emulate` loads IWER (emulator); `?fakecam=work` uses test photos; `?app=1` enters AR on load (the TWA start URL).

## Gotchas measured 2026-12-10/11
- getUserMedia for mic AND camera must be requested BEFORE `navigator.xr.requestSession('immersive-ar')` — both are refused once the room view is up (NotAllowedError even when navigator.permissions says granted). The TWA also needs the Android uses-permissions (added to AndroidManifest.xml 2026-12-11).
- The TWA has no `speechSynthesis`; voice output goes through Groq Orpheus (needs the account to accept model terms once — SETUP.md §3) — verify on the real headset, not only the emulator.
- adb `debug.oculus.textureWidth 2560` / textureHeight 2752 / refreshRate 120 are Ansar-approved; they reset on headset reboot — re-apply after reboots.

## Progress (HANDOFF.md items)
- 2026-12-11 ~00:05: item 1 code done (mic requested at launch, `micP` in main.js, Voice.start(existing), dock shows mic errors, no "go to the browser" messages), Android permissions + WebView debugging added, APK built/signed/installed, permissions granted, commit 56d1f23 pushed (Pages was still building). NOT yet verified on the headset.
- Next: confirm Pages live, launch app, CDP-check `window.__micErr`/`__camErr` + mic stream inside the session; then items 2-5. Item 3 needs Ansar's choice (Groq terms vs alternative). Item 5 needs emulator screenshots + his pick of design directions.
- 2026-12-11 ~00:12 (paused by Ansar mid-verification): Pages built, live site has the fix. Headset had slept — wake it first (`adb shell input keyevent KEYCODE_WAKEUP`), then `am start`. WebView debugging WORKS: page "Homework Desk" (?app=1) is on CDP port 9222 (helper cdp.mjs). First live readings: AR session IS up (`in-xr` class true), `__micErr`/`__camErr` both null (launch-time requests no longer reject), BUT a fresh getUserMedia probe from CDP stays pending for both mic and camera — next step is to find out whether the launch-time streams actually resolved (check Voice state / video element) and why new requests hang inside the session.
- STALE-MODULE TRAP on localhost (measured 2026-12-11): python http.server sends no Cache-Control, so Chrome heuristic-caches src/*.js (~10% of file age), and the page is NOT service-worker controlled (`navigator.serviceWorker.controller === null`), so sw.js's network-first never runs for it. Symptom: after editing src/*.js, reload (even ignoreCache) still runs the OLD module; `performance` shows deliveryType "cache", transferSize 0; a plain fetch returns old text while `fetch(url,{cache:'no-store'})` returns new. Fix before any visual verification: in the page, `fetch(url,{cache:'reload'})` every loaded .js URL, then reload. On the live host GitHub Pages caps the same staleness at its 10-min cache.
- 2026-12-11 ~19:4x: dock ("bottom box") angle bug fixed — place() in main.js tilted panels with rotateX(atan2(-dy,dist)*0.7), which leaned the below-eye dock AWAY from the viewer (top edge nearer, ~14° backward); flipped to atan2(dy,dist)*0.7 so every panel leans toward the eyes. Verified in emulator by measuring keystone (dock top edge 572px wide vs bottom 608px after fix; was 616 vs 548 before) and by __hwDbg() dockN normal (0,+0.247,+0.969). __hwDbg now also reports dockN/dockP/camP/camQ.
- 2026-12-11 ~16:55: voice (HANDOFF item 3) solved — Groq account is 6211ansar@gmail.com (org "Personal"); the Orpheus model terms were accepted there 2026-12-11. The working key lives in private/pair.html and in the headset's localStorage hw.groq; the OLD gsk_Qbgv key belonged to an account whose console shows (No keys) — do not resurrect it. Orpheus voices are autumn diana hannah austin daniel troy ("tara" belonged to decommissioned playai-tts and 400s); ai.js default is 'diana' and self-heals from the invalid_voice error list. Verified in-headset over CDP: /audio/speech → 200 + 158 KB wav.
- CDP socket dies when the TWA reloads or sleeps: re-wake (keyevent KEYCODE_WAKEUP), relaunch (monkey -p io.github.ansar.homeworkdesk -c android.intent.category.LAUNCHER 1), re-adb forward, wait ~10 s, then evaluate.