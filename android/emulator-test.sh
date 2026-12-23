#!/usr/bin/env bash
# Runs inside the emulator step: puts known figures into Health Connect, opens the helper, and checks what it read and
# that it then opened the food diary. Usage: emulator-test.sh <debug apk> <release apk>
set -euo pipefail
app=app.fooddiary.health
adb install -r "$1"
for p in READ WRITE; do for k in STEPS SLEEP WEIGHT EXERCISE DISTANCE FLOORS_CLIMBED ACTIVE_CALORIES_BURNED TOTAL_CALORIES_BURNED HEART_RATE RESTING_HEART_RATE HEART_RATE_VARIABILITY BLOOD_PRESSURE OXYGEN_SATURATION VO2_MAX BODY_FAT; do adb shell pm grant $app android.permission.health.${p}_$k || true; done; done
wait_for() { for _ in $(seq 1 60); do adb logcat -d -s FoodDiaryHealth ActivityTaskManager | grep -E "$1" && return 0; sleep 1; done; adb logcat -d | tail -200; echo "did not see: $1" >&2; return 1; }
adb logcat -c
adb shell am start -n $app/.SeedActivity
wait_for 'FoodDiaryHealth: seeded'
day=$(adb shell 'date -d "@$(($(date +%s) - 86400))" +%Y-%m-%d' | tr -d '\r')
adb shell am start -n $app/.MainActivity
wait_for "readings .*\"weights\":\\[\\[\"$day\",79.4\\]\\]"
readings=$(adb logcat -d -s FoodDiaryHealth | grep 'readings {')
readings=${readings%%$'\n'*}
for want in "\"date\":\"$day\"" '"steps":8000' '"sleepMinutes":450' '"distanceM":2400' '"avgHr":110' '"type":79' '"title":"Evening walk"' '"kcal":210' '"steps":3000' '"no":\[\]'; do
  grep -qE "$want" <<< "$readings" || { echo "the reading has no $want: $readings" >&2; exit 1; }
done
if ! grep -q '"title":"Unmeasured"' <<< "$readings"; then echo "the workout without energy is missing: $readings" >&2; exit 1; fi
if grep -qE '"title":"Unmeasured"[^}]*"kcal"' <<< "$readings"; then echo "a guess was passed on as a workout's energy: $readings" >&2; exit 1; fi
# An hour of energy is not a day's burn.
if grep -q energyBurnedKcal <<< "$readings"; then echo "a part of a day was passed on as a whole day's burn: $readings" >&2; exit 1; fi
wait_for 'START u0 .*act=android.intent.action.VIEW.*dat=https'

# The version people install is the shrunken release build, so it has to read and hand over too.
adb install -r "$2"
adb logcat -c
adb shell am start -n $app/.MainActivity
wait_for 'FoodDiaryHealth: found 1 days, 1 weights and 2 activities'
wait_for 'START u0 .*act=android.intent.action.VIEW.*dat=https'
if adb logcat -d | grep -E "FATAL EXCEPTION|FoodDiaryHealth: could not read"; then exit 1; fi
adb exec-out screencap -p > screen.png || true
