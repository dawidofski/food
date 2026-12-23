import { useState } from 'react';
import BatchBuilder from './BatchBuilder';
import MyFoods from './MyFoods';
import Supplements from './Supplements';

export type FoodView = 'batches' | 'mine' | 'supplements';

const VIEWS: { id: FoodView; label: string }[] = [
  { id: 'batches', label: 'Batches' },
  { id: 'mine', label: 'My foods' },
  { id: 'supplements', label: 'Supplements' },
];

/** What the person keeps, rather than what they ate: food cooked in batches, foods they entered themselves, and supplements. */
export default function Food({ onLogPortion, reloadToken = 0, open = 'batches' }: { /** The view to start on. */ open?: FoodView; onLogPortion: (text: string) => void; /** Changes when something may have been logged, which takes portions out of a batch. */ reloadToken?: number }) {
  const [view, setView] = useState<FoodView>(open);
  return (
    <>
      <div role="group" aria-label="Food views" className="mx-auto grid w-full max-w-xl grid-cols-3 gap-1 px-4 pt-4">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}
            className={`min-h-12 rounded-lg border px-1 text-sm ${view === v.id ? 'border-slate-900 dark:border-slate-100 bg-slate-100 dark:bg-slate-800 font-semibold' : 'border-slate-300 dark:border-slate-700'}`}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === 'batches' && <BatchBuilder onLogPortion={onLogPortion} reloadToken={reloadToken} />}
      {view === 'mine' && <MyFoods />}
      {view === 'supplements' && <Supplements />}
    </>
  );
}
