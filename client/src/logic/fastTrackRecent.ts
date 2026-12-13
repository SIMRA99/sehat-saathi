/**
 * Quick add: the last few numbers used for fast-track registration. Kept only in this browser's
 * localStorage; it is never sent anywhere.
 */
import { indianMobile } from './fastTrack';

export interface RecentPerson { phone: string; name?: string }
export type RecentStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const RECENT_KEY = 'saathi.fasttrack.recent';
const MAX_RECENT = 5;

export function loadRecent(storage: RecentStorage): RecentPerson[] {
  try {
    const raw = storage.getItem(RECENT_KEY);
    const data: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(data)) return [];
    const out: RecentPerson[] = [];
    for (const x of data) {
      const phone = indianMobile(typeof x?.phone === 'string' ? x.phone : '');
      if (!phone || out.some((p) => p.phone === phone)) continue;
      const name = typeof x.name === 'string' ? x.name.trim().slice(0, 60) : '';
      out.push(name ? { phone, name } : { phone });
    }
    return out.slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

function save(storage: RecentStorage, list: RecentPerson[]): RecentPerson[] {
  try { storage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* storage full or blocked: the list just is not kept */ }
  return list;
}

/** Newest first. A number already in the list moves to the top and keeps its name unless a new one is given. */
export function addRecent(storage: RecentStorage, person: RecentPerson): RecentPerson[] {
  const phone = indianMobile(person.phone);
  const list = loadRecent(storage);
  if (!phone) return list;
  const old = list.find((p) => p.phone === phone);
  const name = person.name?.trim().slice(0, 60) || old?.name;
  const entry: RecentPerson = name ? { phone, name } : { phone };
  return save(storage, [entry, ...list.filter((p) => p.phone !== phone)].slice(0, MAX_RECENT));
}

export function removeRecent(storage: RecentStorage, phone: string): RecentPerson[] {
  const n = indianMobile(phone);
  const list = loadRecent(storage);
  if (!n) return list;
  return save(storage, list.filter((p) => p.phone !== n));
}

/** 9000000001 -> "90000 00001". */
export function formatPhone(phone: string): string {
  const n = indianMobile(phone)?.slice(3) ?? phone;
  return /^\d{10}$/.test(n) ? `${n.slice(0, 5)} ${n.slice(5)}` : n;
}
