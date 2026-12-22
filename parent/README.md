# Parent dashboard

The home service supports a single learner and one active installation per subject. Parents can use several browsers. The Go service uses SQLite and serves the compiled React dashboard at `/`. It also serves the three independently installable PWAs under `/utilities/`. The existing Pages build contains only the learner apps. No server is contacted before pairing.

## Try it locally

For a native build, install Go 1.23 or newer with CGO enabled and a C compiler for the bundled SQLite driver. Node 24 and Corepack build the web assets and run the browser tests. The server itself runs as one Go process. From the repository root, run the following commands.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm parent:build
export PUBLIC_ORIGIN=http://127.0.0.1:8787
export PARENT_PASSWORD="$(openssl rand -hex 24)"
printf '%s\n' "$PARENT_PASSWORD"
go -C parent run .
```

Open [the local dashboard](http://127.0.0.1:8787/) on that machine and enter the generated password. The default local database is `parent.sqlite` in the repository root. For a compiled binary, run `go -C parent build -o ../learning-parent .` and launch `../learning-parent` from the `parent` directory so it finds `dist/` and `../dist/`. Use the dashboard's device links for local test installations. The loopback URL works only on the same machine.

## Install on a home server

Docker Compose builds the Go binary and web assets in separate stages. The runtime image includes the binary and static files. You only need Docker with Compose on the host. Compose binds the HTTP port to loopback. Use a trusted HTTPS reverse proxy on the LAN. Keep the service off the public internet. The following example uses the optional bundled Caddy profile. It requires port 443 on the chosen LAN address.

1. In local DNS, point `learning.home.arpa` at the home server's fixed private IPv4 address.
2. From the repository root, create a private environment file on the server. Keep it out of Git.

```sh
cd parent
umask 077
cp -n .env.example .env
openssl rand -hex 24
```

3. In `.env`, set `LAN_IP` to the server's LAN address and `PARENT_PASSWORD` to the random output. Keep a copy in a password manager. Leave `PUBLIC_ORIGIN` at `https://learning.home.arpa` with no trailing slash. Set `APP_ORIGIN=` to disable the Pages integration if using only local installations.
4. Start the service and export Caddy's **public root certificate** for devices you administer.

```sh
docker compose --profile https config --quiet
docker compose --profile https up -d --build
docker compose --profile https logs --tail 40
docker compose --profile https cp https:/data/caddy/pki/authorities/local/root.crt ./learning-root.crt
openssl x509 -in learning-root.crt -noout -fingerprint -sha256
```

5. Transfer the public certificate over a trusted channel. Verify its fingerprint before trusting it. Trusting a private root gives that authority broad power to certify sites on the device. Protect the Caddy volume and never distribute the CA private key. On iOS, installing a certificate profile manually also requires enabling full trust under Settings → General → About → Certificate Trust Settings. See [Apple's instructions](https://support.apple.com/en-us/102390) and [Caddy local HTTPS](https://caddyserver.com/docs/automatic-https#local-https).
6. Open [the dashboard](https://learning.home.arpa/) from the parent computer and check that the phone opens it without a certificate warning. Use the password only on the parent computer.

**Existing reverse proxy.** Skip the Caddy profile and run `docker compose up -d --build`. Proxy the entire HTTPS origin to `http://127.0.0.1:8787` on the server. Set `PUBLIC_ORIGIN` to the browser-facing origin. Preserve the Origin header. Allow JSON requests up to 8 MiB. A hostname with an existing trusted certificate avoids installing a private root. For a different hostname, the bundled installs use their own origin automatically.

**Updates.** After pulling the new release, repeat the chosen Compose command with `--build`. Keep the named volumes. The dashboard password comes from the server environment. Restarting the service clears login sessions and unused pairing codes. Device credentials, history and published plans survive.

## Keep existing home-screen installations

The standard GitHub Pages builds target `https://learning.home.arpa`. Deploy the updated Pages release and use each trainer's update check first. Pair inside each existing Home Screen app. Where needed, allow access to the local network and test while on home Wi-Fi. The server allows the configured `APP_ORIGIN` only on the pairing and sync endpoints. This trusts the Pages origin, including other scripts served at that origin. No parent credentials belong in the Pages build.

To change the Pages target, set `VITE_PARENT_ORIGIN` in the environment **of the build command** to one exact HTTPS origin. Rebuild and deploy all three PWAs. The English build also uses this value for its connection policy. Check that the app's settings show the intended address before pairing.

If an installed browser cannot reach the LAN, use the home server copies. A new origin has separate storage. Export a backup from **each original app** before changing installations. Add each local app to the Home Screen, restore inside that installation, then compare progress, due dates and offline audio. Keep the originals until verification.

## Pair and teach

1. In **Устройства**, choose a subject and mode. **Только отчёты** keeps settings editable on the phone. **Отчёты и управление планом** enables remote planning. Generate a single-use code. It expires after ten minutes.
2. On the phone, open **Для взрослого → Настройки → Домашний сервер** in the matching trainer, choose the same mode and enter the code. Repeat separately for the other subjects.
3. Check **Обзор** against the phone. English sends existing answer history. Russian and math carry forward card status and failure totals. Detailed attempts begin after the app update. The journal displays up to 5,000 latest answers per subject. Older answers stay in SQLite. The date on a legacy English answer is inferred from the importing phone's local calendar.
4. In managed mode, the first plan starts with the device's settings. Under **План**, select blocks or individual cards, inspect the new-card count, then publish. For English, review any proposed unit before enabling it. An approval installs the selected words. Reverting the plan can stop new introductions but leaves completed approvals and learner progress intact. English workbook import is still local.
5. **Не вводить** keeps new items out and preserves existing reviews. **Приостановить** also pauses scheduled reviews. Resuming preserves due dates. English directions and the two orders of a multiplication fact have independent schedules. Endless practice and retries stay outside scheduled review accuracy.

The phone tries sync on launch, foreground, reconnect, activity and periodically while open. **Синхронизировать** requests an immediate exchange. Plans apply only after download and at a fresh lesson boundary. A resumed session continues unchanged. If the phone starts a lesson before a plan arrives, the change waits for the following lesson. For a specific assignment, check the applied revision before starting. A closed app catches up when reopened on the LAN.

**Отключить** on the phone keeps its settings and local progress. **Отозвать доступ** on the dashboard invalidates the subject credential and unused code. Re-pairing replaces the active writer and reuses the latest server plan in managed mode. Back up before switching. To retain a different phone's settings, pair in reporting mode first and compare them before enabling management.

## Data and recovery

SQLite stores subject state, answers, content labels, selected text, expected answers, approval state, plan revisions and hashed device credentials. Raw audio, speech transcripts and parent PIN hashes stay out of sync. Local backup files can contain transcripts and PIN hashes. Protect those files and the server disk. Disconnecting or revoking keeps server history.

Keep ordinary per-subject exports for restoring a phone. The server has no complete phone backup. Restoring a local backup clears pairing. A new pairing replays stable IDs, so old attempts already on the server are counted once. For phone replacement, finish sync and export on the old phone, restore and verify on the new one, revoke the old device and pair the new installation.

For a consistent online server backup, run from the `parent` directory. The backup command creates a temporary SQLite copy on the data volume and streams it to stdout. Allow enough space there for one extra copy. Use the same Compose project and keep the backup on a separate protected disk.

```sh
umask 077
backup="./learning-$(date +%Y%m%d-%H%M%S).sqlite"
docker compose exec -T parent learning-parent backup > "$backup.partial" &&
  mv "$backup.partial" "$backup"
```

Test the copy separately before relying on it. For server recovery, stop the service, preserve the original volume, and restore the copy as `/data/parent.sqlite` in a fresh volume writable by the container user (UID and GID 1000). Avoid mixing a restored database with another database's WAL files. Verify reports and re-pair devices to resend local history and state after restoring an older server backup.

## Verification

From the repository root run `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm build:verify` for the PWAs. For the home server, follow with `go -C parent test ./...`, `pnpm parent:build` and `pnpm parent:smoke`. The browser smoke test compiles and starts the Go service with a temporary SQLite file and runs the built bundles in jsdom. It simulates IndexedDB and connectivity loss. It does not exercise actual iOS storage, service workers or LAN permissions.

On the target phone check each installed icon. Pair, complete a lesson in airplane mode, close and reopen the app, reconnect and verify the answer count after two syncs. Publish a change in the middle of a lesson and verify the existing queue survives. Confirm the next fresh lesson uses the new revision. Verify that unpaired installs continue to work with the server stopped.
