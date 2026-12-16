/// <reference types="vite/client" />

/** The build, for the About panel (vite.config.ts) */
declare const __ROCQ_WEB_BUILD__: {
  commit: string | null;
  date: string | null;
  built: string | null;
  vsrocq: { repository: string; version: string } | null;
  patches: string[];
};
