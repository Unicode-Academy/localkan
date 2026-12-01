import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, Brain, CalendarClock, CircleDollarSign, Eye, GitBranch, Globe, Kanban, LayoutDashboard, Plus, Settings2, Smartphone } from 'lucide-react';
import { formatUsd, summarizeUsage, type Card, type Device, type LogLine, type Project, type ServerToWeb } from '@localkan/protocol';
import { api, type AuthState, connectLive } from './api.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Board } from './components/Board.tsx';
import { AccountMenu } from './components/AccountMenu.tsx';
import { BoardDialog } from './components/BoardDialog.tsx';
import { latestActivity } from './text.ts';
import { Dashboard } from './components/Dashboard.tsx';
import { CostDialog } from './components/CostDialog.tsx';
import { CardPanel } from './components/CardPanel.tsx';
import { DevicesDialog } from './components/DevicesDialog.tsx';
import { Dialog } from './components/Dialog.tsx';
import { MemoryDialog } from './components/MemoryDialog.tsx';
import { RoutinesDialog } from './components/RoutinesDialog.tsx';
import { ProjectPreview } from './components/PreviewTab.tsx';
import { RemoteBrowser } from './components/RemoteBrowser.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { Toasts, useToasts } from './components/Toasts.tsx';
import { MobileApp } from './mobile/MobileApp.tsx';
import { NotificationsDialog } from './components/NotificationsDialog.tsx';
import { GitSettingsDialog } from './components/GitSettingsDialog.tsx';
import { currentSubscription, pushSupport, syncPush } from './push.ts';
import { DevicesContext, useNarrow } from './hooks.ts';

const LAST_PROJECT_KEY = 'localkan.lastProject';
const VIEW_KEY = 'localkan.view';

function readViewPref(): 'auto' | 'board' {
  try {
    return localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'auto';
  } catch {
    return 'auto';
  }
}
const MAX_LOG_LINES = 5000;

// Desktop page: every board at once (where the app opens), or one board's Kanban.
type Page = 'board' | 'overview';
/** The board select's entry for the overview. */
const ALL_BOARDS = '__all';

function readLastProject(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function App() {
  const [auth, setAuth] = useState<AuthState | null>(null);

  const refreshAuth = useCallback(() => {
    api.authState().then(setAuth, () => setAuth({ needsSetup: false, user: null }));
  }, []);
  useEffect(refreshAuth, [refreshAuth]);

  if (!auth) return <div className="splash">Đang tải…</div>;
  if (!auth.user) return <AuthScreen needsSetup={auth.needsSetup} tokenRequired={auth.setupTokenRequired} onDone={refreshAuth} />;
  return <Workspace email={auth.user.email} onLogout={() => api.logout().finally(refreshAuth)} />;
}

function Workspace({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [cards, setCards] = useState<Record<string, Card>>({});
  const [logs, setLogs] = useState<Record<string, LogLine[]>>({});
  const [projectId, setProjectId] = useState<string | null>(readLastProject);
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'devices' | 'project' | 'board' | 'cost' | 'memory' | 'routines' | 'preview' | 'browser' | 'notify' | 'git' | null>(null);
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [live, setLive] = useState(false);
  const toasts = useToasts();
  const narrow = useNarrow();
  const [viewPref, setViewPrefState] = useState(readViewPref);
  const setViewPref = (v: 'auto' | 'board') => {
    setViewPrefState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable */
    }
  };
  const mobile = narrow && viewPref !== 'board';
  const mobileRef = useRef(mobile);
  mobileRef.current = mobile;
  const [page, setPage] = useState<Page>('overview');
  // Boards and devices arrived (until then the main area waits instead of flashing "get started").
  const [loaded, setLoaded] = useState(false);
  // A desktop page only (a phone in Kanban view opens the board), and without any board there
  // is nothing to overview: the board page shows how to start.
  const canOverview = !narrow && projects.length > 0;
  const overview = canOverview && page === 'overview';
  // The phone and the overview page show every board's cards.
  const allCardsRef = useRef(mobile || overview);
  allCardsRef.current = mobile || overview;

  const project = projects.find((p) => p.id === projectId) ?? null;

  const loadAll = useCallback(async () => {
    const [ps, ds] = await Promise.all([api.projects(), api.devices()]).finally(() => setLoaded(true));
    setProjects(ps);
    setDevices(ds);
    if (!ps.length) setDialog((d) => d ?? (ds.length ? 'project' : 'devices'));
  }, []);

  const loadCards = useCallback(async (pid: string) => {
    const list = await api.cards(pid);
    setCards((prev) => {
      const next = Object.fromEntries(Object.entries(prev).filter(([, c]) => c.projectId !== pid));
      for (const c of list) next[c.id] = c;
      return next;
    });
  }, []);

  // Pick a project once the list is known.
  useEffect(() => {
    if (!projects.length) return;
    if (!projectId || !projects.some((p) => p.id === projectId)) setProjectId(projects[0].id);
  }, [projects, projectId]);

  // Only once the board is known: the remembered board may have been deleted since.
  const projectKnown = projects.some((p) => p.id === projectId);
  useEffect(() => {
    if (!projectId || !projectKnown) return;
    try {
      localStorage.setItem(LAST_PROJECT_KEY, projectId);
    } catch {
      /* storage unavailable */
    }
    loadCards(projectId).catch((e) => toasts.error(e.message));
  }, [projectId, projectKnown, loadCards, toasts]);

  // Notifications: keep this device's subscription known to the server, and show whether
  // this device gets notifications at all.
  useEffect(() => {
    syncPush();
    if (pushSupport().ok) currentSubscription().then((s) => setPushOn(!!s && Notification.permission === 'granted'), () => setPushOn(false));
    else setPushOn(false);
  }, [dialog]);

  // A tapped notification asks the open window to show that task.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'localkan.open' && typeof e.data.hash === 'string') location.hash = e.data.hash;
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);

  // Board layout: `#card/<id>` (from a notification or a shared link) opens that card.
  useEffect(() => {
    if (mobile) return;
    const open = () => {
      const m = location.hash.match(/^#\/?card\/([\w-]+)/);
      if (!m) return;
      history.replaceState(null, '', location.pathname + location.search);
      api.card(m[1]).then(
        (c) => {
          setCards((prev) => ({ ...prev, [c.id]: c }));
          setProjectId(c.projectId);
          setOpenCardId(c.id);
        },
        (e) => toasts.error(e.message),
      );
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [mobile, toasts]);

  // The phone overview shows every board's work, so it needs all boards' cards.
  const projectIds = projects.map((p) => p.id).join(',');
  const loadAllCards = useCallback(
    () => Promise.all(projectIds.split(',').filter(Boolean).map((id) => loadCards(id).catch(() => {}))),
    [projectIds, loadCards],
  );
  const loadAllCardsRef = useRef(loadAllCards);
  loadAllCardsRef.current = loadAllCards;
  useEffect(() => {
    if (mobile || overview) loadAllCards();
  }, [mobile, overview, loadAllCards]);

  useEffect(() => {
    const onMessage = (msg: ServerToWeb) => {
      switch (msg.type) {
        case 'card.updated':
          setCards((prev) => ({ ...prev, [msg.card.id]: msg.card }));
          break;
        case 'card.deleted':
          setCards((prev) => {
            const next = { ...prev };
            delete next[msg.cardId];
            return next;
          });
          break;
        case 'card.log':
          setLogs((prev) => {
            const existing = prev[msg.cardId] ?? [];
            const last = existing.at(-1)?.seq ?? -1;
            const fresh = msg.lines.filter((l) => l.seq > last);
            if (!fresh.length) return prev;
            return { ...prev, [msg.cardId]: [...existing, ...fresh].slice(-MAX_LOG_LINES) };
          });
          break;
        case 'device.updated':
          setDevices((prev) => {
            const i = prev.findIndex((d) => d.id === msg.device.id);
            if (i < 0) return [...prev, msg.device];
            const next = [...prev];
            next[i] = msg.device;
            return next;
          });
          break;
        case 'project.updated':
          setProjects((prev) => {
            const i = prev.findIndex((p) => p.id === msg.project.id);
            if (i < 0) return [...prev, msg.project];
            const next = [...prev];
            next[i] = msg.project;
            return next;
          });
          break;
        case 'project.deleted':
          setProjects((prev) => {
            const next = prev.filter((p) => p.id !== msg.projectId);
            // The open board is gone: show another one.
            setProjectId((cur) => (cur === msg.projectId ? (next[0]?.id ?? null) : cur));
            return next;
          });
          setCards((prev) => Object.fromEntries(Object.entries(prev).filter(([, c]) => c.projectId !== msg.projectId)));
          break;
      }
    };
    return connectLive(
      onMessage,
      () => {
        loadAll().catch(() => {});
        if (allCardsRef.current) loadAllCardsRef.current();
        else if (projectId) loadCards(projectId).catch(() => {});
      },
      setLive,
    );
    // Reconnect logic only needs the latest loaders; projectId changes are handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAll, loadCards]);

  const projectCards = useMemo(
    () => Object.values(cards).filter((c) => c.projectId === projectId),
    [cards, projectId],
  );
  const openCard = openCardId ? cards[openCardId] ?? null : null;
  const device = project ? devices.find((d) => d.id === project.deviceId) ?? null : null;
  const boardCost = useMemo(() => summarizeUsage(projectCards.map((c) => c.usage)), [projectCards]);
  const activity = useMemo(() => latestActivity(logs), [logs]);

  const setCardLog = useCallback((cardId: string, lines: LogLine[]) => {
    setLogs((prev) => ({ ...prev, [cardId]: lines.slice(-MAX_LOG_LINES) }));
  }, []);

  if (mobile) {
    return (
      <DevicesContext.Provider value={devices}>
        <MobileApp
          email={email}
          projects={projects}
          devices={devices}
          cards={cards}
          logs={logs}
          setCardLog={setCardLog}
          live={live}
          lastProjectId={projectId}
          toasts={toasts}
          onLogout={onLogout}
          onBoardView={() => setViewPref('board')}
          pushOn={pushOn}
          onNotify={() => setDialog('notify')}
        />
        {dialog === 'notify' && <NotificationsDialog onClose={() => setDialog(null)} toasts={toasts} />}
        <Toasts state={toasts} />
      </DevicesContext.Provider>
    );
  }

  return (
    <DevicesContext.Provider value={devices}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark" aria-hidden>
              <Kanban />
            </span>
            <span className="brand-name">Localkan</span>
          </div>
          {canOverview && (
            <button
              className={`btn ghost${overview ? ' on' : ''}`}
              onClick={() => setPage(overview ? 'board' : 'overview')}
              aria-pressed={overview}
              title={overview ? 'Về bảng Kanban đang chọn' : 'Xem tổng quan mọi bảng trên một màn hình'}
            >
              <LayoutDashboard />
              <span className="topbar-label"> Tổng quan</span>
            </button>
          )}
          <select
            className="project-select"
            value={overview ? ALL_BOARDS : (projectId ?? '')}
            onChange={(e) => {
              if (e.target.value === ALL_BOARDS) {
                setPage('overview');
                return;
              }
              setProjectId(e.target.value || null);
              setPage('board');
            }}
            aria-label="Chọn bảng"
          >
            {projects.length === 0 && <option value="">Chưa có bảng</option>}
            {canOverview && <option value={ALL_BOARDS}>Tất cả các bảng</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {project && !overview && (
            <button className="btn ghost" onClick={() => setDialog('board')} title="Đổi tên hoặc xóa bảng" aria-label="Cài đặt bảng">
              <Settings2 />
            </button>
          )}
          <button className="btn ghost" onClick={() => setDialog('project')}>
            <Plus />
            <span className="topbar-label hide-2"> Bảng mới</span>
          </button>
          {project && !overview && (
            <button
              className="btn ghost"
              onClick={() => setDialog('cost')}
              title="Chi phí AI của bảng (ước tính theo giá API)"
              aria-label="Chi phí AI"
            >
              <CircleDollarSign />
              <span className="topbar-label keep"> {boardCost.tokens > 0 ? formatUsd(boardCost.usd) : 'Chi phí'}</span>
            </button>
          )}
          {project && !overview && (
            <button
              className="btn ghost"
              onClick={() => setDialog('memory')}
              title="Bộ nhớ dự án và ghi chú bàn giao giữa các thẻ"
              aria-label="Bộ nhớ"
            >
              <Brain /><span className="topbar-label hide-2"> Bộ nhớ</span>
            </button>
          )}
          {project && !overview && (
            <button
              className="btn ghost"
              onClick={() => setDialog('routines')}
              title="Việc định kỳ: agent tự chạy theo lịch, tự duyệt hoặc merge nếu bạn chọn"
              aria-label="Việc định kỳ"
            >
              <CalendarClock /><span className="topbar-label hide-2"> Định kỳ</span>
            </button>
          )}
          {project && !overview && (
            <button
              className="btn ghost"
              onClick={() => setDialog('preview')}
              title="Chạy và xem trước thư mục dự án (nhánh đang checkout, thường là main)"
              aria-label={`Xem trước ${project.baseRef ?? 'main'}`}
            >
              <Eye /><span className="topbar-label hide-1"> Xem trước {project.baseRef ?? 'main'}</span>
              {project.preview?.status === 'running' && <span className="dot ok" style={{ marginLeft: 6 }} />}
            </button>
          )}
          {project && !overview && (
            <button
              className="btn ghost"
              onClick={() => setDialog('browser')}
              title="Trình duyệt dùng chung với agent (trình duyệt của Orca trên máy chạy bridge): xem, bấm, gõ, đăng nhập từ xa"
              aria-label="Trình duyệt"
            >
              <Globe /><span className="topbar-label hide-1"> Trình duyệt</span>
            </button>
          )}
          {project && !overview && (
            <button
              className="btn ghost"
              onClick={() => setDialog('git')}
              title={
                project.git.flow === 'pr'
                  ? `Git: Pull Request vào ${project.git.baseBranch ?? project.baseRef ?? 'main'}`
                  : project.git.flow === 'push'
                    ? `Git: merge rồi push lên ${project.git.baseBranch ?? project.baseRef ?? 'main'}`
                    : 'Git: merge cục bộ'
              }
              aria-label="Cài đặt git"
            >
              <GitBranch /><span className="topbar-label hide-2"> {project.repos.length ? `Git (${project.repos.length} repo)` : project.git.flow === 'pr' ? 'PR' : project.git.flow === 'push' ? 'Push' : 'Git'}</span>
            </button>
          )}
          <div className="spacer" />
          <button
            className="btn ghost"
            onClick={() => setDialog('notify')}
            title={pushOn ? 'Thông báo đang bật trên thiết bị này' : 'Bật thông báo khi việc xong'}
            aria-label="Thông báo"
          >
            {pushOn ? <Bell /> : <BellOff />}
          </button>
          <button className="btn ghost device-pill" onClick={() => setDialog('devices')} title="Máy chạy bridge">
            <span className={`dot ${device?.online ? 'ok' : 'off'}`} />
            <span className="device-name">{device ? device.name : `${devices.length} máy`}</span>
          </button>
          <span className={`live ${live ? 'ok' : 'off'}`} title={live ? 'Đang nhận cập nhật trực tiếp' : 'Mất kết nối'}>
            {live ? 'Live' : 'Offline'}
          </span>
          {narrow && (
            <button className="btn ghost" onClick={() => setViewPref('auto')} title="Giao diện gọn cho điện thoại">
              <Smartphone />
            </button>
          )}
          <AccountMenu email={email} onLogout={onLogout} />
        </header>

        {!loaded ? (
          <div className="splash">Đang tải…</div>
        ) : overview ? (
          <Dashboard
            projects={projects}
            devices={devices}
            cards={Object.values(cards)}
            activity={activity}
            onOpenCard={(c) => {
              setProjectId(c.projectId);
              setOpenCardId(c.id);
            }}
            onOpenBoard={(id) => {
              setProjectId(id);
              setOpenCardId(null);
              setPage('board');
            }}
          />
        ) : project ? (
          <Board
            project={project}
            device={device}
            cards={projectCards}
            activity={activity}
            onOpen={setOpenCardId}
            onRetryProject={() => api.retryProject(project.id).catch((e) => toasts.error(e.message))}
            toasts={toasts}
          />
        ) : (
          <div className="empty-state">
            <h2>Bắt đầu</h2>
            <ol>
              <li>Ghép nối máy tính của bạn (nơi có repo, Orca và các agent CLI).</li>
              <li>Tạo một bảng gắn với một repo git trên máy đó.</li>
              <li>Thêm thẻ việc, kéo sang In Progress để agent bắt đầu.</li>
            </ol>
            <div className="row">
              <button className="btn" onClick={() => setDialog('devices')}>
                Ghép nối máy
              </button>
              <button className="btn primary" onClick={() => setDialog('project')} disabled={!devices.length}>
                Tạo bảng
              </button>
            </div>
          </div>
        )}

        {openCard && project && (
          <CardPanel
            key={openCard.id}
            card={openCard}
            cards={projectCards}
            project={project}
            log={logs[openCard.id] ?? []}
            setLog={setCardLog}
            onClose={() => setOpenCardId(null)}
            toasts={toasts}
          />
        )}

        {dialog === 'notify' && <NotificationsDialog onClose={() => setDialog(null)} toasts={toasts} />}
        {dialog === 'git' && project && <GitSettingsDialog project={project} onClose={() => setDialog(null)} toasts={toasts} />}
        {dialog === 'board' && project && (
          <BoardDialog project={project} device={device} cards={projectCards} onClose={() => setDialog(null)} toasts={toasts} />
        )}
        {dialog === 'cost' && project && (
          <CostDialog
            project={project}
            device={device}
            cards={projectCards}
            onOpenCard={(id) => {
              setDialog(null);
              setOpenCardId(id);
            }}
            onClose={() => setDialog(null)}
            toasts={toasts}
          />
        )}
        {dialog === 'memory' && project && <MemoryDialog project={project} onClose={() => setDialog(null)} toasts={toasts} />}
        {dialog === 'routines' && project && <RoutinesDialog project={project} onClose={() => setDialog(null)} toasts={toasts} />}
        {dialog === 'browser' && project && (
          <Dialog title={`Trình duyệt dùng chung · ${project.name}`} onClose={() => setDialog(null)} wide>
            <RemoteBrowser project={project} cards={projectCards} toasts={toasts} />
          </Dialog>
        )}
        {dialog === 'preview' && project && (
          <Dialog title={`Xem trước ${project.baseRef ?? 'main'} · ${project.name}`} onClose={() => setDialog(null)} wide>
            <ProjectPreview project={project} toasts={toasts} />
          </Dialog>
        )}
        {dialog === 'devices' && (
          <DevicesDialog devices={devices} onClose={() => setDialog(null)} onChanged={loadAll} toasts={toasts} />
        )}
        {dialog === 'project' && (
          <ProjectDialog
            devices={devices}
            onClose={() => setDialog(null)}
            onCreated={(p) => {
              setProjects((prev) => (prev.some((x) => x.id === p.id) ? prev : [...prev, p]));
              setProjectId(p.id);
              setDialog(null);
            }}
            onPair={() => setDialog('devices')}
            toasts={toasts}
          />
        )}
        <Toasts state={toasts} />
      </div>
    </DevicesContext.Provider>
  );
}
