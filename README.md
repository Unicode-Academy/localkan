# Localkan

**English** · [Tiếng Việt](README.vi.md)

A Kanban board for AI coding agents. Every card is a task that an agent (Claude Code, Codex, Grok or Antigravity) works on in its own git worktree, **on your own machine**. You assign, answer, review and merge from the browser or your phone.

```
Web UI (React)  ⇄  Server (Node: API + WebSocket hub, MongoDB)  ⇄  Bridge (Rust/Tauri, on your machine)  ⇄  Orca runtime  ⇄  claude / codex / grok / agy
```

Your code, worktrees and agent sessions stay on your machine. The server only keeps board metadata and relays messages between your browser and the bridge.

> **Status:** early, used daily by its author. The bridge runs on macOS (tested on Apple Silicon); a Windows port is in progress. The UI is in Vietnamese for now; English UI contributions are welcome.

## Features

**Agents and tasks**
- Claude Code, Codex, Grok and Antigravity, with per-card model and effort.
- Three modes: **Act** (change code), **Ask** (answer a question without changing code) and **Plan** (break a goal into tasks you import as cards).
- Agents ask you questions through the board; you answer from any device, with images.
- Live activity log of what the agent is doing (files edited, commands run), read from its own session record.

**Automation**
- **Routines:** tasks a board runs by itself on a schedule (say, weekdays at 08:00). Each run is a new card, handed to the agent at once and told to decide by itself instead of asking.
- **Auto-finish**, per card or routine: when the agent reports success, commit, open a PR, or merge the board's way (a PR is merged once its CI passed). A run that changed nothing is closed without merging; a question is closed with its answer kept; anything that fails stays for your review, and you are notified.

**Review and follow-ups**
- Diff review with line comments, "request changes", and reopening a finished card with a follow-up request.
- An **Exchange** tab with every report, question, answer and request of a card, plus the agent's handoff note.
- Turn an Ask card's answer into a work card in one click: the agent gets the question and the whole answer as context.

**Context between tasks**
- Project memory (`.localkan/memory.md`), per-card handoff notes, and "continue from card": each new agent starts with what earlier ones learned.
- Board-level skills linked into every task for all agents.

**Git and delivery**
- Three flows per board: Pull Request (with CI status), merge and push, or local merge.
- Multi-repo boards (a folder holding `frontend/`, `backend/`…): one task spans several repos, each shipped its own way.
- After a merge, Localkan follows the commit's **GitHub Actions** runs (CI, auto deploy) and notifies you when they finish or fail.

**Away from your desk**
- A phone layout, Web Push notifications (done, needs you, failed, deploy result).
- Previews: runs the dev server of a card's worktree, with a password-protected ngrok link and screenshots.
- A shared browser for agents, with remote sign-in from your phone (agents never type passwords).

**Cost**
- Estimated AI cost per card and per board (at API list prices), budgets that warn or stop an agent, and a lean mode that starts agents without global MCP servers and plugins.

## How it works

| Column | You | Under the hood |
| :-- | :-- | :-- |
| **To Do** | Create a card, pick an agent and a mode. | Metadata on the server. |
| **In Progress** | Drag the card, or press "Giao cho agent". | The bridge creates a worktree and starts the agent with `orca orchestration worker-start`. |
| **Needs you** | Answer a question or confirm a prompt. | Agents ask through `orca orchestration ask`; terminal prompts are detected on screen. |
| **Review** | Read the diff, comment, request changes. | The agent reports `worker_done`; follow-ups go to the same agent in the same worktree. |
| **Done** | Commit, open a PR, merge, or discard. | git / `gh`, then the worktree is removed. |

| Folder | Role |
| :-- | :-- |
| `packages/protocol` | Shared types and protocol (TypeScript). The Rust side is `apps/bridge/core/src/protocol.rs`: change both together. |
| `apps/server` | Accounts, device pairing, boards and cards; relays between browsers and bridges. MongoDB. |
| `apps/web` | The board (React 19, Vite), desktop and phone layouts. |
| `apps/bridge/core` | Bridge core (Rust): server connection, Orca CLI, git, local logs, secret redaction. Includes the headless `lk-bridge`. |
| `apps/bridge/src-tauri`, `ui` | The desktop app (Tauri), living in the menu bar. |
| `tools/mock-agent.mjs` | A fake agent to run the whole flow without AI costs. |

## Quick start (self-hosted)

You need a server (any machine with Docker) and a Mac for the bridge. They can be the same machine.

**1. Run the server.**

```bash
cp docker.env.example .env
cp apps/server/.env.example apps/server/.env   # set DATABASE_URL and SETUP_TOKEN
docker compose up -d --build                    # add --profile mongo to run MongoDB too
```

The web UI listens on `127.0.0.1:8080` and the API on `127.0.0.1:8787`. Put them behind a reverse proxy with HTTPS; [`deploy/nginx/localkan.conf.example`](deploy/nginx/localkan.conf.example) is a complete example. Open the site and create the first account (it asks for `SETUP_TOKEN` when set).

**2. Install the bridge on your Mac.** Download `Localkan Bridge` from the [releases](../../releases), or build it (see below). The build is not signed yet, so macOS asks before the first launch. The bridge window lists what it needs (Git, Node.js, [Orca](https://github.com/stablyai/orca); `gh`, ngrok and Chrome are optional) and installs what is missing.

Install and sign in to at least one agent CLI yourself: `claude`, `codex`, `grok` or `agy`.

**3. Pair.** In the web UI open **Máy chạy bridge → Tạo mã ghép nối**, then enter the server address (`https://your-domain`) and the code in the bridge window.

**4. Create a board** on that machine, pointing at a git repository, add a card and drag it to In Progress.

## Development

Requirements: Node 24+ (the server runs TypeScript directly), pnpm, Rust (for the bridge), MongoDB, Orca, and an agent CLI (or the mock agent).

```bash
pnpm install
cp apps/server/.env.example apps/server/.env   # set DATABASE_URL
pnpm dev:server                                # http://127.0.0.1:8787
pnpm dev:web                                   # http://localhost:5173, proxies /api
```

Run the bridge, as the desktop app or headless:

```bash
cd apps/bridge && pnpm tauri dev
```

```bash
cd apps/bridge && cargo run -p localkan-bridge-core --bin lk-bridge -- pair --server http://127.0.0.1:8787 --code ABCD-EFGH
cd apps/bridge && cargo run -p localkan-bridge-core --bin lk-bridge -- run
```

Try everything without AI costs: with `LOCALKAN_MOCK_AGENT_CMD` set, every card runs the mock agent. Put `FAIL`, `ASK: question || a, b`, `LIMIT` or `LOGIN: <url>` in a card's text to exercise the other paths.

```bash
cd apps/bridge && LOCALKAN_MOCK_AGENT_CMD="node $PWD/../../tools/mock-agent.mjs" cargo run -p localkan-bridge-core --bin lk-bridge -- run
```

Build the desktop bridge (`.app` and `.dmg` in `apps/bridge/target/release/bundle/`):

```bash
cd apps/bridge && pnpm tauri build
```

Tests:

```bash
pnpm -r typecheck
cd apps/bridge && cargo test -p localkan-bridge-core
```

## Configuration

| Variable | Part | Meaning |
| :-- | :-- | :-- |
| `DATABASE_URL` | server | MongoDB connection string (required). |
| `SETUP_TOKEN` | server | Creating the first account needs this code. Set it whenever the server is reachable from the Internet. |
| `DATABASE_NAME` | server | Use another database than the one in `DATABASE_URL`. |
| `PORT`, `HOST` | server | Default `8787`, `127.0.0.1`. |
| `DATA_DIR` | server | Where card images are stored (default `apps/server/.data`). |
| `WEB_DIST` | server | Built web UI to serve (default `apps/web/dist`). |
| `SECURE_COOKIES=1` | server | Always mark cookies `Secure` (not needed behind a proxy sending `X-Forwarded-Proto: https`). |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | server | Fixed Web Push keys and contact (generated and stored in MongoDB otherwise). |
| `BIND_ADDRESS`, `FRONTEND_PORT`, `BACKEND_PORT` | Docker | Where the containers listen (see `docker.env.example`). |
| `ORCA_BIN` | bridge | Path to the `orca` CLI. |
| `LOCALKAN_BRIDGE_HOME` | bridge | Config, database and logs (default `~/Library/Application Support/dev.localkan.bridge`). |
| `LOCALKAN_TOKEN_STORE=file` | bridge | Keep the device token in a 0600 file instead of the Keychain. |
| `LOCALKAN_LOG=debug` | bridge | Verbose logs, including every orca call. |
| `LOCALKAN_MOCK_AGENT_CMD` | bridge | Run the mock agent (testing only). |

## Security model

Read this before exposing a server to the Internet.

- **The server can make your bridge act on your machine.** It starts agents, types into their terminals and runs git. Anyone who controls your server account controls the bridge's machine. Use HTTPS, a strong password and `SETUP_TOKEN`, and keep the server up to date.
- **Agents run without per-command approval** (Orca's defaults, e.g. Codex `--dangerously-bypass-approvals-and-sandbox`). They can run any command your user can, in the task's worktree and beyond. Run the bridge under an account and on a machine you are comfortable giving that power to.
- **What the server stores:** accounts (scrypt-hashed passwords), paired devices (token hashes only), boards and cards (titles, descriptions, status, agent reports), card images.
- **What it only relays:** agent logs, diffs, terminal screens, screenshots, and what you type into the shared browser (passwords included). The bridge masks strings that look like secrets before sending.
- **What never leaves your machine:** source code, worktrees, full logs, the device token (Keychain).
- `orca serve` listens on port 6768 on all interfaces. On untrusted networks, open Orca.app first so the bridge uses it instead.

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## Limitations

- The bridge reads agents' terminal screens to notice prompts and idle states; a new CLI release can change what it sees.
- One user per server. No rate limiting yet: keep the server behind a reverse proxy.
- GitHub Actions is the only deploy tracking (no Vercel / Netlify statuses yet).
- The UI is Vietnamese only.

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[GNU AGPL-3.0](LICENSE). You may use, modify and self-host Localkan freely. If you modify it and let others use it over a network (for example as a hosted service), you must publish your modified source under the same license.

Localkan drives [Orca](https://github.com/stablyai/orca) and third-party agent CLIs; they are separate projects under their own terms.
