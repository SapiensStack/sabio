# Production deployment

1. Prepare MySQL using the [quickstart](/guide/quick-start). Supply server settings through the deployment environment or `packages/server/.env.prod`. Keep real configuration out of public images and version control.
2. Install dependencies at the repository root and run `pnpm build`. For PM2, verify paths and environment settings in `ecosystem.config.cjs`, then run `pm2 start ecosystem.config.cjs`.
3. Enable HTTPS on the reverse proxy, preserve `/api/` and `/doc/`, and support WebSocket upgrades under `/ws/`. Verify `/health`, login and chat connectivity.
4. Choose Docker or Kubernetes and configure an accessible Agno image. Verify that containers can reach Sabio and its [runtime dependencies](/concepts/runtimes). Inside a container, localhost refers to that container.
5. Rotate initial credentials before opening access. Verify database, attachment and workspace backups and review [message retention](/ops/config).
