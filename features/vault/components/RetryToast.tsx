export interface Failure {
  action: string;
  reason: string;
  retry?: () => void;
}

export function RetryToast({ failure }: { failure: Failure | null }) {
  if (!failure) return null;
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-900/50 bg-red-950/30 px-3 py-2 text-sm text-red-300">
      <span>{failure.action} failed: {failure.reason}</span>
      {failure.retry && (
        <button type="button" onClick={failure.retry} className="rounded border border-red-800 px-2 py-1">Retry</button>
      )}
    </div>
  );
}
