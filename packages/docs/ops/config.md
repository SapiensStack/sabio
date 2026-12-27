# Server configuration

Configure database access in `packages/server/.env.prod` or `packages/server/.env.dev`. Restart the server after changing container backend environment variables.

## Message retention

By default, Sabio retains 30 days of messages. Cleanup runs at startup and then daily in the server's local time zone. Each batch removes expired messages, mentions, associated attachment records and their files.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SABIO_MESSAGE_RETENTION_ENABLED` | `true` | Set to `false` to disable cleanup |
| `SABIO_MESSAGE_RETENTION_DAYS` | `30` | Positive number of days to keep |
| `SABIO_MESSAGE_RETENTION_DAILY_AT` | `03:30` | Local time in `HH:MM` format |
| `SABIO_MESSAGE_RETENTION_BATCH_SIZE` | `1000` | Positive number of messages per transaction |
