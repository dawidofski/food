import { ENTRY_TAGS, type EntryTag } from '@/types/diary';

const NAME: Record<EntryTag, string> = { snack: 'As a snack', sweet: 'Sweet', delivery: 'Delivery', 'eating out': 'Eating out', 'home cooked': 'Home cooked' };

/** Optional marks on an entry, each one tap. Those on without a tap are the app's guess and look like any other. */
export default function TagPicker({ value, onToggle, disabled = false }: { value: readonly EntryTag[]; onToggle: (tag: EntryTag, on: boolean) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Tags" className="flex flex-wrap gap-1">
      {ENTRY_TAGS.map((t) => {
        const on = value.includes(t);
        return (
          <button
            key={t}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(t, !on)}
            className={`min-h-11 rounded-full border px-3 text-sm disabled:opacity-50 ${on ? 'border-slate-900 bg-yolk-400 text-ink dark:border-slate-100' : 'border-slate-500'}`}
          >
            {NAME[t]}
          </button>
        );
      })}
    </div>
  );
}
