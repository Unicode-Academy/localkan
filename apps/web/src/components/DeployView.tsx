import { useState } from 'react';
import { CircleCheck, CircleDashed, CircleX, Clock, ExternalLink, LoaderCircle, RefreshCw, Rocket, type LucideIcon } from 'lucide-react';
import { runFailed, type Card, type CardDeploy, type DeployRun, type DeployState } from '@localkan/protocol';
import { api } from '../api.ts';
import { clockLabel } from '../text.ts';
import type { ToastApi } from './Toasts.tsx';

type Tone = 'ok' | 'danger' | 'info' | 'muted';

const STATE: Record<DeployState, { label: string; short: string; tone: Tone; Icon: LucideIcon }> = {
  waiting: { label: 'Đang chờ GitHub Actions bắt đầu', short: 'chờ deploy', tone: 'info', Icon: Clock },
  running: { label: 'Đang chạy', short: 'đang deploy', tone: 'info', Icon: LoaderCircle },
  success: { label: 'Đã chạy xong, tất cả thành công', short: 'deploy xong', tone: 'ok', Icon: CircleCheck },
  failure: { label: 'Có workflow bị lỗi', short: 'deploy lỗi', tone: 'danger', Icon: CircleX },
  skipped: { label: 'Workflow bị bỏ qua, không deploy', short: 'không deploy', tone: 'muted', Icon: CircleDashed },
  none: { label: 'Không có workflow nào chạy cho commit này', short: '', tone: 'muted', Icon: CircleDashed },
  unknown: { label: 'Chưa biết kết quả (ngừng theo dõi trước khi chạy xong)', short: 'deploy ?', tone: 'muted', Icon: CircleDashed },
};

/** The deploy after the merge, on a board tile. Nothing when no workflow ran. */
export function DeployBadge({ deploy }: { deploy: CardDeploy | null }) {
  if (!deploy || deploy.state === 'none') return null;
  const s = STATE[deploy.state];
  return (
    <span className={`tag pr-ci ${s.tone}`} title={`GitHub Actions sau merge: ${s.label}`}>
      <Rocket aria-hidden /> {s.short}
    </span>
  );
}

function runLook(r: DeployRun): { text: string; tone: Tone; Icon: LucideIcon } {
  if (r.status !== 'completed') {
    const queued = r.status === 'queued' || r.status === 'waiting' || r.status === 'pending' || r.status === 'requested';
    return { text: queued ? (r.status === 'waiting' ? 'chờ duyệt' : 'đang chờ') : 'đang chạy', tone: 'info', Icon: queued ? Clock : LoaderCircle };
  }
  if (runFailed(r)) {
    const why: Record<string, string> = { cancelled: 'đã hủy', timed_out: 'quá giờ', action_required: 'cần duyệt', startup_failure: 'không khởi động được' };
    return { text: why[r.conclusion ?? ''] ?? 'lỗi', tone: 'danger', Icon: CircleX };
  }
  return { text: r.conclusion === 'skipped' ? 'bỏ qua' : 'thành công', tone: 'ok', Icon: CircleCheck };
}

/** What started a run, in words. */
const EVENTS: Record<string, string> = {
  push: 'khi push',
  pull_request: 'khi merge PR',
  pull_request_target: 'khi merge PR',
  workflow_run: 'sau workflow khác',
  workflow_dispatch: 'chạy tay',
  release: 'khi release',
};

/** "2 phút 05 giây" from a run's start to its last update. */
function took(r: DeployRun): string | null {
  if (!r.startedAt || !r.updatedAt) return null;
  const s = Math.max(0, Math.round((Date.parse(r.updatedAt) - Date.parse(r.startedAt)) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} phút ${String(s % 60).padStart(2, '0')} giây` : `${s} giây`;
}

/** GitHub Actions (CI, auto deploy) of the commit the card merged, followed until they finish. */
export function DeploySection({ card, toasts }: { card: Card; toasts: ToastApi }) {
  const [busy, setBusy] = useState(false);
  const d = card.deploy;
  if (!d) return null;
  const s = STATE[d.state];
  const multi = new Set(d.targets.map((t) => t.label)).size > 1;
  // Runs that did something first; a workflow whose push run was skipped while its PR-merge
  // run deployed shows both, the skipped one dimmed.
  const runs = [...d.runs].sort((a, b) => Number(a.conclusion === 'skipped') - Number(b.conclusion === 'skipped'));
  const refresh = async () => {
    setBusy(true);
    try {
      await api.refreshDeploy(card.id);
    } catch (err) {
      toasts.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`deploy tone-${s.tone}`}>
      <div className="deploy-head">
        <Rocket aria-hidden />
        <strong>GitHub Actions sau merge</strong>
        <span className={`pr-ci ${s.tone}`}>
          <s.Icon aria-hidden className={d.state === 'running' ? 'spin' : undefined} /> {s.label}
        </span>
        <button className="btn ghost small" disabled={busy} onClick={refresh} title="Đọc lại trạng thái từ GitHub (ví dụ sau khi chạy lại workflow)">
          <RefreshCw /> {busy ? 'Đang đọc…' : 'Kiểm tra lại'}
        </button>
      </div>
      <p className="muted small">
        {d.targets.map((t) => `${multi ? `${t.label}: ` : ''}commit ${t.sha.slice(0, 7)} trên ${t.branch}`).join(' · ')}
        {d.watching ? ' · đang theo dõi, có thông báo khi xong' : d.checkedAt ? ` · kiểm tra lúc ${clockLabel(d.checkedAt)}` : ''}
      </p>
      {runs.length > 0 && (
        <ul className="deploy-runs">
          {runs.map((r) => {
            const look = runLook(r);
            const time = took(r);
            return (
              <li key={`${r.repo}-${r.id}`} className={r.conclusion === 'skipped' ? 'dim' : undefined}>
                <look.Icon aria-hidden className={`run-icon ${look.tone}${look.Icon === LoaderCircle ? ' spin' : ''}`} />
                <span className="run-name">
                  {multi && <span className="muted">{r.repo} · </span>}
                  {r.name}
                </span>
                {r.event && <span className="muted small">{EVENTS[r.event] ?? r.event}</span>}
                <span className={`run-state ${look.tone}`}>{look.text}</span>
                {time && <span className="muted small">{time}</span>}
                {r.url && (
                  <a href={r.url} target="_blank" rel="noreferrer" className="small">
                    Xem <ExternalLink />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {d.error && <p className="muted small">Chưa đọc được GitHub: {d.error}</p>}
    </section>
  );
}
