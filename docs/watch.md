# Phone and watch

Two Android apps bring Accretion to a phone and to a watch with Wear OS. They are made for the Galaxy Watch8 Classic, whose bezel turns, and also work with a crown or a finger.

- **`android/phone`** is the web app in a window of its own, from its own files. It adds what a web page can't do: reach the watch, remind you without a server, and ring when a timer ends in your pocket.
- **`android/wear`** is written for the watch. It works on its own for days, and shows the same numbers as the phone.

They talk to each other directly, through Android's [Data Layer](https://developer.android.com/training/wearables/data/data-items) (Bluetooth, or Wi-Fi where that is out of reach). No account and no server of yours is involved. Signing in is still what connects several phones and browsers.

## What the watch does

The ring is your day: one piece per habit, in the order of the phone. The middle is about one habit, or about the day.

| | |
|---|---|
| Turn the bezel | Moves from habit to habit, past the day's count and its mood |
| Tap | Logs the habit: a step of a count, a check, or a timer for minutes. What would be easy to do by mistake asks first |
| Tap the ring | Goes to that habit |
| Hold | Sets an exact amount with the bezel, or makes it a rest day. Where there is nothing to choose, a slow tap is still a tap |
| Swipe right, or the back button | Leaves a question, then the app |

There is also a tile that logs the next habit without opening the app, data for watch faces (as a ring, a number, a line or a picture), and a notification for each reminder with a button that does the obvious thing.

## Two documents, no requests

Neither device can count on reaching the other: the phone stays at home, the watch charges, Bluetooth drops. So nothing here is a request with an answer. Each side keeps one document, and the link delivers its newest version whenever it can.

| Document | Way | What is in it |
|---|---|---|
| `plan` | phone → watch | The habits, their recent days, today's mood, and `seen`: how far the phone has read each device's log |
| `log` | each device → all | The check-ins made there that no plan has confirmed yet, numbered from 1 |

```mermaid
sequenceDiagram
  participant W as Watch
  participant P as Phone
  P->>W: plan (5 of 8 glasses, seen: 0)
  Note over W: a run without the phone
  W->>W: +1 glass is number 1, +1 glass is number 2
  Note over W: shows 7 = the plan's 5 + its own 2
  W-->>P: log (1, 2), once they meet
  P->>P: writes 7 and "read up to 2" in one transaction
  P->>W: plan (7 of 8, seen: 2)
  Note over W: drops 1 and 2, still shows 7
```

Three rules keep both right:

1. **A device shows the plan with every unconfirmed check-in on top.** So a tap counts at once, wherever it happens, and the number doesn't jump when the other side catches up.
2. **The phone stores a check-in together with its number**, in one database transaction. A log that arrives twice counts once.
3. **A device keeps a check-in until a plan says it was read.** One that got lost on the way is sent again.

A log says what was done ("one more", "at least 10", "rest day"), not what the result was. A glass on the phone and one on the watch are two glasses, while a run checked off on both is one run.

The phone's own notifications have the same need: their Done button works while the page isn't running. They write a log of their own, which the page reads like the watch's.

### Around the edges

- **A new or reinstalled watch** makes up a new name for its log, so old numbers mean nothing to it. The phone's plan has everything it needs to start.
- **Midnight.** A check-in carries the day it counts for. The button of last night's reminder still logs last night.
- **Versions.** Both documents say which version of these rules they follow. A watch app that is older than the plan asks for an update instead of guessing.
- **A timer** belongs to the device it was started on, and becomes a check-in when it ends.
- **Reminders ring where you are.** Both devices know the plan, so each has its own. A habit that gets done on one takes the reminder away on the other.
- **Size.** The Data Layer takes up to 100 KB per document. A plan holds the days that this week's or month's goal can depend on, and travels compressed: a few kilobytes.

## One set of rules, again

The app is TypeScript and the watch is Kotlin, so the rules exist twice, like the habit engine does in Go and TypeScript. They are kept equal in the same way: the web app's tests write `spec/fixtures/watch.json`, which is what a wrist does and sees over many days, and the Kotlin tests replay it.

| Where | What |
|---|---|
| `web/src/watch` | The documents, the watch's screens and input as plain functions, and the phone's side of reading a log |
| `web/src/native` | How the page talks to the Android app around it |
| `android/core` | The same rules in Kotlin, without Android, so its tests take seconds |
| `android/common` | What both apps share: storage, the link, reminders |
| `android/phone`, `android/wear` | The two apps |

Change a rule in `web/src/watch`, run `make fixtures`, and the Kotlin tests say what to port.

The live sample runs the same rules in the page, with a drawn watch, which is the quickest way to try a change: `cd web && npx vite --config vite.demo.config.ts`.
