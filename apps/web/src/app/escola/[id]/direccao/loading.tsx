// Honest loading for director area navigation: the click is registered
// immediately instead of leaving the previous screen frozen until the
// server preamble and workspace finish.
export default function DirectorLoading() {
  return (
    <div role="status" aria-label="A carregar" className="space-y-4 p-4 sm:p-6">
      <div className="h-8 w-56 animate-pulse rounded-lg bg-muted/50" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-muted/40" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-xl bg-muted/30" />
      <span className="sr-only">A carregar…</span>
    </div>
  );
}
