// Emulator-only callable for the guard tests (card C3): App Check enforced even in the emulator, Google
// account required, 3 calls per hour. Not exported outside the emulator, so it is never deployed.
import { z } from 'zod';
import { isEmulator } from './lib/admin';
import { callable } from './lib/guards';

export const guardProbe = isEmulator()
  ? callable(
      {
        name: 'guardProbe',
        schema: z.object({}).strict(),
        auth: 'google',
        appCheck: 'always',
        rateLimit: { max: 3, windowMs: 3_600_000 },
      },
      async ({ caller }) => ({ uid: caller.uid }),
    )
  : undefined;
