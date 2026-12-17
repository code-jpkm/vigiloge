# Vigilode for Android

The Vigilode app for Android phones. It is written in JavaScript and JSX only (React Native with Expo), like the
rest of Vigilode, and it talks to your own Vigilode server.

## What is in it

Everyone signs in with the same username and password as on the web. The app shows each person their own screens:

| Who | Tabs at the bottom |
| --- | --- |
| Owner, admin, manager, control room, auditor | Home, Live map, Alerts, Trips, More |
| Supervisor | Home, Loading, Unloading, Trips, More |
| Loading gate | Loading, Trips, More |
| Unloading gate | Unloading, Trips, Gate board, More |
| Patrol | Patrol, Checkpoint, More |
| Transporter | My trucks, More |

- **Home**: what is happening now, the alerts waiting, the trucks that need a look, the last 30 days, transporters.
- **Live map**: every truck as a truck icon, coloured by state; tap one for its trip, speed, stop and where it is going.
- **Alerts**: take an alert up, call the driver, ask the system to call, send a patrol, close it with what you found.
- **Trips**: on the road, finished and flagged trips; each trip with its trace on the map, weights, papers and history.
- **More**: every other screen this person may open (control room, reports, hidden patterns, blacklist, people,
  places and red areas, rules, and so on), password change, server address and sign out.

The gate, patrol and transporter screens, and the screens under More, are the web app's own pages shown inside the
app, already signed in and without the web menu. The camera, photos, number-plate reading and location work there
as they do in Chrome. "Print or PDF" opens the phone's print screen (which can save a PDF), and "CSV" opens the
share screen (WhatsApp, Drive, Files).

The control room and the office hear new alerts: the phone rings and vibrates while the app is open. To ring also
when the app is closed, set up Firebase once (see the end of this page).

## Make the APK (free, in Expo's cloud, about 15 to 30 minutes)

You need Node.js 20 or newer on your computer, and a free account at https://expo.dev/signup.

```sh
cd mobile
npm install
npm run apk
```

`npm run apk` runs Expo's build tool. The first time it asks:

1. to sign in: give your Expo username and password;
2. "Would you like to automatically create an EAS project for @you/vigilode?": answer **Y**;
3. "Generate a new Android Keystore?": answer **Y** (Expo keeps the signing key for you; every later APK uses
   the same key, so phones can update the app without removing it).

The build then waits in Expo's free queue and runs. At the end it prints a link (and a QR code). Open the link and
press **Download**: that is the `.apk` file. Later builds need only `npm run apk` again; each one gets a higher
build number by itself.

The free plan gives a number of builds every month. Once used up, wait for the 1st of the month, or build on your
own computer (below).

## Send it on WhatsApp and install it

1. In WhatsApp, attach the `.apk` as a **Document** (not as a photo or video).
2. On the phone, tap the file. Android asks to allow installing from WhatsApp (or from Files): allow it.
3. Tap **Install**. If Play Protect warns that it does not know the app, choose **More details → Install anyway**.
4. Open Vigilode, type the server address (the address you open Vigilode at on the computer, for example
   `vigilode.yourcompany.in`, or `192.168.1.20:3000` on the office Wi-Fi), and sign in.

To update the app, send the new APK the same way and install it over the old one: nobody has to sign in again.

Note for 2027: Google has started asking that apps installed outside the Play Store come from a registered
developer (since 30 September 2026 in Brazil, Indonesia, Singapore and Thailand; other countries from 2027). When
that reaches India, register the app's name `in.vigilode.app` once in Google's free Android Developer Console.

## Good to know

- **Phone binding**: if Rules → "Field logins work on one phone" is on, the app counts as a new phone the first
  time a gate or patrol login signs in on it, and the admin approves it once under People.
- **http or https**: the app works with both. Use https (a real address) for phones that leave the office Wi-Fi.
- **Sample trucks**: the call buttons are hidden for the sample data's trucks, because their drivers are made up.

## Alerts when the app is closed (optional, free)

This needs Google's Firebase, which delivers the notification to the phone. Once:

1. At https://console.firebase.google.com create a project, then **Add app → Android** with the package name
   `in.vigilode.app`. Download `google-services.json` and put it in this `mobile` folder.
2. In `app.json`, under `"android"`, add the line `"googleServicesFile": "./google-services.json",`.
3. In Firebase: Project settings → Service accounts → **Generate new private key** (a JSON file). It is a secret:
   keep it out of WhatsApp and e-mail.
4. Run `npx eas-cli@latest credentials`, choose Android → production → Google Service Account →
   "Manage your Google Service Account Key for Push Notifications (FCM V1)" → "Set up a Google Service Account
   Key for Push Notifications (FCM V1)" → "Upload a new service account key", and pick that JSON file.
5. Build again with `npm run apk` and install the new APK.

From then on More → "Alerts on this phone" says **On**, and the server sends every alert to the phones of the people
it alerts, also when the app is closed. Nothing is needed on the server. If you switch on "enhanced security for
push notifications" in your Expo account, put that access token on the server as `EXPO_ACCESS_TOKEN` in `.env`.

## Build on your own computer instead

With Android Studio installed (it brings Java and the Android SDK):

```sh
cd mobile
npm install
npx expo prebuild -p android
cd android
./gradlew assembleRelease
```

The APK is then in `android/app/build/outputs/apk/release/`. It is signed with a test key: fine for your own
phones, but phones that have the cloud-built APK must remove it before installing this one. `npm run apk:local`
builds with Expo's settings on your computer instead (macOS or Linux, with Android Studio).

## For whoever changes the app

To try changes without building an APK: install **Expo Go** from the Play Store, run `npm start` on the computer,
and scan the QR code it shows with Expo Go (phone and computer on the same Wi-Fi). Alerts with the app closed do
not work in Expo Go; everything else does.

```sh
npm start          # Expo Go on a phone, or press "w" for the web preview
npm run check      # no .ts or .tsx files, and the app bundles for Android
```

- Files: `App.jsx` (sign-in, tabs, alerts), `src/screens/` (one file per screen), `src/components/ui.jsx` (cards,
  buttons, the number plate), `src/map/` (the Leaflet map, packed into the app), `src/api.js` (talks to the server).
- Name, icon, colours and permissions are in `app.json`; the pictures are in `assets/`.
- JavaScript and JSX only: `npm run check` fails if a `.ts` or `.tsx` file appears.
