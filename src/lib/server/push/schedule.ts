import { eq, and, gte, isNull } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import * as schema from '../db/schema';
// Intentionally NOT importing getEntryForBabyDate from '../sleep-entries':
// sleep-entries.ts will call recomputeNextPush from upsertEntry (Task 6),
// so importing back from this module would create a circular dependency.
// We query the entry directly via Drizzle instead.
import { ageInMonths } from '../../sleep-calc';
import { paramsForAge } from '../../age-params';
import { parseHHMM, isValidHHMM } from '../../time';
import { resolveTimezone, localHHMMToEpoch } from '../../tz';
import type { PushKind } from './send';

type DB = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

/** A nap still open after this long was most likely never ended in the app. */
const LONG_NAP_SEC = 4 * 3600;

/** Cancel every pending push for this baby. Always safe to call. */
function cancelAllPending(db: DB, babyId: number): void {
  const t = Math.floor(Date.now() / 1000);
  db.update(schema.scheduledPushes)
    .set({ cancelledAt: t })
    .where(and(
      eq(schema.scheduledPushes.babyId, babyId),
      isNull(schema.scheduledPushes.firedAt),
      isNull(schema.scheduledPushes.cancelledAt)
    ))
    .run();
}

/**
 * After every sleep_entries write, rebuild the baby's pending pushes from
 * its recent days. All of them, not just the edited one: correcting
 * yesterday must not drop the alert of the nap running today.
 *
 * Days older than two days are skipped: whatever the timezone, their alerts
 * are already past.
 */
export function recomputeNextPush(db: DB, babyId: number): void {
  cancelAllPending(db, babyId);

  const baby = db.select().from(schema.babies)
    .where(eq(schema.babies.id, babyId))
    .all()[0];
  if (!baby) return;
  const user = db.select().from(schema.users)
    .where(eq(schema.users.id, baby.userId))
    .all()[0];

  const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const entries = db.select().from(schema.sleepEntries)
    .where(and(
      eq(schema.sleepEntries.babyId, babyId),
      gte(schema.sleepEntries.date, since)
    ))
    .all();
  for (const entry of entries) {
    // Resolve the baby's wall-clock timezone (entry override → baby default →
    // user default → Europe/Paris fallback). Without this, fire_at would be
    // computed in the process TZ and silently land in the past for any baby
    // outside the container's zone.
    scheduleForDay(db, baby, entry, resolveTimezone(entry.timezone, baby.timezone, user?.timezone ?? null));
  }
}

/**
 * Queue the next push of one day, if any. Rules:
 *  - if bedtime → no pending (day done)
 *  - if a nap is in progress → 'nap_too_long' at nap start + 4 h (pauses ignored)
 *  - if no wakeTime → no pending
 *  - if all expected naps taken → no pending
 *  - otherwise 'wake_window_exceeded' at lastEventTime + awakeWindow
 * A row is only inserted when its fire_at is in the future.
 */
function scheduleForDay(
  db: DB,
  baby: typeof schema.babies.$inferSelect,
  entry: typeof schema.sleepEntries.$inferSelect,
  effectiveTz: string
): void {
  const { date } = entry;
  if (entry.bedtime && isValidHHMM(entry.bedtime)) return;

  type Pair = { start: string | null; end: string | null };
  const pairs: Pair[] = [
    { start: entry.nap1Start, end: entry.nap1End },
    { start: entry.nap2Start, end: entry.nap2End },
    { start: entry.nap3Start, end: entry.nap3End },
    { start: entry.nap4Start, end: entry.nap4End },
    { start: entry.nap5Start, end: entry.nap5End },
    { start: entry.nap6Start, end: entry.nap6End },
    { start: entry.nap7Start, end: entry.nap7End },
    { start: entry.nap8Start, end: entry.nap8End }
  ];

  const openNap = pairs.find(p => p.start && isValidHHMM(p.start) && (!p.end || !isValidHHMM(p.end)));
  if (openNap?.start) {
    schedulePush(db, baby.id, 'nap_too_long', localHHMMToEpoch(date, openNap.start, effectiveTz) + LONG_NAP_SEC);
    return;
  }

  if (!entry.wakeTime || !isValidHHMM(entry.wakeTime)) return;

  const refDate = new Date(date + 'T12:00:00Z');
  const months = ageInMonths(baby.birthDate, baby.ageOverrideMonths ?? undefined, refDate);
  const ageParams = paramsForAge(months);

  let lastEventMinutes = parseHHMM(entry.wakeTime);
  let lastEventIndex = -1; // -1 = wake, 0..7 = after nap i

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    if (p.start && p.end && isValidHHMM(p.start) && isValidHHMM(p.end)) {
      lastEventMinutes = parseHHMM(p.end);
      lastEventIndex = i;
    }
  }

  // Next available nap slot (first empty).
  const nextNapIdx = pairs.findIndex(p => !p.start);
  if (nextNapIdx === -1) return;
  if (nextNapIdx >= ageParams.naps) return; // all expected naps taken

  const windowMin = lastEventIndex === -1 ? ageParams.firstAwakeWindowMin : ageParams.awakeWindowMin;
  const fireAtLocalMinutes = lastEventMinutes + windowMin;

  const hh = Math.floor(fireAtLocalMinutes / 60);
  const mm = fireAtLocalMinutes % 60;
  const fireAtHHMM = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  schedulePush(db, baby.id, 'wake_window_exceeded', localHHMMToEpoch(date, fireAtHHMM, effectiveTz));
}

function schedulePush(db: DB, babyId: number, kind: PushKind, fireAt: number): void {
  const now = Math.floor(Date.now() / 1000);
  if (fireAt <= now) return; // already past

  db.insert(schema.scheduledPushes).values({
    babyId,
    kind,
    fireAt,
    createdAt: now
  }).run();
}
