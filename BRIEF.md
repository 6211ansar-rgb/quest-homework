---
type: spec
status: active
tags: [quest-3, webxr, homework, google-classroom, teacher-method, handwriting, voice, speed]
relatedTo: [quest-homework-app, quest-ideas-standard, math-teach]
---

# Homework Desk: brief (core spec, 2026-12-10)

Ansar wears the Quest 3 in passthrough and does homework in bed or anywhere. This core spec comes first.
The earlier feature list (watch, 3D, plan, practice, board) and the speed rules all still apply. He said
"you got to be really considerate with these types of builds": every moment is designed on purpose.

## How he works
- His math teacher posts lesson notes in Google Classroom, but not every time.
- Homework is page and question numbers ("p.142 #5-12"). The questions are in his physical textbook.
- He works with the book, her assignment and her lesson notes open together.
- Each day differs: learning a lesson until it clicks, grinding homework, or English and other subjects.

## The flow, moment by moment
1. **Session start.** He says (or picks) what he wants to get done and which resources he'll use. The app
   understands it ("Math homework, p.142 #5-12, with today's notes"), finds the matching Classroom
   assignment and lesson notes, and lays them out around the book: notes on one side, the assignment on
   the other, the current question in front, his paper below.
2. **Find the question in the book.** From "p.142 #5-12", the camera finds that page, reads where each
   question is, shows the one he's on, follows him to the next, and always knows the current one (from
   what he's writing on his paper and which answers are done).
3. **Teach her way.** Her notes are read into a method profile: her steps, wording, notation and layout.
   Every explanation, hint and written step uses it. With no notes for a lesson, it uses her earlier
   notes for the unit or asks him, and it always says which notes it's using.
4. **"I'm stuck" by voice.** "Help with the next step" / "help me finish this". The next step appears
   as handwriting on his actual paper, under his last line, at his line spacing and left margin,
   drawn stroke by stroke. Her method; one step at a time unless he asks for more.
5. **Lesson mode.** Walks through her notes interactively with visuals; checks he understands each
   part (his math-teach style: a reason for every step) before moving on.
6. **Other subjects.** English (reading, essays) and others: the tools change to fit the subject.

## Hard rules
- Speed: something visible within 200 ms of any action; first words within 1 s, streamed; on-device
  first, crops only; background loading and checking; time to first word logged and shown.
- Voice is the main input; hands (poke/pinch) always work too. Never act on chatter that isn't a command.
- Never invent her method: when it guesses, it says so.
- Handwriting on paper: needs a one-time paper calibration (touch two corners). Honest about accuracy.

## Done means
Every moment above works in the headset emulator with fake camera pages (book page, his paper, her
notes), measured speed shown, published at https://6211ansar-rgb.github.io/quest-homework/, and a
clear list of what still needs the real headset (paper alignment, real textbook pages, his voice).

## Open questions
- Paper alignment accuracy on the real headset (the browser gives camera pictures but no camera
  position or lens data, so alignment uses his fingertip on two paper corners).
