import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  clearPublicLatestDatesCache,
  isFreshUnseenTimestamp,
  markPublicCategorySeen,
  PUB_SEEN_KEYS,
  PUBLIC_DATES_INVALIDATED_EVENT,
  readPublicLatestDatesCache,
  writePublicLatestDatesCache,
} from "@/lib/public-update-cache";

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, val);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
}

let dispatchedEvents: string[] = [];
const originalWindow = (globalThis as Record<string, unknown>).window;
const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
const originalSessionStorage = (globalThis as Record<string, unknown>).sessionStorage;

beforeEach(() => {
  dispatchedEvents = [];
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  (globalThis as Record<string, unknown>).localStorage = ls;
  (globalThis as Record<string, unknown>).sessionStorage = ss;
  (globalThis as Record<string, unknown>).window = {
    dispatchEvent: (ev: Event) => {
      dispatchedEvents.push(ev.type);
      return true;
    },
  };
});

afterEach(() => {
  (globalThis as Record<string, unknown>).window = originalWindow;
  (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
  (globalThis as Record<string, unknown>).sessionStorage = originalSessionStorage;
});

test("isFreshUnseenTimestamp shows red dot for new berita and clears after server timestamp is marked seen", () => {
  const oldIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const newIso = new Date(Date.now() - 10 * 1000).toISOString();

  // Never seen before -> true
  assert.equal(isFreshUnseenTimestamp(oldIso, PUB_SEEN_KEYS.berita), true);

  // User visits /berita -> marks oldIso seen
  markPublicCategorySeen(PUB_SEEN_KEYS.berita, oldIso);
  assert.equal(isFreshUnseenTimestamp(oldIso, PUB_SEEN_KEYS.berita), false);

  // New berita arrives (even if client clock were ahead, newIso > oldIso) -> true
  assert.equal(isFreshUnseenTimestamp(newIso, PUB_SEEN_KEYS.berita), true);

  // Older timestamp must never overwrite a newer seen timestamp
  markPublicCategorySeen(PUB_SEEN_KEYS.berita, newIso);
  markPublicCategorySeen(PUB_SEEN_KEYS.berita, oldIso);
  assert.equal(isFreshUnseenTimestamp(newIso, PUB_SEEN_KEYS.berita), false);
});

test("isFreshUnseenTimestamp ignores empty, invalid, or >7 days old timestamps", () => {
  const staleIso = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  assert.equal(isFreshUnseenTimestamp(null, PUB_SEEN_KEYS.berita), false);
  assert.equal(isFreshUnseenTimestamp("not-a-date", PUB_SEEN_KEYS.berita), false);
  assert.equal(isFreshUnseenTimestamp(staleIso, PUB_SEEN_KEYS.berita), false);
});

test("write/read/clearPublicLatestDatesCache manages sessionStorage and dispatches invalidation event", () => {
  const dates = {
    agenda: "2026-12-01T10:00:00.000Z",
    berita: "2026-12-03T10:00:00.000Z",
    artikel: null,
  };
  writePublicLatestDatesCache(dates);

  const cached = readPublicLatestDatesCache();
  assert.ok(cached);
  assert.equal(cached.berita, dates.berita);
  assert.equal(cached.agenda, dates.agenda);
  assert.equal(cached.artikel, null);

  clearPublicLatestDatesCache();
  assert.equal(readPublicLatestDatesCache(), null);
  assert.deepEqual(dispatchedEvents, [PUBLIC_DATES_INVALIDATED_EVENT]);
});
