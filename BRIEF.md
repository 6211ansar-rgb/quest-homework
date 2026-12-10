---
type: spec
status: active
tags: [quest-3, webxr, homework, hand-tracking, google-classroom, groq]
relatedTo: [quest-ideas-standard, math-teach]
---

# Quest Homework Assistant: brief

## Goal
Ansar does homework in bed instead of at his PC. Wearing the Quest 3 in passthrough, he sees his
real paper. The app floats the teacher's answer key (from Google Classroom) next to him, reads his
handwriting through the headset cameras, flags only the wrong answers, and explains any step the
way his math-teach skill does: a reason for every step, then a check that he understood.

## Audience and feel
Him, a high-school student, using it live. Calm, focused, premium: like a quiet study desk, not a game.

## Scope in
- WebXR immersive-ar page (three.js) on HTTPS (GitHub Pages), opened in the Quest Browser.
- Hands only: pinch-to-press, poke buttons, pinch-and-drag a panel's grab bar to move it.
- Camera: `getUserMedia` passthrough cameras (Quest Browser 40.1+, Horizon OS v74+).
- Check: photo of the page goes to a vision model, which reads every answer, compares it with the key
  (or solves the problem itself when there's no key), and returns marks drawn on the photo.
- Explain: the steps, each with its reason, plus a 3D visual (a function graph, a surface, or a diagram)
  and an "explain it back" check question.
- Classroom: assignments, due dates, attachments; open the answer key file (PDF/image/Doc) as a panel.
- Voice: hold the Ask button and speak a question about the current problem.

## Scope out (for now)
Writing his answers for him; anything outside Classroom; non-Quest headsets.

## Must keep
Hand tracking quality, readable handwriting capture, an answer key beside him, only wrong answers flagged.

## Done means
- Live HTTPS link that loads, enters AR and shows every panel (tested in the WebXR emulator here; the
  headset was not connected during the build).
- AI check and explain verified on a real handwritten-style test image from the PC.
- A short list of what only he can do: pair the AI key, create a Google OAuth client, sign in, wear it.

## Open questions
- Does his school's Google Workspace allow a personal OAuth app to read Classroom? If not, the fallback
  is scanning the key (paper or PC screen) or AI-only marking.
