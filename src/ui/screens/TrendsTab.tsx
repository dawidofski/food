import { useState } from 'react';
import BehaviourHistory from './BehaviourHistory';
import Overview from './Overview';
import WeightView from './WeightView';

type View = 'overview' | 'weight' | 'history';
const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'weight', label: 'Weight' },
  { id: 'history', label: 'Warnings' },
];

/** The views that look back. The tab is called Trends, so none of them is. */
export default function TrendsTab({ reloadToken = 0 }: { reloadToken?: number }) {
  const [view, setView] = useState<View>('overview');
  return (
    <>
      <div role="group" aria-label="Trends views" className="mx-auto grid w-full max-w-xl grid-cols-3 gap-1 px-4 pt-4">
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
      {view === 'overview' && <Overview reloadToken={reloadToken} onWeight={() => setView('weight')} />}
      {view === 'weight' && <WeightView />}
      {view === 'history' && <BehaviourHistory />}
    </>
  );
}
