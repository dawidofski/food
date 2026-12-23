# food

Personal food diary with proactive health warnings.

## Development

- `npm install`
- `npm run dev` – local dev server
- `npm test` – secret guard, then Vitest
- `npm run build` – typecheck and production build (served under `/food/`)

The repository is public: never commit secrets or personal profile values. `scripts/check-no-secrets.sh` enforces this before every test run.

## The Android app

`android/` is the same app as an installed one, with its files inside it, Health Connect, and two home-screen widgets.
`.github/workflows/android.yml` builds it, drives it on an Android 14 emulator (`android/test/app.mjs`) and, from `main`,
publishes it as a release. An update installs only over an app signed with the same key, which is a secret of the repository
and is not in it. The app and the page in a browser keep separate diaries; a backup file takes one to the other.

## Where health and workout figures come from

All of these are optional, and everything brought in stays on the device, in the app's or the browser's own storage.

- **Health Connect**, in the Android app. It reads steps, sleep, walks and workouts, energy, heart rate and body
  measurements of the last 30 days, and writes nothing there.
- **Hevy**, with the person's own API key, kept on the device and never in a backup, or from Hevy's CSV export.
- **Samsung Health's own export file**, read on the device.
- **Speech**: speaking an entry uses the browser's speech service, or the phone's in the Android app. In Chrome that sends
  the recording to Google, and the phone's own service may do the same; the app only receives the words.

## Where the food data comes from

This app ships one food database and can look products up in a second. Neither is this project's own work.

- **USDA FoodData Central** — the bundled dataset: FNDDS survey foods, their portion weights, and the FPED
  cup-equivalents derived from them. Published by the US Department of Agriculture, Agricultural Research Service.
  Released into the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/);
  <https://fdc.nal.usda.gov/>. These are US survey foods, so a product bought in another country may match a
  different food, or none.
- **Open Food Facts** — looked up by barcode, one product per scan, when the app is online. Product data is made
  available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and the
  individual contents under the
  [Database Contents License 1.0](https://opendatacommons.org/licenses/dbcl/1-0/); <https://openfoodfacts.org>.
  It is crowdsourced — anyone can edit any product — so anything logged from a scan is marked as such in the app,
  with the date that product was last edited. A lookup sends the barcode and nothing else. What the app refuses to
  read from it, and why, is in `docs/build-log-barcode.md`.
