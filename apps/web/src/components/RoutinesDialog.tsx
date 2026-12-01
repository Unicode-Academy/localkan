import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarClock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import {
  AGENT_LABELS,
  AGENTS,
  AUTO_FINISH_LABELS,
  CARD_MODES,
  type AgentId,
  type AutoFinish,
  type CardMode,
  type Effort,
  type Project,
  type Routine,
  type RoutineInput,
} from '@localkan/protocol';
import { api } from '../api.ts';
import { useAgentModels } from '../hooks.ts';
import { MODE_LABELS } from '../modes.ts';
import { readLastAgent, readLastModel } from '../models.ts';
import { clockLabel } from '../text.ts';
import { AUTO_FINISH_HINT, AutoFinishSelect } from './AutoFinish.tsx';
import { Dialog } from './Dialog.tsx';
import { EffortSelect, ModelSelect } from './ModelSelect.tsx';
import type { ToastApi } from './Toasts.tsx';

const DAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
/** Monday first, as the week is written in Vietnamese. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const WORKDAYS = [1, 2, 3, 4, 5];

const same = (a: number[], b: number[]) => a.length === b.length && a.every((d) => b.includes(d));

export function scheduleText(days: number[], time: string): string {
  const when = same(days, EVERY_DAY)
    ? 'Hằng ngày'
    : same(days, WORKDAYS)
      ? 'T2–T6'
      : same(days, [0, 6])
        ? 'Cuối tuần'
        : WEEK.filter((d) => days.includes(d))
            .map((d) => DAY_LABELS[d])
            .join(', ');
  return `${when} · ${time}`;
}

const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** A board's routines: tasks it runs by itself on a schedule, each run a new card. */
export function RoutinesDialog({ project, onClose, toasts }: { project: Project; onClose: () => void; toasts: ToastApi }) {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [editing, setEditing] = useState<Routine | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api.routines(project.id).then(setRoutines, (e: Error) => toasts.error(e.message));
  }, [project.id, toasts]);
  useEffect(load, [load]);

  const act = async (id: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(id);
    try {
      await fn();
      if (ok) toasts.info(ok);
      load();
    } catch (err) {
      toasts.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog title={`Việc định kỳ · ${project.name}`} onClose={onClose} wide>
      {editing ? (
        <RoutineForm
          project={project}
          routine={editing === 'new' ? null : editing}
          toasts={toasts}
          onDone={() => {
            setEditing(null);
            load();
          }}
        />
      ) : (
        <div className="routines">
          <p className="muted small">
            Việc chạy theo lịch: tới giờ, Localkan tạo một thẻ mới và giao luôn cho agent. Agent được dặn tự quyết định, không hỏi lại. Máy chạy bridge phải
            đang bật vào giờ đó.
          </p>
          <div className="row">
            <button className="btn primary" onClick={() => setEditing('new')}>
              <Plus /> Thêm việc định kỳ
            </button>
          </div>
          {routines === null && <p className="muted">Đang tải…</p>}
          {routines?.length === 0 && <p className="muted">Chưa có việc định kỳ nào.</p>}
          {routines?.map((r) => (
            <article key={r.id} className={`routine${r.enabled ? '' : ' dim'}`}>
              <div className="routine-head">
                <CalendarClock aria-hidden />
                <strong>{r.name}</strong>
                <span className="tag">{scheduleText(r.schedule.days, r.schedule.time)}</span>
                {r.autoFinish !== 'off' && <span className="tag">{AUTO_FINISH_LABELS[r.autoFinish]}</span>}
                <label className="check routine-toggle">
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    disabled={busy === r.id}
                    onChange={(e) => act(r.id, () => api.updateRoutine(r.id, { enabled: e.target.checked }))}
                  />
                  Bật
                </label>
              </div>
              <p className="muted small">
                {r.enabled && r.nextRunAt ? `Lần tới: ${clockLabel(r.nextRunAt)}` : 'Đang tắt'}
                {r.lastRunAt && (
                  <>
                    {' · '}Lần gần nhất: {clockLabel(r.lastRunAt)}
                    {r.lastCardId && (
                      <>
                        {' '}
                        (
                        <a
                          href={`#/card/${r.lastCardId}`}
                          onClick={() => {
                            onClose();
                          }}
                        >
                          mở thẻ
                        </a>
                        )
                      </>
                    )}
                  </>
                )}
              </p>
              {r.lastError && <p className="error-text small">{r.lastError}</p>}
              <div className="row wrap">
                <button className="btn small" disabled={busy === r.id} onClick={() => act(r.id, () => api.runRoutine(r.id), 'Đã tạo thẻ và giao cho agent.')}>
                  <Play /> Chạy ngay
                </button>
                <button className="btn ghost small" onClick={() => setEditing(r)}>
                  <Pencil /> Sửa
                </button>
                <button
                  className="btn ghost small danger"
                  disabled={busy === r.id}
                  onClick={() => confirm(`Xóa việc định kỳ "${r.name}"? Các thẻ đã chạy vẫn giữ nguyên.`) && act(r.id, () => api.deleteRoutine(r.id))}
                >
                  <Trash2 /> Xóa
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function RoutineForm({ project, routine, toasts, onDone }: { project: Project; routine: Routine | null; toasts: ToastApi; onDone: () => void }) {
  const models = useAgentModels(project.deviceId);
  const [name, setName] = useState(routine?.name ?? '');
  const [prompt, setPrompt] = useState(routine?.prompt ?? '');
  const [agent, setAgent] = useState<AgentId>(routine?.agent ?? readLastAgent());
  const [model, setModel] = useState<string | null>(routine ? routine.model : readLastModel(agent, models));
  const [effort, setEffort] = useState<Effort | null>(routine?.effort ?? null);
  const [mode, setMode] = useState<CardMode>(routine?.mode ?? 'act');
  const [days, setDays] = useState<number[]>(routine?.schedule.days ?? WORKDAYS);
  const [time, setTime] = useState(routine?.schedule.time ?? '08:00');
  const [autoFinish, setAutoFinish] = useState<AutoFinish>(routine?.autoFinish ?? 'off');
  const [enabled, setEnabled] = useState(routine?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const tz = routine?.schedule.tz ?? localZone();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const input: RoutineInput = { name, prompt, agent, model, effort, mode, schedule: { days, time, tz }, autoFinish, enabled };
    try {
      if (routine) await api.updateRoutine(routine.id, input);
      else await api.createRoutine(project.id, input);
      onDone();
    } catch (err) {
      toasts.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleDay = (d: number) => setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));

  return (
    <form className="form" onSubmit={submit}>
      <label>
        Tên
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Kiểm tra log lỗi hằng ngày" required autoFocus />
      </label>
      <label>
        Việc agent cần làm
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={6}
          required
          placeholder="Ví dụ: Cập nhật các package có bản vá bảo mật, chạy test; nếu test qua thì giữ thay đổi, nếu không thì bỏ."
        />
      </label>
      <div className="field">
        <span className="field-label">Lịch chạy</span>
        <div className="row wrap day-chips">
          {WEEK.map((d) => (
            <button type="button" key={d} className={`chip${days.includes(d) ? ' on' : ''}`} aria-pressed={days.includes(d)} onClick={() => toggleDay(d)}>
              {DAY_LABELS[d]}
            </button>
          ))}
          <button type="button" className="btn ghost small" onClick={() => setDays(EVERY_DAY)}>
            Hằng ngày
          </button>
          <button type="button" className="btn ghost small" onClick={() => setDays(WORKDAYS)}>
            T2–T6
          </button>
        </div>
        <div className="row">
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required aria-label="Giờ chạy" className="time-input" />
          <span className="muted small">Múi giờ {tz}</span>
        </div>
      </div>
      <div className="row wrap pickers">
        <select
          value={agent}
          onChange={(e) => {
            const a = e.target.value as AgentId;
            setAgent(a);
            setModel(readLastModel(a, models));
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
      <div className="field">
        <span className="field-label">Khi agent xong</span>
        <AutoFinishSelect value={autoFinish} onChange={setAutoFinish} />
        <span className="muted small hint">{autoFinish === 'off' ? 'Thẻ chờ bạn review như thẻ thường.' : AUTO_FINISH_HINT}</span>
      </div>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Bật lịch chạy
      </label>
      <div className="row">
        <button className="btn primary" disabled={busy || !days.length}>
          {routine ? 'Lưu' : 'Tạo việc định kỳ'}
        </button>
        <button type="button" className="btn ghost" onClick={onDone}>
          Hủy
        </button>
      </div>
    </form>
  );
}
