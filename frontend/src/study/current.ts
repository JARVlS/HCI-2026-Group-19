import type { KeyValue } from '../lib/sync';
import { NO_STUDY, resolveStudy, scopedStorage, type Study } from './study';

/** This page's study and the storage that goes with it, read once when the app loads. */

const attempt = <T>(f: () => T): T | null => {
  try {
    return f() ?? null;
  } catch {
    return null;
  }
};

const browser = attempt(() => globalThis.localStorage);

export const study: Study = attempt(() => resolveStudy(new URLSearchParams(globalThis.location.search), browser)) ?? NO_STUDY;

/** localStorage for this participant; null when the browser has none (private mode, tests). */
export const studyStorage: KeyValue | null = browser && scopedStorage(browser, study);
