/**
 * Automation: routines (tasks a board runs by itself on a schedule) and auto-finish (what a
 * card does when its agent reports success, without waiting for a review).
 */
import { randomUUID } from 'node:crypto';
import type { Card, FinishAction, NotifyKind, Project, PushPayload, Routine, RoutineSchedule } from '@localkan/protocol';
import type { CardOps } from './cards.ts';
import type { Hub } from './hub.ts';
import type { CardEventName } from './push.ts';
import type { Store } from './store.ts';

/** How often due routines and PRs waiting for CI are checked. */
export const AUTOMATION_TICK_MS = 30_000;
/** A run missed by more than this (the server was down) is skipped, not run late. */
const LATE_MS = 6 * 3600_000;
/** A PR with no checks this long after the agent finished: merge it. */
const NO_CI_MS = 3 * 60_000;

// -- schedule -----------------------------------------------------------------

type Parts = { y: number; m: number; d: number; h: number; mi: number };

function zoned(t: number, tz: string): Parts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), mi: get('minute') };
}

/** The instant a wall-clock time in `tz` happens. */
function zonedToUtc(p: Parts, tz: string): number {
  const want = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const seen = zoned(t, tz);
    const diff = want - Date.UTC(seen.y, seen.m - 1, seen.d, seen.h, seen.mi);
    if (diff === 0) break;
    t += diff;
  }
  return t;
}

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The next time the schedule fires after `after`, or null when it never does. */
export function nextRun(s: RoutineSchedule, after: Date): Date | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.time);
  if (!m || !s.days.length || !validTimeZone(s.tz)) return null;
  const local = zoned(after.getTime(), s.tz);
  for (let i = 0; i <= 7; i++) {
    const day = new Date(Date.UTC(local.y, local.m - 1, local.d + i));
    if (!s.days.includes(day.getUTCDay())) continue;
    const t = zonedToUtc({ y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate(), h: Number(m[1]), mi: Number(m[2]) }, s.tz);
    if (t > after.getTime()) return new Date(t);
  }
  return null;
}

/** "01/12" in the routine's time zone, for the card titles. */
function dayLabel(t: Date, tz: string): string {
  const p = zoned(t.getTime(), tz);
  return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}`;
}

// -- automation ---------------------------------------------------------------

export class Automation {
  private readonly store: Store;
  private readonly hub: Hub;
  private readonly ops: CardOps;
  private readonly onCardEvent: (userId: string, event: CardEventName, card: Card) => void;
  private readonly notify: (userId: string, kind: NotifyKind, payload: PushPayload) => void;
  private busy = false;
  /** Cards being finished now, so a timer tick and a bridge update do not both do it. */
  private readonly finishing = new Set<string>();

  constructor(
    store: Store,
    hub: Hub,
    ops: CardOps,
    events: {
      onCardEvent: (userId: string, event: CardEventName, card: Card) => void;
      notify: (userId: string, kind: NotifyKind, payload: PushPayload) => void;
    },
  ) {
    this.store = store;
    this.hub = hub;
    this.ops = ops;
    this.onCardEvent = events.onCardEvent;
    this.notify = events.notify;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.runDue();
      for (const card of await this.store.cardsWaitingCi()) await this.checkCi(card);
    } catch (err) {
      console.error('automation:', (err as Error).message);
    } finally {
      this.busy = false;
    }
  }

  // -- routines ---------------------------------------------------------------

  private async runDue() {
    const now = new Date();
    for (const r of await this.store.dueRoutines(now)) {
      const due = r.nextRunAt ? Date.parse(r.nextRunAt) : now.getTime();
      // Move on to the next time first, so a crash mid-run never runs it twice.
      await this.store.updateRoutine(r.id, { nextRunAt: nextRun(r.schedule, now) });
      if (now.getTime() - due > LATE_MS) {
        await this.store.updateRoutine(r.id, { lastError: 'Đã bỏ lỡ lần chạy vì server không chạy vào giờ đó.' });
        continue;
      }
      await this.run(r).catch(() => {});
    }
  }

  /** Make the routine's card and hand it to the agent. `manual`: "Chạy ngay". */
  async run(r: Routine, manual = false): Promise<Card | null> {
    const project = await this.store.getProject(r.projectId);
    if (!project) throw new Error('Không thấy bảng của việc định kỳ.');
    try {
      if (project.status !== 'ready') throw new Error('Bảng chưa sẵn sàng (repo chưa được đăng ký với Orca).');
      if (!this.hub.isOnline(project.deviceId)) throw new Error('Máy chạy bridge đang offline.');
      // One run at a time: a run still working (or waiting for you) skips the next one.
      const prev = r.lastCardId ? await this.store.getCard(r.lastCardId) : null;
      if (!manual && prev && (prev.status === 'in_progress' || prev.status === 'needs_input'))
        throw new Error(`Lần chạy trước ("${prev.title}") chưa xong nên bỏ qua lần này.`);
      const id = randomUUID();
      await this.store.createCard({
        id,
        projectId: project.id,
        title: `${r.name} · ${dayLabel(new Date(), r.schedule.tz)}`,
        prompt: r.prompt,
        agent: r.agent,
        model: r.model,
        effort: r.effort,
        mode: r.mode,
        position: (await this.store.maxTodoPosition(project.id)) + 1,
        parentCardId: null,
        autoFinish: r.autoFinish,
        routineId: r.id,
      });
      await this.store.updateRoutine(r.id, { lastRunAt: new Date(), lastCardId: id, lastError: null });
      const owned = await this.store.getCardWithOwner(id);
      if (!owned) return null;
      this.ops.push(owned.userId, owned.card);
      return await this.ops.start(owned, project);
    } catch (err) {
      const reason = (err as Error).message;
      await this.store.updateRoutine(r.id, { lastError: reason });
      const userId = await this.store.projectUserId(project.id);
      if (!manual && userId) {
        this.notify(userId, 'failed', {
          kind: 'failed',
          title: `⚠ Việc định kỳ không chạy được: ${r.name}`,
          body: `${project.name} — ${reason}`,
          url: '/',
          tag: `routine-${r.id}`,
        });
      }
      throw err;
    }
  }

  // -- auto-finish --------------------------------------------------------------

  /** After a bridge update changed a card. */
  async onCardChanged(before: Card, after: Card) {
    if (after.autoFinish === 'off' || after.status !== 'review') return;
    const agentDone = before.status !== 'review' && after.runState === 'succeeded';
    if (agentDone) await this.autoFinish(after);
    else if (after.autoState === 'waiting_ci') await this.checkCi(after);
  }

  private async autoFinish(card: Card) {
    await this.guard(card, async (owned, project) => {
      if (card.mode !== 'act') return this.finish(owned, project, 'discard', 'auto_done', 'Đã tự đóng thẻ; câu trả lời được giữ lại.');
      if (!(await this.hasChanges(owned.deviceId, card.id)))
        return this.finish(owned, project, 'discard', 'auto_empty', 'Agent không thay đổi gì nên thẻ tự đóng, không merge.');
      const multi = card.repos.length > 0;
      switch (card.autoFinish) {
        case 'commit':
          return this.finish(owned, project, 'commit', 'auto_done');
        case 'pr':
          if (multi) throw new Error('Bảng nhiều repo chưa tự mở PR được; hãy chọn "Tự merge" hoặc "Tự commit".');
          return this.finish(owned, project, 'pr', 'auto_done');
        case 'merge': {
          if (multi) return this.finish(owned, project, 'ship', 'auto_done');
          const flow = card.pr ? 'pr' : project.git.flow;
          if (flow === 'pr') {
            // Merge once its CI passed: checked on every PR update and on the timer.
            const waiting = await this.store.updateCard(card.id, { autoState: 'waiting_ci' });
            this.ops.push(owned.userId, waiting);
            if (waiting) await this.checkCi(waiting);
            return;
          }
          return this.finish(owned, project, flow === 'push' ? 'merge_push' : 'merge', 'auto_done');
        }
      }
    });
  }

  private async checkCi(card: Card) {
    if (card.status !== 'review' || card.autoFinish !== 'merge') {
      if (card.autoState) await this.store.updateCard(card.id, { autoState: null });
      return;
    }
    const waited = Date.now() - Date.parse(card.statusAt);
    const checks = card.pr?.checks;
    if (checks && checks.failed > 0) {
      await this.guard(card, () => {
        throw new Error(`CI lỗi (${checks.failing.join(', ') || `${checks.failed} kiểm tra`}) nên chưa tự merge.`);
      });
      return;
    }
    const passed = !!checks && checks.total > 0 && checks.pending === 0;
    const noCi = (!checks || checks.total === 0) && waited > NO_CI_MS;
    if (passed || noCi) await this.guard(card, (owned, project) => this.finish(owned, project, 'merge_pr', 'auto_done'));
  }

  /** Run one auto-finish step; on failure the card stays for your review, with the reason. */
  private async guard(card: Card, step: (owned: NonNullable<Awaited<ReturnType<Store['getCardWithOwner']>>>, project: Project) => Promise<void> | void) {
    if (this.finishing.has(card.id)) return;
    this.finishing.add(card.id);
    const owned = await this.store.getCardWithOwner(card.id);
    try {
      if (!owned) return;
      const project = await this.store.getProject(owned.card.projectId);
      if (!project) return;
      await step(owned, project);
    } catch (err) {
      if (!owned) return;
      const failed = await this.store.updateCard(card.id, { autoState: null, error: `Chưa tự hoàn tất được: ${(err as Error).message}` });
      this.ops.push(owned.userId, failed);
      if (failed) this.onCardEvent(owned.userId, 'auto_failed', failed);
    } finally {
      this.finishing.delete(card.id);
    }
  }

  /** `outcome`: what to show instead of the bridge's words (for a close that is not a discard). */
  private async finish(
    owned: NonNullable<Awaited<ReturnType<Store['getCardWithOwner']>>>,
    project: Project,
    action: FinishAction,
    event: CardEventName,
    outcome?: string,
  ) {
    let done = await this.ops.finish(owned, project, action, owned.card.title);
    if (done && outcome) done = this.ops.push(owned.userId, await this.store.updateCard(done.id, { outcome }));
    if (done) this.onCardEvent(owned.userId, event, done);
  }

  /** The agent changed something besides Localkan's own notes. */
  private async hasChanges(deviceId: string, cardId: string): Promise<boolean> {
    const diff = await this.hub.request(deviceId, 'card.diff', { cardId }, 60_000);
    return diff.files.some((f) => !/(^|\/)\.localkan\//.test(f.path));
  }
}
