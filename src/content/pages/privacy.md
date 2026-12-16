**Short version:** there are no accounts, your progress stays in your browser, and one privacy-friendly
visitor counter (GoatCounter) counts visits without cookies. You can switch the counter off below.

## No accounts

{APP_NAME} has no sign-up, no login and no server of its own. Nothing you type in a terminal, an editor or a
simulated console leaves your browser.

## What is stored in your browser

Only on your device, never sent anywhere:

| Where | Name | What |
|---|---|---|
| Local storage | `{KEY_PROGRESS}` | your progress (XP, completed missions, streak, badges, exam scores), when you last exported a backup and whether you have seen the note about where progress is saved, your notes, and your settings: theme, display name if you set one, your Mastodon server if you share there, whether the visitor counter is off, the path you picked on each "Start here" page |
| Local storage | `{KEY_UNREADABLE}<time>` | only if your saved progress could not be read: an untouched copy of it, kept so nothing is lost (the app offers it as a download) |
| IndexedDB | `{IDB_NAME}` | saved capstone projects and exam-simulator sittings (the whole simulated machine, so you can resume) |
| Local storage | `{KEY_NO_COUNT}` | only if a script (such as our own tests) sets it before the app starts, to switch the visitor counter off: moved into your settings and removed at once |
| Cache storage | `{CACHE_PREFIX}…` | copies of the site's own files, kept by a service worker so the app opens offline; it holds nothing about you. Open `/sw-off` to remove them |

**To delete it:** **Profile → Reset progress** clears your progress, or use your browser's "clear site data"
for this site to remove everything above. Clearing it cannot be undone, so use **Profile → Backup & restore → Download backup** first if
you want to keep a copy; **Import** restores it in any browser, after showing what the file holds.

**Moving to another address.** At any address but the main one, the Profile offers "Move my progress to a new
address": it packs your progress into the part of a link after `#`, which browsers never send to a server, and
the main address unpacks it in your browser. Nothing passes through us.

## The visitor counter (GoatCounter)

To see whether anyone uses {APP_NAME} and which lessons are opened, the site counts visits with
[GoatCounter](https://www.goatcounter.com), a privacy-friendly analytics service.

- **When it runs:** only on the published site, and **not** when your browser sends *Do Not Track* or *Global
  Privacy Control*, or when you switch it off below.
- **What your browser sends** to `{COUNTER_HOST}`, by the site's own code (no script from GoatCounter is
  loaded): the page (reduced to its kind and lesson, e.g. `/lessons/linux-basics`) and its title; on the first
  page of a visit, the site you came from (its address without the page) and the campaign tags of the link
  (`utm_campaign`, `utm_source`, `ref`… and nothing else from the address); a bot check and a random number that
  stops caching.
- **Events it counts,** each with a fixed title:
{EVENTS}

  An event never carries anything you typed, your progress or who you are; where a name has a `:` part, it is
  one of the site's own names (an exam, a path, a card tier, a share target).
- **What GoatCounter keeps,** according to [its privacy policy](https://www.goatcounter.com/help/privacy):
  counts per page and day or hour, and separate counts of browser name and version, operating system, country
  (worked out from the IP address), language and screen width that cannot be linked to each other. It does
  **not** store IP addresses, the full browser identification or any tracking ID, and it stores **nothing in
  your browser** (no cookies, no local storage). To count a returning visitor once, it keeps a random ID for
  the IP address and browser in memory for up to 8 hours, never on disk
  ([sessions](https://www.goatcounter.com/help/sessions)). It shares nothing with third parties.

{OPT_OUT}

## Hosting

The site's files are served by {HOSTING_PROVIDER}. Like any web host, it receives your IP address and browser
details when your browser asks for the files, under its own privacy policy. {APP_NAME} gets no access to those
logs.

## Fonts and other requests

{APP_NAME}'s fonts (Archivo and Red Hat Mono) are served from this site, like everything else: no fonts, scripts
or images are loaded from other sites, and the Python runtime used by the ML lessons is served from here too. The only other requests are the visitor counter
above, links you choose to open (documentation opens in a new tab), **Report a mistake** and **Suggest a lesson**.
Report a mistake first shows what the report holds: where you were, the lesson and step, checks still failing
and the app version. Your last commands go in only if you tick "Include my last commands". It then opens an email
in your own mail app (or, once the source is published, a GitHub issue, which is public), pre-filled for you to
edit or delete before sending. {APP_NAME} sends nothing itself.

## Contact

Questions about privacy: {REPORT_EMAIL}.
