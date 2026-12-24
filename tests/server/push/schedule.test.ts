import { describe, it, expect, beforeEach } from 'vitest';
import { makeTestDb } from '../../helpers/db';
import { recomputeNextPush } from '../../../src/lib/server/push/schedule';
import { deleteEntry, getEntryForBabyDate, upsertEntry } from '../../../src/lib/server/sleep-entries';
import { isNull, and, eq } from 'drizzle-orm';
import * as schema from '../../../src/lib/server/db/schema';

function seed(tdb: ReturnType<typeof makeTestDb>) {
  const t = Math.floor(Date.now() / 1000);
  const u = Number(tdb.sqlite.prepare("INSERT INTO users (email, password_hash, is_admin, created_at, updated_at) VALUES ('a@x', 'x', 0, ?, ?)").run(t, t).lastInsertRowid);
  // birth date such that the baby is in the 6-9 month bracket TODAY:
  // 6 months ago = today - 180 days approx
  const birth = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
  // Pin baby.timezone to the test host's process TZ so that wake_time HH:MM
  // values built from `new Date().getHours()` (process TZ) get interpreted
  // consistently by recomputeNextPush. Without this, CI hosts on UTC and
  // dev hosts on local TZ would compute fire_at against the user default
  // (Europe/Paris) and the existing "fire_at must be in the future" checks
  // would flip sign depending on which side of Paris the host sits.
  const hostTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const b = Number(tdb.sqlite.prepare("INSERT INTO babies (user_id, name, birth_date, timezone, created_at, updated_at) VALUES (?, 'L', ?, ?, ?, ?)").run(u, birth, hostTz, t, t).lastInsertRowid);
  return { userId: u, babyId: b };
}

function pendingFor(tdb: ReturnType<typeof makeTestDb>, babyId: number) {
  return tdb.db.select().from(schema.scheduledPushes)
    .where(and(
      eq(schema.scheduledPushes.babyId, babyId),
      isNull(schema.scheduledPushes.firedAt),
      isNull(schema.scheduledPushes.cancelledAt)
    ))
    .all();
}

function allFor(tdb: ReturnType<typeof makeTestDb>, babyId: number) {
  return tdb.db.select().from(schema.scheduledPushes)
    .where(eq(schema.scheduledPushes.babyId, babyId))
    .all();
}

describe('recomputeNextPush', () => {
  let tdb: ReturnType<typeof makeTestDb>;
  let babyId: number;
  beforeEach(() => {
    tdb = makeTestDb();
    babyId = seed(tdb).babyId;
  });

  // Use a wake_time that's "now-ish" so fire_at is in the future for today.
  // Picking 23:50 of today is risky around midnight, so we use a date that's
  // strictly the future from "fire_at calculation" perspective.
  it('inserts a pending row when wake_time is the only event', () => {
    const today = new Date().toISOString().slice(0, 10);
    // Set wake to one minute from now, so fire_at = now + 1 + 135 min = ~2h16 in the future
    const now = new Date();
    const wakeMin = now.getHours() * 60 + now.getMinutes() + 1;
    const hh = String(Math.floor(wakeMin / 60) % 24).padStart(2, '0');
    const mm = String(wakeMin % 60).padStart(2, '0');
    const wakeTime = `${hh}:${mm}`;

    upsertEntry(tdb.db, babyId, today, { wakeTime });
    recomputeNextPush(tdb.db, babyId);

    const pending = pendingFor(tdb, babyId);
    expect(pending.length).toBe(1);
    expect(pending[0].kind).toBe('wake_window_exceeded');
    expect(pending[0].fireAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('cancels prior pending and inserts new one when nap1 ends', () => {
    const today = new Date().toISOString().slice(0, 10);
    // Use times that produce a future fire_at: nap1End at now+1min → fire = now+1+165
    const now = new Date();
    const wakeMin = now.getHours() * 60 + now.getMinutes() - 60; // wake an hour ago
    const wakeHH = String(Math.max(0, Math.floor(wakeMin / 60)) % 24).padStart(2, '0');
    const wakeMM = String(((wakeMin % 60) + 60) % 60).padStart(2, '0');
    const nap1Min = now.getHours() * 60 + now.getMinutes() + 1;
    const nap1EndHH = String(Math.floor(nap1Min / 60) % 24).padStart(2, '0');
    const nap1EndMM = String(nap1Min % 60).padStart(2, '0');

    upsertEntry(tdb.db, babyId, today, { wakeTime: `${wakeHH}:${wakeMM}` });
    recomputeNextPush(tdb.db, babyId);

    upsertEntry(tdb.db, babyId, today, { nap1Start: '08:00', nap1End: `${nap1EndHH}:${nap1EndMM}` });
    recomputeNextPush(tdb.db, babyId);

    expect(pendingFor(tdb, babyId).length).toBe(1); // at most one active
    const cancelled = allFor(tdb, babyId).filter(r => r.cancelledAt !== null);
    expect(cancelled.length).toBeGreaterThanOrEqual(1);
  });

  it('replaces the wake-window alert with a long-nap alert while a nap is in progress', () => {
    tdb.sqlite.prepare("UPDATE babies SET timezone = 'Europe/Paris' WHERE id = ?").run(babyId);
    const date = '2099-06-15';
    upsertEntry(tdb.db, babyId, date, { wakeTime: '07:00' });
    expect(pendingFor(tdb, babyId).map(r => r.kind)).toEqual(['wake_window_exceeded']);

    upsertEntry(tdb.db, babyId, date, { nap1Start: '09:00' });

    const pending = pendingFor(tdb, babyId);
    expect(pending.map(r => r.kind)).toEqual(['nap_too_long']);
    // 09:00 Paris (UTC+2) + 4 h = 11:00 UTC
    expect(pending[0].fireAt).toBe(Date.UTC(2099, 5, 15, 11, 0, 0) / 1000);
  });

  it.each([
    ['long-nap', { wakeTime: '07:00', nap1Start: '09:00' }],
    ['wake-window', { wakeTime: '07:00' }]
  ])('keeps the %s alert when another day is edited', (_label, patch) => {
    upsertEntry(tdb.db, babyId, '2099-06-15', patch);
    const [before] = pendingFor(tdb, babyId);

    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    upsertEntry(tdb.db, babyId, twoDaysAgo, { bedtime: '20:00' });

    const after = pendingFor(tdb, babyId);
    expect(after.map(r => [r.kind, r.fireAt])).toEqual([[before.kind, before.fireAt]]);
  });

  it('cancels the alert when its day is deleted', () => {
    upsertEntry(tdb.db, babyId, '2099-06-15', { nap1Start: '09:00' });
    deleteEntry(tdb.db, getEntryForBabyDate(tdb.db, babyId, '2099-06-15')!.id);
    expect(pendingFor(tdb, babyId).length).toBe(0);
  });

  it('cancels the long-nap alert when the nap ends', () => {
    const date = '2099-06-15';
    upsertEntry(tdb.db, babyId, date, { wakeTime: '07:00', nap1Start: '09:00' });
    upsertEntry(tdb.db, babyId, date, { nap1End: '10:00' });
    expect(pendingFor(tdb, babyId).map(r => r.kind)).not.toContain('nap_too_long');
  });

  it('follows a corrected nap start', () => {
    const date = '2099-06-15';
    upsertEntry(tdb.db, babyId, date, { wakeTime: '07:00', nap1Start: '09:00' });
    const before = pendingFor(tdb, babyId)[0].fireAt;
    upsertEntry(tdb.db, babyId, date, { nap1Start: '09:30' });
    const pending = pendingFor(tdb, babyId);
    expect(pending.length).toBe(1);
    expect(pending[0].fireAt - before).toBe(30 * 60);
  });

  it('schedules the long-nap alert even without a wake time, and past midnight', () => {
    tdb.sqlite.prepare("UPDATE babies SET timezone = 'UTC' WHERE id = ?").run(babyId);
    upsertEntry(tdb.db, babyId, '2099-06-15', { nap1Start: '21:00' });
    const pending = pendingFor(tdb, babyId);
    expect(pending.length).toBe(1);
    expect(pending[0].fireAt).toBe(Date.UTC(2099, 5, 16, 1, 0, 0) / 1000);
  });

  it('does not schedule a long-nap alert once the 4 h are already past', () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    upsertEntry(tdb.db, babyId, twoDaysAgo, { wakeTime: '07:00', nap1Start: '09:00' });
    expect(pendingFor(tdb, babyId).length).toBe(0);
  });

  it('cancels pending when bedtime is saved', () => {
    const today = new Date().toISOString().slice(0, 10);
    const now = new Date();
    const nap1Min = now.getHours() * 60 + now.getMinutes() + 1;
    const nap1EndHH = String(Math.floor(nap1Min / 60) % 24).padStart(2, '0');
    const nap1EndMM = String(nap1Min % 60).padStart(2, '0');

    upsertEntry(tdb.db, babyId, today, { wakeTime: '07:00', nap1Start: '08:00', nap1End: `${nap1EndHH}:${nap1EndMM}` });
    recomputeNextPush(tdb.db, babyId);
    expect(pendingFor(tdb, babyId).length).toBe(1);

    upsertEntry(tdb.db, babyId, today, { bedtime: '20:00' });
    recomputeNextPush(tdb.db, babyId);

    expect(pendingFor(tdb, babyId).length).toBe(0);
  });

  it('does not insert when fire_at is in the past (editing yesterday)', () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    upsertEntry(tdb.db, babyId, yesterday, { wakeTime: '07:00' });
    recomputeNextPush(tdb.db, babyId);

    expect(pendingFor(tdb, babyId).length).toBe(0);
  });

  it('produces at most one pending row across multiple successive recomputes', () => {
    const today = new Date().toISOString().slice(0, 10);
    const now = new Date();
    const wakeMin = now.getHours() * 60 + now.getMinutes() + 1;
    const wakeHH = String(Math.floor(wakeMin / 60) % 24).padStart(2, '0');
    const wakeMM = String(wakeMin % 60).padStart(2, '0');

    upsertEntry(tdb.db, babyId, today, { wakeTime: `${wakeHH}:${wakeMM}` });
    recomputeNextPush(tdb.db, babyId);
    recomputeNextPush(tdb.db, babyId);
    recomputeNextPush(tdb.db, babyId);
    expect(pendingFor(tdb, babyId).length).toBe(1);
  });

  it('honours baby.timezone when computing fire_at (America/Guadeloupe, UTC-4)', () => {
    // Lock the age bracket to 6-9 mois (firstAwakeWindowMin = 135) regardless
    // of the futureDate chosen below — without this, a far-future date would
    // age the baby past every bracket and silently pick a different window.
    tdb.sqlite.prepare("UPDATE babies SET timezone = 'America/Guadeloupe', age_override_months = 7 WHERE id = ?").run(babyId);

    const futureDate = '2099-06-15';
    upsertEntry(tdb.db, babyId, futureDate, { wakeTime: '07:00' });
    recomputeNextPush(tdb.db, babyId);

    const pending = pendingFor(tdb, babyId);
    expect(pending.length).toBe(1);
    // 07:00 Guadeloupe (UTC-4) + 135 min = 09:15 Guadeloupe = 13:15 UTC.
    const expected = Math.floor(Date.UTC(2099, 5, 15, 13, 15, 0) / 1000);
    expect(pending[0].fireAt).toBe(expected);
  });

  it('falls back to user.timezone when baby.timezone is null', () => {
    tdb.sqlite.prepare("UPDATE babies SET timezone = NULL, age_override_months = 7 WHERE id = ?").run(babyId);
    tdb.sqlite.prepare("UPDATE users SET timezone = 'America/Guadeloupe' WHERE id = (SELECT user_id FROM babies WHERE id = ?)").run(babyId);

    const futureDate = '2099-06-15';
    upsertEntry(tdb.db, babyId, futureDate, { wakeTime: '07:00' });
    recomputeNextPush(tdb.db, babyId);

    const pending = pendingFor(tdb, babyId);
    expect(pending.length).toBe(1);
    const expected = Math.floor(Date.UTC(2099, 5, 15, 13, 15, 0) / 1000);
    expect(pending[0].fireAt).toBe(expected);
  });

  it('does not schedule a push when extras beyond ageParams.naps are already logged', () => {
    // Force the bracket to 3 expected naps so logging 5 naps (slots 1-5) puts
    // us past the bracket count. The "stop reminding" guard at
    // nextNapIdx >= ageParams.naps must hold even when more nap slots exist.
    tdb.sqlite.prepare("UPDATE babies SET age_override_months = 7 WHERE id = ?").run(babyId);

    const today = new Date().toISOString().slice(0, 10);
    upsertEntry(tdb.db, babyId, today, {
      wakeTime: '07:00',
      nap1Start: '09:00', nap1End: '09:30',
      nap2Start: '11:00', nap2End: '11:30',
      nap3Start: '13:00', nap3End: '13:30',
      nap4Start: '15:00', nap4End: '15:30',
      nap5Start: '17:00', nap5End: '17:30'
    });
    recomputeNextPush(tdb.db, babyId);

    expect(pendingFor(tdb, babyId).length).toBe(0);
  });

  it('uses entry.timezone override when set', () => {
    tdb.sqlite.prepare("UPDATE babies SET timezone = 'Europe/Paris', age_override_months = 7 WHERE id = ?").run(babyId);

    const futureDate = '2099-06-15';
    upsertEntry(tdb.db, babyId, futureDate, { wakeTime: '07:00', timezone: 'America/Guadeloupe' });
    recomputeNextPush(tdb.db, babyId);

    const pending = pendingFor(tdb, babyId);
    expect(pending.length).toBe(1);
    // entry.timezone (Guadeloupe) must win over baby.timezone (Paris).
    const expected = Math.floor(Date.UTC(2099, 5, 15, 13, 15, 0) / 1000);
    expect(pending[0].fireAt).toBe(expected);
  });
});
