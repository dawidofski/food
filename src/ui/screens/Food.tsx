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
      <div className="mx-auto w-full max-w-xl px-4 pt-4"><div role="group" aria-label="Food views" className="segments">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}
          >
            {v.label}
          </button>
        ))}
      </div></div>
      {view === 'batches' && <BatchBuilder onLogPortion={onLogPortion} reloadToken={reloadToken} />}
      {view === 'mine' && <MyFoods />}
      {view === 'supplements' && <Supplements />}
    </>
  );
}
