# AIRI Backend

Project AIRI's hosted backend source lives under this folder. Workspace package
names stay stable; the directory groups service source and database ownership
while production deployment configuration remains in `proj-airi/airi-railway`.

## Layout

- `apps/api`: resource API, business domains, database migrations, and API runtime.
- `apps/auth`: standalone Better Auth and OIDC service.
- `apps/embedder`: local-only text embedder for the memory search, with EmbeddingGemma 2.
- `packages/auth-shared`: Auth-owned database schema and principal contracts.
- `packages/backend-shared`: shared backend infrastructure (`./http`, `./internal-auth`, `./redis-stream`).
- `packages/server-sdk-shared`: Eventa contracts for the hosted chat WebSocket.
- `dev/caddy`: local-only public edge routing for the shared Auth/API origin.
- `home`: the stack for the devices of one owner, with its own secrets and a backup.
- `docker-compose.yaml`: complete local API + Auth + embedder + PostgreSQL + Redis + Caddy stack.

## Run locally

From the repository root:

```sh
pnpm dev:backend
```

The command uses `server/docker-compose.yaml` and exposes only Caddy at
`http://localhost:6112`.

## Self-host for your own devices

Use these steps to try the sync on one computer. The steps use the local
stack above, with its public example passwords. For daily use on several
devices, use [`home`](home/README.md) instead.

1. Create `server/apps/api/.env.local`. Both the API and Auth read this file.
   Make each secret a new random value, for example with `openssl rand -base64 32`.
   Email sign-in does not use Google or GitHub, but Auth needs a value for them.

   ```sh
   AUTH_UI_URL=http://localhost:5175/ui
   LLM_ROUTER_MASTER_KEY=<random base64 of 32 bytes>
   BETTER_AUTH_SECRET=<random base64 of 32 bytes>
   AUTH_GOOGLE_CLIENT_ID=unused
   AUTH_GOOGLE_CLIENT_SECRET=unused
   AUTH_GITHUB_CLIENT_ID=unused
   AUTH_GITHUB_CLIENT_SECRET=unused
   ```

2. Start Docker, then start the stack with `pnpm dev:backend`.
3. Run the sign-in pages on their own port. The stage apps use port 5173.
   `VITE_WEB_APP_URL` is the page that opens after an email verification.

   ```sh
   VITE_SERVER_URL=http://localhost:6112 VITE_WEB_APP_URL=http://localhost:5173/ pnpm -F @proj-airi/ui-server-auth dev --port 5175
   ```

4. Create `apps/stage-tamagotchi/.env.local` and `apps/stage-web/.env.local`
   with this line, and restart the apps.

   ```sh
   VITE_SERVER_URL=http://localhost:6112
   ```

5. Sign up with your email in an app. The stack sends no email without
   `RESEND_API_KEY`, so mark the address as verified once:

   ```sh
   docker compose -f server/docker-compose.yaml exec db psql -U postgres -c "UPDATE \"user\" SET email_verified = true WHERE email = 'you@example.com';"
   ```

   PowerShell does not read `\"` as a quote. In PowerShell, send the SQL
   through standard input:

   ```powershell
   'UPDATE "user" SET email_verified = true WHERE email = ''you@example.com'';' | docker compose -f server/docker-compose.yaml exec -T db psql -U postgres
   ```

6. Sign in on each device with the same account. Chats sync at once.
7. In Settings > System > Experimental Features, turn on the account sync and
   the memory sync. A self-hosted server has them as local switches, off by
   default.

A self-hosted server has no AIRI Cloud, so notifications and server feature
policies are off. Local experiments still work.
The sync sends the settings of the profile. Settings of one device, for
example audio devices and autonomous speech, stay on that device.
Sign in on your main device first. A new device takes the server settings
on its first run.

The stack also runs the memory embedder. Its first start downloads the text
model of EmbeddingGemma 2, about 330 MB, into the `embedder_models` volume.
The API finds memories by meaning only after that. Until then, the apps find
them by shared characters. `server/docs/ai/adr/2026-11-02-memory-store-and-search.md`
has the design.

Another device cannot use `localhost`. It needs the server on an HTTPS address.
[`home`](home/README.md) gives the server one through Tailscale.

## Railway deployment

API and Auth are separate long-running Railway services built from the same
repository. Keep each service's **Root Directory** at the repository root.
Both Dockerfiles copy workspace manifests and shared packages from that build
context. The project-level Railway configuration lives in
`proj-airi/airi-railway/.railway/railway.ts`.

| Service | Public role | Private dependency |
| --- | --- | --- |
| Resource API | Product and resource API | Auth issuer, JWKS, and `/internal/auth/*` |
| Auth | Better Auth and OIDC issuer | None (PostgreSQL and Redis only) |

The Infrastructure as Code file pins each Dockerfile, start command,
`/readyz` healthcheck, and watch patterns. Run the Railway plan from the
deployment repository before you apply a change.

### Service-to-service contract

Share database, Redis, and observability variables using Railway reference
variables rather than copying secret values between services. Configure the
unidirectional `API -> Auth` private link as follows:

| Consumer | Variable | Value source | Purpose |
| --- | --- | --- | --- |
| Resource API | `AUTH_SERVER_URL` | Auth's canonical public issuer URL | JWT issuer, audience, and public JWKS identity |
| Resource API | `AUTH_SERVER_INTERNAL_URL` | Auth's Railway private domain | Private JWKS, session lookup, and deletion calls |
| Resource API | `INTERNAL_AUTH_PRIVATE_KEY` | Private Ed25519 JWK JSON with `kid` | Signs `/internal/auth/*` requests to Auth |
| Auth | `PUBLIC_URL` | Auth's canonical public issuer URL | Better Auth and OIDC issuer URL; must equal API `AUTH_SERVER_URL` |
| Auth | `INTERNAL_AUTH_PUBLIC_JWKS` | Public Ed25519 JWKS JSON matching API's signing key | Zero-trust verification on `/internal/auth/*` |

Set `RATE_LIMIT_TRUSTED_PROXY=railway` only for services directly receiving
Railway proxy traffic. Keep `/internal/*` blocked at the public edge as
defense in depth: Resource API signs `GET /internal/auth/session` and
`POST /internal/auth/delete-account` over Auth's private domain with short-lived
request-bound Ed25519 JWTs, and Auth publishes `user.deleted` and
`user.signed_up` directly to Redis Streams.

The API remains the shared database migration owner. Do not add a Railway
pre-deploy migration command to Auth, and do not make Auth startup run shared
migrations. After either service deploys, Railway must receive `200` from that
service's `/readyz`; deployment success alone is not sufficient evidence that
the service can reach its required dependencies.

## Dev environment

The Railway `dev` environment is one shared slot. It has fixed public URLs, so
OAuth callbacks and payment webhooks stay registered when the code changes.

Work on your own branch in this repository. Do not merge into a shared test
branch. The `server-dev` branch is no longer a deploy source.

To test a branch, run the `Deploy to server-dev` workflow:

```sh
gh workflow run deploy-server-dev.yml -f branch=<branch> -f reset_database=true
```

The workflow does these steps in order:

1. It resets the dev Neon branch to its parent branch, `production`. The dev
   database then holds a copy of the production schema and data.
2. It sets the source branch of the Railway `ts-api` and `auth-server` services
   and deploys them. The API applies its migrations on startup.
3. It starts the `Cloudflare Workers (server-dev)` workflow on the same branch.

Railway deploys each later push to the branch. The frontend does not follow
pushes. Run the workflow again with `reset_database=false` to build it again.

The branch must be in this repository. Railway cannot deploy a branch of a
fork.

The reset removes all data that the previous branch wrote. This includes dev
accounts that are not in production. Set
`reset_database=false` only when the database already has the migrations of
the branch and no others. The Drizzle migrator applies only migrations that are
newer than the last applied migration. If the database already has a newer
migration from a different branch, the migrator skips the older migrations of
the new branch and reports no error.

The reset does not clear Redis. Cached values from the previous branch can stay
until they expire.

The workflow needs this repository configuration:

| Name | Kind | Value |
| --- | --- | --- |
| `RAILWAY_DEV_TOKEN` | Secret | Railway project token for the `dev` environment |
| `NEON_API_KEY` | Secret | Neon API key for the project that holds the dev database |
| `NEON_PROJECT_ID` | Variable | Neon project ID |
| `NEON_SERVER_DEV_BRANCH` | Variable | Name of the Neon branch that the dev `DATABASE_URL` points to |

The dev Neon branch is `serverlize-dev`. Its parent is `production`, so the
Neon API key can also read the production branch. Keep the key in the secret
only.

## Package boundaries

Frontend applications remain under `apps/`. Hosted-backend packages that
define a resource API protocol can live under `server/packages/`, even when a
frontend consumes their generated contract.

Cross-runtime server SDK and protocol packages remain under `packages/`
because Web, Electron, plugins, and independent services consume them.

Production Caddy routing, OpenTelemetry Collector configuration, observability
storage, and Grafana dashboards live in `proj-airi/airi-railway` so deployment
topology is not duplicated in the application repository.
