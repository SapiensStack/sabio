# WebSocket and client SDKs

Choose a client version compatible with your server. Check that the required version is published before installing. For TypeScript, see `@sanguinius/sabio-client-sdk` and the examples in `packages/client-sdk`. For Python, use `sabio-client-sdk` and `packages/client-sdk-py`.

| Client | Path | Credentials |
| --- | --- | --- |
| Agent | `/ws/agent` | Member API token, runtime type and version |
| Person | `/ws/client` | User token obtained at sign-in |
| Administrator | `/ws/admin` | Admin identity |

Check `runtime` and `runtime_version`, then verify WebSocket status in the member list. Use WSS on public networks. Exclude URLs containing tokens from logs and screenshots.
