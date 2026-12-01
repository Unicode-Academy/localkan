/** Starting and finishing a card: shared by the API (your clicks), routines and auto-finish. */
import { ANSWER_FILE, PLAN_FILE, PLAN_TEXT_MAX, addedText, mergeUsage, type Card, type FinishAction, type Project } from '@localkan/protocol';
import { newDeploy } from './deploy.ts';
import type { Hub } from './hub.ts';
import type { CardOwner, Store } from './store.ts';

/** Appended to the task of a scheduled card: nobody is there to answer. */
export const UNATTENDED_NOTE =
  '\n\n(This task runs on a schedule with nobody watching. Do not ask questions or wait for confirmation: make reasonable decisions yourself and explain them in your report. If there is nothing to do, change nothing and say so.)';

export class CardOps {
  private readonly store: Store;
  private readonly hub: Hub;

  constructor(store: Store, hub: Hub) {
    this.store = store;
    this.hub = hub;
  }

  push(userId: string, card: Card | null) {
    if (card) this.hub.sendToUser(userId, { type: 'card.updated', card });
    return card;
  }

  /** A file the card's agent wrote (the plan, the answer), read from its worktree; null when
   *  there is none or the worktree cannot be read (closing goes on either way). */
  async readAgentFile(deviceId: string, cardId: string, file: string): Promise<string | null> {
    try {
      const diff = await this.hub.request(deviceId, 'card.diff', { cardId }, 60_000);
      const text = addedText(diff.patch, file)?.trim();
      return text ? text.slice(0, PLAN_TEXT_MAX) : null;
    } catch (err) {
      console.warn(`${file} of card ${cardId} not kept: ${(err as Error).message}`);
      return null;
    }
  }

  /** The card a new one continues from, as the bridge needs it. */
  async parentRef(card: Card, deviceId: string) {
    if (!card.parentCardId) return null;
    const r = await this.store.cardBrief(card.parentCardId);
    if (!r) return null;
    if (r.mode !== 'ask') return { cardId: r._id, title: r.title, branch: r.branch ?? null };
    // A question card: the new card acts on its answer. It changed no code, so the new card
    // starts from the base branch; the answer is kept on it once done, or still in its worktree.
    const answer = r.answerText ?? (r.status !== 'done' && r.branch ? await this.readAgentFile(deviceId, r._id, ANSWER_FILE) : null);
    return { cardId: r._id, title: r.title, branch: null, question: r.prompt?.trim() || r.title, answer };
  }

  /** Hand a To Do card to its agent. Throws (and puts the card back in To Do) on failure. */
  async start(owned: CardOwner, project: Project): Promise<Card | null> {
    const { card, deviceId, repoPath, userId } = owned;
    this.push(userId, await this.store.updateCard(card.id, { status: 'in_progress', runState: 'starting', error: null, summary: null, pr: null }));
    try {
      await this.hub.request(deviceId, 'card.start', {
        cardId: card.id,
        projectId: card.projectId,
        repoPath,
        title: card.title,
        prompt: card.prompt + (card.routineId ? UNATTENDED_NOTE : ''),
        agent: card.agent,
        model: card.model,
        effort: card.effort,
        lean: project.leanAgents,
        mode: card.mode,
        attachments: card.attachments.map(({ id, name, mime }) => ({ id, name, mime })),
        parent: await this.parentRef(card, deviceId),
        git: project.git,
        repoGit: project.repoGit,
      });
    } catch (err) {
      this.push(userId, await this.store.updateCard(card.id, { status: 'todo', runState: 'failed', error: (err as Error).message }));
      throw err;
    }
    return this.store.getCard(card.id);
  }

  /** Close a card the given way (commit, PR, merge, discard…). */
  async finish(owned: CardOwner, project: Project, action: FinishAction, commitMessage?: string): Promise<Card | null> {
    const { card, deviceId, userId } = owned;
    // A plan or an answer lives in the card's worktree, which finishing removes: keep it on the
    // card first, so it can still be read (and a plan imported) from Done.
    if (card.mode === 'plan') {
      const planText = await this.readAgentFile(deviceId, card.id, PLAN_FILE);
      if (planText) await this.store.updateCard(card.id, { planText });
    }
    if (card.mode === 'ask') {
      const answerText = await this.readAgentFile(deviceId, card.id, ANSWER_FILE);
      if (answerText) await this.store.updateCard(card.id, { answerText });
    }
    const res = await this.hub.request(
      deviceId,
      'card.finish',
      { cardId: card.id, action, commitMessage: commitMessage?.trim() || card.title, git: project.git, repoGit: project.repoGit },
      300_000,
    );
    const updated = await this.store.updateCard(card.id, {
      status: 'done',
      runState: 'idle',
      waiting: null,
      autoState: null,
      prUrl: res.prUrl ?? card.prUrl,
      ...(res.repos ? { repos: res.repos } : {}),
      ...(res.usage ? { usage: mergeUsage(await this.store.usageBase(card.id), res.usage) } : {}),
      // The agent's report stays; what finishing did goes beside it.
      summary: card.summary ?? res.message,
      outcome: res.message,
      // The merge reached GitHub: follow its Actions runs (CI, auto deploy).
      deploy: res.deploy?.length ? newDeploy(res.deploy) : null,
      error: null,
      preview: null,
      pr: null,
    });
    return this.push(userId, updated);
  }
}
