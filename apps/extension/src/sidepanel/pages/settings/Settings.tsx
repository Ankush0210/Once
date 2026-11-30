// Settings (card E11, LLD §11.7): account (Google sign-in keeps the anonymous uid), cloud AI quota used, export all
// local data as JSON, and clear it (with confirmation).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DEFAULT_POLICY } from '@once/ai';
import { Badge, Button, Card, ConfirmDialog, QuotaMeter, Skeleton } from '@once/ui';
import { chromeQuotaStore } from '../../../shared/quota-store';
import { useServices, type StoreApi } from '../../state/services';
import { SignInGoogle, signOutAccount, useAccount } from '../store/account';
import { NoStore } from '../store/common';
import { clearData, exportData, installedRecipes, quotaUsage, saveFile, type QuotaRow } from './data';
import '../store/store.css';

function AccountCard({ store }: { store: StoreApi }) {
  const account = useAccount(store);
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Account" headingLevel={2}>
      {!account ? <p className="once-muted">Not signed in yet.</p> : (
        <>
          <p>
            {account.google ? <Badge tone="success">Google account</Badge> : <Badge tone="neutral">Guest</Badge>}{' '}
            <strong>{account.name}</strong>
          </p>
          <p className="once-muted">Account id <code>{account.uid}</code>{account.admin ? ' · admin' : ''}</p>
          {account.admin && <p><Link to="/admin">Open the admin view</Link></p>}
          <p><Link to={`/profile/${account.uid}`}>Your creator profile</Link></p>
        </>
      )}
      {account?.google
        ? <Button disabled={busy} onClick={() => { setBusy(true); void signOutAccount(store).finally(() => setBusy(false)); }}>Sign out</Button>
        : <SignInGoogle store={store} why="Sign in with Google to buy, review and publish. Your installs and history stay on this device." />}
    </Card>
  );
}

function QuotaCard() {
  const { studio } = useServices();
  const [rows, setRows] = useState<QuotaRow[] | null>(null);
  useEffect(() => {
    let live = true;
    const limits = studio?.policy().quotas ?? DEFAULT_POLICY.quotas;
    const quota = studio?.quota ?? chromeQuotaStore(() => limits);
    void installedRecipes().then((inst) => quotaUsage(quota, limits, inst)).then(
      (r) => { if (live) setRows(r); },
      () => { if (live) setRows([]); },
    );
    return () => { live = false; };
  }, [studio]);
  return (
    <Card title="Cloud AI quota used" headingLevel={2}>
      <p className="once-muted">Cloud calls always ask first. These limits are counted on this device.</p>
      {rows ? rows.map((r) => <QuotaMeter key={r.id} label={r.label} used={r.used} limit={r.limit} />) : <Skeleton lines={2} label="Loading quota" />}
    </Card>
  );
}

function DataCard() {
  const { toasts } = useServices();
  const [confirming, setConfirming] = useState(false);
  const doExport = async () => {
    const { json, filename } = await exportData();
    saveFile(json, filename);
    toasts.show(`Exported ${filename}.`, { tone: 'success' });
  };
  const doClear = async () => {
    setConfirming(false);
    try {
      await clearData();
      toasts.show('All local data was cleared.', { tone: 'success' });
    } catch (e) {
      toasts.show(`Could not clear data: ${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };
  return (
    <Card title="Your data" headingLevel={2}>
      <p>Installed automations, settings, run history, the inbox and Studio drafts live on this device.</p>
      <div className="once-row">
        <Button onClick={() => void doExport()}>Export data (JSON)</Button>
        <Button variant="danger" onClick={() => setConfirming(true)}>Clear all data</Button>
      </div>
      <ConfirmDialog
        open={confirming} title="Clear all local data?" confirmLabel="Clear everything"
        onConfirm={() => void doClear()} onCancel={() => setConfirming(false)}
      >
        This removes every installed automation and its schedule, your run history, inbox, drafts and screenshots on
        this device. It can&apos;t be undone. Export first if you want a copy.
      </ConfirmDialog>
    </Card>
  );
}

export function Settings() {
  const { store, storeReason } = useServices();
  return (
    <section className="sp-page st-page">
      <h1>Settings</h1>
      {store ? <AccountCard store={store} /> : <NoStore reason={storeReason ?? 'The store is not connected in this build.'} />}
      <QuotaCard />
      <DataCard />
    </section>
  );
}
