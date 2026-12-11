# Second Brain

A personal, local-first knowledge and time manager: capture anything, connect
it, schedule it and find it again. Notes, tasks, events, projects, people,
resources, journal entries and study courses are all **items** in one data
model, linked with `[[wiki links]]` and viewable in different ways.

Your data stays on your machine as a SQLite database plus one readable
markdown file per item. No cloud, no account, works offline.

> **Status:** version one is complete (all 8 milestones): storage;
> capture, notes, linking and the graph; tasks, projects and daily
> planning; the calendar with repeating events, time blocking and
> reminders; full-text search and the command palette; the daily note and
> the weekly review; study periods and courses; and the optional extras:
> iCal and markdown import/export, read-only calendar subscriptions and an
> AI assistant that stays off until you configure it. See
> [Roadmap](#roadmap).

## Quick start

Requirements: [Node.js](https://nodejs.org) 22.18 or newer (nothing else; no
compilers, no database server).

```sh
git clone git@github.com:VeetiMcinenn/secondbrain.git
cd secondbrain
npm install        # also enables the privacy pre-commit hook
npm run demo       # fictional sample data on http://127.0.0.1:4311
npm start          # your own data on http://127.0.0.1:4310
```

`npm run demo` wipes and re-creates `demo-data/` every time, so you can play
freely. `npm start` uses `data/`, which starts empty and is never touched by
the demo. Both build the web app first when the code has changed (a few
seconds, only after updates).

**Install it as an app.** Open http://127.0.0.1:4310 in Edge or Chrome and
choose *Install Second Brain* (the icon at the right end of the address bar).
You get a normal window with its own taskbar icon; right-click the icon for
*Quick capture*. The server must be running (`npm start`, or in the
background with `npm run background`, see
[Running in the background](#running-in-the-background-windows)).

## Using Second Brain

Everything is reachable with one key or one click. Press `?` for the list.

| Key | Action |
| --- | --- |
| `C` (or `Ctrl+Shift+Space` while typing) | Quick capture to the inbox |
| `Ctrl+K` (also while typing) | Command palette: go to any item, view, tag or date; run actions |
| `/` | Search everything |
| `N` | New note |
| `G` then `T` / `I` / `K` / `C` / `N` / `P` / `U` / `R` / `G` / `S` / `A` | Go to Today / Inbox / tasKs / Calendar / Notes / Projects / stUdy / weekly Review / Graph / Settings / Ask (the assistant) |
| `G` then `J` | Today's daily note (journal) |
| `J` `K` or `↑` `↓`, `Enter` | Move in lists, open |
| `X`, `D`, `1`–`3`, `M` | On a task: done, due date, priority, move to a project |
| `D` `W` `M` `A`, `←` `→`, `T`, `E` | In the calendar: day/week/month/agenda, previous/next, today, new event |
| `Tab`, `Enter` / `Space` | In the calendar: move between events, open the focused one |
| `E`, `Esc` | Edit the open item, stop editing |
| `[[` | Link another item while writing |

`G` opens a 1.5-second window for the next key, so `G` `G` goes to the Graph.
Dialogs keep the keyboard inside them: `Tab` cycles through the dialog, `Esc`
closes the topmost one, and focus returns to where it was.

- **Capture** (`C`): type a thought, press `Enter`. The first line becomes the
  title and `#tags` become tags. It lands in the **Inbox**, where `T` turns it
  into a task, `F` files it as a note, `P` files it into a project and `Del`
  deletes it.
- **Notes and linking**: write markdown. Type `[[` to link any item; pick one
  or create a new one. A link to something that does not exist yet is shown
  dashed; click it to create the note. Every item lists its **linked
  mentions** (backlinks, with the sentence around the link) and **unlinked
  mentions** (where its title appears as plain text, with a one-click
  *Link*). Rename an item and links to it are updated everywhere.
- **Typed links**: besides `[[mentions]]`, an item can *belong to* a project,
  course or parent task, and have manual links of any type (`related`,
  `supports`, …).
- **Graph** (`G G`): every linked item as a dot coloured by type, links as
  lines (dashed for *belongs to*). Hover to light up an item's connections,
  click to open it, `Shift`+click to show only its neighbourhood (1–3 steps;
  the graph button on any item page does the same). Wheel zooms, dragging
  pans, `F` fits, the type buttons filter, and *Show items without links*
  adds the loose ends. The layout is computed locally and is the same every
  time for the same data.
- **Checklists**: `- [ ] item` in a note renders as a checkbox you can tick.
- **Tasks** have a status (to do, doing, waiting, done, cancelled), a
  priority (P1–P3), a due date or due time, an optional reserved time slot,
  subtasks and a project or course they belong to. Add them anywhere with
  quick-add syntax: `Submit essay @pe 14 #school !1` (due Friday 14:00,
  tagged, priority 1). Dates can be typed in Finnish or English: `tänään`,
  `huomenna`, `pe`, `ensi ma`, `15.12.`, `+3`, `+2vk`, `fri 14.30`.
  The **Tasks** page lists a task's subtasks under the task, not on their own:
  its row shows *1/3 subtasks*, and its page lists and ticks them.
- **Today** fits the day on one screen: a top line, then the schedule and the
  tasks side by side (one column on a phone).
  - **Top line:** small chips under the date: what is on now, *Leave in 25
    min → Porthania* or *Free until 11:55*, the weather, the next exam
    (*DSA exam: in 6 days*), a Finnish holiday within a week, the inbox
    count, today's note (a dot once written) and, when it has been a week,
    the weekly review. Chips with nothing to say stay hidden.
  - **Today's schedule** is one timeline: events (subscribed calendars
    too), time reserved for tasks and the HSL trips between them, in time
    order, each thing once. Two things at the same time are marked
    *⚠ Overlaps …*; gaps of an hour or more read *Free until 12:15 (2 h)*;
    what is on now is highlighted, and a line marks the present. What is
    over folds into *Earlier today: 3*. Once the day is done it shows how
    tomorrow starts (the first four things, trips included).
  - **Tasks:** one list, overdue first (in red), then due and scheduled
    today; the five most urgent show, then *Show 3 more*. Tasks with time
    reserved today are on the timeline instead (overdue ones stay in the
    list). Under it, one line: *Next 7 days: 4* (click to open) · *2 done
    today*.
  - **Exams** get a card of their own in the last three days before them.
  - **Customize** (top right) turns sections, chips and HSL trips on or off
    and orders the sections, on each device separately (saved in the
    browser): for example, no weather on the laptop but weather on the
    phone. On a wide screen the first section goes on the left. *Recently
    edited* is off by default (Notes and `Ctrl K` list recent items too).
  - **Weather** for a town you pick (the first time, from the *Set up
    weather* chip; later in *Settings → Weather*). Click the weather chip
    for the details:
    - now, feels-like, wind (m/s), today's range and chance of rain;
    - the next 18 hours in three-hour steps, and tomorrow;
    - sunrise, sunset and day length, with the change since yesterday;
    - up to two practical hints: *Rain likely 15–18*, *Freezing rain:
      slippery roads and pavements*, *Feels like −18°: dress warmly*, wind,
      heat, or *No rain expected in the next 12 hours*.

    The data comes from [Open-Meteo](https://open-meteo.com) (free, no
    account). Only the town's coordinates, rounded to about a kilometre,
    are sent, at most every half hour while the Today page is open. The
    last forecast is kept in `data/weather.json` and shown, marked as old,
    when you are offline. *Not now* when setting it up, *Turn off* in
    Settings, or Customize hides the weather.
  - **Commute** (optional): when to leave for each event that has a place,
    which bus, tram, metro or train to take, and the way back home, by HSL
    public transport, as trips on the timeline. See
    [Commute with HSL](#commute-with-hsl-optional).
- **Projects** show progress, the next step and the deadline; projects
  without a next step are flagged.
- **Calendar** (`G C`): day, week, month and agenda views show events, tasks
  on their due dates, reserved time and project deadlines together, with
  ISO week numbers. Drag anything to another day or time to reschedule it,
  drag the bottom edge of an event to change its length, and drag a task
  from *Tasks to schedule* onto the grid to reserve time for it (time
  blocking). Click an empty slot or press `E` for a new event.
- **Event places**: the new-event dialog and the event page have a place
  field that suggests as you type: places of your earlier events (works
  offline) and, with the HSL commute set up, addresses and venues from HSL's
  search. Picking a suggestion marks the place *on the map*: its coordinates
  are saved with the event (`geo: 60.20471,24.96211` in the file), and the
  commute plan goes straight there. You can add a room after it
  (*Exactum, Pietari Kalmin katu 5, Helsinki, C222*); changing the place
  itself makes it plain text again.
- **Repeating events and tasks**: pick *Every week on Tuesday*, *Every month
  on the last Friday* and so on, with an optional end date, or type any
  supported RFC 5545 rule. Moving one occurrence of a repeating event asks
  whether to change only that one or the whole series; a whole monthly
  series follows the day you drop it on (a pattern that can't be moved as
  a rule, such as *on the 1st and 15th* across a month end, stays put).
  Ticking off a
  repeating task moves it to its next date. Times stay on the wall clock
  across daylight saving changes (a 10:15 lecture stays at 10:15).
- **Reminders**: add one or more (*15 min before*, *the day before at 9.00*,
  …) to events and tasks. They show as a notification while Second Brain
  is open in a tab or installed as an app; allow desktop notifications in
  Settings.
- **Command palette** (`Ctrl+K`): type a few letters of anything to jump
  there: items (recently opened first), views, `#tags`, or a date (`pe`,
  `15.12.`, `huomenna 14`) to open the calendar on that day. Start with `>`
  to list only actions: new note/task/event/…, capture, switch theme, style
  (`Style: Console`…) or language, and on an item page *mark done*, *copy link*, *everything linked
  with this* and *move to trash*. The last row always searches everything
  for what you typed. Commands answer to Finnish and English names.
- **Search** (`/`): full-text search over titles, text and tags, ranked with
  title matches first and the matching words highlighted in context. Every
  word must match a whole word or the start of one (`kurssi` finds
  *kurssilla*); words of three letters or more are also found inside
  compound words (`koe` finds *Kurssikoe*), listed after the whole-word
  matches. ä, ö and å are their own letters (`aiti` does not find *äiti*).
  Narrow down with the buttons or by typing filters, in English or Finnish:

  | Filter | Finds |
  | --- | --- |
  | `"shortest path"`, `-draft` | exact phrase; leave out a word |
  | `type:task` / `tyyppi:tehtävä` | one or more types |
  | `#dsa`, `-#old` | with or without a tag |
  | `is:open`, `overdue`, `done`, `inbox`, `recurring` / `on:avoin`, `myöhässä`, … | state |
  | `date:week` / `pvm:viikko`, `date:2026-12`, `date:1.12..15.12.`, `date:<pe` | due or start date in a range |
  | `created:…` / `luotu:…`, `updated:…` / `muokattu:…` | when it was created or last changed |
  | `[[Matti]]`, `link:Matti` / `linkki:` | linked to or from that item |
  | `in:"Thesis"` / `kuuluu:` | inside a project or course (at any depth) |

  The query is kept in the address bar (`#/search?q=…`), so a search can be
  bookmarked and *Back* returns to it.
- **Daily note** (`G J`, or *Today's note* on the Today page): every day
  gets a journal entry automatically (`vault/Journal/2026-12-07.md`). Above
  what you write it shows that day's agenda and tasks: overdue (today
  only), due, scheduled and done, with the same checkboxes and quick-add as
  everywhere else. These are live views of your calendar and tasks, not
  copies, so they never go stale; the file holds only your own writing.
  *Previous* / *Next* step through the days that have an entry.
- **Weekly review** (`G R`): one page that walks through what needs a
  decision and what is coming:
  1. **Inbox** to process (make a task, file as a note, delete);
  2. **Overdue** tasks (tick off, give a new date, or open);
  3. **Untouched** tasks: open, undated and unchanged for 14 days (waiting
     tasks after 7; the threshold is a setting). *Keep* records that you
     looked at it (`reviewed:` in the file), *Drop* cancels it;
  4. active **projects without a next step** (add one or pause the
     project);
  5. the **next two weeks**: deadlines of tasks and projects, and one-off
     events (repeating routines are left out);
  6. what you **finished** and the **daily notes** you wrote in the last
     seven days.

  *Finish the review* remembers the date; the Today page reminds you once a
  week has passed (or at the weekend, before your first review). The review
  is keyboard-friendly too: `J`/`K`, `X`, `D`, `Enter` work on its tasks.
- **Study** (`G U`): university life by **study periods**. A period
  (*Period II, 26.10.–18.12.*) has courses; a course has a code, credits,
  a colour, a status (planned / active / done) and a grade. Its
  **assignments** are tasks that belong to it, its **exams** are events
  of kind *Exam*, and its **timetable** is its repeating events (lectures,
  exercise sessions). The overview of a period shows:
  - progress through the period (*Week 7 of 8 · 11 days left*) and
    credits (planned / completed);
  - a card per course: done/total tasks, what is overdue, the next
    deadline, the exam with a countdown, the weekly timetable, and
    buttons to add an assignment (quick-add syntax) or an exam (date,
    time and length; it lands in the calendar with a reminder the day
    before);
  - every deadline and exam to come, week by week with ISO week numbers;
  - all periods with their courses and credits.

  `←` / `→` switch periods. Exams in the next three weeks also show on
  the Today page, and course pages list the course's exams and timetable.
  Set the kind of any course event (lecture, exercise session, exam,
  other) on its page.
- **Settings**: language (Finnish / English / follow the browser), style,
  theme (light / dark / system) and after how many days the weekly review calls
  an undated task stale. Dates are always day.month.year with a 24-hour
  clock, weeks start on Monday and show ISO week numbers. Settings also
  holds the commute's starting point, the AI assistant's and Philips Hue's
  status, calendar subscriptions and import/export (below).
- **Styles**: Settings → Style (or `Ctrl+K` → *Style: …*) changes the whole
  look. The choice is saved on each device, so the laptop and the phone can
  look different. The fonts are bundled, so every style works offline.
  On the phone the style also covers the top bar and the menu. Added to the
  iPhone home screen, the app fills the whole screen, under the clock and
  the Dynamic Island (iOS then shows the clock in white, which suits the dark
  styles; remove and re-add the app after updating to get this).
  - *Classic*: the original look; follows the Theme setting.
  - *Daylight*: Today opens with the day drawn on a strip of real daylight
    (sunrise and sunset worked out on the device for your weather place, else
    the commute start, else Helsinki), with your events, HSL trips and now on
    it. The app is light while the sun is up and dark after sunset.
  - *Swiss*: bold type on a strict grid, black, white and one red, with a big
    day number on Today; follows the Theme setting.
  - *Console*: monospace on true black with one red accent, and the main keys
    along the bottom of the screen (hidden on the phone).
  - *Aurora*: deep navy with a soft northern-lights glow and the daylight strip
    on Today.
  - *Neon*: bright colours on black, rounded rows, and a rail of icons instead
    of the full sidebar on a wide screen.
  - *Glass*: frosted panels over a dim colour field (less blur on the phone).
  Console, Aurora, Neon and Glass are dark only.

### The AI assistant (optional)

Off by default; the app works fully without it. Once you configure a
provider (see [Configuration](#configuration)), it can:

- **Summarize** a note: *Summarize* on any item with 40+ words. Read the
  bullet points, then *Add to the note* (appends a *Summary* section) or
  *Dismiss*.
- **Suggest links**: the app searches your own data for items related to
  the note (excluding everything already linked). The model picks up to five
  with a one-line reason each, and *Link* adds a *related* link.
- **Chat** (*Assistant* in the sidebar, `G A`, or *Chat with the
  assistant…* in `Ctrl+K`): a conversation in English or Finnish, with
  starter prompts, a typing indicator and *New chat*. `Enter` sends,
  `Shift+Enter` starts a new line. The conversation is kept on this device
  (in the browser) until you start a new one. The assistant uses tools on
  your data:
  - It **looks things up**: your agenda for any days (your own events,
    repeating ones included, subscribed calendars such as Sisu, open and
    overdue tasks), a search over everything, and any item in full. Try
    *What do I have this week?*, *Mitä minulla on torstaina?* or *What did
    I write about graph algorithms?*
  - **Schedules and lists are shown as cards**, not as a wall of text:
    grouped by day (*Today*, *Tomorrow*, *Thu 10.12.*), with times, places,
    the calendar they come from, and task checkboxes you can tick right
    there. It also points out clashes and gaps.
  - It **adds events, tasks and notes** when you ask: *Coffee with Aino on
    Thursday at 14 at Café Regatta, and a task to buy a birthday gift by
    Friday*. Each new item gets a card with *Open* and *Undo*.
  - It **removes** events, tasks and notes when you ask: *Poista torstain
    salitreeni*. From a repeating event it removes only the occurrence you
    mean (the rest of the series stays) unless you say all of them, and when
    more than one item could be meant it asks first. Nothing is removed until
    you press *Confirm* on its card; then the items go to the trash and the
    card has *Restore*. Events from subscribed calendars (Sisu, iPhone) are
    read-only and are never removed.
  - With [Philips Hue](#philips-hue-lights-optional) set up, it **controls
    your lights**: *Turn off the living room*, *laita työhuoneeseen lämmin
    valo 40 %*, *make the couch lamp blue*, *Rentoutuminen olohuoneeseen*,
    *all lights off*. Rooms, zones and single lights by name; on/off,
    brightness, warm/neutral/cool white, colours by name, and scenes. The
    changes wait for one tap on *Confirm* (one card for all the changes in a
    reply); the card then shows what changed, and warns when a bulb did not
    answer. The lights only respond while the laptop is at home, like the
    Lights page.
  - **Safety:** removals and light changes always wait for your *Confirm*,
    so text inside a note or a subscribed calendar cannot make the assistant
    delete things or switch lights on its own; it also only acts on items a
    lookup returned or an earlier card showed. One answer runs at most 10
    tool calls per step and 20 in all. If the provider fails after something
    was added, the cards still appear (with *Undo*) and *Try again* is not
    offered, so nothing is added twice. A message over 4000 characters is
    refused and goes back to the text box.
  - **Everything it mentions is a link inside the app**: a click opens the
    item, or for a subscribed event its day in the calendar. Links to items
    that do not exist are turned into plain text, so it cannot point you to
    something made up.

**What is sent, and when:** nothing, until you press an assistant button
or send a chat message. Then:

| Action | What goes to the model |
| --- | --- |
| Summarize | That item |
| Suggest links | That item and up to 20 candidates (titles and the first 300 characters of each) |
| Chat | The conversation so far (the last 20 messages) and the results of the lookups the assistant makes to answer: the agenda for the days it asks about, up to 10 search results, items it opens, and the names and on/off state of your rooms, lights and scenes when you ask about lights |

The API key is read from `.env` and never stored, logged or sent to the
browser. With a local model (e.g. [Ollama](https://ollama.com)), nothing
leaves your computer at all. Try it on the demo first: `npm run demo` reads
the same `.env`.

### Philips Hue lights (optional)

Control your Hue lights from the app: **Lights** in the sidebar (`G L`).

- Every **room** has an on/off switch, a brightness slider and its
  **scenes**; **zones** follow below the rooms, and lights that are in no room
  under *Other lights*.
- Every **light** has its own switch and brightness. Click its colour dot
  for the white tone (warm to cool) and, for colour lights, eight colours
  or any colour you pick.
- **All on** / **All off** at the top, and in `Ctrl+K`: *Turn all lights
  off*, *Lights on: Olohuone*, *Scene: Rentoutuminen (Olohuone)* and so on.
- The page re-reads the bridge every 5 seconds while it is open, so changes
  made with switches or the Hue app show up too. A light without power shows
  as *not reachable*.

**Set up** (once): in the app folder, run

```sh
npm run hue:pair
```

and press the round button on the Hue Bridge when asked. The script finds
the bridge (or give its address: `npm run hue:pair -- 192.168.1.20`), saves
the address and a new key in `.env`, and checks the key by reading your
lights. If you already use the [OpenHue CLI](https://www.openhue.io/cli),
`npm run hue:pair -- --from-openhue` reuses its pairing instead, with no
button needed. Restart the app afterwards.

**Privacy:** the app talks to the bridge only on your home network (Hue's
local API; the bridge's self-signed certificate is not checked, but traffic
stays encrypted). Nothing about your lights goes to the internet; the only
outside call is the optional bridge lookup at `discovery.meethue.com` during
pairing. The key stays in `.env` and is never logged or sent to the
browser.

### Commute with HSL (optional)

The Today page's schedule shows how to get to the places in your calendar by
HSL public transport, as trips between the events:

- **When to leave** for the first event that has a place (to be there five
  minutes before it starts; change that in Settings), on to the next place
  when it changes, and **back home** after the last event. Events at the same
  place in a row (Exactum, then Physicum next door) need no trip, and online
  meetings (Zoom, Teams, links) are skipped.
- Each trip shows when to leave, the lines and when you are there; click it
  for every leg: departure times and stops, platforms, walking minutes and
  **real-time delays** (a green dot: the vehicle reports its position). The
  top line counts down the next departure (*Leave in 25 min → Porthania*). Plans are refreshed every couple of minutes as the trip
  nears; if you are running late, it shows the next connection and how late
  you will be.
- After the day's last trip, the schedule shows the start of **tomorrow**
  with its trips, so in the evening you know when to leave in the morning.
- Places picked from the suggestions when adding or editing an event are
  used exactly, with no lookup. Other places work as they are: *Exactum,
  B123* is looked up as Exactum, and Apple Calendar places by their street
  address. Places that cannot be found in the HSL area are listed under the
  trips; picking the place from the suggestions on the event page, or adding
  a street address, fixes that.
- Subscribed calendars count too, such as your Sisu timetable. Sisu's long
  event titles are shortened in trips and chips to the course and the kind
  of teaching (*Ohjelmistotuotanto, Luennot*).

**Set up** (once):

1. Get a free API key from Digitransit, the service behind HSL's Journey
   Planner: sign up at [portal-api.digitransit.fi](https://portal-api.digitransit.fi/),
   open *Products → Digitransit developer API → Subscribe*, and copy the key
   from *Profile*.
2. Add it to `.env` as `SECONDBRAIN_DIGITRANSIT_KEY=…` and restart the app.
3. Choose your **home** as the starting point, under the Today page's
   schedule or in *Settings → Commute (HSL)*. Events within about 250 m of
   it count as being there and need no trip, so pick home rather than
   school; the schedule says so when all of a day's events are at the
   starting point. Customize on the Today page can hide the trips.

**What is sent, and when:** nothing before you choose a starting point. Then
Digitransit gets each event's place text once (the answer is kept in
`data/commute.json`; places picked from the suggestions need no lookup), and
for each trip your starting point rounded to about 50 m, the event places and
the times. While you type in an event's place field, what you have typed
(from three letters on) goes to HSL's address search for suggestions. The key stays in `.env` and is never
logged or sent to the browser.

### Phone access with Tailscale (optional)

Open Second Brain on your phone, at home or away, without putting it on the
internet. [Tailscale](https://tailscale.com) (free for personal use) joins
your own devices into a private, encrypted network. The phone opens the
laptop's private address there, and everything behind it needs a passcode.
Your data stays on the laptop.

**Set up** (once):

1. Install Tailscale on the phone and on this computer, and sign in to both
   with the same account.
2. On the computer, in PowerShell or Windows Terminal in the app folder:

   ```sh
   npm run remote:setup
   ```

   It finds this computer's Tailscale address (like
   `https://laptop.tail1234.ts.net`), asks you to choose a passcode (typed
   hidden, at least 6 characters) and tells Tailscale to forward the address
   to Second Brain. The first time, Tailscale may print a link to switch on
   HTTPS for your account: open it, approve, and run the command again.
3. Restart Second Brain (`npm start`). *Settings → Phone access* shows the
   address.
4. On the phone, switch Tailscale on, open the address in Safari and sign in.
   *Share → Add to Home Screen* makes it open like an app (sign in once more
   there: a home-screen app keeps its own sign-in).

**On the phone:** a bar at the top holds the menu (☰), search and quick
capture. Tap outside the menu (or go anywhere) to close it. Lists wrap long
titles to two lines and put row buttons under the title; the calendar month
shows coloured dots (tap a day to open it); keyboard hints are hidden on touch
screens; and fields use 16 px text, so iPhone does not zoom in when you tap
one.

**How it is protected:**

- Tailscale forwards the address to a second, phone-only port
  (127.0.0.1:4312). Everything that arrives there needs the passcode; the
  laptop's own address (port 4310) works as before.
- Only devices signed in to your Tailscale account can reach the address,
  over HTTPS inside Tailscale's encrypted tunnel. Requests from the public
  internet (Tailscale Funnel) are refused even if Funnel is switched on.
- The passcode is kept only as a scrypt hash in `.env`. A sign-in lasts 90
  days, in a cookie that page scripts cannot read. After 5 wrong passcodes
  in a row, signing in pauses for 15 minutes; the terminal running the app
  logs every wrong try.
- *Settings → Phone access → Sign out on this device* signs one device out.
  Running `npm run remote:setup` again with a new passcode signs every
  device out.
- HTTPS certificates are public, so the machine name (e.g.
  `laptop.tail1234.ts.net`) appears in public certificate logs. That shows
  the name only; nobody outside your tailnet can connect to it.

**Limits:** the laptop has to be awake, online and running Second Brain.
When it is not, the phone says it cannot reach the laptop. The lights work
from the phone wherever you are, as long as the laptop is at home. To turn
phone access off: `npm run remote:setup -- --off`, then restart.

### Running in the background (Windows)

`npm start` stops when you close its terminal window or restart the computer.
To keep Second Brain running without a window, and start it whenever you sign
in to Windows:

```sh
npm run background                # turn on (stop npm start first)
npm run background -- --status    # is it running? when was the last backup?
npm run background -- --restart   # after git pull or editing .env
npm run background -- --off       # stop, and no longer start with Windows
```

- It adds a *SecondBrain* entry to your Windows startup programs (Task
  Manager → Startup apps lists it). No administrator rights needed.
- A small supervisor (`scripts/supervisor.ts`) runs the server and starts it
  again if it stops: after 2 s, then waiting longer each time, at most 5
  minutes.
- What the server prints goes to `data/logs/secondbrain.log` (about 1 MB at
  most, plus one older log).
- If `npm start` is already running in a terminal, the background copy waits
  and takes over within 30 seconds of you closing it. Running `npm start`
  while the background copy runs just tells you so.
- *Settings → Always on and backups* shows which way it is running.
- The app follows your power settings: on battery the laptop may still go to
  sleep, and the app (and phone access) pauses until it wakes.

## Your data

Everything lives in one folder (default `data/`, gitignored):

```
data/
├── secondbrain.db        structure, links, search indexes (SQLite)
├── subscriptions/        last copy of each subscribed calendar (.ics)
├── weather.json          last weather forecast (for offline use)
├── commute.json          places found for your events, latest trip plans
├── logs/                 secondbrain.log when running in the background
├── background.pid        which process runs in the background (while it runs)
└── vault/                one markdown file per item
    ├── Inbox/            captured, not yet filed
    ├── Notes/  Tasks/  Events/  Projects/  People/  Resources/
    ├── Journal/          2026-12-07.md, …
    └── Courses/  Periods/
```

A task file looks like this:

```markdown
---
id: 01m98cft91jxtsfx9tf64gx8mb
type: task
title: DSA exercise set 6
status: todo
priority: 3
due: 2026-12-07T23:59
tags:
  - exercise
parent: "[[Data Structures and Algorithms]]"
created: 2026-12-07T13:53:28.353Z
updated: 2026-12-07T13:53:28.353Z
---
Problems 1–4, show the recurrence for problem 3.
```

- **Readable without the app.** Any text editor works. The `vault/` folder
  is also a valid [Obsidian](https://obsidian.md) vault.
- **Edits outside the app are picked up.** Change a file, add a new one,
  rename or delete one: the app imports it (live while running, and at
  startup). If a file and the database disagree, the file wins. A deleted
  file moves its item to the trash, but if more than 5 files vanish at once
  (a folder moved away), the app writes them again instead.
- **The vault alone is enough.** `npm run reindex` rebuilds the database from
  the markdown files (the old database is kept as a backup).
- Times are wall-clock times in your home zone (Europe/Helsinki by default),
  so a weekly 10:00 lecture stays at 10:00 across daylight-saving changes.

### Import and export

In **Settings → Import and export**:

- **Export notes:** nothing to do. The `vault/` folder *is* the export:
  plain markdown with YAML frontmatter, readable by any editor and by
  Obsidian. Copy it anywhere.
- **Export the calendar:** *Download calendar (.ics)* gives every event
  (with repeat rules, exceptions and reminders) and every task with a due
  date (as VTODO) in one iCalendar file that Google Calendar, Outlook,
  Apple Calendar and Thunderbird can import. Times carry the
  `Europe/Helsinki` time zone, so repeating events keep their wall-clock
  time across daylight saving changes in the other app too. The same file
  is at http://127.0.0.1:4310/api/export/calendar.ics.
- **Import:** pick any number of `.ics` and `.md` files at once.
  - **Calendars:** events and tasks. Time zones are converted, including
    Outlook's Windows zone names. All-day events, durations, repeat rules,
    exceptions, moved occurrences, reminders, categories (→ tags) and
    locations are read. Importing the same file again **updates** what it
    imported earlier (matched by the calendar's UID) instead of making
    copies.
  - **Markdown notes**, e.g. from another Obsidian vault: frontmatter
    fields are kept, `[[links]]` between imported notes connect, and each
    note gets its own file in the vault.

  Anything that could not be read is listed under the import button.
  Repeat rules the app does not support (e.g. hourly) import as a single
  event, with a note.

### Calendar subscriptions (read-only sync)

**Settings → Calendar subscriptions** shows another calendar next to yours:
a university timetable, a team calendar, or your Google/Outlook calendar.
Paste its iCal address (`https://…` or `webcal://…`; in Google Calendar:
*Settings → your calendar → Secret address in iCal format*) and pick a
colour.

- It is **read-only and one-way**. The app fetches the feed at start and
  every 30 minutes (or on *Refresh now*). Nothing is ever sent back.
- Subscribed events are **not items.** They appear striped in the calendar,
  the agenda and Today's agenda, but they are not written to the vault and
  cannot be moved or edited. Click one and choose *Copy to my calendar* to
  make your own event you can link notes to.
- **Works offline.** The last copy of each feed is kept in
  `data/subscriptions/`, so the events stay visible without a network.
- **Privacy.** Feed addresses often contain a secret token. They are stored
  only in the local database (not in the vault files, and never in git),
  and the browser is only shown the host name.
- **Checked when added.** The address is fetched first and saved only if it
  returns an iCalendar feed; the same calendar cannot be added twice.
  `webcal://` is tried as `https://` first, then as `http://`.
- **Limits.** A feed may be at most 20 MB (reading stops there). Redirects
  are followed (up to 5) only to public addresses: a feed cannot redirect the
  app to this computer or your local network, although an address on them
  that you type in yourself works. The calendar asks for at most 400 days at
  a time, and one answer holds at most 5000 occurrences (500 per event).

Other apps on the same computer (Thunderbird, Outlook) can subscribe the
other way, to `http://127.0.0.1:4310/api/export/calendar.ics`.

### Privacy

Your notes, tasks and calendar must never end up in git:

- `data/`, `demo-data/`, `backups/`, database files and `.env` are in
  `.gitignore`.
- A pre-commit hook (`.githooks/pre-commit`, enabled by `npm install`)
  refuses commits that contain those paths or anything that looks like an
  API key or private key.
- CI runs the same check (`node scripts/check-privacy.ts`) on every push.
- The repository is private; keep it that way if you ever commit anything
  personal by accident.

## Backup and restore

**Automatic.** While Second Brain runs, it backs up your data once a day into
`backups/secondbrain-<date>-<time>/` and keeps the newest 14. A laptop that
was asleep or off catches up a few minutes after it wakes. *Settings → Always
on and backups* shows the last backup and has a *Back up now* button. If a
backup fails, Settings shows why, and the app tries again an hour later.

**A second copy elsewhere.** `backups/` sits on the same disk as your data,
so it does not help if the laptop is lost or broken. Set
`SECONDBRAIN_BACKUP_COPY_DIR` in `.env` to a folder that OneDrive (or a USB
drive) keeps, for example
`SECONDBRAIN_BACKUP_COPY_DIR=C:\Users\<you>\OneDrive\Second Brain backups`,
and every backup is copied there too (keeping the same number). Note that
this puts your notes, tasks and calendar in that cloud service, unencrypted.

**By hand:**

```sh
npm run backup                  # → backups/secondbrain-<date>-<time>/
npm run backup -- D:\Backups\sb  # or any folder, e.g. a USB stick or a synced drive
```

A backup is a consistent copy of the database plus the whole vault, and is
safe to take while the app runs. Copying the `data/` folder while the app is
stopped is an equally good backup.

To restore: stop the app, copy `secondbrain.db` and `vault/` from the backup
into your data folder, start the app.

## Configuration

Copy `.env.example` to `.env` (gitignored) and adjust:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SECONDBRAIN_DATA_DIR` | `./data` | Folder for your database and vault |
| `SECONDBRAIN_PORT` | `4310` | Local port (the server listens on 127.0.0.1 only) |
| `SECONDBRAIN_TZ` | `Europe/Helsinki` | Home time zone |
| `SECONDBRAIN_AI_PROVIDER` | *(empty: off)* | `anthropic`, or `openai` for OpenAI and any OpenAI-compatible server (Ollama, LM Studio, llama.cpp) |
| `SECONDBRAIN_AI_MODEL` | | Model name, e.g. one from your provider's model list, or `llama3.2` for Ollama |
| `SECONDBRAIN_AI_API_KEY` | | Your key (or `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`). Not needed for a local server |
| `SECONDBRAIN_AI_BASE_URL` | the provider's API | e.g. `http://localhost:11434/v1` for Ollama |
| `SECONDBRAIN_HUE_BRIDGE` | *(empty: off)* | Hue Bridge address on your network, e.g. `192.168.1.20`. Set by `npm run hue:pair` |
| `SECONDBRAIN_HUE_KEY` | | The bridge's application key. Set by `npm run hue:pair`; never shown |
| `SECONDBRAIN_DIGITRANSIT_KEY` | *(empty: off)* | Your Digitransit API key for the HSL commute ([get one](https://portal-api.digitransit.fi/)); never shown |
| `SECONDBRAIN_DIGITRANSIT_URL` | `https://api.digitransit.fi` | Only for testing against another server |
| `SECONDBRAIN_REMOTE_URL` | *(empty: off)* | Phone access: this computer's Tailscale address, e.g. `https://laptop.tail1234.ts.net`. Set by `npm run remote:setup` |
| `SECONDBRAIN_REMOTE_PASSCODE_HASH` | | Phone access: the passcode's scrypt hash (never the passcode itself). Set by `npm run remote:setup` |
| `SECONDBRAIN_REMOTE_PORT` | `4312` | Phone access: the local port Tailscale forwards to (127.0.0.1 only) |
| `SECONDBRAIN_BACKUP_DIR` | `backups` | Where the daily backups go |
| `SECONDBRAIN_BACKUP_KEEP` | `14` | How many daily backups to keep; `0` turns automatic backups off |
| `SECONDBRAIN_BACKUP_COPY_DIR` | *(empty: none)* | A second folder (e.g. in OneDrive) that gets a copy of every backup |

The key belongs only in `.env`, which is gitignored; the pre-commit hook
also refuses anything that looks like an API key.

## How it is built

**Stack.** TypeScript everywhere. Node 22 runs the server's `.ts` files
directly (built-in type stripping, no build step) and provides SQLite
(`node:sqlite`, with FTS5 full-text search), so there are no native modules
to compile. [Hono](https://hono.dev) serves a small JSON API.
[Luxon](https://moment.github.io/luxon/) handles time zones and
[yaml](https://eemeli.org/yaml/) the frontmatter. The interface is
[React](https://react.dev) built with [Vite](https://vite.dev), with plain CSS
and inline SVG icons; [marked](https://marked.js.org) renders markdown. Tests
use Node's built-in test runner. Four runtime dependencies for the server; the
web app's libraries are bundled at build time.

**Fast by design.** The web app loads every item into memory once and renders
from there, so views open instantly. Changes are applied on screen first and
saved in the background (optimistic updates: no spinners), and the server
pushes changes from other windows or from edited files over Server-Sent
Events.

```
src/
├── core/       pure domain logic shared by server and web app (no I/O)
│   ├── types.ts    the Item and Link model
│   ├── items.ts    validation and normalisation
│   ├── text.ts     [[links]], #tags, Finnish sorting, file names
│   ├── search.ts   the search query language and filters
│   ├── review.ts   the weekly review lists
│   ├── study.ts    periods, courses, exams and the period overview
│   └── time.ts     dates, ISO weeks, Europe/Helsinki and DST
├── storage/    persistence
│   ├── migrations/ numbered .sql files (schema version = PRAGMA user_version)
│   ├── db.ts       opening SQLite, running migrations
│   ├── store.ts    the Store: CRUD, links, search, sync with the vault
│   ├── markdown.ts item ⇄ markdown file
│   └── vault.ts    file layout and atomic writes
├── server/     HTTP API (app.ts), entry point (main.ts), daily notes (daily.ts)
└── web/        the interface (React)
    ├── app/        client store (optimistic sync), router, i18n, shortcuts
    ├── lib/        pure helpers: date formats, markdown, fuzzy matching, palette ranking, graph layout
    ├── components/ item page, editor, pickers, command palette, sidebar…
    └── views/      Today, Inbox, Notes, Tasks, Calendar, Search, Settings…
sample/         fictional demo data
scripts/        start, demo, dev, build, backup, reindex, privacy check
test/           unit and integration tests
```

**Data model.** Every item has a type (`note`, `task`, `event`, `project`,
`person`, `resource`, `journal`, `course`, `period`), title, markdown body,
tags, timestamps and optional fields: status, priority, due, start/end,
recurrence rule (RFC 5545 `RRULE`), reminders and free-form `props` (url,
location, course code…). Items are connected by typed links:

| Link | How it is made | Meaning |
| --- | --- | --- |
| `mention` | `[[Title]]` in the body | references; drives backlinks |
| `parent` | "belongs to" field | subtask → task, task → project/course, course → period |
| `related` | linked manually | "see also" |
| any word | linked manually | your own link types, e.g. `supports` |

Links work in both directions: every item knows its backlinks. A link to a
title that does not exist yet is kept as a *ghost link* and connects
automatically when an item with that title is created. Renaming an item
rewrites `[[links]]` to it in other notes.

**Search.** Two SQLite FTS5 indexes are kept up to date with every change: a
word index (`unicode61`, prefix queries, BM25 ranking with title matches
weighted 10× over body text) and a trigram index for matches inside words.
Filters that need the link graph or dates (`[[…]]`, `in:`, `is:overdue`,
`date:`) are applied in TypeScript after the text match. Both indexes are
rebuilt by `npm run reindex`.

**Security.** The server binds to 127.0.0.1, rejects requests whose `Host` is
not this machine (DNS rebinding) and refuses cross-origin or non-JSON writes,
so websites you visit cannot read or change your data. Phone access adds a
second listener, also on 127.0.0.1, that answers only to your Tailscale
address and needs a passcode sign-in for everything except the sign-in page
and the app icons (`src/server/remote.ts`).

## Development

```sh
npm run dev        # API + web app with hot reload on http://localhost:5173
npm test           # all tests
npm run typecheck  # TypeScript (server and web app)
npm run check      # typecheck + tests + privacy check + build (same as CI)
```

Try the dev server against the demo data with
`SECONDBRAIN_DATA_DIR=demo-data npm run dev` (run `npm run demo` once first).

### Extending

- **A new field:** add it to `Item`/`ItemInput` in `src/core/types.ts` and
  validate it in `src/core/items.ts`. If it needs its own column, add a
  migration `src/storage/migrations/00N_description.sql` (never edit an
  applied migration), then map it in `rowToItem`/`rowValues` in
  `src/storage/store.ts` and in `src/storage/markdown.ts`.
- **A new item type:** add it to `ITEM_TYPES` and give it a folder in
  `TYPE_FOLDERS` (`src/storage/vault.ts`).
- **A new API endpoint:** add a route in `src/server/app.ts` and a test in
  `test/server/api.test.ts`.
- **A new view:** add a component in `src/web/views/`, register its route in
  `routes` (`src/web/App.tsx`), its sidebar entry in `NAV`
  (`src/web/components/Sidebar.tsx`) and its strings in both languages in
  `src/web/app/i18n.ts`. Registration happens in `src/web/features.tsx`.
  Views in `NAV` appear in the command palette automatically.
- **A new palette action:** push a provider to `commandProviders`
  (`src/web/components/CommandPalette.tsx`); it gets the current route.
- **A new search filter:** add the key (both languages) to `KEYS` and its
  test to `makeFilter` in `src/core/search.ts`.

Work happens on one branch per milestone with a pull request; `main` always
runs.

## Roadmap

| # | Milestone | Status |
| --- | --- | --- |
| 1 | Data model and storage | ✅ done |
| 2 | Capture, notes and linking (web app) | ✅ done |
| 3 | Tasks, projects, daily planning | ✅ done |
| 4 | Calendar: day/week/month/agenda, recurrence, time blocking, reminders | ✅ done |
| 5 | Search and command palette | ✅ done |
| 6 | Daily note and weekly review | ✅ done |
| 7 | Study periods and courses | ✅ done |
| 8 | Optional: iCal/markdown import-export, read-only calendar subscriptions, AI assistant | ✅ done |

**Left out on purpose** (simplicity first):

- Two-way calendar sync (CalDAV). Subscriptions are read-only; export with
  `.ics`.
- Style extras: syncing the style between devices (each device keeps its
  own), custom colours or fonts, a light version of the dark-only styles, and
  a Glass background that follows the time of day or the Hue scene.
- Phone access without the laptop. There is no cloud copy, so the laptop
  has to be awake; a small always-on computer at home (such as a Raspberry
  Pi) could run the app instead. There is no list of signed-in devices (sign
  out per device, or change the passcode to sign out everywhere), and
  reminders are not pushed to the phone (they show in an open app window).
- Assistant extras: editing existing items by chat (it adds and removes;
  edit them in the app), light timers and schedules, a list of past chats (one
  conversation per device), word-by-word streaming of replies, chat history
  shared between devices, embeddings and automatic tagging. Retrieval uses
  the built-in full-text index.
- Hue extras: creating or editing scenes, effects and animations,
  schedules, sensors and live updates (the Lights page polls instead). Make
  scenes in the Hue app; they show up here.
- Control through Philips' cloud. The app talks to the bridge only on the
  local network; away from home, use phone access (the laptop has to be at
  home and awake).
- Today page extras: dragging sections into place (Customize moves them up
  and down), choosing the column of each section, sharing the layout between
  devices, and tasks due at a time on the timeline (a deadline stays in the
  task list, so the timeline only holds things that take time).
- Commute extras: city bikes, cars, walking speed and route preferences,
  travel blocks in the calendar views, and guessing whether you go home
  between events far apart (it goes straight to the next place). Only the
  HSL area is covered.
- Background mode on macOS and Linux (`npm run background` is
  Windows-only; use launchd or a systemd user service there), waking the
  laptop from sleep, and a Windows service that runs before you sign in.
- Encrypted backups and a restore button. Restoring is copying two things
  back by hand (see Backup and restore).
- Multiple users, sharing and cloud sync. It is a single-person, local app;
  sync the data folder yourself if you want it on two machines.
