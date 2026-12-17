# Kouland

Corporate website and CRM for Kouland Technology. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[DEPLOY.md](DEPLOY.md).

## Requirements

Node 20+, pnpm 12, PostgreSQL 15+.

## Setup

```bash
pnpm install
```

Copy the values from `.env.example` into `apps/api/.env` and `apps/web/.env.local`, then create the tables:

```bash
pnpm db:migrate
```

## Run

```bash
pnpm dev
```

- Website: http://localhost:3100
- API: http://localhost:4100/api (health check at `/api/health`)

## Other commands

| Command | What it does |
|---|---|
| `pnpm build` | Builds every package and app |
| `pnpm test` | Runs all unit tests |
| `pnpm e2e` | End-to-end tests in Chrome (desktop and phone sizes) on a fresh `_e2e` copy of the database: about 6 minutes. Report in `e2e/report/index.html` |
| `pnpm typecheck` | Type-checks every package and app |
| `pnpm db:deploy` | Applies migrations in production |

## Documents

- [DEPLOY.md](DEPLOY.md): hosting, variables, outside services
- [docs/RELEASE.md](docs/RELEASE.md): production release checklist
- [docs/HANDOVER.md](docs/HANDOVER.md): running the CRM day to day
- [docs/hr](docs/hr): HR and payroll guides for administrators, employees and developers
- [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md): acceptance criteria and how each is checked
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design decisions
