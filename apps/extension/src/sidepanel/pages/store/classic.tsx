// The side panel's home is the Once app (once.html): its store, publishing and Creator tab read the same store data as
// these older pages. They stay for the Studio's tools; this line says so and links back.
export const ONCE_STORE_HREF = 'once.html#/app/store';
export const ONCE_CREATOR_HREF = 'once.html#/app/creator';

export function ClassicNote({ href, label }: { href: string; label: string }) {
  return <p className="once-muted">Classic view, same store. <a href={href}>{label}</a></p>;
}
