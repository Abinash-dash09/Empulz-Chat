# Contributing to Empulz Chat

1. **Create a branch** from the target base branch.
2. **Follow repo conventions:**
   - Keep `NODE_ENV` / secrets out of Git (never commit `.env` or `.env.local`).
   - Do not use `dangerouslySetInnerHTML` (enforced by ESLint).
   - Keep test coverage for new behavior or bug fixes.
3. **Run CI checks locally** before opening a pull request:
   - `pnpm format:check`
   - `pnpm lint`
   - `pnpm typecheck`
   - `pnpm test`
   - `pnpm test:integration` (against local Docker Compose Postgres + Valkey)
   - `pnpm build`
4. **Open a pull request** once all checks are green.
