import { useState } from 'react';
import BehaviourHistory from './BehaviourHistory';
import Overview from './Overview';
import Patterns from './Patterns';
import WeightView from './WeightView';

type View = 'overview' | 'patterns' | 'weight' | 'history';
const VIEWS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'patterns', label: 'Patterns' },
  { id: 'weight', label: 'Weight' },
  { id: 'history', label: 'Warnings' },
];

/** What the person is working towards and how the last days went. The tab is called Goals and trends, so none of its views is. */
export default function TrendsTab({ reloadToken = 0, onConnect }: { reloadToken?: number; /** Opens Settings, where Hevy and Samsung Health are connected. */ onConnect?: () => void }) {
  const [view, setView] = useState<View>('overview');
  return (
    <>
      <div className="mx-auto w-full max-w-xl px-4 pt-4"><div role="group" aria-label="Trends views" className="segments">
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
      {view === 'overview' && <Overview reloadToken={reloadToken} onWeight={() => setView('weight')} {...(onConnect ? { onConnect } : {})} />}
      {view === 'patterns' && <Patterns reloadToken={reloadToken} />}
      {view === 'weight' && <WeightView />}
      {view === 'history' && <BehaviourHistory />}
    </>
  );
}
