# Home server

Status: proposed

## Context

[ADR 2026-12-28](../../../../docs/ai/adr/2026-12-28-two-synced-airis.md) syncs two AIRIs of one owner through a server in the home. The compose file of this folder is for development. Its passwords are public examples, its addresses are `localhost`, and nothing makes a backup.

- A signed URL for a file holds the host name of the object storage. In the local stack, `s3.localhost` works for the API and for a browser on the same PC only.
- The sign-in pages run on a development server.

## Decision

Add `server/home`, a second compose file over `server/docker-compose.yaml`. The services stay the same, so a change of the local stack reaches the home server too.

- `setup.ts` writes `.env` with new secrets, and it never replaces an existing file.
- Caddy gives one address for the API, Auth, the built sign-in pages, and the bucket. It listens on `127.0.0.1`, and `tailscale serve` adds HTTPS for the tailnet.
- `S3_PUBLIC_ENDPOINT` is a new optional setting of the API. Signed URLs use this address, and the API talks to the storage on `S3_ENDPOINT` as before.
- A `backup` service copies the database with `pg_dump` and the folder of the object storage. A copy through the S3 API loses the checksums and the metadata of the files.
- A `restore` service puts one backup back. It has a profile, so `up` does not start it.
- A `voice` service runs [irodori-cpu](https://github.com/nyosegawa/irodori-cpu) for a PC without a GPU. It has a profile, because a PC with a GPU speaks with Irodori-TTS-Server on the same port.
- The devices sync the chosen voice. So the `voice` service answers to the model name and the voice id that AIRI uses with Irodori-TTS-Server. It has no list of its voices, and AIRI then sends only the id of the voice.
- The `voice` service makes one sentence at a time, and it takes waiting requests in any order. So AIRI sends one sentence at a time, and it plays the samples while they arrive.
- The `embedder` service uses one thread and few processor shares. With all cores, ONNX Runtime took the processor from the voice, and each embedding was slower too.

## Scope

- The compose file, the Caddyfile, the setup, and the README of `server/home`.
- `S3_PUBLIC_ENDPOINT` in the object store.

## Non-goals

- A public server, several owners, or email.
- An automatic update of the server.
- The same sound on both PCs. The CPU model is smaller than the model for a GPU.
- A backup on another device. The owner chooses the folder.

## Limits

| Setting | Value | Reason |
| --- | --- | --- |
| Backup rhythm | 6 hours | The database is small, and the loss after a defect stays short. |
| Copies of the database | One for each day, 14 days | The owner has time to see a mistake. |
| Threads of the embedder | 1 | On an Intel N100, one text takes 0.6 seconds with one thread, and 1.6 to 2.5 seconds with all cores. |
| Processor shares of the embedder | 128, and 1024 for the other services | A search of a memory can wait. A voice that waits makes a pause between sentences. |

## Module dependency graph

```mermaid
graph LR
  Device[AIRI on a device] --> Tailscale[tailscale serve]
  Tailscale --> Caddy
  Caddy --> API
  Caddy --> Auth
  Caddy --> Pages[built sign-in pages]
  Caddy --> Storage[object storage]
  API --> Database[(PostgreSQL)]
  API --> Storage
  API --> Embedder
  Device --> Voice[irodori-cpu on the same PC]
  Backup --> Database
  Backup --> Storage
```

## Affected files

```text
server/
  apps/api/src/services/adapters/s3-config.ts     (S3_PUBLIC_ENDPOINT)
  apps/api/src/services/adapters/object-store.ts  (sign with the public address)
  docs/ai/adr/2026-12-28-home-server.md           (new)
  home/                                           (new)
    docker-compose.yaml
    Caddyfile
    setup.ts
    README.md
    voice/Dockerfile
packages/provider-inference/src/providers/local/irodori-tts/  (a server without a voice list, and its stream of samples)
packages/core-agent/src/voice/output/response.ts              (`maxRequests` of a speech output)
packages/stage-ui/src/stores/modules/speech.ts                (play the samples while they arrive)
```

## Sequence

```mermaid
sequenceDiagram
  participant D as Device
  participant C as Caddy
  participant A as API
  participant S as Object storage

  D->>C: POST /api/v1/attachments
  C->>A: the same request
  A-->>D: an upload URL on the address of the server
  D->>C: PUT /airi-private/... with the file
  C->>S: the same request, with the same host name
  S-->>D: 200, the signature fits
```

## Test plan

- Unit test of the object store: signed URLs use the public address, and a deletion uses the internal one.
- Live check with new volumes: sign up, sign in as the desktop app does, upload and download a file, and refuse a changed signature.
- Unit test of the Irodori-TTS provider: a server without a voice list gets the id of the voice, and no `irodori` object.
- Unit test of the Irodori-TTS provider: a server without a voice list streams its samples, and the other server sends a file.
- Unit test of the speech output: with one request at a time, the next sentence starts only after the last one has all its audio.
- Live check of the voice on an Intel N100: AIRI speaks on the phone page.
- Live measurement on an Intel N100: a long reply while the embedder works, with the time until the first sound and the pauses.
- Live check of the backup: delete all volumes, restore, sign in, and download the same file.
