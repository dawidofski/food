#!/usr/bin/env bash
# Runs inside the emulator step: puts known figures into Health Connect, opens the helper, and checks what it read and
# that it then opened the food diary. Usage: emulator-test.sh <debug apk> <release apk>
set -euo pipefail
app=app.fooddiary.health
adb install -r "$1"
for p in READ WRITE; do for k in STEPS SLEEP WEIGHT; do adb shell pm grant $app android.permission.health.${p}_$k; done; done
wait_for() { for _ in $(seq 1 60); do adb logcat -d -s FoodDiaryHealth ActivityTaskManager | grep -E "$1" && return 0; sleep 1; done; adb logcat -d | tail -200; echo "did not see: $1" >&2; return 1; }
adb logcat -c
adb shell am start -n $app/.SeedActivity
wait_for 'FoodDiaryHealth: seeded'
day=$(adb shell 'date -d "@$(($(date +%s) - 86400))" +%Y-%m-%d' | tr -d '\r')
adb shell am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d "fooddiaryhealth://sync" $app
wait_for "readings .*\"$day\",8000,450\\].*\"weights\":\\[\\[\"$day\",79.4\\]\\]"
wait_for 'START u0 .*act=android.intent.action.VIEW.*dat=https'

# The version people install is the shrunken release build, so it has to read and hand over too.
adb install -r "$2"
adb logcat -c
adb shell am start -n $app/.MainActivity
wait_for 'FoodDiaryHealth: found 1 days and 1 weights'
wait_for 'START u0 .*act=android.intent.action.VIEW.*dat=https'
if adb logcat -d | grep -E "FATAL EXCEPTION|FoodDiaryHealth: could not read"; then exit 1; fi
adb exec-out screencap -p > screen.png || true
