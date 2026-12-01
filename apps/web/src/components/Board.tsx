import { useState, type DragEvent } from 'react';
import { Bot, CalendarClock, CirclePause, CornerDownRight, Eye, Hourglass, Image, KeyRound, ListTodo, Plus } from 'lucide-react';
import {
  AUTO_FINISH_LABELS,
  type Card,
  CARD_STATUS_LABELS,
  CARD_STATUSES,
  type CardMode,
  type CardStatus,
  type Device,
  type Project,
} from '@localkan/protocol';
import { api } from '../api.ts';
import { useAgentModels, type AgentModels } from '../hooks.ts';
import { MODE_TAGS } from '../modes.ts';
import { agentText } from '../models.ts';
import { clockLabel } from '../text.ts';
import { NewCardDialog } from './NewCardDialog.tsx';
import { RunBadge } from './RunBadge.tsx';
import { CostTag } from './UsageView.tsx';
import { DeployBadge } from './DeployView.tsx';
import type { ToastApi } from './Toasts.tsx';
import { CiLabel, ciSummary } from './PrPanel.tsx';

const COLUMN_HINTS: Record<CardStatus, string> = {
  todo: 'Kéo sang In Progress để giao cho agent',
  in_progress: 'Agent đang làm trong worktree riêng',
  needs_input: 'Agent đang chờ bạn trả lời hoặc duyệt',
  review: 'Xem diff, nhận xét hoặc hoàn tất',
  done: 'Đã commit, tạo PR, merge hoặc hủy',
};

export function Board({
  project,
  device,
  cards,
  activity,
  onOpen,
  onRetryProject,
  toasts,
}: {
  /** The latest step of each working card's agent. */
  activity?: Record<string, string>;
  project: Project;
  device: Device | null;
  cards: Card[];
  onOpen: (id: string) => void;
  onRetryProject: () => void;
  toasts: ToastApi;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<CardStatus | null>(null);
  /** Kind of card being created (the plan shortcut opens the dialog in plan mode). */
  const [creating, setCreating] = useState<CardMode | null>(null);
  const models = useAgentModels(project.deviceId);

  // To Do keeps the order you arrange; the other columns list cards in the order they arrived
  // there, newest at the bottom.
  const arrived = (c: Card) => c.statusAt ?? c.updatedAt;
  const byStatus = (s: CardStatus) =>
    cards
      .filter((c) => c.status === s)
      .sort((a, b) => (s === 'todo' ? a.position - b.position : arrived(a).localeCompare(arrived(b))) || a.createdAt.localeCompare(b.createdAt));

  const onDrop = async (e: DragEvent, target: CardStatus) => {
    e.preventDefault();
    setOverCol(null);
    const id = e.dataTransfer.getData('text/card-id') || dragId;
    setDragId(null);
    const card = cards.find((c) => c.id === id);
    if (!card || card.status === target) return;
    try {
      if (card.status === 'todo' && target === 'in_progress') {
        await api.start(card.id);
      } else if (target === 'done' && card.status === 'review') {
        onOpen(card.id); // finishing needs a choice (commit / PR / merge / discard)
        toasts.info('Chọn cách hoàn tất trong bảng chi tiết của thẻ.');
      } else {
        toasts.info('Thẻ chuyển cột theo trạng thái của agent. Mở thẻ để thao tác.');
      }
    } catch (err) {
      toasts.error((err as Error).message);
    }
  };

  return (
    <div className="board-wrap">
      {project.status !== 'ready' && (
        <div className={`banner ${project.status === 'error' ? 'error' : ''}`}>
          {project.status === 'pending' ? 'Đang đăng ký repo với Orca…' : `Chưa đăng ký được repo: ${project.error}`}
          {project.status === 'error' && (
            <button className="btn small" onClick={onRetryProject}>
              Thử lại
            </button>
          )}
        </div>
      )}
      {device && !device.online && (
        <div className="banner">
          Máy <strong>{device.name}</strong> đang offline. Mở Localkan Bridge trên máy đó để agent chạy được.
        </div>
      )}
      <div className="board">
        {CARD_STATUSES.map((status) => {
          const list = byStatus(status);
          return (
            <section
              key={status}
              className={`column col-${status} ${overCol === status ? 'drop' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOverCol(status);
              }}
              onDragLeave={() => setOverCol((s) => (s === status ? null : s))}
              onDrop={(e) => onDrop(e, status)}
            >
              <header className="column-head">
                <h3>{CARD_STATUS_LABELS[status]}</h3>
                <span className="count">{list.length}</span>
              </header>
              <p className="column-hint">{COLUMN_HINTS[status]}</p>
              <div className="column-body">
                {list.map((c) => (
                  <CardTile
                    key={c.id}
                    card={c}
                    activity={activity?.[c.id]}
                    models={models}
                    parentTitle={c.parentCardId ? cards.find((x) => x.id === c.parentCardId)?.title ?? null : null}
                    onOpen={() => onOpen(c.id)}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/card-id', c.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragId(c.id);
                    }}
                  />
                ))}
                {status === 'todo' && (
                  <div className="add-row">
                    <button className="btn ghost add-card" onClick={() => setCreating('act')}>
                      <Plus /> Thêm thẻ
                    </button>
                    <button
                      className="btn ghost add-card"
                      onClick={() => setCreating('plan')}
                      title="Trao đổi với agent về điều bạn muốn; agent lập danh sách việc để bạn nhập vào To Do"
                    >
                      <ListTodo /> Lập kế hoạch
                    </button>
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {creating && (
        <NewCardDialog
          projectId={project.id}
          deviceId={project.deviceId}
          cards={cards}
          initialMode={creating}
          onClose={() => setCreating(null)}
          toasts={toasts}
        />
      )}
    </div>
  );
}

function CardTile({
  card,
  activity,
  models,
  parentTitle,
  onOpen,
  onDragStart,
}: {
  card: Card;
  /** The agent's latest step, while it works. */
  activity?: string;
  models: AgentModels;
  parentTitle: string | null;
  onOpen: () => void;
  onDragStart: (e: DragEvent) => void;
}) {
  return (
    <article
      className={`tile ${card.waiting ? 'waiting' : ''}`}
      draggable
      onDragStart={onDragStart}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
      tabIndex={0}
    >
      <div className="tile-title">{card.title}</div>
      {parentTitle && <div className="tile-parent"><CornerDownRight /> tiếp từ: {parentTitle}</div>}
      {card.waiting && (
        <div className="tile-waiting">
          {card.waiting.kind === 'limit' ? (
            <>
              <Hourglass /> Hết hạn mức
              {card.waiting.resumeAt ? `, tự làm tiếp lúc ${clockLabel(card.waiting.resumeAt)}` : ': bấm Làm tiếp khi được làm mới'}
            </>
          ) : (
            <>
              {card.waiting.kind === 'login' ? (
                <>
                  <KeyRound /> Cần đăng nhập ·{' '}
                </>
              ) : (
                <>
                  <CirclePause />{' '}
                </>
              )}
              {card.waiting.text.split('\n')[0].slice(0, 90)}
            </>
          )}
        </div>
      )}
      {activity && card.status === 'in_progress' && (
        <div className="tile-activity" title={activity}>
          {activity}
        </div>
      )}
      {card.error && <div className="tile-error">{card.error.slice(0, 120)}</div>}
      <div className="tile-meta">
        <span className={`agent agent-${card.agent}`} title={agentText(card, models)}>
          {agentText(card, models)}
        </span>
        {MODE_TAGS[card.mode] && <span className="tag">{MODE_TAGS[card.mode]}</span>}
        {card.reopens > 0 && <span className="tag" title="Thẻ đã được mở lại để làm bổ sung">vòng {card.reopens + 1}</span>}
        {card.routineId && (
          <span className="tag" title="Tạo bởi việc định kỳ">
            <CalendarClock />
          </span>
        )}
        {card.autoFinish !== 'off' && card.status !== 'done' && (
          <span className="tag" title={`Khi agent xong: ${AUTO_FINISH_LABELS[card.autoFinish]}`}>
            <Bot /> {card.autoState === 'waiting_ci' ? 'chờ CI' : 'tự động'}
          </span>
        )}
        {card.repos.length > 0 && (
          <span className="tag" title={card.repos.map((r) => r.name).join(', ')}>
            {card.repos.length} repo
          </span>
        )}
        {card.pr && card.pr.state === 'open' && (
          <span className={`tag pr-ci ${ciSummary(card.pr).tone}`} title={`PR #${card.pr.number}${card.pr.draft ? ' (nháp)' : ''}`}>
            PR #{card.pr.number} <CiLabel pr={card.pr} short />
          </span>
        )}
        {card.attachments.length > 0 && <span className="tag" title="Ảnh đính kèm">
            <Image /> {card.attachments.length}
          </span>}
        {card.preview?.status === 'running' && (
          <span className="tag preview-tag" title={card.preview.url ? 'Đang xem trước, có link từ xa' : 'Đang xem trước trên máy'}>
            <Eye /> {card.preview.url ? 'link' : 'local'}
          </span>
        )}
        <CostTag card={card} />
        <DeployBadge deploy={card.deploy} />
        <div className="spacer" />
        <RunBadge state={card.runState} />
      </div>
    </article>
  );
}
