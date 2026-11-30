// /install/:id deep link (LLD §15): hands the install to the extension's side panel, or shows
// "Get the extension". Installing itself (permissions, inputs, configure, dry run) happens in the extension.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Card, PermissionList } from '@once/ui';
import type { ListingDetail } from '../api';
import { useDeps, useLoad } from '../context';
import { detectExtension, openInstallInExtension, type ExtensionStatus } from '../extension';
import { Status } from './common';

function Handoff({ d }: { d: ListingDetail }) {
  const { env, extension } = useDeps();
  const [status, setStatus] = useState<ExtensionStatus | 'checking'>('checking');
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const l = d.listing;
  useEffect(() => {
    let live = true;
    void detectExtension(env.extensionId, extension).then((s) => live && setStatus(s));
    return () => { live = false; };
  }, [env.extensionId, extension]);

  if (l.price.amount > 0 && !d.owned) {
    return <p className="web-notice">This is a paid recipe. <Link to={`/checkout/${l.id}`}>Buy it first (test mode)</Link>.</p>;
  }

  const open = async () => {
    const r = await openInstallInExtension(env.extensionId ?? '', l.id, extension);
    setResult(r.ok ? { ok: true, text: 'Continue in the Once side panel: check the permissions, fill in the inputs, then do a dry run.' } : { ok: false, text: r.error });
  };

  return (
    <>
      <Card title="It will ask for" headingLevel={2}>
        <PermissionList permissions={l.permissions} sites={l.sites} />
      </Card>
      {status === 'checking' && <p aria-live="polite">Looking for the Once extension…</p>}
      {status !== 'checking' && status.available && (
        <section aria-labelledby="h-open">
          <h2 id="h-open">Install with the extension</h2>
          <p>The Once extension{status.version ? ` ${status.version}` : ''} is installed in this browser.</p>
          <Button variant="primary" onClick={() => void open()}>Open in Once</Button>
          {result && <p role={result.ok ? 'status' : 'alert'}>{result.text}</p>}
        </section>
      )}
      {status !== 'checking' && !status.available && (
        <section aria-labelledby="h-get">
          <h2 id="h-get">Get the extension</h2>
          <p>Recipes install and run in the Once Chrome extension, so they can run on your device.</p>
          <p><a className="once-btn once-btn--primary" href={env.extensionUrl}>Get the Once extension</a></p>
          <p className="once-muted">{status.reason} After installing it, come back to this page.</p>
        </section>
      )}
    </>
  );
}

export function Install() {
  const { id = '' } = useParams();
  const { api } = useDeps();
  const [state, retry] = useLoad(() => api.listing(id), id);
  return (
    <>
      <h1>Install {state.status === 'ok' ? state.value.listing.title : 'recipe'}</h1>
      <Status state={state} retry={retry} notFound="This recipe isn't available">{(d) => <Handoff d={d} />}</Status>
    </>
  );
}

export function GetExtension() {
  return (
    <>
      <h1>Get the Once extension</h1>
      <ol className="web-steps">
        <li>Use Chrome 139 or newer on a desktop computer.</li>
        <li>Download the extension zip from the project's latest release and unzip it.</li>
        <li>Open <code>chrome://extensions</code>, turn on Developer mode, choose "Load unpacked" and pick the unzipped folder.</li>
        <li>For on-device AI, turn on the Gemini Nano flag described in the README. Without it, Once asks before using cloud AI.</li>
        <li>Come back to the store and press Install on any recipe.</li>
      </ol>
      <p><Link to="/">Back to the store</Link></p>
    </>
  );
}
