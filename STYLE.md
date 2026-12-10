---
type: spec
status: active
tags: [quest-3, style, webxr-ui]
relatedTo: [quest-homework-brief]
---

# Style: Quest Homework Assistant

## Mood
A quiet study desk floating in his room: dark frosted glass panels, warm paper tones for content,
calm and focused. Nothing flashy while he's working; the only loud colour marks a wrong answer.

## Palette
- Panel glass: deep ink #11151c at 88% opacity, 1px inner highlight #ffffff14 along the top edge.
- Paper/content surfaces: warm off-white #f4efe4 with ink text #1d232c.
- Accent (focus, primary buttons): soft teal #3fc1b0.
- Wrong: coral red #ff5a4e rings and badges. Right: quiet sage #7fbf8a ticks, drawn thin.
- Explain highlights: amber #ffb547 for the step being discussed.

## Type
Clean sans (system-ui / Segoe UI on canvas), large: body 30-34px on a 1024px canvas, titles 44px.
Math lines in a monospace-leaning style so exponents and fractions line up.

## Shapes and depth
Rounded panels (radius 28px on canvas), each with a grab bar on top (pill, 40% of the width).
Buttons are raised pills that sink 4mm when poked and glow on hover (fingertip near).
Panels sit at reading distance (0.55-0.75 m) and curve slightly toward him.

## Motion
Panels ease in (scale 0.96 to 1, fade, 220 ms). Marks draw on stroke by stroke. A pinch gives a
tiny click sound and a ring pulse at the fingertip. Nothing bounces.

## Avoid
Game UI, neon, emoji icons, flat grey rectangles, text smaller than 26px, blocking the paper with panels.
