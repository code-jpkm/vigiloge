# Vigilode

Every tonne watched, from weighbridge to weighbridge.

Vigilode follows a loaded truck from the loading point to the unloading point with a magnetic GPS
tracker, decides whether each stop on the way is innocent or suspicious, and will not let a flagged
truck be closed at the destination until someone has inspected it and written what they found.

It is one program: the screens (Next.js, JavaScript and JSX only), the API, the tracker gateway and the
watch rules all run from `server.js`, on one MongoDB database.

## What is new in version 5.9.2

- **Delete a tracker, and add it back with one tap.** On the Trackers screen each tracker card has a bin button (in the List view, a **Delete** button), and the tracker's own page has **Delete** too. A tracker on a trip cannot be deleted until its trip ends or is cancelled. A deleted tracker goes off the list but keeps its trips and history; it waits under **Deleted trackers**, where **Add back** returns it with the same code and SIM number. If a deleted tracker reports again, it shows under "New trackers heard" as "deleted VG-…" with **Add back** beside it. Typing its IMEI under "+ Add tracker" also brings it back.
- **New trackers always get a free code.** After the data was cleared, numbering starts again from VG-0001 and skips codes already in use, so two trackers can never get the same code.

## What is new in version 5.9.1

- **The maps now look like Google Maps, with place names.** The control room, the tracker and trip pages, the loading map and the bird's-eye 3D view all draw Google's own pictures when `GOOGLE_MAPS_BROWSER_KEY` is set. The choices are **Map** (Google's road map), **Satellite** (the photo with road and place names) and **Terrain** (hills, with names). Every map starts on Map once after this update. The dark Google style is gone, so Dark glass shows Google's normal map, where names are easy to read.
- **Bird's-eye 3D uses Google too:** Satellite + names, Satellite (bare photo) and Map, with Google's credit beside the scale bar. Without the key, or if Google refuses it, every map stays on the free maps as before.

## What is new in version 5.9

- **Google Maps in every map.** Road, satellite and hybrid (satellite with road names) come from Google when the key `GOOGLE_MAPS_BROWSER_KEY` is set (a key locked to your website, with only the Map Tiles API). In Dark glass the road map is Google's in a dark style. Without the key, or if Google refuses it, the maps stay on OpenStreetMap.
- **Where a tracker is when its GPS cannot see the sky.** A hidden tracker, or a truck in a shed, still hears phone towers. With `GOOGLE_MAPS_API_KEY` (Geolocation API), Vigilode turns those towers into a rough position and shows it on the tracker's page as an orange circle ("About here · 2 min ago", usually within a few hundred metres to 2 km). It is shown, never judged: alerts still go by GPS. Each set of towers is looked up once and kept, so a parked truck costs one lookup; Rules → Tracker sets a daily limit.

## What is new in version 5.8.1

- **"Connected, but the position is old" now explains itself.** The tracker page says why: it cannot see the sky (positions without a satellite fix), it is on cell towers only, or it is standing still (this tracker sends GPS only while it moves). New one-tap text command **Report while parked** (`STATICREP,1#`).
- **A tracker whose clock runs behind no longer looks hours old.** A live point takes the time it arrived; points saved while it had no network keep their own time.

## What is new in version 5.8

- **Load anywhere, go anywhere, like a taxi app.** Step 3 of Loading now has a **From** card and a **To** card. Tap either one to type a place (results appear as you type: saved places first, then mines, yards, plants, towns and landmarks), use **Use where I am**, or tap the map to drop the pin. A dropped pin names itself from the map ("Near …"), and the name can be changed.
- A new loading place is saved with the trip, so it shows up next time. A pin within 250 m of a saved loading place counts as that place. The person loading is posted there, so they can start the truck. Saved destinations are one-tap chips under the cards, and a small map shows both ends with the distance by road.
- New rule under Rules → Place lock: **"Loading may start at any place"** (on by default). Switch it off to allow only the loading places on the Places screen. Place search uses free OpenStreetMap data (Photon, with OpenStreetMap's own search as a fallback). No key is needed.

## What is new in version 5.7

- **Each tracker has its own page.** On the Trackers screen, tap a tracker's code (or "Map & history"). It shows where the tracker is now and where it went over the last 2 hours to 30 days, with the places where it stood 10 minutes or more. It also lists the trips it rode on, every hand-over, and its last raw messages.
- **Edit and remove.** The SIM number, model and notes can be changed on that page. "Remove" takes a tracker off the list but keeps its trips and track. If it reports again it shows under "New trackers heard", and "Add it" brings it back with the same code and history.
- **Text commands from the page.** For 365GPS trackers (G50M-L and others) the page lists INFO#, RESET#, SENDS,0#, TIMER and SERVER. On a phone, "Text it" opens Messages with the tracker's number and the command filled in.
- **Photos are optional.** A new rule under Rules → Place lock, on by default: a missing photo never stops a trip. This covers the number plate, the load, the 360° walk-around, inspection photos and selfies. The photos the rules would have asked for are listed on the trip, and the switch can be turned off again.
- **Greyed-out buttons say why.** On the Loading screen, each step shows what is still needed above a greyed-out Next.

## What is new in version 5.6
**365GPS trackers connect directly** (the G50M-L magnetic tracker, the A50 and others from topin.hk). Their
Topin protocol has no checksum, so the gateway tells it apart from GT06 by the first packet, cuts its
frames by type, and answers each packet the way the tracker waits for (login, GPS, status, Wi-Fi and
cell-tower reports, time). The Trackers screen has the set-up SMS for these trackers with your address
filled in and a Copy button, and `npm run sim:topin` imitates one. "Reaching your server from the road"
below explains how a tracker on a mobile network reaches your server, including a free tunnel for a
first test. Cell-tower and Wi-Fi reports keep the tracker marked as alive but do not move it on the map:
only GPS points do.
After updating: `npm run build` (nothing new is needed in `.env`).

## What is new in version 5.5
**An Android app** (`mobile/`, React Native with Expo, JavaScript and JSX only). Each person gets their own tabs:
the office and control room get Home, a live map with truck icons, Alerts (take up, call, send a patrol, close)
and Trips with each trip's trace, weights, papers and history; the gates, patrol and transporters get their web
screens inside the app, already signed in. New alerts ring the phone. `cd mobile && npm install && npm run apk`
builds an APK in Expo's free cloud, to send on WhatsApp and install; `mobile/README.md` explains each step,
installing, and the optional Firebase step that makes alerts ring also when the app is closed. The server keeps
each phone's push address (`/api/push/app`) and sends alerts to the app through Expo's free push service, next to
the web push it already sent. Inside the app the web pages hide their own menu.
After updating: `npm install` and `npm run build` (nothing new in `.env`).

## What is new in version 5.4
**Sample data that looks like a real operation.** `npm run seed` now builds a made-up coal company (Rarh Fuels &
Minerals) that moves coal from a depot at Raniganj and a yard at Asansol to its works at Durgapur on the real
NH-14 and NH-19, with zones along the road, four transporters, sixteen trucks, seventeen drivers and the people
on every shift, and three months of trips with challans, e-way bills, seals and weighbridge slips in sequence,
tracker traces, alerts with what the control room found, debit notes, cases and stock. Nothing in the sample ever
rings or messages a phone, even with the keys in `.env`. Running `npm run seed` again replaces an older sample.
**WhatsApp through Meta's own Cloud API** (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE`),
**SMS through Fast2SMS** (`FAST2SMS_API_KEY`), and a **Send test** button under Rules → Outside connections.
`.env.example` now says where to get every key, with links. Hidden patterns no longer counts waits at no-entry
hold points as suspicious, and asks for stronger proof before naming a truck, a driver or a pair of people.
After updating: `npm install`, `npm run build`, then `npm run seed` to replace the old sample.

## What is new in version 5.3
A blacklist the loading gate obeys, a People screen to add, edit and remove logins, one-tap red areas and driver
stops, "allow a stop" from the control room, truck icons that turn with the truck, full reports with an Excel
workbook, Hidden patterns told in plain words with one-tap actions (for example "trucks that stand at this
unmarked spot come in short: mark it as a red area?"), a driving score from the tracker, engine cut-off for wired
trackers (two people must agree; sent only when the truck has stopped) and dashcam clips on alerts.
After updating: `npm install` (for the Excel workbook), then `npm run build`. Running `npm run seed` again
replaces the old sample trips with the new sample.

## What is new in version 5.2
`npm run seed` now fills the database for showing the app: a login for every kind of user (`admin@example.com`
and the rest, password `admin@123`), three months of sample trips, stock, spare trackers, the AI's inspections and
four trucks that keep moving on the map. `npm run seed -- --remove` takes it away again. See "Sample data" below.

## What is new in version 5.1
A new **dark glass** design: frosted panels over a blurred control room at dusk, Poppins type, one orange accent,
a floating sidebar in four groups with a sliding orange pill, an "on the road now" card, a wide search and a
**New trip** button in the top bar, and cards that land in reading order on every screen. The **Dark glass** switch
goes back to the light look; printing always uses the light look. Details in `docs/STATUS.md`.

## What is new in version 5
An **AI brain** that scores every truck's risk live and calls, messages, e-mails and wakes people by itself as
the risk climbs, watches the whole system, and inspects every finished trip for the owner. **Arrival time** for
every truck. **Detailed reports** (vehicle, transporter, driver, route, site) and a **trip proof report** to print
or download. **Inventory** of material received, on the way and left. Photos stamped with time and GPS and a
**360° walk-around** at both ends. Reaching the driver on **any phone** with nothing installed, a **keypad
automatic call**, masked calls and an **SOS number**. Face check, AI photo comparison, recorded briefing,
**Hindi and Bengali** screens, an **offline outbox**, and a professional look. Details in `docs/STATUS.md`.

## What is new in version 4
A **Bird's-eye 3D** view with live trucks and day replay; **drag and drop** on the control-room alert board, the
trackers board, your own home screen and the map shapes; phone and computer **alerts that arrive with the browser
closed**; an installable app; a random **load mark**, a driver **trip code** and **NFC seals** checked at unloading;
weights read off the **weighbridge slip** photo; **Hidden patterns** with a network of who turns up together, a
**risk model trained on your own trips** and learnt no-network places; a proof-of-delivery **link for customers**;
**Tally** export; **police and insurance letters**; e-mailed summaries; and a full data download. Details in
`docs/STATUS.md`.

## What is new in version 3
Version 3 adds about 80 features from the blueprint. The full list, feature by feature, is in
`docs/BLUEPRINT-STATUS.md`; a short summary is in `docs/STATUS.md`. New screens: **Approvals**, **Cases**,
**Checkpoint scan**, **Scorecards**, more **Reports** tabs, the **wallboard** (`/wall`), the public **tip form**
(`/tip`), the **police live link** (`/watch/...`), and printable **trip pass**, **proof of delivery** and
**debit note** on every trip.

## Try it in two minutes (no database needed)

```
npm install
npm run demo
```

Open http://localhost:3000 and sign in with the password printed in the terminal. There is one sample
login for every panel: `owner`, `manager1`, `supervisor1`, `control1`, `loader1`, `receiver1`, `patrol1`,
`transporter1`, `auditor1`. The demo comes with three weeks of made-up past trips (so the charts and
reports have something to show) and four trucks that really move on the map; one of them has been
standing on the open road, so an alert comes up within about two minutes. **Practice** plays other
events on demand. Demo data lives in memory and is erased when you stop it.

## Run it for real

1. Copy `.env.example` to `.env` and fill in `MONGODB_URI` (the only line that is needed; the file explains the rest).
2. `npm install`, then `npm run build`, then `npm start`.
3. The first start prints the owner's password once in the server log (or uses `OWNER_PASSWORD`).
4. Optional, to show the app: `npm run seed` puts sample data in your database (see below).
5. Then, in this order: **Places** (your loading and unloading sites, then zones and routes), **Lists**
   (materials, transporters, people), **Trackers** (add each unit, print its QR label).

### Sample data for showing the app (`npm run seed`)

`npm run seed` puts into the database in `MONGODB_URI` a made-up company, Rarh Fuels & Minerals Pvt Ltd, that
moves coal by road from **Raniganj Coal Depot** and **Asansol Coal Yard** to **Durgapur Works** on the real NH-14
and NH-19 (the road shapes come from OpenStreetMap). Along the road: a company check-post, an approved line-hotel
halt, a check weighbridge, an unlit stretch marked red, a weak-network patch and the city's no-entry hold point.
Four transporters (Bhowmick Roadlines, Maa Tara Carriers, Purbanchal Transport Co., Shivam Bulk Movers), sixteen
trucks with their papers, seventeen drivers, and the loaders, receivers, weighbridge operators and control-room
staff of every shift. Three months of trips, written the way the app writes them: trip numbers, challans, e-way
bills, seals and weighbridge slips in sequence, the tracker's trace of every trip, stops and alerts with what the
control room found, debit notes, two cases, a dispute, a correction, a blacklisted driver, a handover note, a tip,
stock at all three places and the AI brain's inspection of every trip. Planted in it are the things Hidden
patterns should find by itself: an unmarked lay-by where trucks halt and come in short, a truck that is always
short by about the same weight, a driver who comes in short whenever one receiver is on duty, a transporter that
is getting worse, and a weighbridge operator whose readings come out light. Four trucks keep moving on the map
while the server runs (switch them off under **Rules → General**); one of them stands at the lay-by, so an alert
comes up within a couple of minutes.

The company, people, phone numbers and trucks are made up. Nothing in the sample ever rings or messages a phone,
even with the WhatsApp, SMS and calling keys in `.env`. Put your own company name under **Rules → General**.
Running it twice adds nothing; a sample from an older version is replaced. It also makes a login for every kind
of user, all with the password `admin@123` (set `SEED_PASSWORD` for another one):

| Username | Who |
|---|---|
| `admin@example.com` | Owner: everything |
| `office.admin@example.com` | Admin (Sanjay Chatterjee): places, trackers, people, rules |
| `manager@example.com` | Manager (Arindam Ghosh): reports, approvals, recoveries, blacklists |
| `control@example.com` | Control room (Subhankar Pal): live map, alerts, calls |
| `auditor@example.com` | Auditor (Neha Saraf): sees everything, changes nothing |
| `loading.supervisor@example.com` | Supervisor at the Raniganj depot and the Asansol yard (Debasish Banerjee) |
| `unloading.supervisor@example.com` | Supervisor at Durgapur Works (Amitava Sen) |
| `loader@example.com` | Loading gate at Raniganj (Sukumar Hansda) |
| `receiver@example.com` | Unloading gate at Durgapur Works (Bikash Karmakar) |
| `patrol@example.com` | Patrol |
| `transporter@example.com` | Transporter: Bhowmick Roadlines' own trucks only (Prasanta Bhowmick) |

`admin@123` is shorter than the app's own password rule, so change the passwords before real use.
`npm run seed -- --remove` takes the sample data away again (anything a real trip has used stays);
add `--remove-logins` to take the sample logins away too (the only owner login is always kept).
`npm run seed -- --reset-passwords` gives the sample logins `admin@123` again.

### Where to host it

- GPS trackers speak raw TCP, not web requests. The server therefore needs a **public address with an
  open TCP port** (5023 by default). An ordinary VPS does this. Hosts that only pass web traffic (Render
  web services are one) cannot receive trackers directly; there, keep Vigilode on the web host and run
  the tracker side on a small VPS that forwards positions to `/api/ingest/traccar` (see below).
- Phones only allow the camera and location on **https** pages. Put the site behind HTTPS (Caddy or
  nginx with a free certificate) before giving it to loading and unloading staff.

## Connecting a tracker

### 365GPS trackers (the G50M-L magnetic tracker, the A50, and others from topin.hk)

These speak the Topin protocol, which Vigilode reads by itself. It answers each packet the way these
trackers expect (without those answers they hang up and dial again).

1. Use a **nano SIM with data and SMS**. Airtel or Vi work best (they still have 2G where 4G is weak);
   Jio works on 4G only. Try the SIM in a phone first and switch its SIM PIN off.
2. With the tracker off, put the SIM in, then plug in the magnetic charging cable: it switches on.
   Charge it fully the first time.
3. Outdoors, send these SMS from your phone to the tracker's SIM number, one at a time (it answers
   each one by SMS). The Trackers screen shows them with your server's address filled in, with a Copy
   button:

   | SMS | What it does |
   | --- | --- |
   | `SERVER,your-public-address,5023#` | sends its data to your Vigilode (domain or IP, then the port) |
   | `TIMER,30,300#` | a position every 30 seconds while moving |
   | `HBT,5#` | a sign of life every 5 minutes while parked |
   | `INFO#` | it answers with its state: network, GPS, and the server it now uses |
   | `IMEI#` | it answers with its IMEI |

4. Within a few minutes it shows on the Trackers screen under "New trackers heard": press **Add it**,
   then print its QR label.
5. Nothing after 5 minutes? Give it the SIM's APN and restart it: `APN,airtelgprs.com#` (Airtel),
   `APN,jionet#` (Jio) or `APN,www#` (Vi), then `RESET#`. **Check** on the Trackers screen lists every
   packet a tracker sent and every answer it got.
6. Mount it magnet side on steel, with only plastic, glass or open air above it (behind a plastic
   bumper, or under the dashboard). GPS cannot see through steel, so not under the load body.

`npm run sim:topin -- --imei 861245678945618 --from 23.6236,87.1146 --to 23.535,87.292` imitates one.

### Reaching your server from the road

A tracker on a mobile network can only reach an address on the internet, never `localhost` or an office
computer's own address. Port 5023 (`TRACKER_PORT`) has to be open to it.

- **For real use**: Vigilode on a server with a public address and port 5023 open in its firewall.
  Set `PUBLIC_HOST` in `.env` to that address; the Trackers screen then shows the exact SMS.
- **For a first test from your own computer**, a free tunnel gives a public address with no account:
  1. Start Vigilode (`npm run dev`), and keep the computer awake.
  2. Install bore once: `brew install bore-cli`.
  3. Run `bore local 5023 --to bore.pub`. It prints something like `listening at bore.pub:41873`.
  4. Send the tracker `SERVER,bore.pub,41873#` (your number, not this one).
  5. Optional: put `PUBLIC_HOST=bore.pub` and `PUBLIC_TRACKER_PORT=41873` in `.env`, so the Trackers
     screen shows that address.

  The number changes each time bore starts (then send the SERVER SMS again), and bore.pub is a free
  public service with no promise of staying up. It is for testing, not for trucks on real trips.

### Other trackers (GT06, JT/T 808, H02)

- The gateway also reads **GT06 (Concox family), JT/T 808 and H02**, and works out from the first
  bytes which language a tracker speaks.
- Ask the vendor for the SMS that sets the **server address and port**, and the one that sets the
  **APN**. Point the tracker at your server, port 5023. Within a minute or two it appears on the
  Trackers screen under "New trackers heard": press **Add it**, then print its QR label.
- If it connects but shows no position, open **Check** on the Trackers screen. Every raw packet is
  listed there. A tracker in another language shows under "unreadable data": send that list to your
  developer and a decoder for it goes in `server/gateway/`.
- Fallback that works for almost any model: run a [Traccar](https://www.traccar.org) server, and set its
  position forwarding to `https://your-host/api/ingest/traccar?key=YOUR_INGEST_KEY` (JSON).
- To test before trackers arrive: the free **Traccar Client** phone app, server address
  `https://your-host/api/ingest/osmand?key=YOUR_INGEST_KEY`; add the phone's device ID as a tracker.
- `npm run sim:gt06 -- --imei <imei> --from <lat,lon> --to <lat,lon> --stop 15` imitates a GT06 tracker
  over TCP against your own server.

Ask the vendor to set reporting to every 10 to 30 seconds while moving, and to switch on the
removal or tamper alarm if the model has one.

## Panels by role

| Role | Their screens |
| --- | --- |
| Owner, Admin | Everything: home dashboard, control room, trips, reports, trackers, places, lists and people, rules, activity log, practice |
| Manager | Home dashboard, control room (can act on alerts, send patrol, cancel trips), reports and Excel export, can blacklist trucks and drivers. Cannot change rules, places or people |
| Site supervisor | Home dashboard for their own sites only, loading, unloading, gate board, trips of their sites |
| Control room | Home dashboard, live map and alert inbox, calls, patrol |
| Loading staff | Loading wizard only. Never see flags or the live track |
| Unloading staff | Unloading flow and the gate board for their site. See why a truck is flagged, not the live track, and not the seal number they must read off the truck |
| Patrol | Their tasks on the phone: where to go, who to call, report with photos |
| Transporter | Their own trucks, shortage and what will be recovered. No map, no zones, no alert reasons |
| Auditor | Sees everything, changes nothing |

Also in every wide role: search (Ctrl K) for any truck, trip or driver, and a bell with alerts waiting for a decision.

## One trip

1. **Loading** (phone): scan the number plate, scan the tracker QR (this links tracker and truck), fix
   the tracker, choose the destination (a saved site, or a pin on the map), enter material, tare, gross,
   driver. Press **Start journey** when the truck drives out. Start only works inside the loading
   boundary, with the tracker reporting from there. After Start, loading staff can change nothing.
2. **On the road**: each stop is judged in this order: red zone (critical at once) → loading or unloading
   site (nothing) → authorised rest place (nothing until its limit) → under 10 minutes (counted as a short
   halt; many short halts raise an alert) → no-entry point during its hours (watched) → check-post
   (normal up to its limit) → traffic jam evidence (watched: "jam for about X km") → otherwise an
   **unexplained stop**: alert, flag, and a call to the driver. Also watched: leaving the approved route,
   a silent tracker, tracker removal or tamper alarms, position jumps, overdue arrival, and a truck that
   reaches the destination and drives off.
3. **Control room**: live map and alert inbox. Accept, call, write what the driver said, close with an
   outcome. Closing an alert never removes the flag.
4. **Unloading** (phone): scan the plate and the tracker QR (both must match the trip, inside the
   destination boundary). A flagged truck shows its reasons and needs inspection remarks, a finding and a
   photo. Enter the weights: a shortage beyond the material's tolerance flags the trip as well.
   **Complete** stays locked until all of that is in. If a numbered seal was fitted at loading, the
   unloading side must read the seal on the truck and type it (they are not shown the expected number);
   a different or broken seal is a critical flag. The loading photos are shown beside the truck for comparison.

Every rule and limit is on the **Rules** screen in plain words.

## Optional connections (all set in `.env`)

| What | Keys | State |
| --- | --- | --- |
| Automatic voice call to the driver | `BOLNA_API_KEY`, `BOLNA_AGENT_ID`, `HOOK_KEY`; choose "bolna" on Rules | Written to Bolna's published API. Not tested with a live account. |
| Your own dialler | `CALL_WEBHOOK_URL`, `HOOK_KEY`; choose "webhook" | Not tested with a live dialler. |
| WhatsApp alerts | Meta Cloud API: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE` (or Maytapi: `MAYTAPI_*`); switch on in Rules, then **Send test** | Written to Meta's published API. Not tested with a live account. |
| SMS | `FAST2SMS_API_KEY` (route `q` needs no DLT registration) or your own `SMS_WEBHOOK_URL` | Written to Fast2SMS's published API. Not tested with a live account. |
| Live traffic for jam checks | `GOOGLE_MAPS_API_KEY` (Routes API) | Reading of Google's answer is unit-tested; no live call was made. |
| Better plate reading | `PLATE_RECOGNIZER_TOKEN` | Not tested with a live account. |
| Any automation tool | `NOTIFY_WEBHOOK_URL` | Plain JSON post per alert. |
| E-mailed daily summary | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`; addresses under Rules → Alerts | Not tested with a live mail server. |
| Phone and computer alerts | `PUSH_CONTACT` (optional); each person taps *Alerts on this device* in their menu | Needs HTTPS (or localhost). Not tested on real phones here. |
| Satellite and 3D hills | `SATELLITE_TILE_URL`, `TERRAIN_TILE_URL` (write `off` to switch hills off) | Free Esri and AWS pictures by default. |
| Add-on hardware | `INGEST_KEY`; devices post `{ imei or plate, type, value, lat, lon }` to `/api/ingest/event?key=...` | Types: BODY_UP, LOCK_OPEN, SEAL_OPEN, WEIGHT, GATE, CAMERA. Tested with made-up events only. |

Without any of these the system is complete: the control room gets a "call the driver" task on every
flagged stop, jams are recognised when other tracked trucks are stuck in the same queue, and plates are
read on the phone.

For Bolna: create an agent that greets the driver by `{driver_name}`, says the control room has seen
vehicle `{vehicle_number}` standing (`{reason}`), asks why and where he is, and ends politely. Set the
agent's webhook to `https://your-host/api/hooks/voice/bolna?key=YOUR_HOOK_KEY` so the recording and
transcript come back onto the alert. Calls to drivers must follow the telecom rules for automated calls.

## What has been tested, and what has not

Tested here (`npm test`, 70 checks, plus the screens driven in Chrome):

- GT06, JT/T 808 and H02 decoding against real packet samples from the Traccar project's test suite.
- Topin (365GPS) decoding against every example in the vendor's protocol sheet, frames cut at every
  possible byte, and an imitated G50M-L over TCP (login, time, GPS, status, cell towers, answers).
- The whole trip over a real TCP connection with an imitated GT06 tracker: unexplained stop flagged,
  rest-place stop not flagged, red-zone stop and removal alarm critical, place locks, wrong-tracker
  refusal, Complete locked until inspection and weights, shortage maths, activity-log tamper check.
- Loading and unloading on a phone-sized screen, including reading generated plate photos.
- The Android app: it bundles for Android without errors, and every screen was driven in its web preview at
  phone size against the sample data (signing in, home, live map, alerts, a trip, More, the gate page inside it).
  It has not been run on a real phone here: build the APK and try it on one before handing it out.

Not tested, because it needs things that were not available:

- **A real A50L.** See "Connecting the A50L".
- **Real MongoDB.** The tests ran against a small in-memory stand-in that speaks MongoDB's protocol
  (`scripts/memdb.mjs`). The app uses only simple operations, but run
  `TEST_MONGODB_URI=mongodb://.../vigilode_test npm test` once against your own MongoDB to confirm.
  That database is emptied by the test: never point it at the live one.
- **Plate reading on real trucks.** It read generated photos; mud, glare, hand-painted and bent plates
  will fail more often. Staff then scan again, or type the number (the photo is kept and the trip is
  marked "typed"). Try your own photos on Rules → "Try the number-plate reader". For dependable reading
  use the Plate Recognizer key.
- The outside services in the table above.

## Project map

```
server.js            starts everything
server/api/          the API (auth, admin, trips, alerts, photos, ingest)
server/gateway/      tracker TCP gateway and the three protocol decoders
server/engine/       ingest, rules (stop judging, alerts), watchdog, practice simulator
server/*.js          models, auth, captcha, audit chain, settings, QR, notify, voice, traffic
app/                 screens (JSX)
components/ lib/     shared screen parts and plain helpers (plates, geo, formatting)
mobile/              the Android app (React Native with Expo, JSX); see mobile/README.md
scripts/             demo, seed, in-memory test database, tracker imitator (GT06, Topin), checks
tests/               automated tests
```

House rule: JavaScript and JSX only. `npm run build` fails if a `.ts` or `.tsx` file appears.

## Security notes

- Passwords are stored hashed (scrypt). Sessions are signed cookies; five wrong passwords lock an
  account for 15 minutes; sign-in has a picture check.
- Six roles. Loading staff never see flags or the live track. Unloading staff see the flags for trucks
  coming to their own site, not the live track.
- Tracker QR labels are signed, so a photocopied label for a made-up code is refused.
- Server time is used everywhere. Every action lands in a hash-chained activity log; the Activity log
  screen can verify that no record was edited or removed.
- Keys for outside services live only in `.env`. They are never shown on a screen.
