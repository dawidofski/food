/** Marks figures DeepSeek worked out, as opposed to a measured database, a packet or a public product list. */
export default function EstimateBadge({ part = false }: { /** Only some of the figures are: a scanned product with gaps filled in, or a batch with an estimated food in it. */ part?: boolean }) {
  return (
    <span
      data-testid="ai-estimate"
      title={`${part ? 'Some of these' : 'These'} numbers are an estimate by DeepSeek, an AI. Nobody measured them.`}
      className="ml-1 inline-block rounded border border-dashed border-amber-700 dark:border-amber-500 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 align-middle text-xs font-medium text-amber-950 dark:text-amber-200"
    >
      {part ? 'Partly an AI estimate' : 'AI estimate'}
    </span>
  );
}
