type Props = {
  /** With this, the photo did not arrive, and the visitor can ask for it again. */
  onRetry?: () => void;
  /** The photo can still arrive. */
  slow?: boolean;
};

/** The text over a photo that is on its way. */
export function Developing({ onRetry, slow }: Props) {
  if (!onRetry) return <p className="developing">Developing the photo…</p>;
  return (
    <div className="developing failed" role="alert">
      <p>
        {slow
          ? "This photo is slow to arrive. Wait a little longer, or try again."
          : "This photo did not load. Check your connection, then try again."}
      </p>
      <button type="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
