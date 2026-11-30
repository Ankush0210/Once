import { describe, expect, it } from 'vitest';
import { ImportedInstallSchema } from '../src/once/import-schema';

const inst = {
  id: 'inst-a', catalogId: 'custom', title: 'Polite reply', fields: {}, allowCloud: false, paused: false, createdAt: 1, state: {},
};
const listing = { id: 'polite-reply', version: '1.0.0', authorName: 'Demo Creator', price: { amount: 199, currency: 'USD' } };

describe('ImportedInstallSchema listing', () => {
  it('accepts an install from the store with its listing', () => {
    expect(ImportedInstallSchema.safeParse({ ...inst, listing }).success).toBe(true);
    expect(ImportedInstallSchema.safeParse(inst).success).toBe(true);
  });

  it('refuses a listing with a bad id, price, currency or extra key', () => {
    for (const bad of [
      { ...listing, id: 'Not An Id' },
      { ...listing, price: { amount: 100_001, currency: 'USD' } },
      { ...listing, price: { amount: 1.5, currency: 'USD' } },
      { ...listing, price: { amount: 100, currency: 'EUR' } },
      { ...listing, card: '4242' },
    ]) expect(ImportedInstallSchema.safeParse({ ...inst, listing: bad }).success).toBe(false);
  });
});
