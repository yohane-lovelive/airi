# Home server

This folder runs the AIRI backend for the devices of one owner, for example a gaming PC and a small PC that is always on. The devices sync chats, character cards, memories, settings, reminders, the mood, and the diary through it.

It uses the services of `../docker-compose.yaml`, with these differences:

- `setup.ts` makes new secrets for each server.
- The API, the sign-in, its pages, and the files have one address. Only this PC and the tailnet of the owner reach it.
- The services start again after a restart of Docker.
- A backup runs each 6 hours.

Do not use it for a public server. For a test on one computer, use the steps in [`../README.md`](../README.md#self-host-for-your-own-devices).

## Start the server

You need Docker, Node.js, pnpm, and [Tailscale](https://tailscale.com) with HTTPS certificates on.

1. Find the name of this PC in the tailnet with `tailscale status --json`. It is `Self.DNSName` without the last dot.
2. Make the settings. Give the name of this PC and the port 8444:

   ```sh
   node server/home/setup.ts https://mini-pc.example.ts.net:8444
   ```

3. Copy `server/home/.env` to a safe place on another device. It holds the only secrets of the server.
4. Build the sign-in pages with the same address:

   ```sh
   VITE_SERVER_URL=https://mini-pc.example.ts.net:8444 VITE_WEB_APP_URL=http://localhost:5173/ pnpm -F @proj-airi/ui-server-auth build
   ```

   In PowerShell, set the two values with `$env:NAME = 'value'` first.

5. Start the server. The first start downloads the text model of the memory search, about 330 MB.

   ```sh
   cd server/home
   docker compose up -d --build --wait
   ```

6. Open the server to your devices:

   ```sh
   tailscale serve --bg --https=8444 http://127.0.0.1:6112
   ```

Port 8443 stays free for the phone page of the desktop app.

On Windows, Docker Desktop and Tailscale start only after a sign-in to Windows. If the server must come back after a restart, turn on "Start Docker Desktop when you sign in to your computer" in the settings of Docker Desktop. An app that starts before the server connects by itself later.

## Connect a device

1. Write the address into `apps/stage-tamagotchi/.env.local`, and build the app again:

   ```sh
   VITE_SERVER_URL=https://mini-pc.example.ts.net:8444
   ```

2. Sign up in the app with an email address. The server sends no email, so mark the address as verified once. In `server/home`, run this command in PowerShell:

   ```powershell
   'UPDATE "user" SET email_verified = true;' | docker compose exec -T db psql -U postgres
   ```

3. Sign in on each device with this account. Start with the device that has your data.
4. Turn on the memory sync in Settings > System > Experimental Features. The account sync is already on with your own server. Leave it on: the sync from before it loses the times and the tool calls of your chats.
5. Upload the 3D model of your character in the model list. A model from before the sign-in stays on its device until then.

## Speak without a GPU

A PC without a GPU can speak with [irodori-cpu](https://github.com/nyosegawa/irodori-cpu). It needs an x86-64 processor with AVX2 and about 1 GB of memory. On an Intel N100, one second of work gives about 3.6 seconds of speech.

The devices share the chosen voice of AIRI. This PC needs the same voice under the same id, so make it from the same recordings. Use only recordings of a speaker who agrees.

1. In the Irodori-TTS settings of AIRI on the other PC, make a reference voice. Irodori-TTS-Server keeps its recordings in its `voices` folder, with names such as `airi-mio-x1.wav`. In this example, the id is `mio`.
2. Copy these recordings to a folder on this PC.
3. Add this line to `server/home/.env`:

   ```sh
   COMPOSE_PROFILES='voice'
   ```

4. Make the voice file in `server/home`. The first run downloads the model, about 1.8 GB.

   ```sh
   docker compose run --rm --build --user root --volume C:/recordings:/recordings:ro voice "irodori-cpu voice --model irodori-tts-v5-pdd2 /recordings/airi-mio-*.wav /voices/mio.voice.gguf"
   ```

5. Start the service:

   ```sh
   docker compose up -d --build --wait
   ```

6. If you add a voice later, restart the service with `docker compose restart voice`.

The voice goes before the memory search when the processor is busy. The `embedder` service uses one thread, so three cores of an Intel N100 stay free for the voice. On a PC with more cores, set `EMBEDDER_THREADS` in `server/home/.env`.

The caption and the sampling steps of the Irodori-TTS settings have no effect on this PC. The model sets them.

The voice files are in `server/home/voices`. Keep a copy of them, because the backup does not hold them.

## Back up and restore

The backups are in `server/home/backups`. Set `BACKUP_DIR` in `.env` to use another folder, for example one on another drive. A backup on the drive of the server does not help when that drive breaks.

- `database/` holds one copy of the database for each day, for 14 days. `BACKUP_KEEP_DAYS` changes the time.
- `storage/` holds the files of the chats and the characters. A deleted file stays there.

To go back to a backup, run these commands in `server/home`. The restore deletes the current data of the server.

```sh
docker compose down
docker compose run --rm restore
docker compose up -d --wait
```

`docker compose run --rm -e DAY=2026-12-28 restore` uses the copy of that day.

To move to another PC, copy `.env` and the backups there, and restore them. If the address changes, change `PUBLIC_URL` in `.env`, and do steps 4 and 6 above again.

## Update the server

Update every device and the server to the same version of this repository. The API changes the tables of the database at its start.

```sh
docker compose up -d --build --wait
```
