## What changes

<!-- What changes for the user, and why. Link the issue: "Fixes #123". -->

## How I tested it

<!-- Commands run, and flows tried by hand (mock agent, real agent, phone layout…). Screenshots for UI changes. -->

- [ ] `pnpm -r typecheck` and `pnpm build:web`
- [ ] `cargo test -p localkan-bridge-core` (bridge changes)
- [ ] Protocol changes made in both `packages/protocol` and `apps/bridge/core/src/protocol.rs`, old bridges still work
