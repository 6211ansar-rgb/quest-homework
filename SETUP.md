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

## Using it
- Poke buttons with a fingertip, or point and pinch from further away.
- Pinch the bar on top of any panel to move it.
- **Check page**: look at your homework and hold still for 3 seconds. Only wrong answers are listed.
- **Explain** on a wrong answer: steps, each with its reason, plus a graph, then a question for you.
- **Ask**: press, say your question, press again.
