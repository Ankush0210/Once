export interface ProvenanceProps {
  authorName: string;
  version: string;
  /** sha256 hex of the canonical recipe (LLD §3.5). */
  contentHash: string;
  firstPublishedAt?: Date | string | number;
  /** Set when this listing is a remix. */
  parent?: { id: string; version: string };
}

const formatDate = (d: Date | string | number) =>
  new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Who made it, which exact version, and since when: the facts that let buyers trust what they install. */
export function Provenance({ authorName, version, contentHash, firstPublishedAt, parent }: ProvenanceProps) {
  return (
    <dl className="once-prov">
      <dt>Author</dt>
      <dd>{authorName}</dd>
      <dt>Version</dt>
      <dd>{version}</dd>
      {firstPublishedAt !== undefined && (
        <>
          <dt>First published</dt>
          <dd>{formatDate(firstPublishedAt)}</dd>
        </>
      )}
      <dt>Content hash</dt>
      <dd><code title={contentHash}>{contentHash.slice(0, 12)}</code></dd>
      {parent && (
        <>
          <dt>Remix of</dt>
          <dd>{parent.id} {parent.version}</dd>
        </>
      )}
    </dl>
  );
}
