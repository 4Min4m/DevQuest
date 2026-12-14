/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The site's public address (`src/config/site.ts`); the committed `.env` holds the current one. */
  readonly VITE_SITE_URL?: string;
  /** Who serves this build (`hostingProvider` in `src/config/site.ts`), set by `vite.config.ts`. */
  readonly VITE_HOSTING_PROVIDER?: string;
}
