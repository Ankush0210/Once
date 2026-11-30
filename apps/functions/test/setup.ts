// Keeps expected logger output (fallback notices, handled failures) out of the test report.
import { vi } from 'vitest';
import { logger } from 'firebase-functions';

for (const level of ['debug', 'info', 'warn', 'error'] as const) vi.spyOn(logger, level).mockImplementation(() => {});
