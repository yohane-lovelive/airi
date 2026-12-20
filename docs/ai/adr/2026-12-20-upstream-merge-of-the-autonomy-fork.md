# Merge of upstream into the autonomy fork

Status: accepted

Japanese version: [2026-12-20-upstream-merge-of-the-autonomy-fork.ja-JP.md](2026-12-20-upstream-merge-of-the-autonomy-fork.ja-JP.md)

## Context

The fork branched from upstream on 2026-11-13. On 2026-12-20, upstream was 263 commits ahead, and the fork had 134 own commits. Both sides had built the same parts in different ways:

- Upstream moved all client data from `localStorage` and many IndexedDB databases to three databases, see [ADR 2026-12-17](2026-12-17-local-profiles.md). Its migrator reads only the keys that upstream knows, and it runs once.
- Upstream built an account sync for settings and memories. The fork had its own sync for both on a self-hosted server.
- Upstream moved to xsAI v1, which has another shape for tools and providers.
- Upstream added recipe cards with timers, and a summary of long chats.

## Decision

### Storage

- The settings of the fork are settings of the new storage. A setting that belongs to one device, for example autonomous speech or screen perception, is a device setting. A setting about the memories belongs to the profile and does not sync.
- `legacy-v0-fork-settings.ts` in `packages/stage-shared` lists the old keys and databases of the fork. The migrator of upstream reads that list too. The list is a file of its own, so a merge of upstream does not touch it.
- Upstream once gave each display model its own settings, in a release that no build of the fork had. So the old values, for example the position and the lights, move to the first model that the renderer shows.
- The reminders, intentions, motions, timeline, model usage, and owner profile move into `sync_meta` of the profile. Each has its own key prefix.
- The migrator moves imported models and backgrounds. It does not copy them. A build from before this merge then finds no models in the same app data, so the owner needs a backup before the first start.

### Sync

- Settings and memories use the account sync of upstream. The settings sync and the memory routes of the fork are gone.
- A self-hosted server has no AIRI Cloud that grants the rollout flags. So the flags of the account sync and the memory sync are local switches there, and they are off by default.
- Three features of the fork stay on a self-hosted server: the search by meaning, the device floor, and the sync of reminders and intentions. They run while the memory sync is active. The hosted server does not have them.
- The search by meaning keeps a vector for each memory of the upstream table, in `character_memory_vectors`. Its routes are under `/api/v1/memory-search`.
- Settings and memories that the old sync of the fork stored on a server do not move. Each device keeps its memories, and the new sync sends them again.
- Migration 0045 adds the tables of the fork after the migrations of upstream. It accepts a database that has those tables from an earlier build of the fork.

### Chat

- `notifyConversation` is the notice of upstream: a finished task, a report of a card, or a settled action. `deliverNotice` is the notice of the fork. It tells the runner whether the character spoke.
- The summary of the fork for long chats stays. It does nothing while the compaction of upstream is on, so a chat never has two summaries.
- While automatic responses are off, a card with a timer makes no model call without a press of the owner.

### Settings pages

- Upstream opened `/settings/usage` for the Flux activity. The page of the fork for the tokens of model calls is now `/settings/model-usage`.
- The settings of memory work and of the owner profile are on the memory page of upstream, `/settings/memory`.

## Consequences

- A merge of upstream touches fewer shared files, because the fork keeps its tables, routes, and key lists in files of their own.
- An old build and a new build must not use the same app data in turns.

## Test plan

- Migrator tests move each old setting and each old database of the fork.
- Server tests run every migration on an empty database, and on a database with the tables of an earlier build of the fork.
- A start with a copy of a real profile checks the settings, chats, memories, and models.
