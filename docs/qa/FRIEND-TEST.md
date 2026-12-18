# Friend test

A short test of Opsipelago with a few friends before launch: does a newcomer get through the first mission on their
own, on their own device, and does anything break on the devices and in the conditions real visitors bring?

This page is for the person who runs the test (the **host**) and the person who tries the app (the **tester**).
Allow 30–40 minutes per tester. Three to five testers are enough to find most problems. Mix people who have used a
terminal with people who have not.

## Before the test

- **Address.** Use the address the site is published at (the owner sends it; it is `VITE_SITE_URL` in `.env`). Test
  the published site, not a local build.
- **Consent.** Tell the tester what you will note: what they say, where they hesitate, and timings. No screen or
  face recording unless they agree, and no names in anything written to the repository. Use "Tester A", "Tester B".
- **Fresh start.** The tester's browser must not have Opsipelago data from earlier visits. Use a private window, or a
  browser profile that has never opened the site. (Part 3 has its own private-mode check.)
- **The host does not help** during part 1. If the tester asks, answer "What would you try?" Note every question.
- **What you need:** a timer, this page (or a copy of the record sheet at the end) and the feedback form (part 4).

## Part 1 · Think-aloud: the first mission (timed, about 10 minutes)

Read this to the tester, word for word:

> "This is a website for learning DevOps by practising in a simulated terminal. Please open it and try to finish the
> first mission. Think aloud while you go: say what you are looking at, what you expect, and anything that confuses
> you. There are no wrong answers; we are testing the site, not you. I can't help until you're done."

Start the timer when the page has loaded. Note the time of each moment below (minutes:seconds since the start).

| Moment | What to look for | Time |
|---|---|---|
| Finds the way in | Usually "Start your first mission" on the landing page. | |
| Reads the task | Mission "Find the TODO list": a file called `todo.txt` somewhere inside `~/projects`; move into its directory and print it. | |
| First command typed | The terminal is on the right on a desktop. On a phone it is behind the "Terminal" tab. | |
| First error or wrong turn | Write down the command and what they said. | |
| Asks for a hint or opens "I'm stuck" | Which one, and after how long. | |
| Mission complete | The success card ("Mission complete") replaces the key row under the terminal. | |
| Finds the next step | "Next mission →". | |

Stop at mission complete, or after 15 minutes. If they stop, ask what they would try next and note it.

**Notes to take while they work** (quotes are the most useful):

- Words they did not understand.
- Places they looked for something that was not there.
- Anything they thought was real (a real server, a real account, a real exam). Everything is simulated, and the
  page should make that clear.
- Phone only: did the on-screen keyboard cover the terminal? Did they find the extra key row (Tab, Ctrl, Esc, ↑…)?

## Part 2 · Device and browser matrix

Each tester covers the devices they own. Across all testers, aim to fill every row. On each one, do the **short
run**:
1. Open the address.
2. Start the first mission.
3. Run `ls` and `cd ~/projects`.
4. Open the Map.
5. Switch the theme. On a wide screen the theme button is in the header. On a phone or tablet it is in the Menu.
6. Finish the mission, reload the page, and check the mission is still marked done.

| Device and browser | Tester | Short run passes? | Problems (what, where, screenshot?) |
|---|---|---|---|
| iPhone or iPad · Safari (iOS) | | | |
| Android phone · Chrome | | | |
| Desktop or laptop · Firefox | | | |
| Mac · Safari | | | |
| LinkedIn app · its in-app browser (open the link from a post or message) | | | |
| Reddit app · its in-app browser | | | |
| X app · its in-app browser | | | |
| Telegram · its in-app browser | | | |
| WhatsApp · its in-app browser | | | |
| Desktop · Chrome or Edge (reference) | | | |

In-app browsers to watch for:
- Does the page open at all?
- Does typing in the terminal work, and does the on-screen keyboard appear?
- Does "Download backup" save a file, or do nothing? If it does nothing, does "Pack my progress" (the move link) work
  instead?
- Do links to outside pages (Further reading, the author's links) open?

## Part 3 · Conditions

Run each check on at least one device. The expected result is what the app is built to do. Anything else is a
finding.

| Condition | How | Expected |
|---|---|---|
| Private mode | Open the site in a private / incognito window and finish one mission. | Works. Progress lasts while the window is open. After the first command, a notice says progress is saved in this browser and suggests exporting a backup now and then. |
| Clearing data mid-way | Finish a mission, then (1) on the Profile, "Download backup"; (2) clear this site's data in the browser settings; (3) reload; (4) Profile → "Choose file", pick the backup, "Keep the higher of each". | After step 3 progress is empty, as warned. After step 4 it is all back. |
| Moving to another browser | Profile → "Move my progress to a new address" → "Pack my progress", copy the link, open it in a different browser, choose "Keep the higher of each". | The same progress in the other browser. |
| Slow network | Desktop Chrome: DevTools → Network → "Slow 4G", reload the landing page, start the first mission. | The landing page draws quickly. The terminal shows its loading lines, then a prompt. No blank screen or error. |
| Offline | Visit the landing page and the first mission online once, then go offline (aeroplane mode, or DevTools → Network → Offline) and reload. | A banner "Offline · all labs still work". The visited pages and the mission still work. A page never opened before says it isn't saved for offline use yet, not "something broke". |
| 320 px width | A small phone, or DevTools device mode at 320 px wide: landing page, Map, first mission, Profile. | Nothing is cut off and nothing scrolls sideways. Buttons are easy to tap. |
| Tablet | An iPad or Android tablet, both orientations: Map and a mission. | The Menu button opens the places. The map and the mission screen fit. |
| Keyboard only | No mouse: Tab through the landing page, start the first mission, type the commands, then leave the terminal with Escape followed by Tab, and reach "Next mission →". | Every stop shows a visible focus ring, and nothing traps the focus. |

## Part 4 · Feedback form

Hand it over after parts 1–3, or send it as a form. Keep the tester's answers anonymous.

1. In one sentence, what is Opsipelago for?
2. How easy was the first mission? (1 very hard · 2 · 3 · 4 · 5 very easy)
3. Where did you get stuck or hesitate, if anywhere?
4. Was anything confusing about what is real and what is simulated? (yes / no; if yes, where?)
5. Did anything look broken or odd on your device? (device, browser, what you saw)
6. Would you do a second mission now? (yes / maybe / no, and why)
7. Who would you send this to, if anyone?
8. What one thing would you change?
9. How much have you used a terminal before? (never · a little · regularly)
10. Anything else?

## After the test: the record

Copy this per tester into the test notes. Keep the notes outside the repository if they hold anything personal.
File each problem as an issue (or with "Report a mistake" in the app, which attaches the page and version).

```
Tester: A            Date:            Device / browser:
Terminal experience: never / a little / regularly
Part 1  page loaded → first command: __:__   → mission complete: __:__ (or stopped at __:__)
        hints used: __   "I'm stuck" opened: yes / no
        stuck points (quotes):
Part 2  rows covered:                 failures:
Part 3  conditions covered:           failures:
Part 4  ease (1–5): __   second mission: yes / maybe / no
Top three problems, most serious first:
1.
2.
3.
```

What counts as a launch blocker:
- A tester cannot finish the first mission without help.
- Progress is lost without warning.
- A row of the matrix cannot run the short run at all.
- Anyone thinks a simulated console or exam is the real thing.
