# Connect to Food Diary (Android)

Paste everything below this line into the assistant that builds the other app.

---

Connect this app to my other Android app, Food Diary, which is on the same phone. Read my figures from it, show them in this app and in its home-screen widget, and keep them up to date.

Food Diary hands its figures out through a read-only `ContentProvider`. There is no server, account, key or network. This has to be done in native Android code: if this app is made with Flutter, React Native, Capacitor or similar, write a small native module or plugin for it. A website or an iPhone app cannot do this; if that is what this is, stop and tell me.

## What to connect to

- Package: `app.fooddiary` (version 1.21 or newer)
- Permission: `app.fooddiary.permission.READ_STATS`. It is a runtime ("dangerous") permission.
- Address: `content://app.fooddiary.stats/summary` for the last 30 days. Section 6 has three more, for single entries and the whole history.
- Answer: one row with one text column, `json`. No row means Food Diary has not been opened since it was installed or updated.
- Read only. Insert, update and delete throw.

## 1. Manifest

```xml
<uses-permission android:name="app.fooddiary.permission.READ_STATS" />
<queries>
    <package android:name="app.fooddiary" />
</queries>
```

Without `<queries>`, Android 11 and newer hide Food Diary from this app. Do not declare the permission with a `<permission>` tag here: Food Diary owns it.

## 2. Ask me once

Ask from an activity, never from the widget, when I press a "Connect Food Diary" button:

```kotlin
private val ask = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
    if (allowed) refreshFoodDiary()
}
// ask.launch("app.fooddiary.permission.READ_STATS")
```

If I refused twice, Android shows no window any more: then offer a button to this app's page in the phone's settings.

## 3. Read it, off the main thread

```kotlin
sealed interface FoodDiary {
    data class Read(val json: JSONObject) : FoodDiary
    data object NotInstalled : FoodDiary   // or older than 1.21
    data object NotAllowed : FoodDiary
    data object Empty : FoodDiary          // open Food Diary once
}

private val FOOD_DIARY = Uri.parse("content://app.fooddiary.stats/summary")

fun readFoodDiary(context: Context): FoodDiary {
    if (context.packageManager.resolveContentProvider("app.fooddiary.stats", 0) == null) return FoodDiary.NotInstalled
    return try {
        context.contentResolver.query(FOOD_DIARY, null, null, null, null)?.use {
            if (it.moveToFirst()) FoodDiary.Read(JSONObject(it.getString(0))) else FoodDiary.Empty
        } ?: FoodDiary.NotInstalled
    } catch (_: SecurityException) {
        FoodDiary.NotAllowed
    }
}
```

Say each of the three failures in the app in plain words, with what I can do about it. Keep the last good answer, so the widget still has something to show.

## 4. Keep it up to date

- Read again every time this app is opened.
- For the widget, read in a periodic `WorkManager` job every 30 minutes and then update the widget.
- To follow within moments of a change, also enqueue a one-time `WorkManager` job with `Constraints.Builder().addContentUriTrigger(FOOD_DIARY, true)`, and enqueue it again each time it has run. Food Diary calls `notifyChange` on that address whenever its figures change.

## 5. What is in the JSON

```json
{
  "v": 1,
  "updatedAt": "2026-12-27T09:15:02.120Z",
  "healthReadAt": "2026-12-27T09:15:00.000Z",
  "date": "2026-12-27",
  "targets": { "energyKcal": 2200, "proteinG": 126, "carbG": 260, "fatG": 73, "fibreG": 30, "sodiumMgMax": 2000, "satFatGMax": 24, "addedSugarsGMax": 55, "steps": 8000, "workoutsPerWeek": 4, "weightKg": 70, "isGeneric": false },
  "weight": { "kg": 72.4, "date": "2026-12-26", "startKg": 75 },
  "rewards": { "points": 1840, "level": 5, "weekStreak": 3, "goodDaysThisWeek": 4, "badges": 6 },
  "days": [
    {
      "date": "2026-12-27",
      "food": {
        "entries": 3,
        "nutrients": { "energyKcal": 1276, "proteinG": 84, "carbG": 148, "fatG": 41, "fibreG": 18.2 },
        "atLeast": ["fibreG"],
        "mealsKcal": { "breakfast": 412, "lunch": 764, "snack": 100 }
      },
      "health": { "steps": 5210, "sleepMinutes": 450, "deepMinutes": 90, "bedAt": "23:30", "wakeAt": "07:20", "restingHr": 54, "weightKg": 72.4 },
      "workouts": [{ "title": "Push day", "startAt": "2026-12-27T07:00:00.000Z", "minutes": 62, "volumeKg": 8450, "exercises": 6, "records": 1, "kcal": 320, "kcalIsEstimate": false, "avgHr": 118, "maxHr": 156 }],
      "activities": [{ "title": "Walk", "startAt": "2026-12-27T16:00:00.000Z", "minutes": 35, "kcal": 140, "distanceM": 2600, "steps": 3400, "avgHr": 98, "maxHr": 121 }],
      "scores": { "day": 74, "food": 68, "energy": 81 }
    }
  ]
}
```

The figures above are made up. What each part means:

- `days` holds the last 30 days, oldest first; the last one is `date`. Days are in the phone's own time zone, times ending in `Z` are UTC, and `bedAt` and `wakeAt` are local clock times. `bedAt` is the evening before, or after midnight.
- `targets`: what to reach a day. Those ending in `Max` are limits. `weightKg` and `workoutsPerWeek` are only there if I set such a goal. `isGeneric` true means I have not filled in my profile.
- `weight` is the newest weigh-in and is missing if there is none.
- `food.nutrients` can hold: `energyKcal`, `proteinG`, `fatG`, `satFatG`, `transFatG`, `carbG`, `sugarsG`, `addedSugarsG`, `fibreG`, `sodiumMg`, `potassiumMg`, `calciumMg`, `ironMg`, `magnesiumMg`, `zincMg`, `vitaminCMg`, `vitaminDUg`, `vitaminB12Ug`, `folateUg`, `vitaminAUg`, `vitaminEMg`, `vitaminKUg`, `thiaminMg`, `riboflavinMg`, `niacinMg`, `vitaminB6Mg`, `cholineMg`, `phosphorusMg`, `seleniumUg`, `copperMg`, `epaDhaMg`, `alaG`, `caffeineMg`. The ending is the unit: `G` grams, `Mg` milligrams, `Ug` micrograms.
- `food.atLeast` lists the nutrients that some of the day's food did not know. Show those with a "+", as in "18+ g".
- `food.mealsKcal` can hold `breakfast`, `lunch`, `dinner`, `snack` and `other`.
- `food` is only `{ "entries": 0 }` on a day with nothing logged. On an earlier day that means not logged; it does not mean I ate nothing.
- `health` can hold: `sleepMinutes`, `deepMinutes`, `remMinutes`, `lightMinutes`, `awakeMinutes`, `sleepScore`, `sleepHr`, `bedAt`, `wakeAt`, `steps`, `distanceM`, `floors`, `activeKcal`, `energyBurnedKcal` (the whole day), `restingHr`, `avgHr`, `maxHr`, `hrvMs`, `spo2Pct`, `systolic`, `diastolic`, `vo2max`, `bodyFatPct`, `weightKg`. The sleep is the night that ended that morning.
- `workouts` come from Hevy, `activities` from the watch or phone. A workout both of them saw is only under `workouts`, so they can be added up. `volumeKg` is weight times reps, `records` is how many new heaviest lifts it had, and `kcalIsEstimate` true means nothing measured the energy.
- `scores` go from 0 to 100: `day` is the whole day, `food` how well I ate, `energy` how rested I am. Food Diary works them out itself; they are not a medical measure.
- `rewards.weekStreak` counts weeks in a row; `goodDaysThisWeek` is for the week that is still going.

## 6. The history: single entries, all days, supplements

Three more addresses under the same permission, in Food Diary newer than 1.27. An older one refuses them with an `IllegalArgumentException`.

| Address | One row for each |
| --- | --- |
| `content://app.fooddiary.stats/entries` | thing I logged, with its words |
| `content://app.fooddiary.stats/days` | day, from the first one anything is known of up to today |
| `content://app.fooddiary.stats/supplements` | supplement on a day I took it |

All three take `from` and `to`, days written as `2026-12-28`, both included and both optional, as far back as I have data. Only `/entries` also takes `changedSince`. Rows come oldest day first.

```kotlin
val uri = Uri.parse("content://app.fooddiary.stats/entries").buildUpon()
    .appendQueryParameter("from", "2026-12-01").appendQueryParameter("to", "2026-12-28").build()
contentResolver.query(uri, null, null, null, null)?.use { c ->
    val updatedAt = c.extras.getString("updatedAt")
    while (c.moveToNext()) {
        val row = JSONObject(c.getString(c.getColumnIndexOrThrow("json")))
    }
}
```

- Columns: `json`, `changedAt` (when Food Diary last changed that row for other apps) and `updatedAt`.
- `updatedAt` is when Food Diary last compared the whole copy with my diary. It is the same in every row, and also in the cursor's extras together with `v`, so an answer with no rows still has it. It is null until Food Diary has been opened once after its update.
- Every `json` carries `v`, now 1.
- A date or moment that cannot be read throws an `IllegalArgumentException`.
- Moments are local time with the UTC offset, as in `2026-12-28T13:05:00.000+01:00`. Inside `/days`, the workouts and activities keep the times ending in `Z` that `/summary` has.
- The copy is saved when I change something in Food Diary and when I leave it, and is answered while Food Diary is closed.
- Each address calls `notifyChange` on itself, without `from` and `to`, when one of its rows changed. Observe the plain address. Android may hold that back while this app is out of sight, so also ask for `changedSince` whenever this app is opened.

### /entries

```json
{
  "v": 1,
  "id": "5b0c6b1e-2f43-4a0e-9d0e-0d5f5a1c7a11",
  "date": "2026-12-27",
  "loggedAt": "2026-12-27T22:41:10.120+01:00",
  "eatenAt": "2026-12-27T21:30:00.000+01:00",
  "timeUnknown": false,
  "meal": "snack",
  "label": "a beer and crisps",
  "nutrients": { "energyKcal": 302, "carbG": 28.1, "fatG": 10.4, "sodiumMg": 180 },
  "atLeast": ["sodiumMg"],
  "flags": { "alcohol": true, "sweetDrink": false, "nova": 4 },
  "tags": ["snack", "eating out"],
  "tagsGuessed": ["snack"],
  "waterMl": 330,
  "alcoholG": 13,
  "state": "live",
  "replaces": "0f7a7d1c-6a55-4c1e-8c39-52a9b7f1c001"
}
```

- `date`: the diary day it belongs to.
- `loggedAt`: when I saved it. A correction keeps the first one. Missing when nobody noted it.
- `eatenAt`: when I ate it: the moment of logging, unless I gave another time. Missing when I did not say, and in entries from before Food Diary had this.
- `timeUnknown`: true when I added it to an earlier day without a time. Then there is no `eatenAt`; only `date` and `meal` say when.
- `meal`: `breakfast`, `lunch`, `dinner`, `snack` or `other`.
- `label`: what I typed or picked.
- `nutrients` and `atLeast`: the keys of `/summary`.
- `flags.alcohol` and `flags.sweetDrink`: false also when the food data did not say. `flags.nova` is the processing class, 1 to 4, and is missing when not known for all of the food in it; 4 is given as soon as one food is 4.
- `tags`: any of `snack`, `sweet`, `delivery`, `eating out`, `home cooked`. Missing in older entries, which were never asked; an empty list means none.
- `tagsGuessed`: those of `tags` that Food Diary guessed and I left alone.
- `waterMl`: millilitres of everything I drank in it, coffee, juice, milk and beer included, not only water. One gram counts as one millilitre. Missing when Food Diary knows of no drink in it.
- `alcoholG`: grams of alcohol, only when the label of a scanned drink gave its strength. With `flags.alcohol` true and no `alcoholG`, the amount is not known.
- `state`: `live` counts. `revised` was replaced by the entry in `replacedBy`. `deleted` was deleted. **Add up only `live` ones.**
- `replaces`: the entry this one took the place of. A corrected entry has a new `id`.

**Only what changed.** `changedSince` takes a moment and gives the rows that were added, changed or deleted after it. Keep the `updatedAt` of your last answer and pass that, not your own clock:

```kotlin
builder.appendQueryParameter("changedSince", lastUpdatedAt)
```

Replace your row with the same `id`. A deleted entry keeps all its fields and stays for good. If I erase the whole diary or replace it with a backup, what vanished comes as only `{"v": 1, "id": "…", "state": "deleted"}`, in answers to `changedSince` whatever the `from` and `to`, for 90 days.

### /days

The objects of `days` in `/summary`, with `v` and sometimes `complete`:

```json
{ "v": 1, "date": "2026-12-26", "food": { "entries": 0 }, "health": { "steps": 6120 }, "workouts": [], "activities": [], "scores": {}, "complete": true }
```

- `complete` true: I said that I logged everything that day. With `entries` 0 it means I ate nothing. Missing: I did not say, so a day with no entries is a day I may not have logged.
- Days end at the day Food Diary was last opened. A later day without a row had nothing logged up to `updatedAt`.
- The scores and the estimated energy of a workout are worked out again with my present goals and weight, so an old day can change a little. Food Diary holds health figures only from when it was first connected, and up to 30 days before.

### /supplements

```json
{ "v": 1, "id": "2026-12-27|a1", "date": "2026-12-27", "name": "Zinc", "units": 2, "unit": "tablet", "amounts": { "zincMg": 50 }, "loggedAt": "2026-12-27T08:02:11.000+01:00" }
```

- `units` is how many I took, each a `unit`. `amounts` is what was in all of them together, with the keys of `nutrients` and a few more such as `creatineG`.
- `loggedAt` is when I ticked it off, which need not be when I took it. Missing in older ones.
- One I untick disappears. There is no `changedSince` here: read the range again when the address reports a change.

### Reading patterns from it

- For the time of day use `eatenAt`. Without it, `loggedAt` is a fair stand-in for an entry where `timeUnknown` is false, because I mostly log as I eat. Leave the entries with `timeUnknown` true out of anything about the clock.
- Before saying "nothing was logged for three days", look at `complete` and at `updatedAt`.

## Rules

1. **A missing figure is not known. Never show it as 0**, and leave it out of averages. Any key inside `nutrients`, `health`, `scores`, a workout or an activity can be missing.
2. **Compare `date` with today's date.** Food Diary only works its figures out while it is open. If `date` is earlier than today, show today's food as nothing logged yet, and do not show yesterday's figures as today's.
3. **Steps, sleep and heart rate are as old as `healthReadAt`**, because Food Diary reads them when I open it. If this app needs steps that count along during the day, read those from Health Connect directly and use Food Diary for the food, targets, scores, workouts and history. Never add the two together.
4. Ignore keys you do not know. If `v` is not 1, say that this app needs an update for Food Diary.
5. These are health figures, and with `/entries` my own words. Keep them on the phone: do not send them to a server, an analytics service or a log.

## When it is done

Check on my phone, and tell me the result of each: before I allow it, the app says it is not connected and does not crash; after I allow it, today's calories are the same as in Food Diary; after I log something in Food Diary, the widget follows; and with airplane mode on, all of it still works.
