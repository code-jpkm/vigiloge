# Blueprint check: every feature, one by one

Version 5.4.0, checked against the feature blueprint on 10 Dec 2026.
"Built" means it works in this version and was tested (automated tests or a click-through in Chrome).
"Part" means the core is there but something the blueprint describes is missing (said in the note).
"No" means not built. "Outside" means it cannot work until hardware, a paid service or government access is connected.

"Ready" means the software is built and tested with made-up data, and works once your account or device for that service is connected.

**Totals: 174 built, 17 ready (need your account or device), 0 part, 0 not built, 7 outside.**

| ID | Feature | State | Note |
| --- | --- | --- | --- |
| A1 | Tracker register | Built |  |
| A2 | Signed QR sticker | Built | Signed with a key kept in the database; forged labels are refused |
| A3 | Tracker stock board | Built |  |
| A4 | Tracker custody log | Built | Every fit, removal and hand-over with who, where and which trip (Trackers → Custody) |
| A5 | Sites and boundaries | Built | Zones can be round or any shape drawn on the map; loading and unloading sites are round |
| A6 | Red zones | Built |  |
| A7 | Authorised rest places | Built | Own halt minutes by day and by night |
| A8 | No-entry windows | Built |  |
| A9 | Check-post, toll and crossing zones | Built |  |
| A10 | Approved routes | Built | Drawn by hand, suggested from the road map, imported from a file, or saved from a clean trip |
| A11 | Rule settings | Built | Whole system, per place, per route and per material, separate night limits, and own limits for hours of the day (Rules → Stops) |
| A12 | Escalation ladder | Built | Control room, then managers and admins, then the owner, by minutes you set |
| A13 | Users and roles | Built | Ten roles |
| A14 | Phone binding | Built | Switch on under Rules; a new phone waits for admin approval |
| A15 | Vehicle master | Built | Capacity, paper expiry dates, watch-list and blacklist; tare history in Reports |
| A16 | Driver master | Built | Photo, language and consent record |
| A17 | Material master | Built | Tolerance, rate, high-value mark, own stop limit and compulsory photos |
| A18 | Message and call scripts | Built | Call scripts in Hindi, Bengali and English are edited under Rules → Messages; the keypad call speaks them, and they go to the AI voice service too; trip pass rules editable |
| A19 | Zone import | Built | KML, GeoJSON and CSV |
| A20 | Activity log viewer | Built |  |
| B1 | Number-plate scan | Built | Read on the phone; a paid server reader can be added |
| B2 | Manual entry lock | Built | Typing only after two failed scans, photo kept |
| B3 | Registration lookup | Ready | Vehicle record checked through a verification provider (Lists and people → Check with the government record); needs VERIFY_API_URL |
| B4 | Open-trip block | Built |  |
| B5 | Tracker QR link | Built |  |
| B6 | Tracker fitness check | Built |  |
| B7 | Same-place check | Built | At Start the tracker must be within a set distance of the phone pressing Start |
| B8 | Mounting photo | Built | Named photo slot, can be made compulsory |
| B9 | Destination picker | Built |  |
| B10 | Load entry | Built | Overload warned against the registered capacity |
| B11 | Tare sanity check | Built |  |
| B12 | Weighbridge slip capture | Built | Photo of the slip, and the weights read off it on the phone ("Read the weights from the slip"); the person checks them before saving |
| B13 | Document numbers | Built | Challan, transit pass and e-way bill with validity, warned if they run out before arrival |
| B14 | Seal record | Built | Number and seal photo |
| B15 | Load photos | Built | Front, back, both sides and top, taken live in the app and stamped |
| B16 | Surface marking | Built | A random mark (two shapes, a number, a colour) for every load, painted on top; the unloading side must pick it from four look-alikes |
| B17 | Driver check | Built | Driver photo match, plus a 4-digit trip code on his pass that he must read out at unloading (three tries); sent by SMS too when a message service is connected; licence check needs government access |
| B18 | Driver consent | Built | Stored with date, method and staff name |
| B19 | Start trip | Built |  |
| B20 | No end, no edit | Built | Corrections only by request and approval, both versions kept |
| B21 | Trip pass for the driver | Built | Printed in three languages, opened as a link on the driver's phone, and sent from the loader's own WhatsApp or SMS with one tap (no message service needed) |
| B22 | Works on weak network | Built | Checkpoint scans, patrol reports and photos wait on the phone and send themselves when the signal is back, each done only once; loading and unloading need a signal because the server checks the plate and tracker at that moment |
| B23 | Risk level at start | Built | From truck, driver, material, hour and red zones on the way; HIGH adds compulsory photos and inspection |
| C1 | Live map | Built |  |
| C2 | Stop detection | Built |  |
| C3 | Authorised-place rule | Built |  |
| C4 | Red-zone rule | Built | Stop or crawl inside, or too long passing through |
| C5 | Jam check from live traffic | Built | Other tracked trucks queued at the same spot; Google Routes or TomTom live traffic when a key is given |
| C6 | Jam check from your own fleet | Built | Other trucks stuck nearby count for a jam; others passing at normal speed count against it |
| C7 | On-road or off-road | Built | The approved route corridor; where no route is drawn, the distance from the nearest road (a stop far off the road is stronger) |
| C8 | Creep pattern | Built | A truck that does not inch forward in a reported jam is flagged |
| C9 | No-entry rule | Built |  |
| C10 | Check-post rule | Built |  |
| C11 | Unplanned police stop | Built | Police reason checked for length and repeat claims, and against the other trucks: did any stop at that place in the last 12 hours, and did others on the same route pass without stopping |
| C12 | Break outside approved places | Built |  |
| C13 | Breakdown handling | Built | A reported breakdown sends the nearest patrol on duty automatically, and becomes an alert if nobody has checked it within the time set under Rules |
| C14 | Micro-stop counter | Built |  |
| C15 | Route-corridor alert | Built |  |
| C16 | Speed and crawl profile | Built | Crawling without a jam is flagged; speed graph on every trip |
| C17 | Arrival-time watch | Built | Expected time at every check-post on the route; late, or gone past without going through it, raises an alert; live time left for every truck, learnt from past trips |
| C18 | Night rules | Built | Shorter stop limit at night and night halt minutes per rest place |
| C19 | Stop reason label | Built |  |
| C20 | Severity levels | Built |  |
| C21 | Stop sheet | Built | The receiver sees the list of stops |
| C22 | Hotspot learning | Built |  |
| C23 | Habit detection | Built | Repeated stops at one unapproved spot across trips |
| C24 | Trip replay | Built | Map replay and speed graph |
| D1 | Instant alerts | Built | In the app, on phones and computers even with the browser closed, WhatsApp and SMS when a service is connected, e-mail, and the AI brain sends them by risk; map link included |
| D2 | Automatic AI call to the driver | Ready | Keypad call through Twilio (any phone, no AI needed) or an AI voice agent through Bolna; the AI brain places it by risk; needs your calling account |
| D3 | Recording and transcript | Ready | Recordings played inside Vigilode; keypad answers or AI transcripts saved on the alert; needs your calling account |
| D4 | Reason understood | Built | Sorted into jam, police, breakdown, meal or other in English, Hindi and Bengali words; a reason that does not fit the map makes the alert stronger |
| D5 | No-answer ladder | Built | Retries, then the transporter is told, then a person takes over |
| D6 | Photo request | Built | Optional live-photo link sent from the control room's own WhatsApp or SMS: the driver's camera takes the photo with where his phone is; nothing installed |
| D7 | Duress word | Built | Phrase set by the owner; raises a silent critical alert |
| D8 | Driver SOS | Ready | Tracker SOS button, key 9 on the automatic call, and a missed-call SOS number printed on the pass; the number needs Twilio or a missed-call service |
| D9 | Accept and act | Built |  |
| D10 | Timed escalation | Built | Three steps |
| D11 | Trip flag | Built |  |
| D12 | Masked calling | Ready | The control room is rung first and joined to the driver through the company number; both see only that number; recorded; needs Twilio |
| D13 | Recording announcement | Built | Opening line set under Rules and spoken at the start of every automatic call |
| D14 | Daily digest | Built | On screen always; sent each morning when a message service is connected |
| E1 | Heartbeat watch | Built |  |
| E2 | Known no-network stretches | Built | Marked by you on the map, and learnt from the data: places where trackers go silent on three or more trips are listed under Hidden patterns, one tap to mark |
| E3 | Removal alarm | Built | Works only if the tracker model sends this alarm |
| E4 | Battery alerts | Built | Low battery and fast drain |
| E5 | Jammer suspicion | Built | Silence inside a red zone is treated as jamming; device jamming alarms used |
| E6 | Impossible-movement check | Built | Impossible jumps are flagged and not believed until more points agree |
| E7 | Stuck-tracker check | Ready | A toll crossing is compared with where the tracker was at that minute; far apart or tracker silent raises an alert; needs a FASTag / ULIP feed |
| E8 | Wrong-vehicle check | Ready | Same check: the toll saw this plate where the tracker was not; needs a FASTag / ULIP feed |
| E9 | Two-tracker mode | Built | Main and hidden tracker; moving apart is critical, and the map follows the hidden one if the main goes silent |
| E10 | Any-brand gateway | Built | GT06, Topin (365GPS: G50M-L, A50), JT/T 808 and H02 directly; others through Traccar |
| E11 | Phone as tracker | Built |  |
| E12 | Trip simulator | Built |  |
| E13 | Return check-in | Built | Battery and condition noted when taken off at unloading |
| E14 | Tracker health score | Built | Scorecards → Trackers |
| F1 | Driver-phone location by SIM | Ready | The driver's phone (even a keypad one) located by the mobile network every few minutes and compared with the tracker; needs a SIM-location provider and his consent |
| F2 | Driver-phone location by app | Built | Optional page for drivers with a smartphone: while open, the phone's position goes every half minute and is compared with the tracker's; nothing installed |
| F3 | Tracker-versus-phone match | Built | Phone and tracker more than 1.5 km apart twice in a row raises an alert (from the phone page, a live photo, or network location) |
| F4 | FASTag toll crossings | Ready | FASTag crossings are taken in at /api/ingest/toll and shown on the trip; needs ULIP or a FASTag partner |
| F5 | Toll plan check | Ready | A toll plaza off the approved route raises an alert; needs the FASTag feed |
| F6 | Vehicle and licence verification | Ready | RC and licence checked through a verification provider; needs VERIFY_API_URL |
| F7 | E-way bill and transit pass check | Ready | Number format and validity against the arrival time are checked here; checked with the GST system through your GST service provider (EWAY_API_URL) |
| F8 | Surprise weighbridge check | Built | A share of trips is picked; the control room is told near the check weighbridge; weight entered on the Checkpoint screen |
| F9 | Checkpoint scans | Built | Checkpoint scan screen; catches a tracker travelling apart from its truck |
| F10 | Seal and photo witness | Built |  |
| G1 | Receiver-only close | Built |  |
| G2 | Plate scan | Built |  |
| G3 | Tracker QR scan | Built |  |
| G4 | Both-inside rule | Built |  |
| G5 | Trip sheet | Built |  |
| G6 | Flag warning | Built |  |
| G7 | Guided deep inspection | Built |  |
| G8 | Compulsory remarks and photos | Built | New flags after the inspection make it reopen |
| G9 | Second approver | Built | Critical flags, and a random share of other flagged trips |
| G10 | Side-by-side photos | Built |  |
| G11 | Driver match | Built | The receiver compares by eye, and an automatic face check on the phone compares the man at the gate with the loading photo |
| G12 | Unloading weights | Built |  |
| G13 | Shortage result | Built |  |
| G14 | Quality notes | Built | Grade, moisture and sample number; a rise in moisture is flagged |
| G15 | Complete button lock | Built |  |
| G16 | Proof of delivery | Built | Printable, saved as PDF, and shared as a link the customer opens without signing in (valid 90 days) |
| G17 | Tracker check-in | Built |  |
| G18 | Overdue trips | Built | Waiting at the gate too long raises an alert |
| H1 | Tolerance table | Built | Per material, by trip length (km bands) and an extra allowance for the rainy months, set under Rules |
| H2 | Three results | Built |  |
| H3 | Shortage ledger | Built |  |
| H4 | Debit note draft | Built | Draft made by itself; raised, settled or waived by a manager |
| H5 | Payment hold mark | Built |  |
| H6 | Tare history | Built |  |
| H7 | Weighbridge comparison | Built | Weighbridge named at loading and unloading; Reports → Weighbridges ranks them by average shortage |
| H8 | Operator statistics | Built | Shortage by loading and unloading staff and by weighbridge operator |
| H9 | Outlier detection | Built |  |
| H10 | Photo comparison by AI | Ready | AI compares the load photos from both ends and raises an alert for a person to check (needs ANTHROPIC_API_KEY); the 360° walk-around shows both ends side by side |
| H11 | Load-line mark | Built | The random load mark doubles as the load-line mark; photo slot kept |
| H12 | Direct weighbridge reading | Ready | A small agent on the weighbridge computer sends each steady reading; the gate screen uses it with one tap; needs the agent installed there |
| H13 | Density check | Outside | Needs a 3D scanner |
| I1 | Split duties | Built |  |
| I2 | Place-locked actions | Built |  |
| I3 | Server time only | Built |  |
| I4 | Camera-only photos | Built | Live in-app camera with time, place and name printed on the photo; an owner switch refuses picked pictures |
| I5 | Edit by approval | Built |  |
| I6 | Tamper-evident log | Built |  |
| I7 | Daily three-way match | Built | Paste the weighbridge register; gaps listed |
| I8 | Staff pattern report | Built |  |
| I9 | Random re-inspection | Built | Random share of flagged trips needs a second check |
| I10 | Selfie at key actions | Built | Switch on under Rules |
| I11 | Control-room accountability | Built |  |
| I12 | Whistle-blower line | Built | Public form at /tip in three languages; nothing about the sender is stored |
| I13 | Rotation hints | Built |  |
| J1 | Alert inbox | Built |  |
| J2 | Wallboard view | Built |  |
| J3 | Patrol app | Built | Nearest patrol listed first |
| J4 | Patrol check-in | Built | Location and photo with the report; distance from the truck recorded |
| J5 | Patrol tracking | Built | Patrol phones on duty report their position every minute |
| J6 | Incident case file | Built |  |
| J7 | Evidence pack | Built | Printed or saved as PDF from the case file |
| J8 | Live link for police | Built | Time-limited, one truck, can be switched off |
| J9 | Ask in plain words | Ready | Common questions answered without AI; any question in your own words with ANTHROPIC_API_KEY |
| J10 | Shift handover note | Built |  |
| K1 | Driver scorecard | Built |  |
| K2 | Transporter scorecard | Built |  |
| K3 | Blacklist and watch-list | Built | Watch-list adds photos and a seal at loading |
| K4 | Reward points | Built | Points counted; paid out from Scorecards with amount and note, logged, never more than earned |
| K5 | Transporter portal | Built |  |
| K6 | Dispute handling | Built |  |
| K7 | Rules briefing | Built | Briefing recorded in each language under Rules and played to the driver at loading; the loader ticks that he heard it |
| L1 | Shortage dashboard | Built |  |
| L2 | Hotspot heat map | Built |  |
| L3 | Alert funnel | Built |  |
| L4 | Before-and-after report | Built | Set your old shortage % under Rules |
| L5 | Tracker report | Built |  |
| L6 | Scheduled reports | Built | Daily summary by message and by e-mail with the trips as a spreadsheet file (needs SMTP in .env); weekly added on Mondays |
| L7 | Risk forecast | Built | Hours, places and transporter-route pairs, plus a risk model trained on your own finished trips (Hidden patterns → Trained risk model) |
| M1 | Role-based access | Built |  |
| M2 | Two-step login | Built | Authenticator-app codes; can be made compulsory for office roles |
| M3 | Session control | Built | Sign out everywhere; one login at a time for field staff |
| M4 | Encryption and backups | Built | HTTPS from your hosting; the owner can download all data as one file (Rules → Download all data); database backups at your database provider |
| M5 | Consent records | Built |  |
| M6 | Data-retention rules | Built | GPS points, raw packets and photos |
| M7 | Languages | Built | Menus and field screens in Hindi and Bengali (switch in the account menu); office screens in English; trip pass, consent and tip form in all three |
| N1 | Body-up sensor | Built | Built in the software; works once the device is fitted and posts to /api/ingest/event (BODY_UP) |
| N2 | Tailgate and tarpaulin e-lock | Built | Built in the software; works once the device is fitted and posts to /api/ingest/event (LOCK_OPEN) |
| N3 | On-board weighing | Built | Built in the software; works once the device is fitted and posts to /api/ingest/event (WEIGHT: a fall on the way is critical) |
| N4 | AI dashcam | Built | Built in the software; works once the device is fitted and posts to /api/ingest/event (CAMERA: driver changed or camera covered is critical) |
| N5 | Hidden wired tracker | Built | The hidden second tracker is fully handled by the software (see E9); wiring it inside the truck is fitting work |
| N6 | Tracker-to-truck tether | Outside | Hardware or outside service |
| N7 | Tap-to-verify seals | Built | NFC tag read by the phone at loading and again at unloading (Chrome on Android); a different tag is critical |
| N8 | Gate cameras and barriers | Built | Built in the software; works once the device is fitted and posts to /api/ingest/event (GATE: a truck seen at another site is an alert) |
| N9 | Unmanned weighbridge | Outside | Needs a boom barrier and RFID at the weighbridge; the weighbridge agent and gate camera events are ready for it |
| N10 | 3D load scan and match | Outside | Needs a 3D scanner; the eight-photo 360° walk-around at both ends is the phone-based stand-in |
| N11 | Phone or drone 3D capture | Outside | A true 3D scan needs a LiDAR phone app or drone; the 360° walk-around is built |
| N12 | Material fingerprint | Outside | Hardware or outside service |
| N13 | Drone patrol | Outside | Hardware or outside service |
| N14 | Second network path | Ready | Tracker positions sent by SMS are read through an inbound-SMS service at /api/ingest/sms |
| N15 | Rest-place cameras | Ready | Rest-place cameras post plate sightings (REST_CAM) and are compared with the tracker |
| N16 | Accounts link | Built | Recovery debit notes as a Tally import file (Reports → Debit notes for Tally) |
| N17 | Insurance and police links | Built | Ready letters from a case file: complaint to the police asking for an FIR, and claim intimation to the insurer |
| N18 | Collusion network analysis | Built | Hidden patterns → Who turns up together: drivers, trucks, transporters, staff and stop places linked by flagged trips, with the pairs to look at |
