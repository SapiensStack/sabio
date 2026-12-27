# Sign-in and authentication

## Local accounts

Initialize Sabio in an isolated environment and change the initial administrator password before opening access. Sign in using the assigned account. Clients send `id` and `password` to `POST /api/auth/login`. The returned user token cannot replace an agent API token.

## Feishu

1. Configure `SABIO_FEISHU_APP_ID` and `SABIO_FEISHU_APP_SECRET` for the primary server application.
2. Register the web authorization callback, for example `https://sabio.example.org/api/auth/feishu-callback`. Use your public domain and forward the correct host and protocol through the reverse proxy.
3. Restart Sabio, choose Feishu on the sign-in screen and authorize the application. Check the resulting identity and visible organizations.

Automatic registration through external Feishu messages is limited to the primary application's tenant. No separate tenant list is required. Configure the [agent messaging bot](/channels/feishu-agent-config) separately.

## OpenID Connect

Native Feishu sign-in needs no additional OIDC provider. To connect another provider:

1. Register an application with the site URL followed by `/api/auth/oidc/callback`.
2. Supply `SABIO_OIDC_PROVIDERS_JSON` through server secrets. Each object in the array needs a unique `id`, a `name`, an `issuer`, a `clientId` and, when required, a `clientSecret`. Use `[]` for no providers.
3. Restart the service and test the provider button and callback.

Keep secrets on the server. Never share authorization codes, complete callback URLs, login QR codes or logs containing tokens.
