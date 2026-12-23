/** The text over a photo that is on its way. With onRetry, the photo did not arrive. */
export function Developing({ onRetry }: { onRetry?: () => void }) {
  if (!onRetry) return <p className="developing">Developing the photo…</p>;
  return (
    <div className="developing failed" role="alert">
      <p>This photo did not load. Check your connection, then try again.</p>
      <button type="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
