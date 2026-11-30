// Content-script-local element handles (LLD §11.3): ids `h_<n>` held through WeakRefs, so the page can
// drop elements freely. Handles go stale when the element leaves the DOM or the URL changes (navigation).
// Outline candidate ids (`c<n>`) are kept here too, for `fingerprintOf(cid)` after an outline.

export class Handles {
  private next = 1;
  private byId = new Map<string, WeakRef<Element>>();
  private ids = new WeakMap<Element, string>();
  private cids = new Map<string, WeakRef<Element>>();
  private url: string;

  constructor(private readonly doc: Document) {
    this.url = this.href();
  }

  /** The handle id for `el`; the same element always gets the same id until navigation. */
  id(el: Element): string {
    this.checkUrl();
    const known = this.ids.get(el);
    if (known && this.byId.get(known)?.deref() === el) return known;
    const id = `h_${this.next++}`;
    this.byId.set(id, new WeakRef(el));
    this.ids.set(el, id);
    return id;
  }

  /** The live element behind a handle, or undefined if it is gone. */
  get(id: string): Element | undefined {
    this.checkUrl();
    const el = this.byId.get(id)?.deref();
    if (el?.isConnected) return el;
    this.byId.delete(id);
    return undefined;
  }

  /** Replaces the candidate map with the latest outline's. */
  setCandidates(map: Map<string, Element>): void {
    this.checkUrl();
    this.cids = new Map([...map].map(([cid, el]) => [cid, new WeakRef(el)]));
  }

  candidate(cid: string): Element | undefined {
    this.checkUrl();
    const el = this.cids.get(cid)?.deref();
    return el?.isConnected ? el : undefined;
  }

  /** Forgets every handle and candidate (navigation). */
  clear(): void {
    this.byId.clear();
    this.cids.clear();
    this.ids = new WeakMap();
    this.url = this.href();
  }

  get size(): number {
    return this.byId.size;
  }

  // The fragment is ignored: an in-page anchor isn't a navigation.
  private href(): string {
    return (this.doc.location?.href ?? '').replace(/#.*$/, '');
  }

  private checkUrl(): void {
    if (this.href() !== this.url) this.clear();
  }
}
