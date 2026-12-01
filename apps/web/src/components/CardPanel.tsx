import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowDown, ArrowUp, Check, CircleStop, CornerDownRight, ExternalLink, Hourglass, Play, RefreshCw, RotateCcw, X } from 'lucide-react';
import {
  AGENT_LABELS,
  AGENTS,
  type AgentId,
  type Card,
  CARD_MODES,
  CARD_STATUS_LABELS,
  type CardMode,
  type DiffResult,
  type Effort,
  type FinishAction,
  type GitFlow,
  type LogLine,
  type Project,
  type ReviewComment,
  type TerminalKey,
} from '@localkan/protocol';
import { api } from '../api.ts';
import { useAgentModels, useNarrow, useScrollLock, type AgentModels } from '../hooks.ts';
import { closeConfirm, MODE_LABELS, MODE_TAGS } from '../modes.ts';
import { agentText, readLastModel } from '../models.ts';
import { addedText, clockLabel, formatReport, listChoices, splitOptions } from '../text.ts';
import { Markdown } from './Markdown.tsx';
import { ExchangeView, Outcome } from './ExchangeView.tsx';
import { ActOnAnswer } from './ActOnAnswer.tsx';
import { DeploySection } from './DeployView.tsx';
import { AutoFinishBanner, AutoFinishControl } from './AutoFinish.tsx';
import { PlanView } from './PlanView.tsx';
import { EffortSelect, ModelSelect } from './ModelSelect.tsx';
import { Dialog } from './Dialog.tsx';
import { DiffView } from './DiffView.tsx';
import { ImageAttachments, imagesFromClipboard, acceptImages } from './ImageAttachments.tsx';
import { ParentSelect } from './ParentSelect.tsx';
import { PreviewTab } from './PreviewTab.tsx';
import { PrPanel, ReposPanel } from './PrPanel.tsx';
import { RemoteBrowser } from './RemoteBrowser.tsx';
import { RunBadge } from './RunBadge.tsx';
import { UsageSection } from './UsageView.tsx';
import { DraftImages, useImageDraft } from './DraftImages.tsx';
import { ReopenBox } from './ReopenBox.tsx';
import type { ToastApi } from './Toasts.tsx';
import { appendPhrase, VoiceButton } from './VoiceButton.tsx';

type Tab = 'chat' | 'log' | 'diff' | 'terminal' | 'task' | 'preview';

export function CardPanel({
  card,
  cards,
  project,
  log,
  setLog,
  onClose,
  toasts,
}: {
  card: Card;
  cards: Card[];
  project: Project;
  log: LogLine[];
  setLog: (cardId: string, lines: LogLine[]) => void;
  onClose: () => void;
  toasts: ToastApi;
}) {
  // On a phone the panel covers the screen: the board behind it must not scroll. On a desktop
  // it is a side panel and the board stays usable.
  useScrollLock(useNarrow());
  const models = useAgentModels(project.deviceId);
  // A finished card opens on what was said on it: the reports, questions, answers and handoff note.
  const defaultTab: Tab = card.status === 'todo' ? 'task' : card.status === 'review' ? 'diff' : card.status === 'done' ? 'chat' : 'log';
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [busy, setBusy] = useState(false);
  const started = card.status !== 'todo';
  // Review state lives here, not in the Diff tab: the decision bar under every tab sends the
  // comments made on the diff.
  const [comments, setComments] = useState<ReviewComment[]>([]);

  // Load the bridge's stored log once when the panel opens.
  useEffect(() => {
    if (!started) return;
    api.log(card.id).then(
      (r) => setLog(card.id, r.lines),
      () => {},
    );
  }, [card.id, started, setLog]);

  // Jump to the diff when the agent finishes, and to the exchange when the card is done.
  const prevStatus = useRef(card.status);
  useEffect(() => {
    if (prevStatus.current !== card.status && card.status === 'review') setTab('diff');
    if (prevStatus.current !== card.status && card.status === 'done') setTab('chat');
    prevStatus.current = card.status;
  }, [card.status]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement) && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toasts.info(ok);
    } catch (err) {
      toasts.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="panel" aria-label={`Thẻ ${card.title}`}>
      {/* Everything but the review bar. On a phone it is one scroll (the header scrolls away). */}
      <div className="panel-main">
        <div className="panel-head">
          <div>
            <div className="panel-status">
              {CARD_STATUS_LABELS[card.status]} <RunBadge state={card.runState} />
            </div>
            <h2>{card.title}</h2>
            <div className="panel-meta">
              <span className={`agent agent-${card.agent}`} title={agentText(card, models)}>
                {agentText(card, models)}
              </span>
              {MODE_TAGS[card.mode] && <span className="tag">{MODE_TAGS[card.mode]}</span>}
              {card.reopens > 0 && <span className="tag" title="Thẻ đã được mở lại để làm bổ sung">vòng {card.reopens + 1}</span>}
              {card.branch && <code>{card.branch}</code>}
              {card.prUrl && (
                <a href={card.prUrl} target="_blank" rel="noreferrer">
                  Pull Request <ExternalLink />
                </a>
              )}
            </div>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Đóng">
            <X />
          </button>
        </div>

        {card.error && <div className="banner error">{card.error}</div>}
        <AutoFinishBanner card={card} toasts={toasts} />
        {card.summary && card.status !== 'todo' && (
          <div className="summary">
            <div className="summary-head">Agent báo cáo</div>
            <Markdown text={formatReport(card.summary)} />
            <Outcome card={card} />
          </div>
        )}

        <DeploySection card={card} toasts={toasts} />
        <UsageSection card={card} project={project} />

        {card.waiting && <WaitingBox card={card} cards={cards} project={project} toasts={toasts} busy={busy} run={run} />}

        <div className="actions">
          {card.status === 'todo' && (
            <>
              <button className="btn primary" disabled={busy || project.status !== 'ready'} onClick={() => run(() => api.start(card.id))}>
                <Play /> Giao cho agent
              </button>
              <button
                className="btn ghost danger"
                disabled={busy}
                onClick={() => confirm('Xóa thẻ này?') && run(() => api.deleteCard(card.id).then(onClose))}
              >
                Xóa
              </button>
            </>
          )}
          {card.status === 'review' && (card.runState === 'failed' || card.runState === 'stopped') && (
            <button
              className="btn primary"
              disabled={busy}
              title="Giao lại nhiệm vụ ban đầu cho agent mới trong cùng worktree (giữ các thay đổi đã có)"
              onClick={() => run(() => api.retry(card.id))}
            >
              <RotateCcw /> Chạy lại từ đầu
            </button>
          )}
          {(card.status === 'in_progress' || card.status === 'needs_input') && (
            <button className="btn" disabled={busy} onClick={() => confirm('Dừng agent của thẻ này?') && run(() => api.stop(card.id), 'Đã dừng agent.')}>
              <CircleStop /> Dừng
            </button>
          )}
          {(card.status === 'done' ||
            (card.status === 'review' && card.runState !== 'running' && card.runState !== 'starting')) && (
            <button
              className="btn ghost danger"
              disabled={busy}
              onClick={() =>
                confirm(
                  card.status === 'done'
                    ? 'Xóa thẻ khỏi bảng?'
                    : 'Xóa thẻ khỏi bảng? Thẻ chưa được Hoàn tất nên worktree và nhánh của nó vẫn còn trên máy. Muốn dọn luôn thì dùng Hoàn tất → Hủy thay đổi.',
                ) && run(() => api.deleteCard(card.id).then(onClose))
              }
            >
              Xóa thẻ
            </button>
          )}
        </div>

        <nav className="tabs" role="tablist">
          {(['task', 'chat', 'log', 'diff', 'preview', 'terminal'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? 'on' : ''}
              onClick={() => setTab(t)}
              disabled={t !== 'task' && (!started || (card.status === 'done' && (t === 'preview' || t === 'terminal')))}
              title={card.status === 'done' && (t === 'preview' || t === 'terminal') ? 'Việc đã xong: worktree và terminal đã được dọn' : undefined}
            >
              {{ task: 'Nhiệm vụ', chat: 'Trao đổi', log: 'Log', diff: card.mode === 'plan' ? 'Kế hoạch' : 'Diff', preview: 'Xem trước', terminal: 'Terminal' }[t]}
              {t === 'preview' && card.preview?.status === 'running' && <span className="dot ok tab-dot" aria-label="đang chạy" />}
            </button>
          ))}
        </nav>

        <div className="panel-body">
          {tab === 'task' && <TaskTab card={card} cards={cards} models={models} toasts={toasts} />}
          {tab === 'chat' && (
            <>
              <ExchangeView card={card} project={project} log={log} />
              {card.status === 'done' && card.mode === 'ask' && <ActOnAnswer card={card} toasts={toasts} />}
              {/* A follow-up request goes under the exchange, like the next message. */}
              {card.status === 'done' && <ReopenBox card={card} toasts={toasts} />}
            </>
          )}
          {tab === 'log' && <LogTab log={log} />}
          {tab === 'diff' && <ReviewTab card={card} project={project} toasts={toasts} comments={comments} setComments={setComments} />}
          {tab === 'terminal' && <TerminalTab card={card} busy={busy} run={run} toasts={toasts} />}
          {tab === 'preview' && <PreviewTab card={card} toasts={toasts} />}
        </div>
      </div>

      {card.status === 'review' && (
        <ReviewBar card={card} project={project} busy={busy} run={run} comments={comments} setComments={setComments} toasts={toasts} />
      )}
    </aside>
  );
}

export type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

export function WaitingBox({
  card,
  cards,
  project,
  toasts,
  busy,
  run,
}: {
  card: Card;
  cards: Card[];
  project: Project;
  toasts: ToastApi;
  busy: boolean;
  run: Run;
}) {
  const [text, setText] = useState('');
  const images = useImageDraft(toasts.error);
  const w = card.waiting!;
  // An answer or message with the images picked for it (uploaded first, then sent by id).
  const answer = (r: { messageId?: string; text?: string }, ok?: string) =>
    run(async () => {
      const attachmentIds = await images.upload(card.id);
      await api.reply(card.id, { ...r, attachmentIds });
      setText('');
      images.clear();
    }, ok);
  if (w.kind === 'login') {
    return (
      <div className="waiting-box login">
        <div className="waiting-title">Agent cần bạn đăng nhập</div>
        <p className="waiting-text">{w.text}</p>
        {w.url && (
          <p className="small">
            Trang: <code>{w.url}</code>
          </p>
        )}
        <RemoteBrowser project={project} cards={cards} toasts={toasts} initialPageId={w.pageId ?? null} loginOpen />
        <div className="row wrap">
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              run(
                () =>
                  api.reply(card.id, {
                    messageId: w.messageId,
                    text: 'Signed in: the reviewer completed the sign-in in the shared Orca browser tab. Reload the page and continue.',
                  }),
                'Đã báo agent làm tiếp',
              )
            }
          >
            <Check /> Đã đăng nhập, cho agent làm tiếp
          </button>
        </div>
        <details>
          <summary className="small">Trả lời khác (ví dụ: bỏ qua phần cần đăng nhập)</summary>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Nhắn cho agent…" />
          <button
            className="btn"
            disabled={busy || !text.trim()}
            onClick={() => run(() => api.reply(card.id, { messageId: w.messageId, text }).then(() => setText('')))}
          >
            Gửi
          </button>
        </details>
      </div>
    );
  }
  if (w.kind === 'limit') {
    return (
      <div className="waiting-box">
        <div className="waiting-title">
          <Hourglass /> Agent hết hạn mức sử dụng
        </div>
        <p className="waiting-text">{w.text}</p>
        <p className="muted small">
          {w.resumeAt
            ? `Localkan sẽ tự nhắc agent làm tiếp lúc ${clockLabel(w.resumeAt)}, trong cùng phiên nên agent nhớ việc đang làm dở. Thay đổi đã có vẫn nằm trong worktree.`
            : 'Không đọc được giờ hạn mức được làm mới. Khi tới giờ, bấm Làm tiếp: agent làm tiếp trong cùng phiên và nhớ việc đang làm dở.'}
        </p>
        <div className="row wrap">
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.reply(card.id, {}), 'Đã nhắc agent làm tiếp.')}>
            <Play /> Làm tiếp ngay
          </button>
        </div>
        {w.screen && (
          <details>
            <summary className="small">Màn hình agent</summary>
            <pre className="screen">{w.screen.join('\n')}</pre>
          </details>
        )}
      </div>
    );
  }
  if (w.kind === 'setup') {
    return (
      <div className="waiting-box">
        <div className="waiting-title">Cần thiết lập một lần trên máy chạy bridge</div>
        <p className="waiting-text">{w.text}</p>
        <button className="btn primary" disabled={busy} onClick={() => run(() => api.retry(card.id))}>
          Đã xong, thử lại
        </button>
      </div>
    );
  }
  if (w.kind === 'question') {
    // The bridge appends "Lựa chọn: …" when the agent offered choices: one button each.
    const { question, options } = splitOptions(w.text);
    return (
      <div className="waiting-box">
        <div className="waiting-title">Agent hỏi bạn</div>
        <Markdown text={listChoices(question)} className="waiting-md" />
        {options.length > 0 && (
          <div className="row wrap">
            {options.map((o) => (
              <button
                key={o}
                className="btn choice"
                disabled={busy}
                onClick={() => answer({ messageId: w.messageId, text: o }, `Đã trả lời: ${o}`)}
              >
                Chọn {o}
              </button>
            ))}
          </div>
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={images.onPaste}
          rows={3}
          placeholder={options.length ? 'Hoặc trả lời khác, giải thích thêm…' : 'Câu trả lời của bạn…'}
        />
        <DraftImages draft={images} onError={toasts.error} disabled={busy} />
        <button
          className="btn primary"
          disabled={busy || (!text.trim() && !images.files.length)}
          onClick={() => answer({ messageId: w.messageId, text })}
        >
          Gửi trả lời
        </button>
      </div>
    );
  }
  // Typed into the agent's terminal (with Enter): an answer the menu does not offer, or a
  // message to an agent waiting at its input box.
  const typeIn = (msg: string) => answer({ text: msg }, 'Đã gửi cho agent.');
  if (w.kind === 'idle') {
    return (
      <div className="waiting-box">
        <div className="waiting-title">Agent dừng lại, chờ bạn nhắn</div>
        <p className="waiting-text small">
          Agent không làm thêm bước nào và đang đứng ở ô nhập của nó. Xem màn hình bên dưới: nếu nó hỏi gì thì trả lời, còn không thì bấm Tiếp tục.
        </p>
        {w.screen && <pre className="screen">{w.screen.join('\n')}</pre>}
        <div className="row wrap">
          <button className="btn primary" disabled={busy} onClick={() => typeIn('Tiếp tục')}>
            <Play /> Tiếp tục
          </button>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} onPaste={images.onPaste} rows={2} placeholder="Nhắn cho agent…" />
        <DraftImages draft={images} onError={toasts.error} disabled={busy} />
        <button className="btn" disabled={busy || (!text.trim() && !images.files.length)} onClick={() => typeIn(text.trim())}>
          Gửi
        </button>
      </div>
    );
  }
  return (
    <div className="waiting-box">
      <div className="waiting-title">Agent đang chờ xác nhận trong terminal</div>
      {w.screen && <pre className="screen">{w.screen.join('\n')}</pre>}
      <div className="row wrap">
        <button
          className="btn primary"
          disabled={busy}
          title="Chọn lựa chọn đồng ý (Yes/Allow/Trust) trên màn hình agent"
          onClick={() => run(() => api.reply(card.id, { keys: ['approve'] }))}
        >
          Đồng ý
        </button>
        <button
          className="btn"
          disabled={busy}
          title="Chọn lựa chọn từ chối (No/Deny) trên màn hình agent"
          onClick={() => run(() => api.reply(card.id, { keys: ['reject'] }))}
        >
          Từ chối
        </button>
        <button className="btn ghost small" disabled={busy} onClick={() => run(() => api.reply(card.id, { keys: ['enter'] }))}>
          Enter
        </button>
        <button className="btn ghost small" disabled={busy} onClick={() => run(() => api.reply(card.id, { keys: ['esc'] }))}>
          Esc
        </button>
        <KeyButtons card={card} busy={busy} run={run} />
      </div>
      <div className="row">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={images.onPaste}
          onKeyDown={(e) => e.key === 'Enter' && (text.trim() || images.files.length) && typeIn(text.trim())}
          placeholder="Hoặc gõ trả lời vào terminal…"
          aria-label="Gõ vào terminal của agent"
        />
        <button className="btn" disabled={busy || (!text.trim() && !images.files.length)} onClick={() => typeIn(text.trim())}>
          Gửi
        </button>
      </div>
      <DraftImages draft={images} onError={toasts.error} disabled={busy} />
    </div>
  );
}

function KeyButtons({ card, busy, run }: { card: Card; busy: boolean; run: Run }) {
  const send = (keys: TerminalKey[]) => run(() => api.reply(card.id, { keys }));
  return (
    <>
      <button className="btn ghost small" disabled={busy} onClick={() => send(['up'])} aria-label="Mũi tên lên">
        <ArrowUp />
      </button>
      <button className="btn ghost small" disabled={busy} onClick={() => send(['down'])} aria-label="Mũi tên xuống">
        <ArrowDown />
      </button>
      <button className="btn ghost small" disabled={busy} onClick={() => send(['tab'])}>
        Tab
      </button>
      <button className="btn ghost small" disabled={busy} onClick={() => send(['interrupt'])}>
        Ctrl-C
      </button>
    </>
  );
}

function TaskTab({ card, cards, models, toasts }: { card: Card; cards: Card[]; models: AgentModels; toasts: ToastApi }) {
  const editable = card.status === 'todo';
  const [title, setTitle] = useState(card.title);
  const [prompt, setPrompt] = useState(card.prompt);
  const [interim, setInterim] = useState('');
  const [agent, setAgent] = useState<AgentId>(card.agent);
  const [model, setModel] = useState<string | null>(card.model);
  const [effort, setEffort] = useState<Effort | null>(card.effort);
  const [mode, setMode] = useState<CardMode>(card.mode);
  const [uploading, setUploading] = useState(false);
  const [parentCardId, setParentCardId] = useState<string | null>(card.parentCardId);
  const parent = card.parentCardId ? cards.find((c) => c.id === card.parentCardId) : null;
  const dirty =
    title !== card.title ||
    prompt !== card.prompt ||
    agent !== card.agent ||
    model !== card.model ||
    mode !== card.mode ||
    parentCardId !== card.parentCardId;

  // Images are saved immediately (no "save" step), like attaching a file to an email.
  const upload = async (files: File[]) => {
    setUploading(true);
    try {
      await api.uploadAttachments(card.id, files);
    } catch (err) {
      toasts.error((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  if (!editable) {
    return (
      <div className="task-view">
        {parent && (
          <p className="muted small">
            <CornerDownRight /> Làm tiếp từ thẻ <strong>{parent.title}</strong>
          </p>
        )}
        <pre className="prompt">{card.prompt || '(không có mô tả)'}</pre>
        {card.attachments.length > 0 && <ImageAttachments existing={card.attachments} onError={toasts.error} />}
        <AutoFinishControl card={card} toasts={toasts} />
        {card.worktreePath && (
          <p className="muted small">
            Worktree: <code>{card.worktreePath}</code>
          </p>
        )}
      </div>
    );
  }
  return (
    <div
      className="form"
      onPaste={(e) => {
        const pasted = imagesFromClipboard(e);
        if (!pasted.length) return;
        e.preventDefault();
        const { ok, error } = acceptImages(pasted, card.attachments.length);
        if (ok.length) upload(ok);
        if (error) toasts.error(error);
      }}
    >
      <label>
        Tiêu đề
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="field">
        <div className="field-head">
          <span>Mô tả cho agent</span>
          <VoiceButton onFinal={(t) => setPrompt((p) => appendPhrase(p, t))} onInterim={setInterim} onError={toasts.error} />
        </div>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={10} />
        {interim && <p className="interim">{interim}</p>}
      </div>
      <div className="field">
        <span className="field-label">Ảnh minh họa {uploading && <span className="muted small">· đang tải lên…</span>}</span>
        <ImageAttachments
          existing={card.attachments}
          onAdd={upload}
          onRemoveExisting={(a) => api.deleteAttachment(a.id).catch((e) => toasts.error(e.message))}
          onError={toasts.error}
          disabled={uploading}
        />
      </div>
      <ParentSelect cards={cards} value={parentCardId} onChange={setParentCardId} excludeId={card.id} />
      <AutoFinishControl card={card} toasts={toasts} />
      <div className="row wrap pickers">
        <select
          value={agent}
          onChange={(e) => {
            const a = e.target.value as AgentId;
            setAgent(a);
            setModel(a === card.agent ? card.model : readLastModel(a, models));
          }}
          aria-label="Agent"
        >
          {AGENTS.map((a) => (
            <option key={a} value={a}>
              {AGENT_LABELS[a]}
            </option>
          ))}
        </select>
        <ModelSelect agent={agent} models={models} value={model} onChange={setModel} />
        <EffortSelect value={effort} onChange={setEffort} />
        <select value={mode} onChange={(e) => setMode(e.target.value as CardMode)} aria-label="Chế độ">
          {CARD_MODES.map((m) => (
            <option key={m} value={m}>
              {MODE_LABELS[m]}
            </option>
          ))}
        </select>
      </div>
      <button
        className="btn"
        disabled={!dirty}
        onClick={() =>
          api
            .updateCard(card.id, { title, prompt, agent, model, effort, mode, parentCardId })
            .then(() => toasts.info('Đã lưu.'), (e) => toasts.error(e.message))
        }
      >
        Lưu thay đổi
      </button>
    </div>
  );
}

const LOG_FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'activity', label: 'Agent làm gì' },
  { id: 'system', label: 'Hệ thống' },
] as const;
type LogFilter = (typeof LOG_FILTERS)[number]['id'];

/** The card's log: the agent's steps (files, commands, what it says) and Localkan's own lines,
 *  each with its time. */
export function LogTab({ log }: { log: LogLine[] }) {
  const ref = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  const [filter, setFilter] = useState<LogFilter>('all');
  const shown = filter === 'all' ? log : log.filter((l) => (filter === 'activity' ? l.source === 'activity' || l.source === 'agent' : l.source === 'system'));
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);
  return (
    <div className="log-wrap">
      <div className="log-filters" role="tablist" aria-label="Lọc log">
        {LOG_FILTERS.map((f) => (
          <button key={f.id} role="tab" aria-selected={filter === f.id} className={`chip${filter === f.id ? ' on' : ''}`} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <pre
        className="log"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {shown.length === 0 && (
          <span className="muted">{log.length === 0 ? 'Chưa có log.' : 'Không có dòng nào ở mục này.'}</span>
        )}
        {shown.map((l) => (
          <div key={l.seq} className={`logline from-${l.source}`}>
            <span className="log-time">{new Date(l.ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            {l.text}
          </div>
        ))}
      </pre>
    </div>
  );
}

/** Which "finish" choices fit this card: per-repo, pull request, or the board's own flow. */
function finishFlow(card: Card, project: Project): GitFlow | 'multi' {
  if (card.repos.length > 0) return 'multi';
  return project.git.flow === 'pr' || card.pr ? 'pr' : project.git.flow;
}

function ReviewTab({
  card,
  project,
  toasts,
  comments,
  setComments,
}: {
  card: Card;
  project: Project;
  toasts: ToastApi;
  comments: ReviewComment[];
  setComments: Dispatch<SetStateAction<ReviewComment[]>>;
}) {
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A closed planning card has no worktree left; its plan was kept on the card.
  const keptPlan = card.mode === 'plan' && card.status === 'done';
  const load = useCallback(() => {
    if (keptPlan) return;
    setError(null);
    api.diff(card.id).then(setDiff, (e) => setError(e.message));
  }, [card.id, keptPlan]);
  useEffect(load, [load, card.updatedAt]);

  const multi = card.repos.length > 0;
  const prFlow = !multi && (project.git.flow === 'pr' || !!card.pr);
  if (card.mode === 'plan') {
    return (
      <div className="review">
        {!keptPlan && (
          <div className="row">
            <button className="btn ghost small" onClick={load}>
              <RefreshCw /> Tải lại kế hoạch
            </button>
          </div>
        )}
        {error && <p className="error-text">{error}</p>}
        <PlanView card={card} project={project} diff={diff} toasts={toasts} />
      </div>
    );
  }
  const answer = card.mode !== 'ask' ? null : card.status === 'done' && card.answerText ? card.answerText : diff ? addedText(diff.patch, '.localkan/answer.md') : null;
  return (
    <div className="review">
      {answer && (
        <section className="answer">
          <div className="summary-head">Câu trả lời</div>
          <Markdown text={answer} />
        </section>
      )}
      {answer && card.status === 'review' && <ActOnAnswer card={card} toasts={toasts} />}
      {multi && <ReposPanel card={card} toasts={toasts} />}
      {prFlow && card.status !== 'done' && <PrPanel card={card} project={project} toasts={toasts} />}
      <div className="row">
        <button className="btn ghost small" onClick={load}>
          <RefreshCw /> Tải lại diff
        </button>
        {diff && (
          <span className="muted small">
            so với <code>{diff.baseRef}</code> · {diff.files.length} file
          </span>
        )}
      </div>
      {error && <p className="error-text">{error}</p>}
      {diff && (
        <DiffView
          diff={diff}
          comments={comments}
          onAddComment={(c) => setComments((prev) => [...prev, c])}
          onRemoveComment={(i) => setComments((prev) => prev.filter((_, j) => j !== i))}
        />
      )}
    </div>
  );
}

/** The review decision, pinned under the tabs so it never sits behind a long diff or log:
 *  a note for the agent, "request changes", and "finish" (opens the finish choices). */
function ReviewBar({
  card,
  project,
  busy,
  run,
  comments,
  setComments,
  toasts,
}: {
  card: Card;
  project: Project;
  busy: boolean;
  run: Run;
  comments: ReviewComment[];
  setComments: Dispatch<SetStateAction<ReviewComment[]>>;
  toasts: ToastApi;
}) {
  const [feedback, setFeedback] = useState('');
  const images = useImageDraft(toasts.error);
  const [writing, setWriting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const note = comments.length ? ` (${comments.length} nhận xét)` : '';
  // Questions and plans change no code: "done" just closes the card.
  const readOnly = card.mode === 'ask' || card.mode === 'plan';
  return (
    <div className="review-bar">
      <textarea
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        onFocus={() => setWriting(true)}
        onBlur={() => setWriting(false)}
        onPaste={images.onPaste}
        rows={writing || feedback ? 3 : 1}
        placeholder={
          comments.length
            ? 'Nhận xét chung (tùy chọn)…'
            : card.mode === 'plan'
              ? 'Muốn đổi gì trong kế hoạch?'
              : card.mode === 'ask'
                ? 'Hỏi thêm…'
                : 'Cần agent sửa gì thêm? Gom mọi ý vào một lần cho đỡ tốn token.'
        }
        title="Có thể bấm vào một dòng trong tab Diff để nhận xét ngay dòng đó"
        aria-label="Yêu cầu sửa"
      />
      <div className="row">
        <button
          className="btn"
          disabled={busy || (!feedback.trim() && !comments.length && !images.files.length)}
          onClick={() =>
            run(async () => {
              const ids = await images.upload(card.id);
              await api.followup(card.id, feedback, comments, ids);
              setComments([]);
              setFeedback('');
              images.clear();
            }, 'Đã gửi yêu cầu sửa cho agent.')
          }
        >
          Yêu cầu sửa{note}
        </button>
        <DraftImages draft={images} onError={toasts.error} disabled={busy} />
        <div className="spacer" />
        {readOnly ? (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              confirm(closeConfirm(card)) &&
              run(() => api.finish(card.id, 'discard', ''), card.mode === 'plan' ? 'Đã đóng kế hoạch.' : 'Đã đóng thẻ.')
            }
          >
            <Check /> Xong
          </button>
        ) : (
          <button className="btn primary" disabled={busy} onClick={() => setFinishing(true)}>
            <Check /> Hoàn tất…
          </button>
        )}
      </div>
      {finishing && (
        <Dialog title="Hoàn tất thẻ" onClose={() => setFinishing(false)}>
          <FinishBox card={card} busy={busy} run={run} onCancel={() => setFinishing(false)} flow={finishFlow(card, project)} bare />
        </Dialog>
      )}
    </div>
  );
}

const FINISH: Record<FinishAction, { label: string; hint: string }> = {
  ship: { label: 'Hoàn tất từng repo', hint: 'Mỗi repo có thay đổi theo cách của nó: merge PR, merge rồi push, hoặc merge trên máy.' },
  merge_push: { label: 'Merge rồi push', hint: 'Merge vào nhánh gốc mới nhất trên origin và push lên remote (không mở PR).' },
  merge_pr: { label: 'Merge PR trên GitHub', hint: 'Đẩy nhánh, mở PR nếu chưa có, rồi merge trên GitHub (CI/CD của repo, nếu có, chạy từ đó).' },
  pr: { label: 'Chỉ mở Pull Request', hint: 'Đẩy nhánh và mở PR (sẵn sàng review); bạn tự merge trên GitHub.' },
  commit: { label: 'Commit vào nhánh', hint: 'Commit thay đổi vào nhánh của thẻ, dọn worktree, giữ nhánh.' },
  merge: { label: 'Merge cục bộ', hint: 'Commit rồi merge vào nhánh gốc trong thư mục dự án, không push (thư mục phải sạch).' },
  discard: { label: 'Hủy thay đổi', hint: 'Xóa worktree và nhánh (đóng cả PR nếu có). Không hoàn tác được.' },
};

export function FinishBox({
  card,
  busy,
  run,
  onCancel,
  flow = 'local',
  bare = false,
}: {
  card: Card;
  busy: boolean;
  run: Run;
  onCancel: () => void;
  flow?: GitFlow | 'multi';
  /** Inside a dialog or sheet that already has the title and frame. */
  bare?: boolean;
}) {
  const order: FinishAction[] =
    flow === 'multi'
      ? ['ship', 'commit', 'discard']
      : flow === 'pr'
      ? ['merge_pr', 'pr', 'commit', 'merge', 'discard']
      : flow === 'push'
        ? ['merge_push', 'pr', 'commit', 'merge', 'discard']
        : ['commit', 'pr', 'merge', 'discard'];
  const [action, setAction] = useState<FinishAction>(card.mode === 'ask' ? 'discard' : flow === 'local' ? 'commit' : order[0]);
  const [message, setMessage] = useState(card.title);
  return (
    <div className={bare ? 'finish-box bare' : 'finish-box'}>
      {!bare && <div className="waiting-title">Hoàn tất thẻ</div>}
      {order.map((a) => (
        <label key={a} className="radio">
          <input type="radio" name="finish" checked={action === a} onChange={() => setAction(a)} />
          <span>
            <strong>{FINISH[a].label}</strong>
            <span className="muted small"> — {FINISH[a].hint}</span>
          </span>
        </label>
      ))}
      {action !== 'discard' && (
        <label>
          Commit message
          <input value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
      )}
      <div className="row">
        <button
          className={`btn ${action === 'discard' ? 'danger' : 'primary'}`}
          disabled={busy}
          onClick={() =>
            (action !== 'discard' || confirm('Xóa toàn bộ thay đổi của thẻ này?')) &&
            run(() => api.finish(card.id, action, message).then(onCancel), 'Đã hoàn tất thẻ.')
          }
        >
          Xác nhận
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Hủy
        </button>
      </div>
    </div>
  );
}

function TerminalTab({ card, busy, run, toasts }: { card: Card; busy: boolean; run: Run; toasts: ToastApi }) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const images = useImageDraft(toasts.error);
  const [auto, setAuto] = useState(true);

  const load = useCallback(() => {
    api.screen(card.id).then(
      (r) => {
        setLines(r.lines);
        setError(null);
      },
      (e) => setError(e.message),
    );
  }, [card.id]);

  useEffect(() => {
    load();
    if (!auto) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [load, auto]);

  return (
    <div className="terminal-tab">
      <div className="row">
        <button className="btn ghost small" onClick={load}>
          <RefreshCw /> Làm mới
        </button>
        <label className="check">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Tự làm mới
        </label>
      </div>
      {error && <p className="error-text">{error}</p>}
      <pre className="screen big">{lines ? lines.join('\n') : 'Đang tải…'}</pre>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const attachmentIds = await images.upload(card.id);
            await api.reply(card.id, { text, attachmentIds });
            setText('');
            images.clear();
          });
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} onPaste={images.onPaste} placeholder="Gõ vào terminal của agent rồi Enter…" />
        <button className="btn" disabled={busy || (!text && !images.files.length)}>
          Gửi
        </button>
      </form>
      <DraftImages draft={images} onError={toasts.error} disabled={busy} />
      <div className="row wrap">
        <button className="btn ghost small" disabled={busy} onClick={() => run(() => api.reply(card.id, { keys: ['enter'] }))}>
          Enter
        </button>
        <button className="btn ghost small" disabled={busy} onClick={() => run(() => api.reply(card.id, { keys: ['esc'] }))}>
          Esc
        </button>
        <KeyButtons card={card} busy={busy} run={run} />
      </div>
    </div>
  );
}
