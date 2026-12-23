import { useEffect, useState } from 'react';
import { eraseEverything } from '@/data/db';
import { importAll } from '@/data/exportImport';
import { getLastExportAt } from '@/state/backupReminder';
import { downloadBackup } from '@/state/exportDownload';
import { isApp } from '@/state/native';
import { persistenceState, type PersistenceState } from '@/state/persistentStorage';
import AutoBackup from '@/ui/components/AutoBackup';

/** Backup (export and import), what this browser promises about keeping the data, and erase everything. */

const btn = 'min-h-11 rounded-xl border border-slate-500 px-4';
const section = 'space-y-3 card';

const fmtDate = (d: Date): string => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function BackupSettings({ onImported }: { onImported: () => void }) {
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [file, setFile] = useState<File | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Read at render rather than held in state, so the line is never stale: an export writes it, an erase removes
   * it. Each of those re-renders this section and the next read tells the truth.
   */
  const lastExport = getLastExportAt();

  const doExport = async () => {
    setBusy(true);
    try {
      const made = await downloadBackup();
      setMessage(made ? { kind: 'ok', text: isApp() ? 'Backup file saved where you chose.' : 'Backup file created. Keep it somewhere outside this browser.' } : null);
    } catch (err) {
      setMessage({ kind: 'error', text: `The backup could not be created: ${err instanceof Error ? err.message : 'unknown error'}.` });
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!file) return;
    if (mode === 'replace' && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setBusy(true);
    setConfirmReplace(false);
    try {
      const { added, skipped } = await importAll(file, mode);
      setMessage({ kind: 'ok', text: `Imported. ${added} added, ${skipped} already here and left as they were.` });
      setFile(null);
      onImported();
    } catch (err) {
      setMessage({ kind: 'error', text: `${err instanceof Error ? err.message : 'The import failed.'} Nothing was changed.` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="backup-h" className={section}>
      <h2 id="backup-h" className="text-lg font-semibold">Backup</h2>
      <p className="text-sm">
        {isApp()
          ? 'Everything is stored inside this app, on this phone only. Removing the app deletes it. '
          : 'Everything is stored in this browser only, and a browser can clear its own storage. '}
        Export a file now and then and keep it elsewhere. The file holds your diary (including deleted and corrected entries), your own foods, batches, saved meals, your
        daily health figures, your workouts and walks, your supplements and what you took, your profile and your settings. It does not include your DeepSeek or Hevy key.
      </p>
      <button type="button" disabled={busy} onClick={() => void doExport()} className={`${btn} disabled:opacity-50`}>Export everything</button>
      <p data-testid="last-copy" className="text-sm text-slate-700 dark:text-slate-300">
        {lastExport === null
          ? isApp() ? 'No copy has been made from this app yet. ' : 'No copy has been made from this browser yet. '
          : `A copy was last made on ${fmtDate(lastExport)}. `}
        {isApp()
          ? 'That is when the file was written. The app cannot tell whether it is still there.'
          : 'This records only that a file was built and handed to the browser: the app cannot tell whether it was saved, where it went, or whether it is still there.'}
      </p>

      <AutoBackup />

      <div className="space-y-2 border-t border-slate-300 dark:border-slate-700 pt-3">
        <label htmlFor="import-file" className="block text-sm font-medium">Import file</label>
        <input
          id="import-file"
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setConfirmReplace(false);
            setMessage(null);
          }}
          className="block w-full text-sm"
        />
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">How to import</legend>
          <label className="flex min-h-11 items-center gap-2 text-base">
            <input type="radio" name="import-mode" checked={mode === 'merge'} onChange={() => { setMode('merge'); setConfirmReplace(false); }} className="size-5" />
            Merge
          </label>
          <label className="flex min-h-11 items-center gap-2 text-base">
            <input type="radio" name="import-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} className="size-5" />
            Replace
          </label>
          <p className="text-sm">
            {mode === 'merge'
              ? 'Merge adds what is missing here. What is already on this device stays, except that a health figure typed by hand in the file replaces one that was only read here.'
              : 'Replace replaces everything on this device with the contents of the file.'}
          </p>
        </fieldset>
        {confirmReplace && (
          <p className="text-sm font-medium">This will replace your whole diary on this device with the file. Press the button again to confirm.</p>
        )}
        <button type="button" disabled={!file || busy} onClick={() => void run()} className={`${btn} disabled:opacity-50`}>
          Import
        </button>
      </div>
      {message && (message.kind === 'error'
        ? <p role="alert" className="text-sm text-red-800 dark:text-red-300">{message.text}</p>
        : <p role="status" className="text-sm">{message.text}</p>)}
    </section>
  );
}

/**
 * What this browser says about keeping the diary. The three sentences are the three answers the Storage API can
 * give and nothing more: granted, not granted, and "there is no API here to ask". A granted request is not a
 * guarantee either — iOS Safari grants persistence and still clears an unvisited site after about a week — so the
 * last line is true in all three cases and is the reason the Backup section exists.
 */
export function StorageSettings() {
  const [state, setState] = useState<PersistenceState | 'asking'>('asking');
  useEffect(() => {
    let live = true;
    void persistenceState().then((s) => {
      if (live) setState(s);
    });
    return () => {
      live = false;
    };
  }, []);

  const said: Record<PersistenceState, string> = {
    granted: 'This browser has agreed to keep this app’s data unless you delete it.',
    'not-granted': 'This browser has not promised to keep this app’s data, so it may remove it to free space.',
    unknown: 'This browser does not say whether it will keep this app’s data.',
  };

  if (isApp()) {
    return (
      <section aria-labelledby="storage-h" className={section}>
        <h2 id="storage-h" className="text-lg font-semibold">Where your diary is kept</h2>
        <p className="text-sm">
          Inside this app, on this phone. It is not in Chrome and not in your Google account. Removing the app, or clearing its
          storage in the phone&rsquo;s Settings, deletes it. A backup file is the only copy that outlives the app.
        </p>
      </section>
    );
  }
  return (
    <section aria-labelledby="storage-h" className={section}>
      <h2 id="storage-h" className="text-lg font-semibold">How this browser keeps your diary</h2>
      {state !== 'asking' && (
        <p data-testid="storage-promise" className="text-sm">{said[state]}</p>
      )}
      <p className="text-sm">
        Either way, clearing this browser&rsquo;s site data deletes the diary, and a phone browser may remove it
        when the app goes unused for a while. An exported file is the only copy that outlives this browser.
      </p>
    </section>
  );
}

export function EraseSettings({ onErased }: { onErased?: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const erase = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await eraseEverything();
      setDone(true);
      setConfirming(false);
      onErased?.();
    } catch (err) {
      // Never reported as success: part of the data may still be here.
      setConfirming(false);
      setError(
        `Erasing did not complete: ${err instanceof Error ? err.message : 'storage refused'}. Some of your data, such as your profile, may still be stored on this device. Do not treat this device as clean.`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="erase-h" className={`${section} border-2 border-red-300 dark:border-red-800`}>
      <h2 id="erase-h" className="text-lg font-semibold">Erase everything</h2>
      {!confirming ? (
        <>
          <p className="text-sm">Deletes your diary, your own foods, batches, saved meals, daily health figures, workouts, supplements, profile, weight log and settings from this device, including which file the automatic backup writes to. That file itself is left where it is.</p>
          <button type="button" onClick={() => { setConfirming(true); setDone(false); setError(null); }} className={btn}>Erase everything</button>
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-base font-medium">
            This permanently deletes your diary, your own foods, batches, saved meals, daily health figures, workouts, supplements, profile, weight log,
            goals, settings and your DeepSeek and Hevy keys from this device, and forgets which file the automatic backup writes to. It cannot be
            undone. The automatic backup file is NOT deleted — whatever was last written to it is still there, and importing it
            back is the way to undo this.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void erase()} className="min-h-12 rounded-xl bg-red-700 dark:bg-red-800 px-4 text-white disabled:opacity-50">
              Yes, erase everything
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="min-h-12 rounded-xl border border-slate-500 px-4">
              Cancel
            </button>
          </div>
        </div>
      )}
      {done && <p role="status" className="text-sm">Everything has been erased from this device.</p>}
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
    </section>
  );
}
