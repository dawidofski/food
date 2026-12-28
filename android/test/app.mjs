// Drives the real app inside the emulator, the way a person would, and checks what it did.
// Usage: node android/test/app.mjs <debug apk> <release apk> <folder for pictures> <apk that reads the figures>
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { diary, key } from './diary.mjs';

const [debugApk, releaseApk, out, readerApk] = process.argv.slice(2);
let APP = '';
mkdirSync(out, { recursive: true });

/** Nothing here takes two minutes; without an end, one command that hangs would hold up the whole test. */
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL' }).replaceAll('\r', '');
const sh = (cmd) => adb('shell', cmd);
/** Installs it in place of any other, and says under which name: the builds for testing carry one of their own. */
function install(apk) {
  const names = () => sh('pm list packages app.fooddiary').split('\n').filter(Boolean).map((l) => l.replace('package:', '').trim());
  for (const n of names()) adb('uninstall', n);
  adb('install', '-r', apk);
  APP = names()[0];
  const kinds = ['STEPS', 'SLEEP', 'WEIGHT', 'EXERCISE', 'DISTANCE', 'FLOORS_CLIMBED', 'ACTIVE_CALORIES_BURNED', 'TOTAL_CALORIES_BURNED', 'HEART_RATE', 'RESTING_HEART_RATE', 'HEART_RATE_VARIABILITY', 'BLOOD_PRESSURE', 'OXYGEN_SATURATION', 'VO2_MAX', 'BODY_FAT'];
  const may = sh(`dumpsys package ${APP}`);
  for (const p of ['READ', 'WRITE']) for (const k of kinds) if (may.includes(`android.permission.health.${p}_${k}`)) sh(`pm grant ${APP} android.permission.health.${p}_${k}`);
  return APP;
}
const quiet = (f) => { try { return f(); } catch { return ''; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);
const logs = () => adb('logcat', '-d', '-s', 'FoodDiary', 'StatsReader', 'AndroidRuntime', 'ActivityTaskManager');
const shot = (name) => writeFileSync(`${out}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }));

/** A crash or a hang of the app. The phone's own tools have theirs. */
const CRASH = /FATAL EXCEPTION[^\n]*\n[^\n]*Process: app\.fooddiary|ANR in app\.fooddiary/;
const wrong = [];
/** Starts the log anew, keeping what it said and noticing a crash in it. */
let kept = '';
function clearLog() {
  const said = quiet(() => adb('logcat', '-d'));
  kept += said;
  if (CRASH.test(said)) wrong.push('the app crashed or hung, see log.txt');
  adb('logcat', '-c');
}
/** Goes on after a failure, so one run shows everything that is wrong. */
async function check(name, f) {
  try {
    const more = await f().catch(async (e) => {
      // On a new emulator Google's own services restart now and then, and Android closes every app that was using them.
      if (!/Killing \d+:app\.fooddiary.*depends on provider com\.google/.test(adb('logcat', '-d'))) throw e;
      say(`      ${name}: Android closed the app because Google's services restarted, trying again`);
      clearLog();
      open();
      await fresh();
      return f();
    });
    say(`ok    ${name}${typeof more === 'string' ? `: ${more}` : ''}`);
  } catch (e) {
    wrong.push(name);
    say(`WRONG ${name}: ${e instanceof Error ? e.message : e}`);
    quiet(() => shot(`wrong-${wrong.length}`));
    quiet(() => writeFileSync(`${out}/wrong-${wrong.length}.xml`, sh('cat /sdcard/ui.xml')));
  }
}
async function until(what, f, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  let last;
  for (;;) {
    try { last = await f(); } catch (e) { last = undefined; if (Date.now() > end) throw e; }
    if (last) return last;
    if (Date.now() > end) throw new Error(`did not see ${what}`);
    await sleep(500);
  }
}

/** Speaks to the page through the web view's own debugging door, which only the test build opens. */
async function page() {
  const pid = await until('the app running', () => quiet(() => sh(`pidof ${APP}`)).trim());
  quiet(() => adb('forward', '--remove-all'));
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
  const target = await until('the page', async () => (await (await fetch('http://127.0.0.1:9222/json')).json()).find((t) => t.url.includes('/food/')), 60);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('the page did not answer')); });
  let n = 0;
  const waiting = new Map();
  ws.onclose = () => { for (const w of waiting.values()) w({ error: { message: 'the page is gone' } }); waiting.clear(); };
  ws.onmessage = (m) => { const r = JSON.parse(m.data); waiting.get(r.id)?.(r); waiting.delete(r.id); };
  const send = (method, params) => new Promise((ok, no) => {
    const id = ++n;
    const late = setTimeout(() => no(new Error(`${method} took too long`)), 45_000);
    waiting.set(id, (r) => { clearTimeout(late); ok(r); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.error || r.result.exceptionDetails) throw new Error(r.error?.message ?? r.result.exceptionDetails.exception?.description ?? 'the page threw');
    return r.result.result.value;
  };
  return { run, close: () => ws.close() };
}
const HELPERS = `
  window.$t = (t, sel = 'button, a, label, summary, [role=tab]') => [...document.querySelectorAll(sel)].find((e) => (e.getAttribute('aria-label') ?? e.textContent).trim() === t && e.getClientRects().length > 0);
  window.$press = (t) => { const e = $t(t); if (!e) throw new Error('no button "' + t + '" in: ' + document.body.innerText.slice(0, 500)); e.click(); return true; };
  window.$has = (t) => document.body.innerText.includes(t);
  window.$db = (store) => new Promise((ok, no) => { const o = indexedDB.open('food-diary'); o.onerror = () => no(o.error); o.onsuccess = () => { const q = o.result.transaction(store).objectStore(store).getAll(); q.onsuccess = () => { o.result.close(); ok(q.result); }; q.onerror = () => no(q.error); }; });
  true`;

const open = (action = 'android.intent.action.MAIN') => sh(`am start -W -n ${APP}/app.fooddiary.MainActivity -a ${action}`);
/** Goes to the home screen and waits until it is there. A slow phone would otherwise show it over what is opened next. */
async function home() {
  sh('input keyevent HOME');
  for (let i = 0; i < 20 && !/topResumedActivity=.*launcher/i.test(sh('dumpsys activity activities')); i++) await sleep(500);
  await sleep(500);
}
/** Presses what says this, wherever it is on the screen; with `lower` it moves the page up until it is seen. */
async function tap(pattern, seconds = 20, lower = false) {
  let before = '';
  let still = 0;
  const bounds = await until(`${pattern} on the screen`, async () => {
    quiet(() => sh('uiautomator dump /sdcard/ui.xml'));
    const xml = quiet(() => sh('cat /sdcard/ui.xml'));
    for (const node of xml.match(/<node [^>]*>/g) ?? []) {
      const words = [/ text="([^"]*)"/, /content-desc="([^"]*)"/].map((r) => r.exec(node)?.[1] ?? '');
      const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
      if (!b || !words.some((w) => pattern.test(w))) continue;
      // What is not on the screen yet is listed too, with no size or only an edge.
      if (+b[4] - b[2] < 60) continue;
      if (!lower) return b.slice(1).map(Number);
      // Not pressed while the page still moves. Low on the screen it may lie under the app's own bar, so there the page
      // is moved up until it moves no further; Android tells of the new place only a while after.
      still = b[0] === before ? still + 1 : 0;
      before = b[0];
      const low = +b[4] >= 2050;
      if (still >= (low ? 2 : 1)) return b.slice(1).map(Number);
      if (!low) return null;
      break;
    }
    if (lower) {
      sh('input swipe 540 1700 540 1100 400');
      await sleep(2000);
    }
    return null;
  }, seconds);
  if (lower) say(`      pressing ${pattern} at ${bounds}`);
  sh(`input tap ${(bounds[0] + bounds[2]) >> 1} ${(bounds[1] + bounds[3]) >> 1}`);
}

// A hung home screen would otherwise put its window over the app. The log still says it, and the app's own is looked for.
sh('settings put global hide_error_dialogs 1');
// Before the diary, as someone may have it: Android then does not know the permission yet.
adb('install', '-r', readerApk);
say(`installed ${install(debugApk)}`);
quiet(() => sh(`appwidget grantbind --package ${APP} --user 0`));
quiet(() => sh('settings put system screen_off_timeout 1800000'));
quiet(() => sh('settings put secure immersive_mode_confirmations confirmed'));
quiet(() => sh('logcat -G 16M'));
adb('logcat', '-c');
sh(`am start -n ${APP}/app.fooddiary.SeedActivity`);
await check('known figures are in Health Connect', () => until('seeded', () => /seeded, .*|seed failed.*/.exec(logs())?.[0], 90));

open();
let p = await page();
const ready = () => until('the page to be ready', () => p.run('document.readyState === "complete" && document.body.innerText.length > 50'), 60);
const fresh = async () => { p.close(); p = await page(); await ready(); await p.run(HELPERS); };
await ready();
await p.run(HELPERS);

await check('it is one app with its files inside', async () => {
  const seen = await p.run('JSON.stringify({ url: location.href, secure: isSecureContext, worker: navigator.serviceWorker?.controller ?? null, version: FoodDiaryAndroid.version() })');
  if (!seen.includes('"secure":true')) throw new Error(seen);
  return seen;
});
shot('1-first-run');

await check('a backup file brings the diary over', async () => {
  await p.run(`(() => { const i = document.querySelector('input[type=file]'); const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(JSON.stringify(diary()))}], 'food-diary-backup.json', { type: 'application/json' })); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until('the diary', () => p.run(`$has('924') && $has('kcal left')`));
  return `${(await p.run(`$db('entries')`)).length} entries`;
});
await check('it asks once about Samsung Health, and reads it', async () => {
  await until('the question', () => p.run(`$has('Show your Samsung Health figures here?')`));
  shot('2-health-question');
  await p.run(`$press('Connect')`);
  let days = [];
  const row = await until('the figures', async () => { days = await p.run(`$db('healthDays')`); return days.find((d) => d.date === key(1) && d.steps === 8000); })
    .catch((e) => { throw new Error(`${e.message}, only ${JSON.stringify(days)}`); });
  const want = { steps: 8000, sleepMinutes: 450, distanceM: 2400, avgHr: 110, lightMinutes: 240, awakeMinutes: 20, deepMinutes: 90, remMinutes: 120, bedAt: 690, wakeAt: 440 };
  for (const [k, v] of Object.entries(want)) if (row[k] !== v) throw new Error(`${k} is ${row[k]}, not ${v}: ${JSON.stringify(row)}`);
  // An hour of energy is not a day's burn.
  if (row.energyBurnedKcal !== undefined) throw new Error('a part of a day was taken as a whole day’s burn');
  const walks = await p.run(`$db('activities')`);
  const walk = walks.find((a) => a.title === 'Evening walk');
  if (walk?.kcal !== 210 || walk.steps !== 3000 || walk.maxHr !== 150 || walk.hardMinutes !== 12) throw new Error(JSON.stringify(walks));
  if (walks.find((a) => a.title === 'Unmeasured')?.kcal !== undefined) throw new Error('a guess was passed on as a workout’s energy');
  if (!(await p.run(`JSON.parse(localStorage.getItem('fd.profile')).weightLog`)).some((w) => w.date === key(1) && w.kg === 79.4)) throw new Error('the weight did not arrive');
  return JSON.stringify(row);
});
await sleep(1500);
shot('3-diary');

await check('the pattern check runs in its own worker', async () => {
  await p.run(`(() => { const W = Worker; window.$workers = []; window.Worker = class extends W { constructor(...a) { super(...a); const s = { url: String(a[0]), answered: false }; $workers.push(s); this.addEventListener('message', () => { s.answered = true; }); } }; return true; })()`);
  await p.run(`$press('Goals and trends')`);
  await until('the views', () => p.run(`$press('Patterns')`));
  await until('the worker to answer', () => p.run('$workers.some((x) => x.answered)'));
  await until('a pattern', () => p.run(`document.querySelectorAll('[data-testid=finding]').length > 0`), 10);
  return `${await p.run(`document.querySelectorAll('[data-testid=finding]').length`)} patterns`;
});
shot('4-patterns');

await check('back closes the sheet first and then leaves the app where it was', async () => {
  await p.run(`$press('Diary')`);
  await p.run(`$press('Log what you ate')`);
  await until('the sheet', () => p.run(`document.querySelector('[role=dialog]') !== null`));
  await sleep(1500);
  shot('5-adding-food');
  // The keyboard, where there is one, takes the first press.
  for (let i = 0; i < 3 && (await p.run(`document.querySelector('[role=dialog]') !== null`)); i++) { sh('input keyevent BACK'); await sleep(1200); }
  if (await p.run(`document.querySelector('[role=dialog]') !== null`)) throw new Error('the sheet is still open');
  if (!sh('dumpsys activity activities').match(/topResumedActivity.*fooddiary/)) throw new Error('the app was left as well');
  await p.run('window.$same = 1');
  sh('input keyevent BACK');
  await until('another app in front', () => !sh('dumpsys activity activities').match(/topResumedActivity.*fooddiary/));
  open();
  await until('the app in front', () => sh('dumpsys activity activities').match(/topResumedActivity.*fooddiary/));
  if ((await p.run('window.$same')) !== 1) throw new Error('the page was opened anew');
});

await check('back closes an opened food', async () => {
  await p.run(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('lentils with rice')).click()`);
  await until('the food', () => p.run(`$has('Back to the diary')`));
  sh('input keyevent BACK');
  await until('the diary', () => p.run(`!$has('Back to the diary') && $has('kcal left')`));
  if (!sh('dumpsys activity activities').match(/topResumedActivity.*fooddiary/)) throw new Error('the app was left as well');
});

await check('food logged here is in the widgets at once', async () => {
  await p.run(`$press('Log what you ate')`);
  await until('the box', () => p.run(`document.querySelector('#entry-text') !== null`));
  await p.run(`(() => { const t = document.querySelector('#entry-text'); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t), 'value').set.call(t, '1 apple'); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(500);
  const before = sh(`run-as ${APP} cat shared_prefs/widgets.xml`);
  await p.run(`$press('Log')`);
  await until('the sheet to close', () => p.run(`document.querySelector('[role=dialog]') === null`), 40);
  await until('the widgets to be told', () => sh(`run-as ${APP} cat shared_prefs/widgets.xml`) !== before, 10);
  await until('the way back', () => p.run(`$press('Undo')`), 5);
  await until('the widgets to be told again', () => sh(`run-as ${APP} cat shared_prefs/widgets.xml`).includes('924'), 10);
});

await check('the widget’s button opens adding food, also when the app is open', async () => {
  open('app.fooddiary.LOG');
  await until('the sheet', () => p.run(`document.querySelector('[role=dialog]') !== null`));
  await p.run('history.back()');
  await until('the sheet to close', () => p.run(`document.querySelector('[role=dialog]') === null`));
});

await check('the barcode camera shows a picture', async () => {
  // Taking a permission away also closes the app, a moment later.
  quiet(() => sh(`pm revoke ${APP} android.permission.CAMERA`));
  await sleep(3000);
  sh(`am force-stop ${APP}`);
  open('app.fooddiary.SCAN');
  await fresh();
  await tap(/while using the app/i);
  const size = await until('the camera', () => p.run(`(() => { const v = document.querySelector('video'); return v && v.videoWidth > 0 && v.currentTime > 0 ? v.videoWidth + ' by ' + v.videoHeight : ''; })()`), 40);
  shot('6-camera');
  await p.run('history.back()');
  await until('the question', () => p.run(`$press('Discard it')`));
  return size;
});

await check('the automatic backup is written where the person chose', async () => {
  await until('the sheet to close', () => p.run(`document.querySelector('[role=dialog]') === null`));
  await p.run(`$press('Settings')`);
  await until('the tab', () => p.run(`$press('Backup')`));
  await until('the button', () => p.run(`$press('Choose where to save it')`));
  await tap(/^save$/i);
  await until('the write', () => p.run(`$has('Saved to food-diary-backup')`));
  const file = JSON.parse(sh('cat /sdcard/Download/food-diary-backup.json'));
  if (file.entries.length < 180) throw new Error(`${file.entries.length} entries in the file`);
  // The leave to write must still be there after the app was closed.
  await p.run(`new Promise((ok, no) => { const o = indexedDB.open('food-diary'); o.onsuccess = () => { const s = o.result.transaction('fileHandles', 'readwrite').objectStore('fileHandles'); const g = s.getAll(); g.onsuccess = () => { s.put({ ...g.result[0], lastWrittenAt: '2020-01-01T00:00:00.000Z' }).onsuccess = () => { o.result.close(); ok(true); }; }; }; o.onerror = no; })`);
  sh('rm -f /sdcard/ui.xml');
  sh(`am force-stop ${APP}`);
  open();
  await fresh();
  await until('the daily write', async () => (await p.run(`$db('fileHandles')`))[0].lastWrittenAt > '2021', 20);
  return `${file.entries.length} entries in the file, and written again on opening`;
});

await check('what is kept outside the database is still there when the app is swept away at once', async () => {
  await p.run(`localStorage.setItem('fd.tried', 'yes'), true`);
  await home();
  await sleep(300);
  sh(`am force-stop ${APP}`);
  open();
  await fresh();
  if ((await p.run(`localStorage.getItem('fd.tried')`)) !== 'yes') throw new Error('it was lost');
  await p.run(`localStorage.removeItem('fd.tried'), true`);
});

await check('Update app fetches a newer version, and Android puts it over this one with the diary still there', async () => {
  const served = [];
  // Plays the download page. The "newer" version is this same file, which Android accepts as an update of itself.
  const site = createServer((q, a) => {
    served.push(q.url);
    if (q.url === '/releases/download/android/version.txt') return a.end('99999\n');
    if (q.url !== '/releases/download/android/food-diary.apk') { a.statusCode = 404; return a.end(); }
    const file = readFileSync(debugApk);
    a.setHeader('content-length', file.length);
    return a.end(file);
  });
  await new Promise((ok) => site.listen(8099, ok));
  try {
    const entries = (await p.run(`$db('entries')`)).length;
    const updated = () => /lastUpdateTime=(.*)/.exec(sh(`dumpsys package ${APP}`))?.[1];
    const before = updated();
    sh(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`);
    await sleep(2000);
    sh(`am force-stop ${APP}`);
    open();
    await fresh();
    await until('the news on the first page', () => p.run(`$has('Version 1.99999 is ready')`));
    shot('6-update');
    await p.run(`$press('Update app')`);
    await until('the download', () => p.run(`$has('Android now asks whether to update')`), 60);
    await sleep(1500);
    shot('6-update-asked');
    await tap(/^(update|install)$/i, 40);
    await until('the new version in its place', () => updated() !== before, 90);
    await sleep(2000);
    await home();
    open();
    await fresh();
    const now = (await p.run(`$db('entries')`)).length;
    if (now !== entries) throw new Error(`${now} entries, there were ${entries}`);
    await p.run(`localStorage.removeItem('fd.update'), true`);
    return `${served.join(', ')}; ${now} entries before and after`;
  } finally {
    site.closeAllConnections();
    site.close();
  }
});

await check('speech answers', async () => {
  sh(`pm grant ${APP} android.permission.RECORD_AUDIO`);
  return p.run(`new Promise((ok) => { const id = 9e9; const was = window.fdNative; window.fdNative = (r) => { if (r.id === id || r.event === 'speech') { window.fdNative = was; ok(JSON.stringify(r)); } else was?.(r); }; FoodDiaryAndroid.post(JSON.stringify({ id, what: 'speech.start', data: { lang: 'en-GB' } })); })`);
});
await check('speech is stopped', () => p.run(`FoodDiaryAndroid.post(JSON.stringify({ id: 1e9, what: 'speech.abort', data: null }))`));

await check('a link opens in the browser and never in the app', async () => {
  clearLog();
  await p.run(`(() => { const a = document.createElement('a'); a.href = 'https://example.com/'; a.target = '_blank'; document.body.append(a); a.click(); return true; })()`);
  await until('another app to be asked', () => /START u0 .*android.intent.action.VIEW.*https:\/\/example.com/.test(logs()));
  if (!(await p.run('location.href')).includes('/food/')) throw new Error('the app went to the link itself');
});

/** Opens the other app and gives what it was told, first without leave and then with it. */
async function otherApp(picture) {
  clearLog();
  const told = (why) => new RegExp(`StatsReader: ${why}: (.*)`).exec(logs())?.[1];
  // In a cleared task (NEW_TASK and CLEAR_TASK): Android would otherwise bring back the one from before, still asking for the build it was opened for.
  // Without -W, which waits for it to be drawn: Android's own question covers it at once.
  sh(`am start -f 0x10008000 -n app.statsreader/.ReaderActivity --es diary ${APP}`);
  const before = await until('an answer', () => told('before'));
  if (before !== 'refused') throw new Error(`without leave it was given ${before}`);
  await sleep(1500);
  shot(picture);
  await tap(/^allow$/i);
  return JSON.parse(await until('the figures', () => told('allowed')));
}
await check('another app reads the figures, and only once it is allowed to', async () => {
  const s = await otherApp('6-other-app');
  const [now, was] = [s.today, s.yesterday];
  if (s.v !== 1 || s.days !== 30 || s.date !== key(0) || now.date !== key(0)) throw new Error(JSON.stringify(s));
  if (now.food.entries !== 3 || now.food.nutrients.energyKcal !== 1276 || now.food.nutrients.proteinG !== 84 || s.targets.energyKcal !== 2200) throw new Error(JSON.stringify(s));
  if (was.health.steps !== 8000 || was.health.sleepMinutes !== 450 || was.health.bedAt !== '23:30' || was.health.wakeAt !== '07:20' || was.health.weightKg !== 79.4) throw new Error(JSON.stringify(was));
  if (Math.abs(Date.now() - Date.parse(s.updatedAt)) > 20 * 60_000) throw new Error(`told at ${s.updatedAt}`);
  if (/lentils|oats|yoghurt/.test(JSON.stringify(s))) throw new Error('the names of the food are in it');
  return `${s.size} characters, ${JSON.stringify(now.scores)}`;
});
await check('it hears of a change, and cannot write', async () => {
  // The other app is still in front.
  clearLog();
  await p.run(`FoodDiaryAndroid.post(JSON.stringify({ id: 1e9, what: 'stats.set', data: { v: 1, date: 'x', targets: {}, days: [{}, {}] } }))`);
  await until('the change', () => /StatsReader: changed: .*"date":"x"/.test(logs()), 15);
  // Leaving the diary tells the true figures again.
  open();
  await sleep(1500);
  await home();
  await sleep(2500);
  sh(`am start -n app.statsreader/.ReaderActivity --es diary ${APP}`);
  await until('the true figures', () => /StatsReader: (allowed|changed): .*"energyKcal":1276/.test(logs()), 15);
  const wrote = quiet(() => sh(`content delete --uri content://${APP}.stats/summary 2>&1; true`));
  if (!/read only|Permission Denial|SecurityException/i.test(wrote)) throw new Error(`deleting said: ${wrote}`);
});

/** What the other app gets from this address while Food Diary itself is not running. */
async function asks(what, running = false) {
  if (!running) sh(`am force-stop ${APP}`);
  clearLog();
  sh(`am start -f 0x10008000 -n app.statsreader/.ReaderActivity --es diary ${APP} --es ask '${what}'`);
  const said = await until(`an answer to ${what}`, () => /StatsReader: answer: (.*)/.exec(logs())?.[1]);
  if (!said.startsWith('{')) return { said, rows: [] };
  return { ...JSON.parse(said), count: JSON.parse(said).rows, rows: [...logs().matchAll(/StatsReader: row: (.*)/g)].map((m) => JSON.parse(m[1])) };
}
await check('another app reads the single entries while the diary is closed', async () => {
  // A supplement taken yesterday, and a day called complete, told when the diary is left.
  open();
  await fresh();
  await p.run(`new Promise((ok, no) => { const o = indexedDB.open('food-diary'); o.onsuccess = () => { const t = o.result.transaction('supplementDoses', 'readwrite'); t.objectStore('supplementDoses').put({ id: '${key(1)}|z', date: '${key(1)}', supplementId: 'z', name: 'Zinc', unit: 'tablet', units: 2, amounts: { zincMg: 25 }, loggedAt: new Date().toISOString() }); t.oncomplete = () => { o.result.close(); ok(true); }; t.onerror = () => no(t.error); }; })`);
  await p.run(`localStorage.setItem('fd.completeDays', '["${key(1)}"]')`);
  clearLog();
  await home();
  await until('the history being told', () => /history for other apps: supplements, 1 new/.test(logs()) && /history for other apps: days, [1-9]/.test(logs()));
  const s = await asks(`/entries?from=${key(0)}&to=${key(0)}`);
  const live = s.rows.filter((e) => e.state === 'live');
  if (s.v !== 1 || live.length !== 3 || !live.some((e) => e.label === 'lentils with rice' && e.meal === 'lunch' && e.nutrients.energyKcal === 764 && e.loggedAt && !e.eatenAt && !e.timeUnknown)) throw new Error(JSON.stringify(s));
  // The apple that was logged and taken back earlier.
  const back = s.rows.find((e) => e.state === 'deleted');
  if (!back || !back.eatenAt || !back.loggedAt || !Array.isArray(back.tags) || !/[+-]\d\d:\d\d$/.test(back.eatenAt)) throw new Error(`the deleted one: ${JSON.stringify(back)}`);
  if (Math.abs(Date.now() - Date.parse(s.updatedAt)) > 20 * 60_000) throw new Error(`told at ${s.updatedAt}`);
  return `${s.count} rows, the deleted one is ${JSON.stringify(back)}`;
});
await check('and the days, the supplements and only what changed', async () => {
  const days = await asks(`/days?from=${key(59)}`);
  const last = days.rows.at(-1);
  if (days.count !== 60 || days.rows[0].date !== key(59) || last.date !== key(0) || last.food.nutrients.energyKcal !== 1276 || 'complete' in last) throw new Error(JSON.stringify(days));
  const was = await asks(`/days?from=${key(1)}&to=${key(1)}`);
  if (was.rows[0].complete !== true || was.rows[0].health.steps !== 8000) throw new Error(JSON.stringify(was));
  const taken = await asks('/supplements');
  if (taken.count !== 1 || taken.rows[0].name !== 'Zinc' || taken.rows[0].units !== 2 || taken.rows[0].amounts.zincMg !== 50) throw new Error(JSON.stringify(taken));
  const all = await asks('/entries');
  const none = await asks(`/entries?changedSince=${all.updatedAt}`);
  if (none.count !== 0 || none.updatedAt !== all.updatedAt) throw new Error(JSON.stringify(none));
  const since = await asks('/entries?changedSince=2020-01-01T00:00:00Z');
  if (since.count !== all.count || all.count < 180) throw new Error(`${since.count} of ${all.count}`);
  const wrongDay = await asks('/entries?from=yesterday');
  if (!wrongDay.said?.startsWith('wrong: from is not a day')) throw new Error(JSON.stringify(wrongDay));
  return `${days.count} days, ${all.count} entries in all`;
});
await check('a deleted entry is told as a change', async () => {
  open();
  await fresh();
  const before = await asks('/entries', true);
  clearLog();
  await p.run(`new Promise((ok, no) => { const o = indexedDB.open('food-diary'); o.onsuccess = () => { const t = o.result.transaction('entries', 'readwrite'); const s = t.objectStore('entries'); s.get('b60').onsuccess = (e) => s.put({ ...e.target.result, state: 'deleted' }); t.oncomplete = () => { o.result.close(); ok(true); }; t.onerror = () => no(t.error); }; })`);
  open();
  await sleep(1500);
  await home();
  await until('the change', () => /history for other apps: entries, 1 new or changed/.test(logs()));
  // Android freezes an app that is out of sight, and tells it what it missed once it is back in front.
  sh(`am start -n app.statsreader/.ReaderActivity --es diary ${APP} --es ask '/supplements'`);
  await until('the other app hearing of it', () => /StatsReader: heard: entries/.test(logs()), 30);
  const s = await asks(`/entries?changedSince=${before.updatedAt}`);
  if (s.count !== 1 || s.rows[0].id !== 'b60' || s.rows[0].state !== 'deleted' || s.rows[0].label !== 'oats') throw new Error(JSON.stringify(s));
});
// The app was stopped, so the page the next checks speak to is a new one.
open();
await fresh();

// The widgets, drawn by Android from what the app hands over, first on a plain page at the size of the drawings.
await home();
open();
await sleep(2500);
for (const night of ['no', 'yes']) {
  await check(`the widgets are drawn, night ${night}`, async () => {
    sh(`cmd uimode night ${night}`);
    await sleep(1500);
    sh(`am start -W -n ${APP}/app.fooddiary.WidgetsActivity`);
    await sleep(4000);
    shot(`7-widgets-night-${night}`);
    if (!/the widget's edge is see-through/.test(logs())) throw new Error('it has a background');
    if (/a widget could not be drawn/.test(logs())) throw new Error('see the log');
    sh('input keyevent BACK');
  });
}
open();
await sleep(1500);
shot('8-diary-dark');
sh('cmd uimode night no');

// Then on the emulator's own home screen, added from the app's settings.
for (const name of ['Whole day', 'Slim strip']) {
  await check(`${name} can be added from Settings`, async () => {
    open();
    await fresh();
    await p.run(`$press('Settings')`);
    await until('the tab', () => p.run(`$press('Display')`));
    await until('the button', () => p.run(`$press('Add ${name} to the home screen')`));
    await sleep(2500);
    shot(`9-offer-${name.replace(' ', '-')}`);
    await tap(/^add (automatically|to home screen)$/i);
    await sleep(2500);
  });
}
for (const night of ['no', 'yes']) {
  sh(`cmd uimode night ${night}`);
  await home();
  await sleep(3000);
  shot(`10-home-night-${night}`);
}
sh('cmd uimode night no');
/** What a screen reader is told of the widgets, which is made from the same figures as the picture. */
const spoken = () => {
  sh('uiautomator dump /sdcard/ui.xml');
  const found = [...sh('cat /sdcard/ui.xml').matchAll(/content-desc="([^"]*kcal\. [^"]*)"/g)].map((m) => m[1]);
  // The home screen may have gone back to its first page; the widgets are on the one after it.
  if (found.length === 0) sh('input swipe 950 1100 130 1100 200');
  return found;
};
await check('both widgets say today’s figures', () => until('two widgets', () => { const s = spoken(); return s.length === 2 && s.every((x) => x.startsWith('924 kcal left')) && s[0]; }));

await check('a new day starts at nothing eaten', async () => {
  quiet(() => adb('root'));
  await sleep(3000);
  adb('wait-for-device');
  sh('settings put global auto_time 0');
  sh(`date -s "@$(($(date +%s) + 86400))"`);
  // Android tells the app that the clock was changed, as it does when a phone is set by hand.
  await until('two empty days', () => { const s = spoken(); return s.length === 2 && s.every((x) => x.startsWith('2,200 kcal left, 0 of')); }, 40);
  shot('11-next-day');
});

// The version people install is the shrunken one.
clearLog();
say(`installed ${install(releaseApk)}`);
open();
await check('the version people install starts and speaks with the page', () => until('the widgets being told', () => /FoodDiary: the widgets were told about/.test(logs()), 60));
await check('it reads Health Connect', async () => {
  await tap(/^skip for now$/i, 60, true);
  await tap(/^connect$/i);
  await until('the reading', () => /FoodDiary: read \d+ days/.test(logs()));
  return /read \d+ days.*/.exec(logs())[0];
});
await sleep(2000);
shot('12-release');
await check('another app can read that version too', async () => { const s = await otherApp('12-other-app'); open(); return `${s.days} days`; });
await check('and its days, while it is closed', async () => {
  const s = await asks('/days');
  open();
  // The phone's clock was moved to the next day above.
  if (s.count < 1 || s.rows.at(-1).date !== key(-1)) throw new Error(JSON.stringify(s));
  return `${s.count} days`;
});
await check('it draws a widget', async () => {
  await tap(/^settings$/i);
  await tap(/^display$/i);
  await tap(/^add whole day to the home screen$/i, 60, true);
  await tap(/^add (automatically|to home screen)$/i);
  await home();
  await until('the widget', () => spoken().length > 0);
  shot('13-release-widget');
  if (/a widget could not be drawn/.test(logs())) throw new Error('see the log');
});
await check('nothing crashed', async () => { if (CRASH.test(adb('logcat', '-d'))) throw new Error('the app crashed or hung'); });

clearLog();
writeFileSync(`${out}/log.txt`, kept);
if (wrong.length > 0) {
  console.log(kept.split('\n').filter((l) => /FoodDiary|AndroidRuntime|chromium|AppWidget/.test(l)).slice(-200).join('\n'));
  console.error(`\n${wrong.length} wrong:\n- ${wrong.join('\n- ')}`);
  process.exit(1);
}
say('all good');
process.exit(0);
