// Shared contract between the Localkan web UI, the cloud server and the local bridge.
//
// The Rust bridge (apps/bridge/core/src/protocol.rs) mirrors the wire types in this file.
// Keep the two in sync: any change to BridgeMethods, BridgeEvents or the shapes they use
// must be made on both sides.

import type { CardUsage } from './usage.ts';

export * from './usage.ts';

/** Agent ids are Orca's: Orca launches each CLI (claude, agy, codex, grok) with its own flags. */
export const AGENTS = ['claude', 'antigravity', 'codex', 'grok'] as const;
export type AgentId = (typeof AGENTS)[number];

export const AGENT_LABELS: Record<AgentId, string> = {
  claude: 'Claude Code',
  antigravity: 'Antigravity (agy)',
  codex: 'Codex',
  grok: 'Grok',
};

/** A model an agent CLI offers (as listed by the CLI on the bridge machine). */
export interface AgentModel {
  id: string;
  label: string;
  /** The CLI's own default. */
  default?: boolean;
}

/** Model ids travel into a shell command on the bridge: letters, digits and `.:/[]_-` only. */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/[\]-]{0,99}$/;

/** Claude Code takes family aliases that always point at the newest model; used until the
 *  bridge has reported its own lists. */
export const FALLBACK_MODELS: Partial<Record<AgentId, AgentModel[]>> = {
  claude: [
    { id: 'fable', label: 'Fable' },
    { id: 'opus', label: 'Opus' },
    { id: 'sonnet', label: 'Sonnet' },
    { id: 'haiku', label: 'Haiku' },
  ],
};

/** Kanban columns. `needs_input` is the Human-in-the-loop column. */
export const CARD_STATUSES = ['todo', 'in_progress', 'needs_input', 'review', 'done'] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const CARD_STATUS_LABELS: Record<CardStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  needs_input: 'Cần bạn xử lý',
  review: 'Review',
  done: 'Done',
};

/** What the agent behind a card is doing right now (as reported by the bridge). */
export type RunState =
  | 'idle'
  | 'starting'
  | 'running'
  | 'waiting'
  | 'succeeded'
  | 'failed'
  | 'stopped';

/** `act`: change code. `ask`: answer a question (no changes). `plan`: talk through what you
 *  want, then write a list of tasks to import into To Do (no changes). */
export type CardMode = 'act' | 'ask' | 'plan';
export const CARD_MODES: readonly CardMode[] = ['act', 'ask', 'plan'];

/** Where a planning agent writes its plan (in its worktree). */
export const PLAN_FILE = '.localkan/plan.json';

/** Where a question card's agent writes its answer (in its worktree). */
export const ANSWER_FILE = '.localkan/answer.md';

/** One task of a plan: becomes a To Do card on import. */
export interface PlanTask {
  title: string;
  prompt: string;
  /** How demanding the task is for an agent, as the planner judged it; picks a cheaper model
   *  and a lower effort for simpler tasks on import. */
  level?: TaskLevel;
}

export type TaskLevel = 'simple' | 'normal' | 'hard';
export const TASK_LEVELS: readonly TaskLevel[] = ['simple', 'normal', 'hard'];

/** Reasoning effort every agent CLI takes; more effort, more thinking tokens. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
export const EFFORT_LABELS: Record<Effort, string> = {
  low: 'Thấp',
  medium: 'Vừa',
  high: 'Cao',
  xhigh: 'Rất cao',
  max: 'Tối đa',
};

/** A board's limits on what the agents spend. */
export interface BudgetSettings {
  /** Warn when one card's estimated cost passes this (USD); null: no limit. */
  cardUsd: number | null;
  /** Also stop the agent of a card that passes it. */
  stop: boolean;
}
export const DEFAULT_BUDGET: BudgetSettings = { cardUsd: null, stop: false };

/** The content of `PLAN_FILE`. */
export interface Plan {
  goal: string;
  tasks: PlanTask[];
}

/** A plan file read: the plan, or why it cannot be used (with the text as written). */
export type PlanRead = { plan: Plan } | { error: string; raw: string };

/** Longest plan file a card keeps. */
export const PLAN_TEXT_MAX = 200_000;

/** The lines a unified diff adds to one file (a new file's whole content), or null when the
 *  diff does not touch it. */
export function addedText(patch: string, path: string): string | null {
  const chunk = patch.split(/^diff --git /m).find((c) => c.includes(` b/${path}`) || c.startsWith(`a/${path} `));
  if (!chunk) return null;
  const lines = chunk
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
  return lines.length ? lines.join('\n') : null;
}

/** Read the content of `PLAN_FILE`. Null when there is none. */
export function parsePlan(raw: string | null | undefined): PlanRead | null {
  if (!raw?.trim()) return null;
  // Tolerate a Markdown fence around the JSON.
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { error: `Không đọc được ${PLAN_FILE}: ${(err as Error).message}`, raw };
  }
  const obj = (data ?? {}) as { goal?: unknown; tasks?: unknown };
  const tasks: PlanTask[] = (Array.isArray(obj.tasks) ? obj.tasks : [])
    .map((t) => {
      const level = String((t as PlanTask)?.level ?? '').trim().toLowerCase() as TaskLevel;
      return {
        title: String((t as PlanTask)?.title ?? '').trim(),
        prompt: String((t as PlanTask)?.prompt ?? '').trim(),
        ...(TASK_LEVELS.includes(level) ? { level } : {}),
      };
    })
    .filter((t) => t.title);
  if (!tasks.length) return { error: `${PLAN_FILE} chưa có việc nào (mục "tasks").`, raw };
  return { plan: { goal: String(obj.goal ?? '').trim(), tasks } };
}

export interface WaitingInfo {
  /** `question`: the agent asked through Orca orchestration and expects a text answer.
   *  `prompt`: the agent's terminal is parked on an interactive prompt (permission, trust…).
   *  `setup`: a one-time step on the bridge machine is needed; retry the card afterwards.
   *  `login`: a page in the shared browser needs a sign-in; the human signs in remotely
   *  (Localkan types into the browser, the agent never sees the password), then replies.
   *  `limit`: the agent stopped on its usage limit; it goes on when told to (automatically at
   *  `resumeAt` when the reset time is known).
   *  `idle`: the agent has sat at its input box for a while with no choice menu on screen: it
   *  wants a typed message (it may have asked something in its terminal). */
  kind: 'question' | 'prompt' | 'setup' | 'login' | 'limit' | 'idle';
  text: string;
  /** Orca message id to reply to (kind = question | login). */
  messageId?: string;
  /** Rendered terminal screen at the time the wait was detected (kind = prompt | idle). */
  screen?: string[];
  /** Shared-browser tab that needs the sign-in (kind = login). */
  pageId?: string;
  /** Page the agent was trying to open (kind = login). */
  url?: string;
  /** When the bridge tells the agent to go on, just after its usage limit resets, ISO 8601
   *  (kind = limit). */
  resumeAt?: string;
}

/** An image attached to a card (screenshots, mockups). Stored on the server and copied into
 *  the card's worktree by the bridge when the agent starts. */
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export const ATTACHMENT_LIMITS = {
  /** Images per upload: one new task, one request or one answer to the agent. */
  maxFiles: 10,
  /** Images a card can collect over its requests and answers. */
  maxPerCard: 40,
  maxBytes: 10 * 1024 * 1024,
  mimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
} as const;

/** A card's live preview: its dev server running in the worktree on the bridge machine,
 *  optionally reachable from anywhere through a password-protected ngrok link. */
export interface PreviewInfo {
  status: 'starting' | 'running' | 'error';
  /** Address on the bridge machine itself. */
  localUrl: string | null;
  /** Public link (ngrok), when remote access was requested. */
  url: string | null;
  username: string | null;
  password: string | null;
  command: string | null;
  /** Progress step while starting, or the error. */
  message: string | null;
  startedAt: string | null;
}

/** A screenshot of the running preview. Relayed to the browser, never stored by the server. */
/** A tab of the shared browser (Orca's built-in browser; one cookie jar for every agent). */
export interface BrowserTab {
  pageId: string;
  url: string;
  title: string;
  active: boolean;
  /** Worktree the tab belongs to (an agent's tab), or null for a shared tab. */
  worktreePath: string | null;
  /** Card whose worktree owns the tab, when it belongs to this board. */
  cardId: string | null;
  /** True when the tab belongs to this board's main folder. */
  main: boolean;
}

/** Screenshot of a browser tab. width/height are the page's CSS viewport size, which is
 *  the coordinate space of `tap`. */
export interface BrowserShot {
  pageId: string;
  dataUrl: string;
  width: number;
  height: number;
  url: string;
  title: string;
}

/** Remote control of the shared browser. `type` and `login` may carry secrets: they are
 *  relayed to the bridge and typed into the page, never stored or logged. */
export type BrowserAction =
  | { kind: 'tabs' }
  | { kind: 'open'; url: string }
  | { kind: 'shot'; pageId: string }
  | { kind: 'goto'; pageId: string; url: string }
  | { kind: 'tap'; pageId: string; x: number; y: number }
  | { kind: 'type'; pageId: string; text: string }
  | { kind: 'key'; pageId: string; key: string }
  | { kind: 'scroll'; pageId: string; dy: number }
  | { kind: 'back'; pageId: string }
  | { kind: 'reload'; pageId: string }
  | { kind: 'close'; pageId: string }
  | { kind: 'login'; pageId: string; username?: string; password?: string; otp?: string };

export interface BrowserResult {
  tabs?: BrowserTab[];
  shot?: BrowserShot | null;
  /** Human-readable note (e.g. what the quick sign-in filled). */
  message?: string;
}

export interface Screenshot {
  viewport: 'mobile' | 'desktop';
  width: number;
  height: number;
  url: string;
  dataUrl: string;
  takenAt: string;
}

export interface Card {
  id: string;
  projectId: string;
  title: string;
  prompt: string;
  agent: AgentId;
  /** Model passed to the agent CLI; null runs the CLI's default. */
  model: string | null;
  /** Reasoning effort the agent starts with; null: the CLI's default. */
  effort: Effort | null;
  mode: CardMode;
  status: CardStatus;
  position: number;
  runState: RunState;
  branch: string | null;
  worktreePath: string | null;
  dispatchId: string | null;
  waiting: WaitingInfo | null;
  summary: string | null;
  error: string | null;
  prUrl: string | null;
  /** Open pull request of this task (flow `pr`), with its CI checks. */
  pr: PrInfo | null;
  /** Multi-repo board: each repo's branch, git flow, PR and whether it shipped. */
  repos: CardRepo[];
  /** Card this one continues from: its handoff note is passed on, and when its branch is not
   *  merged yet the new worktree starts from that branch. */
  parentCardId: string | null;
  preview: PreviewInfo | null;
  /** Start a preview (with a password-protected phone link) as soon as the agent reports done. */
  autoPreview: boolean;
  /** What to do when the agent reports success, without waiting for your review. */
  autoFinish: AutoFinish;
  /** Auto-finish is waiting for the PR's CI to pass before merging. */
  autoState: 'waiting_ci' | null;
  /** Made by this routine (a scheduled task). */
  routineId: string | null;
  /** Planning card: when its tasks were imported into To Do, and how many. */
  planImport: { at: string; count: number } | null;
  /** Planning card: its plan file, kept on the card when it closes (the worktree that held it
   *  is removed then), so the plan can still be read and imported from Done. */
  planText: string | null;
  /** Question card: its answer file, kept on the card when it closes (like `planText`). */
  answerText: string | null;
  /** Tokens the agent spent on this card, per model; null until first measured. */
  usage: CardUsage | null;
  /** When the card passed its board's budget (warned, and stopped if the board says so). */
  overBudgetAt: string | null;
  /** How many times the card was opened again after it was done, for a follow-up request. */
  reopens: number;
  /** What finishing the card did ("Đã merge … vào main"); the agent's report stays in `summary`. */
  outcome: string | null;
  /** After a merge that reached GitHub: the GitHub Actions runs (CI, auto deploy) of the
   *  merged commit, followed until they finish. */
  deploy: CardDeploy | null;
  attachments: Attachment[];
  /** When the card entered its current status (column); columns other than To Do list cards
   *  in this order, newest last. */
  statusAt: string;
  createdAt: string;
  updatedAt: string;
}

export type ProjectStatus = 'pending' | 'ready' | 'error';

export interface Project {
  id: string;
  name: string;
  deviceId: string;
  repoPath: string;
  baseRef: string | null;
  status: ProjectStatus;
  error: string | null;
  /** Preview of the project folder itself (the checked-out branch, usually main). */
  preview: PreviewInfo | null;
  /** How finished work reaches the repo (local merge, or GitHub pull requests). */
  git: GitSettings;
  /** Multi-repo board: the git repos inside the folder (empty for a single repo). */
  repos: ProjectRepo[];
  /** Multi-repo board: git settings per repo, by repo name. */
  repoGit: Record<string, GitSettings>;
  /** Start Claude without the machine's global MCP servers and plugins (fewer tokens per step). */
  leanAgents: boolean;
  budget: BudgetSettings;
  createdAt: string;
}

/** A git repo inside a multi-repo board's folder. */
export interface ProjectRepo {
  /** Folder name, e.g. `frontend`. */
  name: string;
  path: string;
}

/** One repo of a task on a multi-repo board. */
export interface CardRepo {
  name: string;
  branch: string;
  /** Branch it merges into. */
  base: string;
  flow: GitFlow;
  pr: PrInfo | null;
  /** Set once this repo's part is done: merged (PR or local), pushed, or skipped (no changes). */
  shipped: 'merged' | 'pushed' | 'local' | 'skipped' | null;
}

/** `pr`: each task gets a branch from origin, a GitHub pull request and CI; merging the PR on
 *  GitHub is what ships it. `push`: a branch from origin, merged into the base branch and pushed
 *  straight to origin (no PR; for repos without CI/CD). `local`: merge into the branch checked
 *  out in the project folder, nothing pushed. */
export type GitFlow = 'pr' | 'push' | 'local';
export type MergeMethod = 'squash' | 'merge' | 'rebase';

export interface GitSettings {
  flow: GitFlow;
  /** Branch new work starts from (fetched fresh from origin) and PRs target. Null: the branch
   *  checked out in the project folder. */
  baseBranch: string | null;
  /** Prefix for task branches, e.g. `feature/`. */
  branchPrefix: string;
  /** How Localkan merges a PR on GitHub. */
  mergeMethod: MergeMethod;
  /** Open a draft PR as soon as the agent finishes, so CI runs before your review. */
  autoDraftPr: boolean;
}

export const DEFAULT_GIT_SETTINGS: GitSettings = {
  flow: 'local',
  baseBranch: null,
  branchPrefix: 'feature/',
  mergeMethod: 'squash',
  autoDraftPr: true,
};

/** The project folder's git remote, as seen from the bridge machine. */
export interface RepoInfo {
  remoteUrl: string | null;
  github: boolean;
  /** Branch checked out in the project folder. */
  currentBranch: string | null;
  /** origin's default branch (origin/HEAD). */
  defaultBranch: string | null;
  /** Branches on origin (after a fetch). */
  remoteBranches: string[];
  /** GitHub CLI installed and logged in on the bridge machine. */
  ghReady: boolean;
  /** The repo has a CI/CD config (GitHub Actions, GitLab CI…). */
  ci: boolean;
}

/** CI checks of a pull request (GitHub checks and commit statuses). */
export interface PrChecks {
  total: number;
  passed: number;
  failed: number;
  pending: number;
  /** Names of failing checks. */
  failing: string[];
}

/** A task's GitHub pull request, refreshed by the bridge while the task is in review. */
export interface PrInfo {
  number: number;
  url: string;
  state: 'open' | 'merged' | 'closed';
  draft: boolean;
  /** Whether GitHub can merge it into its base without conflicts. */
  mergeable: 'mergeable' | 'conflicting' | 'unknown';
  base: string;
  checks: PrChecks;
  checkedAt: string;
}

export interface BridgeInfo {
  deviceName: string;
  version: string;
  orca: { reachable: boolean; version?: string; error?: string };
  agents: Partial<Record<AgentId, boolean>>;
  /** Models each installed agent offers (missing on older bridges). */
  models?: Partial<Record<AgentId, AgentModel[]>>;
}

export interface Device {
  id: string;
  name: string;
  online: boolean;
  lastSeenAt: string | null;
  info: BridgeInfo | null;
  createdAt: string;
}

export interface LogLine {
  seq: number;
  ts: string;
  /** `activity`: a step of the agent (file read or edited, command run, what it said), read
   *  from its session record. The exchange between agent and reviewer: `report` (what the
   *  agent reported when it finished a round), `ask` (its question), `answer` (the reply, or
   *  what was typed into its terminal), `request` (a follow-up or reopen request). */
  source: 'agent' | 'system' | 'activity' | 'report' | 'ask' | 'answer' | 'request';
  text: string;
}

export interface DiffFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked';
  additions: number;
  deletions: number;
}

export interface DiffResult {
  baseRef: string;
  files: DiffFile[];
  /** Unified diff text. Relayed to the browser, never stored by the server. */
  patch: string;
}

export type HandoffStatus = 'in_review' | 'committed' | 'merged' | 'pr' | 'discarded';

export const HANDOFF_STATUS_LABELS: Record<HandoffStatus, string> = {
  in_review: 'đang review',
  committed: 'đã commit vào nhánh',
  merged: 'đã merge',
  pr: 'đã tạo PR',
  discarded: 'đã hủy',
};

/** A finished card's handoff note, kept as Markdown in the repo's git-ignored .localkan/ folder
 *  on the bridge machine (never stored by the server). */
export interface HandoffNote {
  cardId: string;
  title: string;
  agent: string;
  branch: string | null;
  status: HandoffStatus;
  updatedAt: string;
  content: string;
}

/** What the bridge found at a folder path on its machine. */
export interface FolderInfo {
  path: string;
  exists: boolean;
  isGitRepo: boolean;
  /** No entries other than OS metadata files such as .DS_Store. */
  isEmpty: boolean;
  /** Not a repo itself but holds git repos one level down (e.g. frontend/ and backend/):
   *  the board becomes a multi-repo board. */
  childRepos: string[];
}

export interface ReviewComment {
  path: string;
  line: number | null;
  text: string;
  /** The code the comment points at, so the agent sees what the reviewer saw. */
  snippet?: string;
}

/** `approve` / `reject` read the agent's screen and pick the matching option of the
 *  prompt it shows (e.g. "Yes, I trust this folder"), falling back to Enter / Esc. */
export type TerminalKey = 'approve' | 'reject' | 'enter' | 'esc' | 'up' | 'down' | 'tab' | 'interrupt';

/** `merge_push`: merge into the latest origin/<base> and push it (flow `push`, no PR).
 *  `merge_pr`: merge the task's pull request on GitHub (a CI/CD pipeline runs from there).
 *  `pr`: open (or mark ready) the pull request and leave the merge to you on GitHub.
 *  `merge`: merge into the branch checked out in the project folder (no push).
 *  `commit`: keep the work on its branch. `discard`: drop it (closes an open PR). */
/** `ship` (multi-repo boards): every repo its own way — merge its PR, merge and push, or merge
 *  locally — skipping repos without changes. */
export type FinishAction = 'ship' | 'merge_push' | 'merge_pr' | 'commit' | 'pr' | 'merge' | 'discard';

/**
 * When the agent reports success: `off` waits for your review; `commit` commits on the task
 * branch; `pr` opens a pull request; `merge` merges the board's way (a PR once its CI passed,
 * merge and push, or local merge). Either way a task that changed nothing is closed without
 * merging, and a question or plan is simply closed (its answer kept).
 */
export type AutoFinish = 'off' | 'commit' | 'pr' | 'merge';
export const AUTO_FINISHES: readonly AutoFinish[] = ['off', 'commit', 'pr', 'merge'];
export const AUTO_FINISH_LABELS: Record<AutoFinish, string> = {
  off: 'Để tôi review',
  commit: 'Tự commit vào nhánh',
  pr: 'Tự mở Pull Request',
  merge: 'Tự merge (PR thì chờ CI qua)',
};

/** When a routine runs: on these weekdays (0 = Sunday) at `time` ("08:00") in `tz`. */
export interface RoutineSchedule {
  days: number[];
  time: string;
  /** IANA time zone, e.g. "Asia/Ho_Chi_Minh". */
  tz: string;
}

/** A task the board runs by itself on a schedule: each run is a new card, started at once. */
export interface Routine {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  agent: AgentId;
  model: string | null;
  effort: Effort | null;
  mode: CardMode;
  schedule: RoutineSchedule;
  autoFinish: AutoFinish;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastCardId: string | null;
  /** Why the last run did not start, if it did not. */
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type RoutineInput = Pick<Routine, 'name' | 'prompt' | 'agent' | 'model' | 'effort' | 'mode' | 'schedule' | 'autoFinish' | 'enabled'>;

// ---------------------------------------------------------------------------
// Server <-> bridge wire protocol (JSON over WebSocket)
// ---------------------------------------------------------------------------

export interface BridgeMethods {
  /** Register a local git repo with Orca and prepare its coordinator. */
  'project.register': {
    params: { projectId: string; repoPath: string };
    result: {
      baseRef: string | null;
      displayName: string;
      repo: RepoInfo;
      /** Multi-repo board: the repos found in the folder. */
      repos?: { name: string; path: string; info: RepoInfo }[];
    };
  };
  /** Remote, branches and GitHub CLI state of a project folder (for the board's git settings). */
  'project.repo': {
    params: { projectId: string; repoPath: string };
    result: RepoInfo & { children?: { name: string; info: RepoInfo }[] };
  };
  /** The board's own skills (`.localkan/skills/<name>/SKILL.md` in the project folder). */
  'project.skills': {
    params: { projectId: string; repoPath: string };
    result: { dir: string; skills: { name: string; description: string }[] };
  };
  /** Fetch the task's pull request and CI checks now (also done periodically). */
  'card.pr.refresh': { params: { cardId: string }; result: { pr: PrInfo | null } };
  /** Bring the task branch up to date with origin/<base> (merge) and push. */
  'card.pr.sync': { params: { cardId: string }; result: { ok: boolean; conflict: boolean; message: string } };
  /** Create the card's worktree and dispatch the agent. Returns once accepted; progress
   *  arrives as `card.state` / `card.log` events. */
  'card.start': {
    params: {
      cardId: string;
      projectId: string;
      repoPath: string;
      title: string;
      prompt: string;
      agent: AgentId;
      /** null: the CLI's default model. */
      model: string | null;
      effort: Effort | null;
      /** Start Claude without the global MCP servers and plugins. */
      lean: boolean;
      /** A finished card opened again: its round (2, 3…) and the follow-up request. */
      reopen?: { round: number; request: string; attachmentIds?: string[] };
      mode: CardMode;
      /** Images to copy into the worktree; the bridge downloads them from the server. */
      attachments: Pick<Attachment, 'id' | 'name' | 'mime'>[];
      /** The card this one continues from. */
      /** The card this one continues. A question card brings its question and answer
       *  (and no branch: it changed no code). */
      parent: { cardId: string; title: string; branch: string | null; question?: string; answer?: string | null } | null;
      /** The board's git settings (base branch, branch prefix, PR flow). */
      git: GitSettings;
      /** Multi-repo board: settings per repo. */
      repoGit: Record<string, GitSettings>;
    };
    result: { accepted: true };
  };
  /** Open the native "choose folder" dialog on the bridge machine. `path` is null when the
   *  user cancels. */
  'fs.pickFolder': {
    params: { prompt?: string; startPath?: string };
    result: { path: string | null; info: FolderInfo | null };
  };
  /** Run the card's dev server (installing dependencies if needed) and, with `tunnel`, open a
   *  password-protected ngrok link to it. Progress arrives as `card.state` preview updates. */
  'card.preview.start': { params: { cardId: string; tunnel: boolean }; result: PreviewInfo };
  'card.preview.stop': { params: { cardId: string }; result: { ok: true } };
  /** Phone- and desktop-size screenshots of `path` on the running preview. */
  'card.screenshot': { params: { cardId: string; path?: string }; result: { shots: Screenshot[] } };
  /** Same as the card preview, for the project folder itself (its checked-out branch). */
  'project.preview.start': { params: { projectId: string; repoPath: string; tunnel: boolean }; result: PreviewInfo };
  'project.preview.stop': { params: { projectId: string }; result: { ok: true } };
  'project.screenshot': { params: { projectId: string; repoPath: string; path?: string }; result: { shots: Screenshot[] } };
  /** Remote control of the shared browser (tabs, screenshot, tap, type, sign-in). */
  'browser.action': { params: { projectId: string; repoPath: string; action: BrowserAction }; result: BrowserResult };
  /** Project memory (.localkan/memory.md in the repo, git-ignored). */
  'project.memory.get': { params: { projectId: string; repoPath: string }; result: { content: string; path: string } };
  'project.memory.set': { params: { projectId: string; repoPath: string; content: string }; result: { ok: true } };
  /** Handoff notes of the board's cards, newest first. */
  'project.handoffs': { params: { projectId: string; repoPath: string }; result: { handoffs: HandoffNote[] } };
  /** Describe a folder path on the bridge machine (exists / git repo / empty). */
  'fs.inspect': { params: { path: string }; result: FolderInfo };
  /** Answer a waiting card: a text reply to an Orca question, or raw input to the terminal. */
  'card.reply': {
    params: {
      cardId: string;
      messageId?: string;
      text?: string;
      keys?: TerminalKey[];
      /** Images sent with the answer or message (the bridge copies them in and adds the paths). */
      attachments?: Pick<Attachment, 'id' | 'name' | 'mime'>[];
    };
    result: { ok: true };
  };
  /** Run the card's task again from the beginning in its worktree (fresh agent). */
  'card.retry': {
    params: BridgeMethods['card.start']['params'];
    result: { accepted: true };
  };
  /** Send follow-up work (e.g. review comments) to the same agent and worktree. */
  'card.followup': {
    params: { cardId: string; text: string; attachments?: Pick<Attachment, 'id' | 'name' | 'mime'>[] };
    result: { accepted: true };
  };
  'card.diff': { params: { cardId: string }; result: DiffResult };
  'card.screen': { params: { cardId: string }; result: { lines: string[] } };
  'card.log': { params: { cardId: string; after?: number }; result: { lines: LogLine[] } };
  'card.finish': {
    params: { cardId: string; action: FinishAction; commitMessage: string; git: GitSettings; repoGit: Record<string, GitSettings> };
    /** `repos`: multi-repo task, the final state of each repo. `usage`: what the agent spent. */
    /** `deploy`: the commits the merge put on GitHub branches (their Actions runs are followed). */
    result: { prUrl?: string; message: string; repos?: CardRepo[]; usage?: CardUsage | null; deploy?: DeployTarget[] };
  };
  /** The GitHub Actions runs of these commits (`gh run list --commit`). */
  'deploy.runs': { params: { targets: DeployTarget[] }; result: { runs: DeployRun[]; errors: string[] } };
  'card.stop': { params: { cardId: string }; result: { ok: true } };
  'card.focus': { params: { cardId: string }; result: { ok: true } };
  /** Measure cards, finished ones too (the agents' records outlive the worktree). */
  'usage.read': {
    params: { items: { cardId: string; agent: AgentId; worktreePath: string }[] };
    result: { usage: Record<string, CardUsage> };
  };
}

export type BridgeMethod = keyof BridgeMethods;

export interface CardStatePatch {
  cardId: string;
  runState?: RunState;
  status?: CardStatus;
  branch?: string | null;
  worktreePath?: string | null;
  dispatchId?: string | null;
  waiting?: WaitingInfo | null;
  summary?: string | null;
  error?: string | null;
  preview?: PreviewInfo | null;
  pr?: PrInfo | null;
  repos?: CardRepo[];
  /** Set by the bridge when it sees the PR merged on GitHub (the task is then done). */
  prUrl?: string | null;
  usage?: CardUsage;
  /** With the PR merged on GitHub: the merged commit, to follow its Actions runs. */
  deploy?: DeployTarget[];
}

/** A commit a finished card put on a GitHub branch. */
export interface DeployTarget {
  /** Repo folder on the bridge's machine. */
  repo: string;
  /** Repo name shown with its runs. */
  label: string;
  branch: string;
  sha: string;
}

/** One GitHub Actions run of a merged commit. */
export interface DeployRun {
  id: number;
  repo: string;
  /** Workflow name ("Deploy", "CI"). */
  name: string;
  /** queued | in_progress | waiting | requested | pending | completed */
  status: string;
  /** success | failure | cancelled | skipped | timed_out | action_required | neutral …, once completed. */
  conclusion: string | null;
  url: string | null;
  /** What started it: push, pull_request (the PR's merge), workflow_run… */
  event: string | null;
  createdAt?: string | null;
  startedAt: string | null;
  updatedAt: string | null;
}

/** waiting: no run has started yet. skipped: every run was skipped (nothing deployed). none:
 *  no workflow ran for the commit. unknown: stopped following before the runs finished (or
 *  GitHub could not be read). */
export type DeployState = 'waiting' | 'running' | 'success' | 'failure' | 'skipped' | 'none' | 'unknown';

export interface CardDeploy {
  targets: DeployTarget[];
  state: DeployState;
  runs: DeployRun[];
  /** When following started (the merge, or a later "check again"). */
  startedAt: string;
  checkedAt: string | null;
  /** Still being followed. */
  watching: boolean;
  /** When every run was first seen finished. Following goes on a little longer, for a
   *  workflow that starts after another one (deploy after CI). */
  settledAt: string | null;
  error: string | null;
}

const RUN_FAILED = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure', 'action_required', 'stale']);

export function runFailed(r: DeployRun): boolean {
  return r.status === 'completed' && RUN_FAILED.has(r.conclusion ?? '');
}

/** The runs together: still running, something failed, all skipped, or all passed (null: no
 *  run yet). */
export function runsState(runs: DeployRun[]): 'running' | 'success' | 'failure' | 'skipped' | null {
  if (!runs.length) return null;
  if (runs.some((r) => r.status !== 'completed')) return 'running';
  if (runs.some(runFailed)) return 'failure';
  return runs.every((r) => r.conclusion === 'skipped') ? 'skipped' : 'success';
}

export interface BridgeEvents {
  hello: BridgeInfo;
  'card.state': CardStatePatch;
  'card.log': { cardId: string; lines: LogLine[] };
  /** Board preview progress/state (also re-sent after a reconnect). */
  'project.preview': { projectId: string; preview: PreviewInfo | null };
}

export type BridgeEventName = keyof BridgeEvents;

export type ServerToBridge = {
  [M in BridgeMethod]: { kind: 'req'; id: string; method: M; params: BridgeMethods[M]['params'] };
}[BridgeMethod];

export interface BridgeError {
  code: string;
  message: string;
}

export type BridgeToServer =
  | { kind: 'res'; id: string; ok: true; result: unknown }
  | { kind: 'res'; id: string; ok: false; error: BridgeError }
  | {
      [E in BridgeEventName]: { kind: 'event'; event: E; data: BridgeEvents[E] };
    }[BridgeEventName];

// ---------------------------------------------------------------------------
// Server -> browser push messages (JSON over WebSocket)
// ---------------------------------------------------------------------------

export type ServerToWeb =
  | { type: 'card.updated'; card: Card }
  | { type: 'card.deleted'; cardId: string; projectId: string }
  | { type: 'card.log'; cardId: string; lines: LogLine[] }
  | { type: 'device.updated'; device: Device }
  | { type: 'project.updated'; project: Project }
  | { type: 'project.deleted'; projectId: string };

/** Push notification events. `done`: the agent finished (review); `input`: the card needs you
 *  (question, sign-in, confirmation); `failed`: the run failed. */
export type NotifyKind = 'done' | 'input' | 'failed';
export type NotifyPrefs = Record<NotifyKind, boolean>;
export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = { done: true, input: true, failed: true };

/** What the server pushes to a device (end-to-end encrypted by Web Push). */
export interface PushPayload {
  kind: NotifyKind | 'test';
  title: string;
  body: string;
  /** Where a tap opens, e.g. `/#card/<id>`. */
  url: string;
  /** Same tag replaces the previous notification of that card. */
  tag: string;
}

/** A browser's Web Push subscription (PushSubscription.toJSON()). */
export interface PushSubscriptionJSON {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Branch name the bridge uses for a card's worktree. */
export function cardBranchName(cardId: string): string {
  return `lk-${cardId.slice(0, 8)}`;
}
