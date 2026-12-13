---
type: doc
status: active
tags: [quest-3, setup, google-oauth, classroom]
relatedTo: [quest-homework-brief]
---

# Homework Desk: setup

App: https://6211ansar-rgb.github.io/quest-homework/ (open it in the Quest browser).

## 1. Pair the AI (2 minutes, once)
1. On the PC, double-click `private\pair.html`. A QR code appears.
2. In the headset, open the app and tap **Scan pairing QR**. Allow the camera, then look at the QR from about 40 cm away.
3. The step turns green. The key is saved in the headset's browser only.

## 2. Connect Google Classroom (10 minutes, once, optional)
Google needs a sign-in "client ID" that belongs to you. Only you can create it.
1. Go to https://console.cloud.google.com and create a project called **Homework Desk**.
2. Under **APIs & Services > Library**, enable **Google Classroom API** and **Google Drive API**.
3. Under **OAuth consent screen**, choose **External**, give it the name Homework Desk, and add your
   school Google account under **Test users**.
4. Under **Credentials > Create credentials > OAuth client ID**, choose **Web application**. Under
   **Authorized JavaScript origins**, add `https://6211ansar-rgb.github.io`. Create it, then copy the client ID.
5. Paste the client ID into the box on `private\pair.html` and scan the new QR in the headset
   (or paste it under "First-time setup" on the app's start page).
6. In the headset, tap **Sign in to Classroom** and accept. The sign-in lasts about an hour; sign in
   again from the start page when it expires.

If Google says your school blocked the app, your school's admin doesn't allow outside apps. Use
**Scan key** instead: hold the printed key, or your PC screen showing the key, in front of you.

## 3. Turn on the teacher's voice (1 minute, optional)
The whiteboard speaks with Groq's voice once you accept its terms: open
https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english while signed in to Groq and
accept. Until then it uses the headset's own voice.

## About handing in
**Hand in** always asks you to confirm first. It uploads your photos to a **Homework Desk** folder
in your Drive and tries to turn the work in. Google only lets outside apps attach files to
assignments that the same app created, so for your teachers' assignments the last step is yours:
the start page lists them under **Finish handing in** (open it, Add, Google Drive, pick the photos, Turn in).

## How a session goes
1. Put the headset on and press **Start homework**. Say what you want to do: "math homework, page 142,
   5 to 12, with today's notes" (or tap one of the suggestions). It shows the plan and starts in 3 s.
2. Her notes open on one side (it learns her steps and wording from them), the assignment on the
   other, and the question you're on in front. Look at your textbook page once so it finds the questions.
3. Stuck? Say **"help with the next step"** or **"help me finish this"**. The first time, it asks you to
   touch three corners of your page (top-left, top-right, bottom-left): move your fingertip to each
   corner and hold still until the ring fills. Then it writes the next line under yours, her way.
   Say **"paper moved"** if you move the sheet, **"erase that"** to remove the writing.
4. **"Teach me"** walks through her notes part by part and checks you get each one (answer out loud).
5. English and other subjects: say "English reading" or "English essay"; the tools change to fit.

If she didn't post notes, it uses her latest notes for that class and says so, or you can look at her
notes in your binder and press **Scan notes**.

## Using it
- Poke buttons with a pinched fingertip, or point and pinch from further away.
- Pinch the bar on top of any panel to move it.
- **Check page**: look at your homework and hold still for 3 seconds. Only wrong answers are listed.
- **Explain** on a wrong answer: steps, each with its reason, plus a graph, then a question for you.
- **Ask**: press, say your question, press again.
- **Watch me**: keep writing; it stops you at the first wrong line with a hint, not the answer.
- **3D model**: look at a diagram on the page; pinch the model to turn it, both hands to resize.
- **Week plan**: your Classroom work spread over the week; today's first worksheet opens when you start.
- **Practice**: every mistake is logged; Quiz me builds 5 questions from your weak spots.
- **On board** (in Explain): a whiteboard that writes and speaks each step; poke a step to ask why.
