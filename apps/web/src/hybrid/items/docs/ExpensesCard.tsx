// The installed card's line: how many expenses are saved on this device, a CSV download, and clearing the list
// (a delete, so it asks first).
import { Button, ConfirmDialog } from '@once/ui';
import { useState } from 'react';
import { OIcon } from '../../components/icons';
import { downloadText } from '../../ics';
import { clearExpenses, expensesCsv, formatTotal, useExpenses } from './expenses';

export function ExpensesCard() {
  const list = useExpenses();
  const [confirm, setConfirm] = useState(false);
  if (!list.length) return <p className="o-inst__meta">No expenses saved yet. Saved expenses stay on this device.</p>;
  const totals = new Map<string, number>();
  for (const e of list) totals.set(e.currency, (totals.get(e.currency) ?? 0) + e.total);
  return (
    <div>
      <p className="o-inst__meta">
        {list.length} {list.length === 1 ? 'expense' : 'expenses'} saved on this device · {[...totals].map(([c, t]) => `${formatTotal(t, c)} ${c}`).join(' · ')}
      </p>
      <p className="o-actions o-actions--solo">
        <Button size="sm" onClick={() => downloadText('expenses.csv', expensesCsv(list), 'text/csv')}><OIcon name="download" />Download CSV</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}><OIcon name="trash" />Clear list</Button>
      </p>
      <ConfirmDialog
        open={confirm} title="Clear saved expenses?" confirmLabel="Clear list"
        onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); clearExpenses(); }}
      >
        <p>All {list.length} saved expenses are deleted from this device. Download the CSV first to keep them.</p>
      </ConfirmDialog>
    </div>
  );
}
