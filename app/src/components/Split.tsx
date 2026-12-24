/** A small picture of a story: the old place on the left of the yellow line, and the new one on the right. */
export function Split({ id }: { id: string }) {
  // Safari starts the download at "src", so "loading" must stand before it.
  return <img loading="lazy" src={`/scenes/${id}/split.webp`} alt="" width={240} height={180} />;
}
