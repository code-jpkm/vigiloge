# Vigilode: what is built, and what is not

Version 5.9.2 (21 Dec 2026). The feature blueprint lists 180 software items and 18 hardware add-ons.
The item-by-item table is in **docs/BLUEPRINT-STATUS.md**: 174 built, 17 ready (the software is built and
tested with made-up data, and works once your account or device for that service is connected), 0 part-built,
0 not built, and 7 that need hardware the software cannot replace (Bluetooth tether, unmanned weighbridge,
3D scanner or LiDAR, material taggant, drones). No software can make theft impossible; this one makes it hard
to hide.

## Added in version 5.9.2: delete a tracker and add it back
- Delete was only on the tracker's own page (named "Remove"). It is now also a bin button on every board card and a **Delete** button in the List view. It is for owners and admins, and not for a tracker on a trip (the server answers 409). Deleting still only takes the tracker off the list (`active: false`, custody `REMOVED`, audit `REMOVE`), so trips, track and hand-overs stay.
- `GET /api/admin/devices` now returns `removed` (deleted trackers, newest first: code, IMEI, model, SIM, `removedAt`). A heard tracker that matches a deleted one carries `was: { _id, code }`. `POST /api/admin/devices/:id/back` (owner or admin) adds it back: same code, FREE, custody `ADDED_BACK`, off the heard list. Adding the IMEI under "+ Add tracker" does the same, as before.
- Screens: a **Deleted trackers** card with **Add back** and **History**; "deleted VG-…" with **Add back as VG-…** on the heard list; **Add back** on a deleted tracker's page.
- Tracker codes skip codes already in use, live or deleted (`nextDeviceCode`). The 21 Dec clean-out emptied the counters, so the next new tracker would have reached VG-0003 and failed on the unique code. Practice trackers use the same rule.
- One new end-to-end check (73 in all).

## Added in version 5.9.1: the Google look, with names, on every signed-in map
- `lib/googleTiles.js` holds the Map Tiles helpers shared by both maps: one session per style (kept per browser tab in sessionStorage, language en-US, region IN), the tile address, and the copyright line from the viewport call. Styles: roadmap; satellite + `layerRoadmap` (photo with names); satellite alone (3D "Satellite" only); terrain + `layerRoadmap`.
- **MapView** (control room, tracker, trip, loading, places, reports): with a working key the menu reads Map / Satellite / Terrain and all three are Google's, with names. The dark custom style of 5.9.0 is removed (Google's own look in both themes). The saved choice moved to `vgl_layer2`, so each browser starts on Map once. Without a key, or after Google refuses it, the menu is Map / Satellite / Hybrid on the free maps as before.
- **Map3D** (bird's-eye): a Google raster under the zones replaces the Esri photo and OpenStreetMap: Satellite + names, Satellite (bare photo) and Map. A refused session, or six tile errors before any tile loads, goes back to the free pictures for that tab. "Google Maps · …" credit beside the scale bar.
- The public police watch link and the wall screen have no signed-in settings, so they keep the free maps. No server change; 72 checks pass.

## Added in version 5.9: Google Maps, and a rough position from phone towers
- **Google map pictures** in every map (components/MapView.jsx) through the official Map Tiles API: a session per style (road, satellite, hybrid = satellite with road labels; the road map in Dark glass uses a dark Google style), tiles from tile.googleapis.com, and the copyright line from the viewport call, shown as "Google Maps · Map data ©…" in the corner. The key comes from `GOOGLE_MAPS_BROWSER_KEY` through the signed-in settings (`config.googleMapsKey`); it is never the server key. If Google refuses the key or the tiles, the map goes back to OpenStreetMap and Esri for that page. The police watch link and the bird's-eye 3D view keep the free maps.
- **Rough position from phone towers** (server/engine/cellfix.js): when a 365GPS tracker sends a cell-tower report (0x18 etc.) and its GPS is older than 3 minutes, the towers (and Wi-Fi, when 2 or more hotspots) go to Google's Geolocation API (`GOOGLE_MAPS_API_KEY`, or `GOOGLE_GEOLOCATION_KEY`; `considerIp: false`). The answer is saved as `device.cellPos` { lat, lon, accM, t, via } and never as a GPS position, so no theft rule acts on it. Costs: answers are kept per set of towers in the `CellFix` collection (60 days; unknown sets are asked again after a day), one lookup per tracker a minute at most (`CELLFIX_GAP_MS`), none while GPS is fresh, none for reports saved offline, and owner rule `cellFixPerDay` (default 1000, 0 = off). A refused key pauses lookups for 10 minutes.
- **Tracker page**: the rough position is an orange dashed circle (its accuracy) with "About here (from phone towers) · 2 min ago"; Follow goes there; the Last position tile links it to Google Maps; the reason box says "within 1.4 km, 2 min ago", or how to switch it on. `/history` returns `cellFix: { on, lookupsToday, lastError }`.
- One new end-to-end check with a stand-in Geolocation API (72 in all).

## Added in version 5.8.1: an old position while the tracker is connected
- A live point from a 365GPS tracker (type 0x10) whose clock is more than 10 minutes behind takes the time it arrived, so a moving truck is never shown as "3 h ago". Points it saved while it had no network (0x11) keep their own time and never move the last position back.
- The server remembers what each tracker sent lately (check-in, GPS fix, point without a fix, cell towers, saved point, wrong clock) and the tracker page says in plain words why the position is old while it is connected: no satellite fix (cannot see the sky), cell towers only, or standing still (this tracker sends GPS only while moving). New text command "Report while parked" (`STATICREP,1#`).
- One new end-to-end check (71 in all).

## Added in version 5.8: loading place and destination found by search or pinned on the map
- Loading step 3 has From and To cards and a `PlacePicker` (components/PlacePicker.jsx). It searches as you type (saved places first, then `/api/geocode` near the other end), has "Use where I am", lets you tap the map to drop or move the pin (named by `/api/geocode/reverse`), and has an editable name. Saved destinations are chips, and a preview map shows both ends.
- `/api/geocode` uses Photon (`PHOTON_URL`, default https://photon.komoot.io, `off` to skip) inside India, biased to the given point, with Nominatim as a fallback (one request a second). Answers are cached. `/api/geocode/reverse` names a point the same way.
- `POST /api/trips` accepts `from: { lat, lon, name, address }` when rule `allowCustomStart` (default on, owner only) is on. A saved loading place within 250 m (or its radius) is used; otherwise a new `Site` (LOADING, 300 m, `addedFrom: 'trip'`, `addedByName`) is saved with the trip, and the places cache is refreshed. A loader posted at other sites is also posted at the place they loaded at (audited). With the rule on, any saved loading place may be chosen. Destinations off the list work as before (`allowCustomDestination`).
- One new end-to-end check (70 in all).

## Added in version 5.7: a page for each tracker, optional photos
- `/admin/trackers/[id]` shows battery, last signal, distance and moving time for the chosen hours (2 h to 30 days). It draws the track on the map, with the places it stood 10 min or more, and the current trip's places. It also lists the last 25 trips (with the hidden tracker and practice trips marked), the hand-over log and its raw messages. It has Edit (SIM number, model, notes, tracker ID) and Remove. 365GPS trackers also get text commands with copy and `sms:` links.
- API: `GET /api/admin/devices/:id/history?hours=` (owner, admin, manager, control, auditor) and `DELETE /api/admin/devices/:id`. A removed tracker keeps its history and cannot be removed while on a trip. `POST /api/admin/devices` refuses an IMEI that is already added (409) and brings a removed one back with its code. Hand-over log entries `REMOVED` and `ADDED_BACK` are new.
- Rule `photosOptional` (default on, owner only). No photo blocks loading, start, receiving, inspection or completion: plate photo for a typed plate, material photos, high-risk top/seal photos, 360°, load/mount/driver photos, inspection photo and selfies. The plate can be typed straight away. The trip gets a check: "Photos not taken at loading: …" and "(no photo of the plate)". The tests switch it off to keep checking the strict rules.
- Loading screen: "Still needed: …" above each greyed-out Next (loading place, destination, material, tare of at least 500 kg, gross above tare, challan if required, a 12-digit e-way bill, driver mobile and name, consent).
- One new end-to-end check (69 in all).

## Fixed in version 5.6.1: 365GPS trackers stuck at login
- The first real G50M-L (firmware ZX905EU_V2.4.12) connected to the live server but sent only its login, every
  10 seconds, and nothing else: it did not accept the protocol sheet's answer `78 78 01 01 0D 0A`.
- Answers now copy the tracker's own length byte, as the 365gps.net server and Traccar do: a login gets
  `78 78 <its length> 01 01 0D 0A` (for a G50M-L `78780d01010d0a`) followed at once by the time (0x30); GPS
  and cell/Wi-Fi reports get their length byte, protocol number and packet time back.
- Test tools send logins with length 0D like the real tracker. One new check uses a real-world login.

## Added in version 5.6: 365GPS (Topin) trackers
- **`server/gateway/topin.js`**: the Topin protocol of the 365GPS trackers (G50M-L magnetic tracker, A50), from
  the vendor's "Zhongxun Locator Communication Protocol" V1.3. Frames are 78 78 like GT06 but without serial
  number or checksum, and the length byte is unreliable, so frames are cut by type (known sizes, Wi-Fi/cell
  packets computed from their counts) and by an end 0D 0A that is followed by the next frame. Answers: login
  `78 78 01 01 0D 0A`; GPS (10, 11) and Wi-Fi/cell (17, 69, 18, 19, 1A, 1B) with the protocol number and the
  packet's time; status (13) with the same packet; time requests (30) with UTC. Decoded: GPS with height and
  alarm bits (V1.2), battery, signal and charging from status, ICCID, SOS, charger in/out, sleep, low battery.
  Cell-tower and Wi-Fi reports mark the tracker alive but add no map point.
- **Detection**: both protocols start with 78 78; a matching GT06 checksum means GT06, a 15-byte login with a
  BCD IMEI and no checksum means Topin.
- **Trackers screen**: "How to connect a tracker" with the G50M-L SMS (SERVER, TIMER, HBT, INFO, IMEI, APN,
  RESET) filled in with this server's address and a Copy button, and a warning when that address is not
  reachable from the internet. `PUBLIC_TRACKER_PORT` (optional) shows a tunnel's port instead of TRACKER_PORT.
- **Tests**: every example in the protocol sheet, a stream cut at every byte (with 0D 0A inside dates and cell
  ids), GT06/Topin detection over the real GT06 logins, and an imitated G50M-L over TCP.
  `npm run sim:topin` imitates one against any server.

## Added in version 5.5: the Android app
- **`mobile/`**: an Android app in React Native with Expo (SDK 58), JavaScript and JSX only (`npm run check` fails
  on a `.ts` or `.tsx` file). Connect screen (server address, checked before it is kept), sign-in with the picture
  check and the two-step code, then tabs by role: Home (now, alerts waiting, trucks to look at, 30 days, transporters),
  Live map (Leaflet packed into the app, truck icons by state, tap for the trip), Alerts (waiting and closed; take up,
  call the driver, ask the system to call, send a patrol, close with an outcome and a note), Trips (on the road,
  finished, flagged, search; each trip with its trace, stops, weights, papers and history) and More (every other
  screen the role may open, password, server, sign out). Gate, patrol, checkpoint and transporter screens are the web
  pages inside the app, signed in with the same session; print opens the phone's print screen and CSV downloads
  open the share screen. Call buttons are hidden for sample trucks.
- **Alerts on the phone**: while the app is open it checks every 15 seconds and rings for each new alert (Android
  channels "Alerts" and "Critical alerts"). With Firebase set up once (see `mobile/README.md`), alerts also arrive
  when the app is closed: the server keeps each phone's Expo push address (`POST /api/push/app`, at most five phones
  a person, one person a phone) and sends to it with the web push it already sent; addresses of removed apps are
  forgotten.
- **Web app inside the app**: `?app=1` or the app's browser name hides the menu bar and side menu.
- **APK**: `npm run apk` builds it in Expo's free cloud (an APK to send on WhatsApp); `mobile/README.md` also covers
  installing, updating, and building on your own computer. Not yet run on a real phone.

## Added in version 5.4: sample data like a real operation, WhatsApp Cloud API, Fast2SMS
- **Sample data** (`npm run seed`, `scripts/sample-world.mjs`): a made-up coal company with a depot at Raniganj, a
  yard at Asansol and a works at Durgapur on the real NH-14 and NH-19 (road shapes from OpenStreetMap through the
  OSRM router, with a copy kept in the app for when it cannot be reached), six zones along the road, four
  transporters, sixteen trucks with their papers, seventeen drivers and the staff of every shift. About 700 trips
  over three months, written the way the app writes them, with tracker traces (about 60,000 points), stops,
  closed alerts with call summaries and control-room notes, debit notes, cases, a dispute, a blacklisted driver
  with a turned-back attempt, stock and the AI's inspection of every trip. Each truck's and driver's risk before a
  trip is worked out from its record so far, as the loading gate does. The four moving trucks keep going: one
  stands at the lay-by and one at the line hotel for a while, and each truck that reaches the works is received
  and comes back with its next load. Running `npm run seed` over an older sample replaces it and renames the
  sample logins.
- **Nothing sample reaches a phone**: alerts of sample trips are marked; calls, WhatsApp, SMS, e-mail, trip passes,
  bridge calls and the escalation ladder skip them; and as a last guard nothing is sent to, or called on, a number
  that belongs only to a sample driver or transporter.
- **WhatsApp through Meta's WhatsApp Cloud API** with an approved template (`vigilode_alert`, one `{{1}}`), Maytapi
  kept as the second choice; **SMS through Fast2SMS**; a **Send test** box under Rules → Outside connections
  (owner and admin) that sends one message and shows each service's answer.
- **`.env.example`** lists every setting with where to get each key.
- **Hidden patterns**: waits at no-entry hold points and stops the control room allowed are no longer counted as
  suspicious halts; truck, driver and pair cards need stronger proof the more of them are compared (a Bonferroni
  correction), and a pair needs at least five trips together, four of them short.
- **Test database** (`scripts/memdb.mjs`, used by the tests and `npm run demo`): finds documents by `_id` and by
  plain field values through lookups instead of reading every document, so the larger sample loads in seconds.

## Added in version 5.3: blacklist, people, red areas, full reports, hidden patterns in plain words
- **Blacklist** (menu → Blacklist): trucks, drivers and transporters, for good or until a date, with the reason.
  The loading gate refuses them and says why; a manager can let one load once (1 to 24 hours). "Worth a look"
  suggests trucks and drivers that come in short far more often than the rest of the fleet. Every refusal and
  every one-time pass is kept in the history.
- **People** (menu → People): add, edit, switch off, unlock, set a new password, and remove logins (never your
  own, never the last owner; only the owner removes owners and admins).
- **Red areas and driver stops**: "+ Red area" and "+ Driver stop" (and no-entry, check-post, no-network and
  check-weighbridge) are one tap on Places, with "Here, where I am" for staff on the spot. The control room can
  **allow a stop** for a truck on the road (breakdown, food, fuel, police, jam), for a set time and place;
  standing on after it ends raises an alert.
- **Truck icons** on every map (control room, trip, wall screen, bird's-eye 3D), turned to the way the truck is
  heading, coloured by state, with the number plate.
- **Full reports** for a vehicle, transporter, driver, route or site: figures against the whole fleet, what
  stands out in plain words, week by week, where it stood (map, repeated places, stops by hour), alerts by kind,
  the trucks and drivers inside it, every trip, both weighbridge slips side by side, the stop log, the alert log,
  cases and recoveries, photos. Print or save as PDF, or download an **Excel workbook** (one sheet per part).
- **Hidden patterns in plain words**: cards that say what was seen, how likely it is to be luck, the trips behind
  it, and what to do, with one-tap actions (mark as red area, blacklist, watch list, full report, "not a
  problem" for a set time). It finds: unmarked places where trucks stand and come in short; driver stops that
  are misused; halts in the last stretch before the plant; trucks short by the same weight every time (something
  built into the truck); drivers short whichever truck they drive; transporters getting worse; a driver and a
  gate person who are short together; a weighbridge operator whose readings come out light; the same weighment
  copied onto several trips; places where trackers go silent or trucks leave the route and then come in short;
  night halts, late trips and days of the week. The older views (who turns up together, the risk model, silent
  places) are still there, explained in plain words.
- **Driving score** from the tracker (hard braking, sudden speed-ups, sharp turns at speed, time over the speed
  limit), per trip, driver, truck and transporter: Scorecards → Driving, the full reports and the proof report.
- **Engine cut-off** for trackers wired to the engine relay (GT06 text command, JT808 terminal control): off until
  the owner switches it on (Rules → Security), only on trackers marked as wired, one person asks with a reason, a
  different manager agrees within 15 minutes, and it is sent only once the truck stands still. Giving the engine
  back needs one person. Every step is in the activity log. Use only with the truck owner's written consent.
- **Dashcam clips**: a camera event can carry a clip or picture link (`url` or `snapshot`); it plays from the
  alert in the control room and on the trip.
- `npm run seed` replaces an older sample with the new one, which has patterns planted for Hidden patterns to find.

## Added in version 5.2: sample data for showing the app
- `npm run seed` makes a login for every kind of user (`admin@example.com` as owner, office admin, manager, control
  room, auditor, a supervisor at the loading siding, a supervisor at the unloading plant, loading and unloading gate
  staff, patrol, transporter; password `admin@123`), and fills the database with three months of sample trips,
  alerts, a case, a dispute, a correction, stock, spare trackers and the AI brain's inspection of every trip.
- Four sample trucks keep moving on the map while the server runs (Rules → General → "Keep four sample trucks
  moving"; switching it off takes them off the map).
- Sample trips are marked, so `npm run seed -- --remove` takes everything away again; `--remove-logins` removes
  the sample logins too but never the only owner login.

## Added in version 5.1: the dark glass design
- **Dark glass** is the new default look: frosted panels over a softly blurred control room at dusk, the Poppins
  typeface, one warm orange accent, pill-shaped buttons and switches, dark street maps and a charcoal bird's-eye.
  The **Dark glass** switch at the foot of the menu goes back to the light look; the choice is kept on the device and
  with the person. Printing and "save as PDF" always use the light look. Driver and public pages stay light.
- **New sidebar**: a floating glass pane with the brand tile, the menu in four groups (Watch, Gates, Office, Setup),
  an orange pill that slides and stretches to the screen you open, badges for alerts and approvals, an "on the road
  now" card (trucks, tonnes, flagged), the Dark glass switch and your name with the account menu. The menu scrolls
  between the brand and the foot, which always stay in view.
- **New top bar**: greeting and where you are, the clock, a wide search, the alerts bell, an orange **New trip**
  button that opens a new truck at loading, and your avatar.
- **Motion**: every screen's cards land in reading order (fade, rise and settle, 0.06 s apart), also after a tab
  change or when data arrives; big numbers count up; chart lines draw in and the gauge is a glowing dial. Nothing
  moves for people whose device asks for less motion.
- Home is now the **Command desk** with a live one-line summary; phone screens keep the top bar on one line.

## Added in version 5
- **The AI brain** (`/brain`): every minute it scores every truck's risk from 0 to 100 (open alerts, the model
  trained on your finished trips, how long it has stood, a silent tracker, how late it is, the driver's phone)
  and acts as the risk climbs: calls the driver, messages the control room (WhatsApp or SMS and phone alerts),
  e-mails, and wakes the owner. It watches the system itself (tracker gateway, silent trackers, failed calls and
  messages, alerts nobody took, low batteries, typed plates). Every decision is logged with its reasons.
  Thresholds under Rules → AI brain.
- **Owner's desk**: the brain inspects every finished trip (km driven, time taken, stops, weights against that
  transporter's usual, procedure steps, gate checks) and marks it clean, to look at, or suspicious, with the
  money lost over the limit. With an Anthropic key it also writes the owner's briefing.
- **Arrival time**: time left and arrival clock for every truck, from the distance still to go and the speed
  trucks really make on that way (learnt from past trips); late trucks raise the risk.
- **Reports**: detailed reports of a vehicle, a transporter with all its vehicles, a driver, a route or a site
  (every trip with GPS km, time taken, stops, weights, alerts, AI verdict and photos), to print, save as PDF or
  download for Excel; a **trip proof report** with the whole story in order and every photo's time, place and
  fingerprint; turnaround times per way; a freight check of GPS km and delivered tonnes per transporter.
- **Inventory** (`/inventory`): material received per site and material, on the way, sent, issued or used,
  opening stock and corrections, what is left, and a stock ledger for Excel.
- **Proof photos and 360°**: every in-app photo is stamped with time, GPS, accuracy, who took it and whether it was
  the live camera; an eight-photo 360° walk-around at loading and again at unloading, shown as a turntable side
  by side (needed on high-risk trips; can be made compulsory). A true 3D volume scan needs a scanner.
- **Reaching the driver on any phone, nothing installed**: the trip pass and a live-photo request sent from your
  own WhatsApp or SMS; an optional phone-position page for smartphone drivers, compared with the tracker; a
  keypad automatic call (press 1 for a jam, 2 police, 3 breakdown, 4 rest, 9 help, 0 control room) with
  recordings; calls from the control room through the company number; a missed-call SOS number.
- **Gate**: automatic face check of the man at the gate against the loading photo; AI comparison of the load
  photos (with a key); recorded rules briefing played in the driver's language; live weighbridge readings.
- **Rules**: off-road stops where no route is drawn; speeding; check-post timing and skipped check-posts; TomTom
  traffic; fuel drained (with a fuel sensor); e-locks that open only at the destination; toll crossings and
  network location of the driver's phone compared with the tracker; SMS positions when the tracker has no data.
- **Professional look** across the app, and the field screens and menus in **Hindi and Bengali**.
- Phones keep working with no signal: scans, reports and photos wait in an outbox and send themselves later.

## Added in version 4
- **Bird's-eye 3D** (`/birdseye`): satellite picture with roads and names, hills, places standing up as 3D
  blocks, every truck live with its route flowing, a guided tour of flagged trucks, orbit, and a replay of any
  day with all trucks moving together and the alerts popping up where they happened.
- **Drag and drop everywhere it helps**: the control-room **alert board** (drag to accept, onto a patrol person
  to send them, to Closed to write the finding); the **trackers board** (drag a tracker to a site, charging,
  repair or lost and the hand-over is logged); **arrange your home screen** (move and hide cards, saved to your
  login); drag the centre, edge and corners of zones and routes on the map; free-shape zones.
- Maps: street, satellite and hybrid pictures, full screen, find me.
- **Phone and computer alerts** that arrive even when the browser is closed, an installable app with an offline
  page, spoken alerts in the control room, keyboard shortcuts (`?` shows them), slide-in messages, proper
  question boxes instead of the browser's grey ones, loading shimmer, sortable and filterable tables with column
  choice and CSV, and a getting-started checklist for a new system.
- Gate checks: a **random mark** painted on every load that the unloading side must pick from four look-alikes;
  a **4-digit trip code** on the driver's pass that he must read out at unloading; **NFC seals** read by the phone
  at both ends; weights **read off the weighbridge slip** photo; weighbridge and operator named on each weighing.
- Rules: stop limits by hour of day; shortage allowed by trip length and in the rainy months; a police-stop
  reason checked against the other trucks; a breakdown sends the nearest patrol and becomes an alert if nobody
  checks it.
- **Hidden patterns** (`/insights`): who keeps turning up together in flagged trips (a draggable network and the
  pairs to look at), a **risk model trained on your own finished trips** with the chance of trouble for every
  truck out now, and places where trackers keep going silent, one tap to mark them.
- Office: proof-of-delivery link the customer opens without signing in, Tally import file for debit notes,
  ready letters to the police (FIR) and the insurer from a case, reward points paid out, weighbridge and
  operator report, e-mailed daily summary with the trips attached, and a full data download for the owner.
- Add-on hardware: body-up sensors, e-locks, on-board weighing, electronic seals, gate cameras and dashcams
  post events to `/api/ingest/event`; the rules turn them into flags.

## Added in version 3
- Loading: papers (challan, transit pass, e-way bill with validity), driver consent stored once, driver language,
  five named load photos plus marking, mounting, seal, slip and driver photos taken live in the app and stamped
  with time, place and name; optional hidden second tracker; risk level with reasons; overload warning;
  entries kept on the phone through a lost signal; the tracker must be beside the phone that presses Start.
- On the road: night limits, per-material limits, crawling without a jam, a jam the truck does not inch through,
  no-network stretches, silence inside a red zone treated as jamming, impossible jumps not believed, battery drain,
  repeated stops at the same spot across trips, two trackers drifting apart, surprise weighment, waiting too long at the gate.
- Calls and alerts: the driver's reason sorted (English, Hindi, Bengali words) and checked against the map,
  duress phrase, retries then the transporter then a person, three-step escalation ladder, SMS gateway, map links,
  morning summary.
- Unloading: stop sheet, driver match against the loading photo, then-and-now photos by slot, quality and moisture,
  second approver for critical flags and a random share, tracker check-in with battery and condition, proof of delivery.
- Office: approvals inbox, corrections by approval (both versions kept), recovery note, payment hold, transporter
  disputes with shared evidence, incident case files with a printable evidence pack, time-limited police link,
  anonymous tip form, shift handover, wallboard, checkpoint scans, patrol on-duty tracking and nearest patrol,
  scorecards (drivers, transporters, trucks, trackers) with reward points, shortage ledger, outliers, tare history,
  heat map, alert funnel, operator times, month by month against your old shortage, staff habits, staff-driver pairs,
  what to watch next, daily three-way match, plain-words question box, tracker custody log, place import from files.
- Security: two-step login, sign out everywhere, one login at a time for field staff, phone binding, selfies at
  start and completion, camera-only photos, photo retention.

## Not proven against the real thing
Real A50L trackers (its protocol is not published), a real MongoDB/Atlas database, real plate photos at the gate,
real weighbridge slips, NFC tags, push alerts on real phones, an SMTP server, add-on hardware,
and live accounts for Bolna, Maytapi, an SMS gateway, Google Routes and Plate Recognizer. Each is written to the
provider's documentation and tested with recorded or made-up data only.

## Honest limits
No software makes theft impossible. Vigilode makes theft hard to hide: every stop is judged, every step is
place-locked and logged, and nothing is closed or changed by one person alone.
