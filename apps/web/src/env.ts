// Build-time settings for the web store (Vite env). Everything has a local default.
export interface WebEnv {
  /** The extension id for externally_connectable messages; unset means "Get the extension" only. */
  extensionId?: string;
  /** Where "Get the extension" points (the release zip and install steps). */
  extensionUrl: string;
  /** Dev and test builds: localhost URLs pass the validator (VITE_ALLOW_LOCALHOST=1, passed as ALLOW_LOCALHOST). */
  allowLocalhost: boolean;
  /** Dev server: mounts the UI gallery at /ui. */
  dev: boolean;
}

type Env = Record<string, string | boolean | undefined>;

export function webEnv(env: Env): WebEnv {
  const s = (k: string) => (typeof env[k] === 'string' && (env[k] as string).trim()) || undefined;
  const id = s('VITE_EXTENSION_ID');
  return {
    ...(id ? { extensionId: id } : {}),
    extensionUrl: s('VITE_EXTENSION_URL') ?? '/get-extension',
    allowLocalhost: env.ALLOW_LOCALHOST === '1' || env.ALLOW_LOCALHOST === true,   // VITE_ALLOW_LOCALHOST
    dev: env.DEV === true,
  };
}
