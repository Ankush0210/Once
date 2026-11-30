// reportListing (card C9, LLD §14.3). One open report per (uid, listing): reporting again updates it
// instead of adding to stats.reports, so one account can't sink a listing's rank.
import { CALLABLES, type ReportListingResponse } from '@once/store-client/types';
import { db, FieldValue } from './lib/admin';
import { fail } from './lib/errors';
import { assertNotBanned, callable } from './lib/guards';

export const reportId = (uid: string, recipeId: string): string => `${uid}_${recipeId}`;

export const reportListing = callable(
  { name: 'reportListing', schema: CALLABLES.reportListing.request },
  async ({ data, caller }): Promise<ReportListingResponse> => {
    const store = db();
    await assertNotBanned(store, caller.uid);
    const listingRef = store.collection('listings').doc(data.recipeId);
    const reportRef = store.collection('reports').doc(reportId(caller.uid, data.recipeId));

    await store.runTransaction(async (tx) => {
      const [listing, report] = await Promise.all([tx.get(listingRef), tx.get(reportRef)]);
      if (!listing.exists || listing.get('status') !== 'published') fail('NOT_FOUND', `No published listing "${data.recipeId}".`);
      const open = report.exists && report.get('status') === 'open';
      tx.set(reportRef, {
        recipeId: data.recipeId, uid: caller.uid, reason: data.reason, text: data.text, status: 'open',
        ...(open ? {} : { createdAt: FieldValue.serverTimestamp() }),
      }, { merge: true });
      if (!open) tx.update(listingRef, { 'stats.reports': FieldValue.increment(1) });
    });
    return { reportId: reportRef.id };
  },
);
