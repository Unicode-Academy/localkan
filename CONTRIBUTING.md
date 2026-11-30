# Contributing to Localkan

Thanks for helping. Issues and pull requests are welcome in English or Vietnamese (Đóng góp bằng tiếng Việt cũng được).

## Before you start

- **Bugs:** open an issue with what you did, what you expected and what happened. Include the bridge log if the bridge is involved (`LOCALKAN_LOG=debug`), with secrets removed.
- **Features:** open an issue first for anything larger than a small fix, so we can agree on the approach before you spend time on it.
- **Security problems:** do not open a public issue; see [SECURITY.md](SECURITY.md).

## Setting up

Follow [Development](README.md#development) in the README. The fastest loop needs no AI subscription:

1. MongoDB locally (`docker run -d -p 27017:27017 mongo`) and `DATABASE_URL=mongodb://127.0.0.1:27017/localkan`.
2. `pnpm dev:server` and `pnpm dev:web`.
3. The headless bridge with the mock agent (`LOCALKAN_MOCK_AGENT_CMD`), against a scratch git repository registered in Orca.

The mock agent reacts to markers in a card's text: `ASK: question || a, b` asks you a question, `FAIL` reports failure, `LIMIT` stops on a fake usage limit, `LOGIN: <url>` asks for a sign-in.

## Making changes

- **Protocol:** messages between server and bridge are typed twice, in `packages/protocol/src/index.ts` and `apps/bridge/core/src/protocol.rs`. Change both, and keep old bridges working (new fields optional, `#[serde(default)]` on the Rust side).
- **UI text:** the UI is Vietnamese for now. Write new UI strings in Vietnamese (or English if you cannot; a maintainer will translate). Code, comments and commit messages are in English.
- **Style:** follow the code around you. TypeScript is strict; Rust has no warnings. Prefer small, focused pull requests.
- **Tests:** add or update tests for logic you change (`cargo test -p localkan-bridge-core` for the bridge). For flows that need the bridge, describe how you tried them with the mock agent.

Before opening a pull request:

```bash
pnpm -r typecheck
pnpm build:web
cd apps/bridge && cargo test -p localkan-bridge-core
```

## Pull requests

- Describe what changes for the user and how you tested it. Screenshots help for UI changes (phone and desktop layouts).
- CI must pass.
- One maintainer approval is needed to merge.

## License of contributions

Localkan is licensed under the [GNU AGPL-3.0](LICENSE). By submitting a contribution, you agree that it is licensed under the same terms.
