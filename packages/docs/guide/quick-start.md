# Local quickstart

Already have access to Sabio? [Create your first agent](/start/first-agent).

## Prerequisites

Use Node.js 22, pnpm 9 and MySQL 8. Run `pnpm install` at the repository root.

## Initialize an empty database

Use the scripts in `packages/server/sql` in order. Only run them on a new installation. Reinitializing an existing database can destroy data.

1. Follow `00.database.sql` to create `sabio-db`. Use a dedicated account with a random password and restrict source addresses.
2. Select the database. Run `01_schema.sql` to create the tables and `02_seed.sql` to initialize system accounts.
3. Use `packages/server/.env.example` as a reference for the local `.env.dev`. Set `SABIO_DB_NAME=sabio-db`, connection parameters, a unique `SABIO_JWT_SECRET` and `SABIO_CONTAINER_RUNTIME` (`docker` or `k8s`).

## Start and verify

Run `pnpm dev:server` and `pnpm dev:web` in separate terminals. Check `http://localhost:3100/health`, open `http://localhost:5173/admin` and change the initial password after signing in.

## Connect a runtime

Choose an agent image your environment can pull. Configure the image address and runtime parameters in the admin console. For Agno, verify PostgreSQL connectivity. See [Runtimes](/concepts/runtimes).

To edit the documentation, run `pnpm dev:docs` and open `/doc/` at the address printed in the terminal. Run `pnpm build:docs` before committing to check the build and links.
