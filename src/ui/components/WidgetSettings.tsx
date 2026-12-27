import { useState } from 'react';
import { askApp } from '@/state/native';
import { refreshWidgets } from '@/ui/widgetDay';

const KINDS = [
  { id: 'day', name: 'Whole day', what: 'The dial, protein, carbs, fat, your score and a button to add food.' },
  { id: 'strip', name: 'Slim strip', what: 'One row: what is left, the day by meal and your score.' },
] as const;

/** Puts a widget on the home screen from inside the app, for a phone whose home screen allows it. */
export default function WidgetSettings() {
  const [note, setNote] = useState<string | null>(null);
  const add = async (id: string) => {
    setNote(null);
    await refreshWidgets();
    const asked = await askApp<boolean>('widget.pin', { kind: id }).catch(() => false);
    if (!asked) setNote('This home screen does not let an app add a widget. Hold an empty spot on the home screen, choose Widgets, then Food Diary.');
  };
  return (
    <section className="space-y-3 card">
      {KINDS.map((k) => (
        <div key={k.id} className="flex items-center justify-between gap-4">
          <p className="text-sm"><span className="block text-base font-semibold">{k.name}</span>{k.what}</p>
          <button type="button" aria-label={`Add ${k.name} to the home screen`} onClick={() => void add(k.id)} className="min-h-12 shrink-0 rounded-xl border border-slate-500 px-4 text-sm">Add</button>
        </div>
      ))}
      <p className="text-xs text-slate-600 dark:text-slate-400">They change when you change something here. If energy burned moves your energy target, they follow the next time you open the app. Your wallpaper shows through them. After you change it, open the app once, so that their lettering suits it.</p>
      {note && <p role="status" className="text-sm">{note}</p>}
    </section>
  );
}
