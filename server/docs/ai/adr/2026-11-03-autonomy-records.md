# Autonomy records

Status: proposed

## Context

[ADR 2026-11-02](../../../docs/ai/adr/2026-11-02-long-term-memory-and-recall.md) lets one owner use the character on several devices. Step M4a gave the floor to one device. Step M4b syncs the reminders and intentions, so the device that holds the floor runs them, wherever the owner asked for them.

- Reminders and intentions are small JSON objects that the client defines in `packages/core-agent`.
- The server does not need their shape. It only stores and syncs them.
- Small talk, commentary, and watches belong to the screen of one device, so they do not sync.
- [ADR 2026-12-28](../../../../docs/ai/adr/2026-12-28-two-synced-airis.md) adds the mood and the diary, because one character lives on two devices. It also needs a change of one device on the other while both run.

## Decision

Add an `autonomy-records` feature to the resource API. It is a document category of the [account change feed](2026-12-06-account-change-feed.md), `autonomy-record`, like character cards and memories. `documentStores` gives its store, its routes, and its deletion.

- A document is one reminder or one intention. Its id is the id of the record, which the client made.
- The fields are `kind` and `record`, a JSON object of 16 KiB at most. The kinds are `reminder`, `intention`, `profile`, `mood`, `diary-entry`, and `diary-coverage`.
- Step M5a adds the kind `profile`: one document with the id `owner-profile` holds the owner profile summary, so every device sends the same profile.
- A mood and a diary entry have no id of their own. The client makes one from the character and the day, so each device writes the same document.
- `diary-coverage` tells what a character wrote about already. Without it, the next holder of the floor writes about the same day again.
- The feed tells each connected device about a change at once. The client then reads the full list, because the records are few, and a reminder needs the newest state.
- The validator checks only the keys, the kind, and the size. The client checks the record with a Valibot schema when it receives it, because the server does not know the shape.
- One feature holds all kinds, so the client syncs them in one run.

## Scope

- Tables `autonomy_records` and `autonomy_record_fields`, and their migration.
- Routes `GET /`, `PUT /:id`, and `DELETE /:id` under `/api/v1/autonomy-records`.
- Account deletion removes the records.

## Non-goals

- Small talk, commentary, and watches.
- A check of the record on the server.
- A history UI.

## Limits

| Setting | Value | Reason |
| --- | --- | --- |
| Documents | 2,000 | Reminders and intentions stay few, and the diary keeps 120 entries. |
| Field value bytes | 4 MiB | 2,000 records of some hundred bytes fit with room. |
| One record | 16 KiB as JSON text | A reminder or an intention is a short object. |
| Revisions for each key | 5 | Enough to undo a recent change. |
| History bytes | 4 MiB | Bounds the history of one account. |
| Deleted record retention | 30 days | Same as the other synced features. |

## Module dependency graph

```mermaid
graph LR
  App[app.ts] --> Stores[services/domain/document-stores]
  Stores --> Service[services/domain/autonomy-records]
  Stores --> Route[routes/field-sync]
  Service --> FieldSyncStore[field-sync/store]
  Service --> Schema[schemas/autonomy-records]
  FieldSyncStore --> Feed[account change feed]

  Store[stores/autonomy-sync] --> Runner[composables/use-leader-document-sync]
  Store --> Records[libs/autonomy-sync]
  Store --> Missions[stores/missions]
  Store --> Intentions[stores/intentions]
  Store --> Mood[stores/mood]
  Store --> Diary[stores/diary]
  AccountSync[stores/account-sync] --> Store
```

## Affected files

```text
server/
  apps/api/
    drizzle/00xx_autonomy_records.sql              (new, generated)
    src/schemas/index.ts                           (export the tables)
    src/schemas/autonomy-records.ts                (new)
    src/services/domain/autonomy-records.ts        (new)
    src/services/domain/autonomy-records.test.ts   (new)
    src/services/domain/document-stores.ts         (the store, the routes, and the deletion)
  packages/server-sdk-shared/src/sync.ts           (the key of the category in the feed)
  docs/ai/adr/2026-11-03-autonomy-records.md       (new)
packages/
  stage-ui/src/composables/use-leader-document-sync.ts (new: the run loop of memories and records)
  stage-ui/src/libs/autonomy-sync/                 (new: fields and checks)
  stage-ui/src/stores/autonomy-sync.ts             (new)
  stage-ui/src/libs/account-sync/document-feed.ts  (a signal of the feed without a mirror)
  stage-ui/src/stores/account-sync.ts              (start a run after a change of another device)
  stage-ui/src/stores/{missions,intentions,mood,diary}.ts (apply a sync round)
  stage-ui/src/stores/mission-runner.ts            (deliver only with the floor)
```

## Sequence

```mermaid
sequenceDiagram
  participant P as Phone leader
  participant A as API /api/v1/autonomy-records
  participant D as Desktop leader (holds the floor)

  P->>P: the owner asks for a reminder at 9:00
  P->>A: PUT /:id { kind: reminder, record }
  A->>D: the feed names a changed record
  D->>A: GET /
  A-->>D: the new reminder
  D->>D: check the record, save it, and deliver it at 9:00
  D->>A: PUT /:id with the settled record
```

## Test plan

- Route tests with the mock database: no user, push and list, deletion, the owner filter, an unknown kind or key, a record that is not an object, a record over the limit, account deletion, and the event of the feed.
- Client unit tests: the fields of each kind, the check of each record, and the split of removals by kind.
- Client browser tests: a round of reminders keeps the other missions, a round of intentions reaches other windows, and only reminders and intentions leave the device.
