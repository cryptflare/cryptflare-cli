# @cryptflare/cli

## 0.17.0

### Minor Changes

- 2d76769: Keep one sync connection per environment and repository, not one per secret.
  - `cf github connect --only KEY` on a repository that already has a push adds the key to that push instead of skipping it.
  - Add `cf github tidy`: it lists pushes split per secret, and `cf github tidy --yes` merges each group into its oldest push. Nothing on GitHub is overwritten or deleted.
  - SDK: add `syncConnections.consolidate({ dryRun })`. `syncConnections.create()` now returns `merged`, `keyFilter` and `excludeKeys`; `merged` is true when the API added the keys to the existing connection for that scope and destination.

### Patch Changes

- Updated dependencies [2d76769]
  - @cryptflare/sdk@1.6.0

## 0.16.0

### Minor Changes

- 761c9fd: Polish the terminal output. `cf` on its own shows a short welcome with your sign-in state and the commands to start with, instead of the full command list as an error. `cf --help` groups commands (Get started, Secrets, Sync, Integrations, Organisation, This CLI) and colours commands and flags. `cf login`, `cf auth status`, `cf whoami`, `cf status` and `cf doctor` share one layout, and `cf login`, `cf init`, `cf workspace create` and `cf environment create` suggest the next command (at a terminal only, never in a script). Tables shorten their widest column to fit a narrow terminal; piped output is never shortened. Errors lead with the message, then the code: `✗ Workspace not found [RESOURCE_NOT_FOUND]` replaces `Error [RESOURCE_NOT_FOUND] Workspace not found`, so a script that matched the old text on stderr should branch on the exit code instead.

## 0.15.0

### Minor Changes

- b349392: `cf sync` asks once a pass which environments changed and lists the secrets of only those, instead of listing every bound environment on every pass. One machine watching many repositories now sends a fraction of the requests it did. A full pass still runs every 15 minutes, and `cf sync run` always checks everything.

  The SDK adds `client.environments.markers({ environments })`, which returns a change marker for up to 100 environments in one call (`POST /v1/organisations/:org/secret-markers`).

### Patch Changes

- Updated dependencies [b349392]
  - @cryptflare/sdk@1.5.0

## 0.14.0

### Minor Changes

- e63e827: Ask before `cf sync auto <directory>` uploads any env file. The command lists the repositories it would set up and saves the directory only once you confirm, so the service uploads nothing before then. Without a terminal it shows the list and exits 1 unless you pass `--yes`.

## 0.13.1

### Patch Changes

- bd671bc: `cf sync` stops a pass after 5 overload answers (429 or 5xx) in total, not only after 3 in a row. An API refusing some requests still answers others, and each answer reset the in-a-row count, so a pass could log dozens of 503s before backing off.

## 0.13.0

### Minor Changes

- b545362: GitHub pushes for AI agents and committed manifests.
  - `cf mcp serve` has two new tools: `github_status` reports the repository (read from the git remote), whether the CryptFlare GitHub App is installed on the owner and reaches it, and which pushes exist; `github_connect` creates the missing pushes. Neither reads or returns a secret value.
  - `.cryptflare.json` takes an optional `github` section naming environments to push to the repository's GitHub Actions secrets. `cf sync init`, and the background service's automatic setup, create those pushes; `cf github connect` with no `--env` uses it too. A missing App installation is reported in one line and never fails setup.

### Patch Changes

- b545362: Automatic setup no longer binds copies, templates or more files than a person would check, and the sync service backs off an overloaded API.
  - Env file discovery skips dot-directories (`.claude/worktrees`, `.standards`), nested checkouts, template directories and template files such as `.dev.vars.example.tmpl`.
  - Git worktrees are never set up as projects of their own. A repository with more than 12 env files, or more than 5 new ones at once, is reported instead of set up.
  - A pass stops after three 429 or 5xx answers in a row and the service doubles its interval; a failed pass no longer polls at full rate. A file whose environment is missing is retried hourly instead of every pass.
  - Fixes a listener leak in `cf sync watch` that logged `MaxListenersExceededWarning`.

- Updated dependencies [b545362]
  - @cryptflare/sdk@1.4.2

## 0.12.1

### Patch Changes

- 79d6250: The `cf sync` background service now starts on every Linux machine. The systemd unit dropped hardening options a user service cannot apply (on systemd 249 under WSL every start failed with `218/CAPABILITIES`), and its restart cap moved to `[Unit]` where systemd reads it. A unit written by an older CLI is rewritten and restarted the next time any `cf` command runs, so no reinstall is needed. `cf sync install-service --enable` now checks the service is still running a few seconds after it starts. Stopping the service no longer waits for every pending repository setup to finish.

## 0.12.0

### Minor Changes

- bce048a: `cf run`, `cf pull` and `cf sync` work for members with `secrets:use` but no `secrets:read`. Values are pulled as `cf:v1` ciphertext: `cf run` decrypts them in memory for the child, and `cf pull` and `cf sync` write ciphertext to the file whatever the binding says. `cf env`, which prints values, refuses for such a member. `cf pull --encrypted` writes ciphertext for anyone.

### Patch Changes

- b44798c: Update `cross-spawn` to 7.1.2, which fixes command injection on Windows when spawning batch files. `cf run` spawns the command you give it, so this matters when that command is a `.bat` or `.cmd` file.
- Updated dependencies [6c28f25]
- Updated dependencies [0d6ebc2]
  - @cryptflare/sdk@1.3.4

## 0.11.1

### Patch Changes

- 71b5387: `cf update` and `cf doctor` give up on the npm registry after 10 seconds instead of waiting on a hung connection.

## 0.11.0

### Minor Changes

- 427a234: Add `cf dynamic github connect`, which connects a GitHub organisation to dynamic secrets from the terminal. It creates a GitHub App on the organisation from a manifest (one approval in the browser), sends you on to install it, waits for the installation, and saves a `github_app` dynamic secret config. Each lease from it is a GitHub installation token limited to the repositories (`--repos`) and permissions (`--permissions contents:read,pull_requests:write`) you chose; it is revoked when the lease ends and GitHub ends it after an hour regardless. `cf dynamic issue <config> --save --prefix GITHUB` stores it as `GITHUB_TOKEN`.

  Leave out `--github-org` and, when the GitHub CLI is signed in, `cf` lists your organisations to pick from. `--app-id` with `--private-key-file` uses an App you already have. The App's private key is held in memory and sent once to CryptFlare, where it is encrypted; it is never written to disk.

- 427a234: Add `cf github connect`, which pushes environments to a GitHub repository's Actions secrets. Run it in a checkout with the GitHub CLI signed in: it reads the repository from the git remote, uses `gh` to check you administer it and to create any missing GitHub environment, sends you to install the CryptFlare GitHub App on the owner if needed, and creates one push per environment (`--env staging --env prod:production`, or `--repository-secrets`). `--auto` pushes on every change; `--only`, `--exclude` and `--prefix` choose what is pushed and how it is named. `gh` runs as its own process, so its token is never read or stored; the pushes run through the GitHub App. `cf github list` shows the pushes and `cf github push <id>` runs one now.

## 0.10.0

### Minor Changes

- e92d7fa: Add device reports for the vault's new devices page. `cf sync` tells the dashboard what this machine is doing, so you can see whether each computer is still syncing: its name, operating system, CLI version, which background service runs the sync (systemd, launchd or a Windows scheduled task) and whether it is running, how many projects and files are registered, and how the last pass ended. It never sends file paths, project, workspace or environment names, keys or values; a failed pass is reported as a short code (`network`, `auth`, ...), never its message. `cf sync watch` reports on its first pass, at once when the state changes, and otherwise every five minutes; `cf sync run`, `install-service` and `uninstall-service` report once. A report never retries, gives up after five seconds, and never affects the sync.

  Add `cf device`: `cf device status` prints exactly what is reported, `cf device rename <name>` renames this machine on the devices page, and `cf device report off` (or `CRYPTFLARE_DEVICE_REPORT=0`) turns reporting off. `CF_DEBUG=1` prints why a report could not be sent.

- 89c80c3: Add encrypted local env files. `cf env encrypt <file...>` replaces each value with `cf:v1:<keyRef>:<nonce>:<ciphertext>` (AES-256-GCM, bound to the environment and the variable name) and keeps comments, blank lines, quoting, `export` prefixes, ordering and CRLF line endings; `--rotate` moves to the next key version and `--from-vault` rewrites values from CryptFlare. `cf env decrypt <file>` prints the plaintext (or `--format shell|json`) and writes a file only with `--out`. `cf env status` shows which files and values are encrypted without touching the network. `cf env migrate` plans the move for a whole repository (dotenv files, `.dev.vars`, `.envrc`, `.flaskenv`, docker-compose `env_file` targets, Streamlit and Dynaconf TOML, Firebase and .NET JSON, Terraform tfvars, `config/master.key`, `.npmrc` / `.yarnrc.yml` tokens), lists templates and secret-looking files to review by hand, warns about files whose plaintext is in git history, and with `--yes` pushes the values, rewrites the files and binds them in `.cryptflare.json` with `"encrypted": true`.

  `cf env migrate` takes `-w, --workspace <slug|id>` (an existing workspace; one that does not exist is refused unless `--create-workspace` is given), `-e, --environment <slug>` (every file into one environment) and `--group per-file|per-app|single`. With no `-w` it uses the organisation's only workspace when none is named after the folder. The plan, dry run included, reads the plan limits from the API (the subscription, or `GET /v1/organisations/:org/usage` for logins without `billing:read`), marks each file the plan has no room for, and prints the flag that would fit. A variable that two files of one environment define with different values is refused, naming the variable and files but never the values. With anything in the way, `--yes` changes nothing. `cf env decrypt` now gives each value back in its original quote style, and `cf run` forwards SIGTERM to a child that holds decrypted local values instead of leaving it running.

  `cf run` now decrypts the encrypted files bound around the current directory in memory with one key request per environment, adds `--env-file` and `CLOUDFLARE_INCLUDE_PROCESS_ENV` to a direct `wrangler dev`, and with `--materialize` writes plaintext for files a tool reads itself only while the command runs (restored on exit and on Ctrl-C). It fails closed when the key cannot be fetched. `cf sync`, `cf push` and `cf sync init` decrypt encrypted files in memory and write ciphertext back, so ciphertext is never uploaded as a value; the sync engine leaves TOML, JSON and tfvars bindings alone. Needs an API that serves `GET .../environments/:env/local-key`.

  SDK: add the error codes the API now answers with, so `err.code` can be compared against `ERRORS` without a string: `BILLING_COUPON_MISMATCH`, `BILLING_ALREADY_SUBSCRIBED`, `BILLING_NOT_A_GRANT` and `BILLING_NO_SUBSCRIPTION` (plan changes on an organisation with a complimentary plan from CryptFlare staff), and `BACKUP_RESIDENCY_REFUSED`.

### Patch Changes

- Updated dependencies [89c80c3]
  - @cryptflare/sdk@1.3.1

## 0.9.0

### Minor Changes

- e0825e6: **CLI:** `cf auth login` no longer puts the code in the link it opens. It prints the code and opens `https://vault.cryptflare.com/cli/auth`, where you type the code yourself, so a link someone sends you cannot ask you to approve their computer. The CLI tells the vault its name, version, computer name and operating system, which the vault shows before you approve. The code expires after 10 minutes. Polling follows RFC 8628: the CLI waits the interval the API gives and slows down when told to. If you click **Deny, I didn't start this** in the browser, the CLI stops at once and says the sign-in was denied.

  **SDK:** `cli.requestDeviceCode()` takes `clientVersion`, `hostname` and `platform` beside `clientName` (`CliDeviceInput`), `CliCheckResponse` matches the API: it reports `denied`, and no longer names who asked. `ERRORS` gains `AUTH_DEVICE_DENIED`, `AUTH_SLOW_DOWN` and `AUTH_REAUTH_REQUIRED`.

### Patch Changes

- 2c4ab2c: **SDK:** Every resource method now calls the route the API serves, and almost every method returns the type that route declares.
  - 181 methods that returned `Promise<unknown>` now return the response type inferred from the API's own Zod schemas (exported from the package root). Ten still return `unknown`: their routes publish no schema, or they are redirects.
  - Calls that could not have worked are fixed. Where the API needs a field the method did not take, the input changed:
    - `auth.requestOtp`, `verifyOtp`, `verifyTotp`, `cli.checkDeviceCode`, `approveDevice`, `pollToken`, `onboarding.verifyCheckout`, `sso.oidcCallback`, `status.checkUnsubscribe`, `tokens.redeemClaim`, `wellKnown.jwks` and `organisations.checkSlug` now use the API's paths.
    - `tokens.create` now takes and sends `workspaceId` and `environment` (both required by the API).
    - `tokens.createClaimLink` posts to `/tokens/claim-links` and takes `{ name, workspaceId, scopes, environment, expiresInMinutes? }`.
    - `transfers.accept` / `transfers.decline` take `{ token }` and send it; `transfers.pending(options?)` no longer takes an unused input.
    - `integrations`: the AWS/GCP federation and secret-list methods and the seven provider list methods take `integrationId`; `listAwsSecrets` no longer takes `region` and `listGcpSecrets` no longer takes `project` (the API never read them); `registerAzure` takes only the organisation; `githubCallback` takes `installationId: number`, `state` and an optional `setupAction`; `githubInstallUrl` returns the `{ data: { url, state } }` envelope.
    - `rotationPolicies.get` / `create` take `{ workspace, environment, key }`.
    - `tags.create` / `tags.delete` take `{ resourceType, resourceId, tag }`.
    - `billing.confirmSession` sends `sessionId`.
    - `support.uploadAttachment` takes `{ ticketId, file: Blob, filename? }` and uploads multipart form data. Request bodies may now be `FormData`.
    - `organisations.toggleFeature` posts `{ feature, enabled }` to `/features` and is no longer deprecated.
  - `checkSlug`, `getFeatures`, `resendInvitation`, `tokens.toggle` and `serviceTokens.toggle` returned `undefined`; they now return the response body.
  - A missing organisation, workspace or environment slug throws `ConfigurationError` instead of a plain `Error`, and `secrets.revealAll` stopping at its page limit throws `UnknownAPIError` (`code: 'pagination_limit'`), so both can be caught with `instanceof CryptFlareError`.
  - Every public method's JSDoc names the permission (or session) the route requires.
  - **Security fix, breaking in practice:** `auth.verifyTotp` now takes `{ pendingLoginToken, code }`. Pass the `pendingLoginToken` that `auth.verifyOtp` returns when `requiresTotp` is true (single use, valid for 5 minutes). The old `{ userId, code }` call could not be made secure: a user id alone let anyone skip the email code and attack the 6-digit second factor directly, so the API now ignores `userId` and answers such a call with `401 AUTH_TOTP_INVALID`.

  **CLI:**
  - `cf service-token list` showed every token as disabled with blank "last used" and "expires" columns; it now reads the fields the API sends.
  - `cf token create` now sends the workspace and environment the API requires.
  - `cf doctor` reports the token kind and organisation (the email it tried to print is not part of the token identity response).
  - `cf status` no longer shows a "Daily Requests" usage row that was always 0 (the API does not report daily usage there).
  - `cf run` with no command after `--` prints a usage error (exit 2) instead of crashing.
  - `cf config unset <key>` rejects keys that are not settings (exit 2) and lists the valid ones, instead of silently doing nothing.
  - `cf org use` and the update notices read "Pick an organisation" / "New version available".

  **MCP client:** Validate every server response at runtime instead of trusting its shape. A malformed envelope or list entry now rejects with `McpError` code `UPSTREAM_ERROR` (status 502). `listPrompts()` returns `arguments: []` when the server omits them, and `listResources()` defaults a missing `mimeType` to `text/plain`.

- 1c560bc: **SDK:** Types and errors now match the API.
  - `SecretSettings`, `SecretVersion` and `WhoAmI` are inferred from the API's own schemas. `auth.getMe()` now returns `AuthMeResponse` (`{ user, organisations }`), which is what `/v1/auth/me` sends.
  - `ERRORS` / `ErrorCode` are generated from the API's registry and include every code it can emit (`POD_NOT_FOUND`, `ACCESS_TOKEN_IP_BLOCKED`, `CONFIRMATION_*`, `IMPORT_*` and the MCP codes were missing).
  - New `RequestAbortedError`: a caller's `AbortSignal` no longer surfaces as `ConnectionError` and is never retried.
  - New `EnvelopeError` for malformed or undecryptable `cfenv:` envelopes; `unseal` checks the envelope shape.
  - A 2xx response that is not JSON (for example a proxy's HTML page) or is malformed JSON now throws `UnknownAPIError` with `code: 'invalid_response'` instead of resolving `undefined`. Plain-text bodies are returned as strings.
  - New `client.request(descriptor, options)` escape hatch for endpoints without a typed method. `client.runner` is deprecated in favour of `client.request` and will be removed in the next major version.
  - Enum fields that were typed `string` now carry their literal unions: SSO `default_role` (`OrgRole`), compliance `framework` / `format` / `sections`, dynamic-secret `provider`, billing `addonType`, and secrets-import `source` / `conflictPolicy`. Code that passed arbitrary strings there will need a valid value.

  **MCP client:** Every request now has a timeout (`timeoutMs`, default 30s) and accepts an `AbortSignal`, client-wide or per call. A timeout rejects with `McpError` code `REQUEST_TIMEOUT`, a caller abort with `REQUEST_ABORTED` (never retried). Extra `headers` can no longer override `Authorization`. The exported types now match what the server sends: `Tool` uses `deprecated` and `category` (was `deprecation`, `endpoint`, `tags`), `ToolListEntry` carries `annotations`, and the new `ToolErrorPayload` describes the JSON inside an `isError: true` tool result, which is how the server now reports tool failures.

  **CLI:** Warnings and notes now go to stderr so piped output only carries data, and exit codes tell failure classes apart: `2` usage, `3` authentication, `4` network, `1` anything else. See "Exit codes" in the README. `cf whoami` and `cf auth status` use the SDK's typed `getMe()` response.

- c4434eb: **SDK:** Drop the `zod` peer dependency. The published types now work with Zod 3, Zod 4 or no Zod at all.

  The SDK never used Zod at runtime. Its types were Zod schema declarations inlined into `dist/index.d.ts`, so they only type-checked against the one Zod major the SDK was built with, and the optional peer range (`^3.20.0`) pinned consumers to Zod 3. The monorepo is now on Zod 4. Moving the peer range to `^4` would have broken every consumer still on Zod 3, and Zod 4's declarations do not type-check against Zod 3.25's `zod/v4` subpath or Zod 4.0 either, so a dual range such as `^3.25.0 || ^4.0.0` was not possible.

  The vendored types are now generated as plain TypeScript (`scripts/materialize-vendored.mjs`): every `z.infer<>` alias is resolved to a type literal and the output is compiled on its own to make sure nothing still points at Zod. All 347 exported request and response types are structurally the same as in the previous release. If you only installed `zod` for the SDK's types, you can remove it.

  **CLI:** The bundled request schemas now run on Zod 4, and the package is built with tsup 9. No command or flag changes.

- Updated dependencies [2c4ab2c]
- Updated dependencies [e0825e6]
- Updated dependencies [1c560bc]
- Updated dependencies [c4434eb]
  - @cryptflare/sdk@1.3.0

## 0.8.0

### Minor Changes

- 14cd95c: Capture new keys from a local env file, and stop needing `-w`/`-e` inside a project.

  **Capture.** `cf sync` only ever pushed keys that already existed remotely: a key typed into `.env` for the first time was reported and skipped, so getting a new secret into CryptFlare still meant a separate `cf secret set` with the right flags. A binding can now opt in with `"capture"` in `.cryptflare.json`:
  - `"auto"` creates the key in the bound environment on the next pass.
  - `"prompt"` asks first when run at a terminal (`cf sync run`), and does nothing unattended.
  - `"off"` (the default) is the previous behaviour.

  Set it once for the whole manifest or per binding. It is read from the manifest on every pass, so changing it does not need a re-run of `cf sync init`. New keys are validated before anything is sent, so an empty value or a lower-case name is reported rather than half-uploaded.

  **No flags inside a project.** `cf run`, `cf env` and `cf secret list/get/set` read `.cryptflare.json` and use the binding nearest the current directory, so `cf run -- npm start` works in a bound repository with no `-w`, `-e` or `.env` file. `--binding <file>` picks a binding by name. Flags still win when given.

  **`cf secret set`** now does what its description said: it creates the secret, or rotates it when the key exists. `--generate [bytes]` stores a random value without printing it, and `--envs dev,production` writes one value to several environments.

  **`cf env -f powershell`** emits `$env:KEY = '...'` for PowerShell. `-f dotenv` now quotes values that need it instead of printing them raw.

  **Windows.** `cf run` and `cf update` start `.cmd` shims (`npm`, `pnpm`, `vite`, `wrangler`) correctly.

  **Large environments.** Revealing a whole environment is paged. `secrets.revealAll()` (SDK) follows the pages; `secrets.revealMany()` accepts `limit` and `cursor` and returns `nextCursor`. Environments with more than 30 secrets could not be pulled at all before, because the reveal budget was charged per key against a 30-per-minute limit.

  **Batch results.** `secrets.batchCreate`, `batchUpdate` and `batchDelete` return the finished per-item result (`results`, `summary`) instead of a job to poll. `secrets.batchStatus` is deprecated. The CLI now reports any key the server did not write, where it previously assumed success. `batchCreate` and `create` accept `description` and `metadata`.

  **The sync service stops when it is logged out.** A revoked token used to be retried every minute indefinitely. After three passes in which every binding is refused as unauthenticated, `cf sync watch` exits with a message saying to log in again, and the systemd unit no longer restarts it.

  **Side by side files.** With `.env` and `.env.production` bound in one directory, a command with no flags now means the development file (`.env.local`, `.env.development`, `.env`, `.dev.vars`, `.envrc`, in that order). It used to refuse to choose. Production is never picked implicitly: ask for it with `--env` or `--binding`.

  **`cf mcp serve`.** A local MCP server for AI coding agents, using your `cf auth login` session. Its tools generate a secret, store one that is already in an env file, and sync the files. None of them returns a secret value.

  **`cf dynamic`.** `cf dynamic issue <config>` mints a credential from a dynamic secret config. With `--save --prefix NAME` it stores the credential as secrets in the bound environment instead of printing it. `cf dynamic list` and `cf dynamic revoke <lease>` complete the set.

  **Edits are picked up at once.** `cf sync watch` watches the bound files and runs a pass within a second of a save, instead of waiting out a poll interval that backs off to ten minutes. Where the filesystem cannot be watched it says so and keeps polling.

  **Background service on macOS and Windows.** `cf sync install-service` installs a launchd agent on macOS and a logon scheduled task on Windows, alongside the existing systemd unit. `cf sync uninstall-service` removes whichever is installed.

  **New project in one command.** In a repository with env files and no `.cryptflare.json`, `cf sync init` now proposes a manifest instead of failing: one environment per file, named `<app>-<stage>`, capture on for development files. It warns about env files git is tracking or not ignoring. `cf sync init --create --yes` writes it, creates the workspace and environments, and uploads each file.

  **Hands-off for a whole directory.** `cf sync auto ~/code` names a directory once. From then on every git repository under it that has a `.env`, `.dev.vars` or `.envrc` is set up without a command: it gets a manifest and its own workspace, its files are uploaded, and it is kept in sync. A fresh clone that already carries a manifest gets its env files pulled. `cf sync auto <dir> --remove` stops it. With the background service installed there is nothing to run per project.

  **Edits made during a sync pass are no longer lost.** A value changed on disk while a pass was running was recorded as already synced and never uploaded. The pass now keeps its baseline on the value it actually compared, and the file watcher remembers a change that arrives while the loop is busy.

  **`cf login` and `cf logout`.** Both now exist at the top level, as the same commands as `cf auth login` and `cf auth logout`. `cf login` checks a saved key before refusing: an expired or revoked key is replaced without a `cf logout` first, a key that still works is kept unless you pass `--force`, and when the API cannot be reached the key is kept and the message says why. When the sync service stops because its key is refused, the log line names the command to run.

  **The running service follows the registry.** `cf sync watch` read the automatic directories and the registered projects once, at start, so `cf sync auto <dir>` or `cf sync init` needed a service restart. It now re-reads the registry on every pass and is woken when the registry file changes. A directory added while the service runs is set up at once. A service started before anything is registered waits instead of exiting.

  **New env files are picked up.** A repository that was already set up was never looked at again, so a new `apps/worker/.dev.vars` or `.env.production` was not synced until `.cryptflare.json` was edited by hand. `cf sync run` and `cf sync watch` now find env files with no binding, name their environment by the usual rules, create it, and append the binding. Existing bindings are never renamed, removed or rewritten. A file that names a stage other than `dev` is bound with capture `off`, so its keys are reported and not uploaded. This only happens for a manifest with `"autoDiscover": true`, which `cf sync auto` and `cf sync init` write when they generate one. A manifest written by hand does not have it and is never edited. `"ignore": ["path/.env"]` keeps single files out. Conflict sidecars and editor backups are no longer mistaken for env files.

  **Two files, one environment.** Two files of a project bound to the same workspace, environment and pod overwrite each other on every pass. `cf sync` now refuses those files with a message naming them and the environment, syncs the rest, and `cf sync run` and `cf sync init` exit with a non-zero code. `cf sync add` refuses the registration.

  **Plan limits are predictable.** `cf sync init --create` and hands-off setup compare what a repository needs with what the plan has left before creating anything. Files that do not fit are left out in manifest order, not registered, and reported on one line with the plan's limits and where to upgrade. The files that fit are synced. A plan-limit refusal is asked about again once an hour, never on every pass, and that includes the secret limit when capturing new keys. Before, the repository was registered anyway and every pass failed on the environments that were never created.

### Patch Changes

- Updated dependencies [14cd95c]
  - @cryptflare/sdk@1.2.0

## 0.7.1

### Patch Changes

- 7a2632c: Tell `cf init` and `cf sync init` apart.

  Two commands are called `init`: the account setup wizard, and the one that sets a repository up from its committed `.cryptflare.json`. Running the wrong one gives a clean help screen with no hint you are in the wrong place, so `--create` looks missing when it is simply on the other command.

  `cf init` now says so in its help, its one-line description points at `cf sync init`, and it warns when run in a directory that has a `.cryptflare.json`. The warning is informational rather than a block, since authenticating first is exactly what you need before `cf sync init` can work.

- 7a2632c: Fix `cf update` reporting success while leaving the old version installed.

  The installer was chosen by whichever package manager happened to be on PATH, checking pnpm first. On any machine with pnpm - every machine with a pnpm monorepo - `cf update` ran `pnpm add -g` against a CLI that npm had installed. pnpm wrote into its own global tree, the copy on PATH was never touched, and the command still printed "Updated to x.y.z". The update silently did nothing, every time.

  The package manager is now derived from where the running CLI actually lives, and the reported version is read back off disk afterwards rather than inferred from the installer's exit code. When the two disagree it says so, names the path still holding the old version, and gives the command that will work.

## 0.7.0

### Minor Changes

- 713949b: Show progress while the CLI is working, instead of appearing frozen.

  Only five commands had a spinner, so most of the CLI - `cf secret list`, `cf workspace list`, `cf sync run` and the rest - printed nothing at all until their output appeared. Worse, the SDK sleeps for up to a minute waiting out the reveal endpoint's 30/min rate limit, and did so in complete silence: no output, no exit, indistinguishable from a hang. That silence is what made a large `cf sync init` look dead for two minutes.

  Progress is now driven from the client's request hooks, so every command gets it without each one remembering, and a rate-limit wait shows a live countdown saying why it is waiting and for how long. Command-specific labels still win where they exist, since "Comparing with remote..." beats a generic "Fetching secrets...".

  Spinners render to stderr and only on a TTY, so `cf env -f json | jq` and `cf pull --json > file` stay clean and CI logs do not fill with escape codes.

- a5b1018: Add `cf sync init --create` to provision a project from its manifest.

  `cf sync init` only ever pulled, which assumed someone had already built the remote structure by hand. For a repository whose `.cryptflare.json` names six environments that meant `cf workspace create` plus one `cf environment create` per environment before a single secret could move - thirteen commands for a small repo - and skipping it made the pull fail with an opaque "workspace not found".

  `--create` reads the manifest, creates any workspace or environment it names that does not exist, then pushes each local file up to seed it. It is idempotent, so it is safe to re-run over a partially provisioned project, and each file is validated in full before anything is sent.

### Patch Changes

- 8abb817: Reject two projects binding the same file on disk.

  The registry rejected a duplicate project id, and a duplicate file within one project, but nothing stopped two different projects claiming the same path. A real registry drifted into exactly that - `peak-blog` and `peak-physique` both owning `apps/blog/.env` in the same directory - which gives one file two independent merge bases: every pass processes it twice, and a write by one project reads as a local edit to the other. It is now refused at load, naming both projects.

  Binding the same relative filename in different repositories is unaffected, since paths resolve against each project's root.

## 0.6.0

### Minor Changes

- 580b710: Reveal many secrets in one request instead of one request per key.

  Every consumer looped `secrets.reveal()`, and each of those is a full worker invocation paying auth, org context, RBAC, a quota Durable Object hop and several D1 queries to move a single value. Bootstrapping a ten-file repository cost 69 requests; it now costs 10. `cf pull` over a 23-secret environment goes from 24 requests to 1.

  Adds `POST .../secrets/reveal`, `secrets.revealMany()` in the SDK, and routes `cf pull`, `cf run`, `cf sync init`, `cf sync run`, `cf daemon` and `cf diff --values` through it.

  The rate limit is deliberately unchanged. The server charges one unit per key against the same 30/min bucket a single reveal uses, so batching buys round trips, not budget - otherwise adding the endpoint would have turned a 30/min ceiling into 30 batches/min. Keys travel in the request body rather than the query string so they cannot reach access logs, and one audit row records the whole batch with every key named, because a queue send per key would be a subrequest per secret.

  A CLI running against an API deployed before this endpoint existed falls back to single reveals on a 404; any other error propagates, so a 429 cannot fan out into N requests.

### Patch Changes

- f94e45d: Stop a single failed request from taking down a whole command.
  - `requirePermission` refreshes the token's scopes from `/auth/whoami`, and a failure there aborted the command. The check is advisory - the server enforces the same rule - so it now falls back to an expired cache, and returns "unknown" when there is none, letting the request proceed to the authoritative check. A 401/403 still fails closed, because a bad credential is an answer rather than an outage. A 503 on `/whoami` was killing entire `cf sync init` bootstraps this way.
  - `cf sync init` aborted on the first file it could not pull, leaving a half-populated clone and no list of what was missing. Every binding is now attempted, failures are reported together, and the exit code still reflects them.
  - `cf sync init` upserted the registry by manifest id, so running it in a second checkout silently repointed the sync service at the new path and stopped syncing the original. It now refuses, naming both paths, and takes `--id` to register a second checkout separately.

- d45f466: Stop `cf diff` reporting "in sync" when only the key names match.

  It compared key names and nothing else, so a local file whose every value was stale printed "Local and remote are in sync (keys match)" and exited 0 - the exact check someone runs before a deploy. It now says keys matched and values were not compared, and takes `--values` to actually compare them (one decryption per shared key, reporting which keys differ and never printing a value). `--exit-code` returns 1 on any difference for CI use, leaving the default exit behaviour alone.

  Also warns when a pulled value contains a newline. Those are written escaped as `KEY="a\nb"`, which dotenv and the CLI decode correctly but a POSIX shell does not, so `set -a; . .env` silently produced a literal `\n`. Use `eval "$(cf env -f shell)"`, which emits a shell-correct form.

- Updated dependencies [580b710]
- Updated dependencies [5104d94]
  - @cryptflare/sdk@1.1.0

## 0.5.2

### Patch Changes

- bc0656b: Fix `cf import`, and make several listings usable.
  - `cf import` sent its secrets array as `items`, but the server validates `secrets`, so every import failed with "secrets: Required" after reporting a successful parse - the command could not have worked. The body is now built by an exported, tested function checked against `ImportRequestSchema`.
  - `cf config list` printed the API token in full; it is masked to its prefix unless `--reveal` is passed. `cf config get` printed `[object Object]` for the two keys whose values are objects.
  - `cf token list` joined every scope into one cell, producing a ~1,000-character-wide table; it now shows a count plus the resources touched, and marks expired tokens.
  - Added `cf audit list`, which every other resource group already had, and `cf config path`.
  - `cf status` now names the missing `billing:read` permission up front instead of surfacing a server 403 that reads as a role problem.

- bc0656b: Quote written `.env` values so sourcing the file cannot execute them.

  `cf pull` wrote every value needing quotes in double quotes, escaping only `\`, `"` and newlines. A shell expands `$VAR` and runs `` `cmd` `` inside double quotes, so a secret containing either was both corrupted and executed on `set -a; . .env` - a command injection, since a secret's contents are attacker-influenced in the general case. Values are now written in single quotes, which are literal in both a shell and dotenv; double quotes are used only for values containing a single quote or newline, where `$`, backtick, `"` and `\` are escaped. Verified by round-tripping thirteen hostile values through both the parser and a real shell.

- Updated dependencies [bc0656b]
  - @cryptflare/sdk@1.0.2

## 0.5.1

### Patch Changes

- 2423622: Stop `cf sync status` from spending the reveal rate limit.

  Planning decrypts a value only on first contact with a key that exists both locally and remotely, where nothing else can distinguish "already in sync" from "diverged". Across a dozen newly registered files that exhausted the 30/min reveal limit, and the dry run failed with "Too many requests to reveal-secret" instead of reporting anything. `status` now plans without decrypting and reports those keys as `needs-compare`; `cf sync run` resolves them. Applying a plan built that way is refused rather than rebaselining keys that were never compared.

  Also fixes `cf sync status` printing `undefined/<environment>` for any binding that names its own workspace, and adds `cf config path`, which prints where the config, sync registry, and sync state actually live (under `~/.config/cryptflare-nodejs`, since `conf` appends the suffix - the docs claimed `~/.config/cryptflare`).

- Updated dependencies [2423622]
  - @cryptflare/sdk@1.0.1

## 0.5.0

### Minor Changes

- 2063de1: `cf push` now validates the whole file before writing anything, and writes in
  batches instead of one request per key.

  Previously each key was sent individually with no rollback and no summary. A
  rejection partway through left the environment half-written and reported only
  the failing field - not which keys had already landed. That is how a
  `STAFF_ADMIN_EMAILS` ended up orphaned in the wrong environment after an
  interrupted push.

  Now:
  - **Validated up front.** Keys and values are checked against the same rules the
    server enforces, and every problem is reported at once rather than one per
    round trip. Nothing is written if anything is invalid.
  - **Batched writes.** A 23-key push is one request instead of 23, using the
    batch endpoints, each of which is a single multi-row insert server-side.
  - **Honest failure.** If a batch does fail, the output names the keys that
    landed and notes that re-running is safe.
  - **`--dry-run` validates too**, so a preview no longer passes on a file the
    real push would reject.

- a55fd37: Stop requiring secret values on the command line.

  `cf secret set KEY VALUE` took the value as a positional argument and
  `cf secret rotate KEY --value VALUE` required a flag. Both write the secret into
  shell history (`~/.bash_history`, `~/.zsh_history`), expose it in `ps` output to
  any other user on the machine while the command runs, and leave it in terminal
  scrollback and CI logs.

  There are now three safer routes, matching what other secrets tooling does
  (`gh secret set` reads stdin, `wrangler secret put` prompts, `vault kv put`
  accepts `@file`):

  ```bash
  cf secret set API_KEY                          # prompts, hidden input
  echo -n "$API_KEY" | cf secret set API_KEY     # stdin
  cf secret set API_KEY --file ./key.txt         # file
  cf secret set API_KEY @./key.txt               # file, shorthand

  openssl rand -hex 32 | cf secret rotate API_KEY
  ```

  The inline forms still work so existing scripts keep running, but they now warn
  on stderr - never stdout, so `--json` output and pipelines stay clean.

  A single trailing newline is stripped from file and stdin input, since
  `echo "$V" |` adds one and a secret rarely wants it. Interior newlines are
  preserved, so a PEM key survives intact.

- 6d4edc2: Fix `cf run`, which had never worked, and make `cf env -f shell` safe to eval.

  **`cf run` was completely broken in every published version.** It declared no
  positional argument, so commander rejected the command outright:

  ```
  $ cf run -w my-app -e production -- node server.js
  error: too many arguments for 'run'. Expected 0 arguments but got 2.
  ```

  That is the headline example in the README. It now works, and three further
  problems were fixed in the process:
  - **Exit codes are propagated.** The child ran under `execSync`, which throws on
    any non-zero exit; that became a CryptFlare-branded error and exit 1. So
    `cf run -- npm test` reported 1 whether tests failed with 1 or 2, and buried
    the reason. A signal death now becomes 128+signal, and a missing command
    exits 127, as a shell would report them.
  - **No shell.** The argv was reassembled with `join(' ')` and run through a
    shell, so any argument containing a space, quote, `;` or `$(...)` was
    reinterpreted. It now spawns with the argv vector intact.
  - **Child flags reach the child.** `cf run -- vitest --watch` no longer has
    `--watch` parsed by the CLI.

  **`cf env -f shell` emitted double-quoted values**, leaving `$`, backticks and
  `\` live. A secret containing `$(...)` executed when the output was eval'd -
  the documented usage is `eval "$(cf env -f shell)"`. Values are now
  single-quoted, with embedded quotes escaped.

- 70885dd: Make `--slug` optional on `cf workspace create`, `cf environment create` and
  `cf pod create`. It is derived from `--name` when omitted.

  Creating anything meant typing the same string twice:

  ```bash
  cf workspace create -n peak-physique-api -s peak-physique-api
  ```

  Now:

  ```bash
  cf workspace create -n peak-physique-api          # slug: peak-physique-api
  cf workspace create -n "Peak Physique API"        # slug: peak-physique-api
  cf environment create -n Development -s dev       # explicit slug still wins
  ```

  Derivation folds accents to their base letter (`Café` becomes `cafe`, not
  `caf`), collapses separator runs, and trims edges. An explicitly supplied slug
  is validated locally, so a malformed one fails immediately with a suggested
  correction instead of as a server validation error. A name that cannot be
  slugged at all - punctuation only, or non-Latin script - asks for `--slug`
  rather than sending something the server would reject.

  `--slug` on the `update` commands is unchanged.

- 45c39d2: Add `cf sync init` and the committed `.cryptflare.json` manifest, so a fresh
  clone is one command.

  The sync registry is machine-local, so the mapping of files to workspaces lived
  only on the machine where it was set up. A new laptop - or a new teammate - had
  no way to discover it, and a six-app monorepo meant thirteen commands plus six
  remembered workspace slugs.

  ```bash
  git clone git@github.com:acme/my-monorepo.git
  cd my-monorepo
  cf sync init          # pulls every bound file, registers for ongoing sync
  ```

  `.cryptflare.json` is committed alongside the code and holds **no secrets** -
  only file paths and workspace/environment/pod names. Generate it from an
  existing setup with `cf sync init --write`.

  Also in this release:
  - **Per-binding `workspace`.** A binding may name its own workspace, so one
    repository can map each app to its own - which matters because tokens are
    scoped per workspace, keeping each app's secrets in a separate access
    boundary. `cf sync add` accepts `--bind <file>=<workspace>/<environment>`.
  - **Per-binding `pod`** for grouping within an environment.
  - Existing files are merged rather than clobbered on `cf sync init`, so a
    template `.env` shipped in the repo keeps its comments and unmanaged lines.
  - `cf sync add` points you at `cf sync init` when the directory already has a
    manifest, rather than letting the two drift apart.

- c468066: Add `cf completion` and fix destructive commands reporting success when they did
  nothing.

  **Shell completions.** `cf completion bash|zsh|fish` emits a completion script,
  generated by walking the live command tree so it cannot drift from the commands
  that actually exist.

  ```bash
  source <(cf completion bash)                        # try it now
  cf completion zsh > "${fpath[1]}/_cf"               # persist
  cf completion fish > ~/.config/fish/completions/cf.fish
  ```

  **Confirmation.** Five destructive commands - `secret delete`, `secret
rollback`, `workspace delete`, `pod delete`, `token revoke` - printed "Pass
  --yes to confirm" and **exited 0**. So `cf secret delete X && echo done` printed
  `done` having deleted nothing, and interactively you had to retype the whole
  command with a flag.

  They now prompt when there is a terminal, and exit 1 with an explanation when
  there is not, so a script can tell refusal from success. `workspace delete`
  requires typing the workspace slug, since it takes every environment, pod and
  secret with it.

- 227406d: Add `cf service-token` (alias `cf svc-token`).

  Service tokens existed in the API and the dashboard but had no CLI surface, so
  you could not mint the token your pipeline authenticates with from the tool your
  pipeline uses.

  ```bash
  cf service-token list
  cf service-token create -n ci-deploy -s secrets:read --expires 2027-01-01T00:00:00Z
  cf service-token disable <id>     # reversible - pause a misbehaving pipeline
  cf service-token enable <id>
  cf service-token revoke <id>      # permanent, prompts first
  ```

  Distinct from `cf token`, which manages _personal_ access tokens scoped to one
  workspace. A service token belongs to the organisation, is not tied to a person,
  and can be disabled without being destroyed - which is what you want at 3am when
  you would rather pause a pipeline than lose its audit trail.

  `create` warns when no `--expires` is given, since an unexpiring token is one you
  will never notice has leaked.

- 3004f9b: `cf pull` no longer writes world-readable secrets, and merges instead of
  refusing.

  **File permissions.** Pulled files were written with the default mode, which on
  a typical umask is `0644` - readable by every other user on the machine,
  including on a shared CI runner. They are now `0600`, matching what the sync
  service already did.

  **Merging.** An existing file caused `cf pull` to refuse and point at
  `--overwrite`, which regenerated the file from scratch and discarded comments,
  ordering, and any key the CLI does not manage. The safe-looking path was the
  destructive one.

  It now merges by default - pulled keys updated in place, new ones appended,
  everything else preserved - and reports what changed:

  ```
  ✓ Merged into .env: +1 new, ~1 updated, 0 unchanged
  ```

  `--overwrite` still regenerates wholesale when that is what you want.

### Patch Changes

- 7217aa4: Fix relative timestamps being wrong by the reader's UTC offset.

  `cf secret list` reported a secret created seconds earlier as "10h ago" from
  UTC+10, while a rotated one on the same line read "just now".

  The API returns two shapes for the same instant. Rotate and update paths emit
  ISO-8601 with an explicit zone (`2026-07-29T02:51:23.000Z`), but column
  defaults use SQLite's `datetime('now')`, which yields `2026-07-29 02:51:23` -
  no `T`, no zone designator. That is not a valid ISO-8601 date-time string, so
  `new Date()` parses it as local time. The value is UTC, so every reader outside
  UTC is wrong by exactly their own offset.

  Timestamps are now parsed through a helper that treats the zone-less shape as
  UTC. 67 columns in the schema carry that default, so this affects far more than
  secret listings; normalising on read also corrects historical rows, which a
  schema change could not.

- fd8a2e1: Store the auth token in a private config file.

  `~/.config/cryptflare*/config.json` holds the bearer token and was written with
  `conf`'s default mode, which under a typical `0o022` umask lands at `0644` -
  readable by every other user on the machine. A full-access credential should not
  be.

  It is now created `0600`, and an existing loose file is tightened the next time
  any command runs, so the fix does not depend on re-authenticating. The repair is
  best-effort and skipped on Windows, where `chmod` does not apply.

- 7c20bdf: Fix `cf push`, `cf pull` and `cf diff` mangling `export KEY=value` lines.

  Those commands carried their own `.env` parser that did not understand a leading
  `export `, so a direnv `.envrc` line became the key `export CLOUDFLARE_API_TOKEN`
  and the API rejected the push:

  ```
  Request validation failed - key: Key must be UPPER_SNAKE_CASE
  ```

  They now share the same structure-preserving parser as `cf sync`, so every
  command agrees about the same file. This also brings quoted values, escapes,
  inline comments and multi-line detection to the one-shot commands.

- Updated dependencies [d154236]
- Updated dependencies [023d039]
  - @cryptflare/sdk@1.0.0

## 0.4.1

### Patch Changes

- 0fd1499: Fix `cf auth login` failing with an unhandled `ConfigurationError` when no token
  is stored.

  Login built its API client with `getClient()`, which throws when the config
  holds no token. That made authentication impossible in exactly the two states it
  exists to resolve: immediately after `cf auth logout`, and on a fresh machine.
  The throw also sat outside the command's try/catch, so it surfaced as a raw Node
  stack trace rather than a readable message.

  The device-authorization flow takes no credentials by design - `POST
/v1/cli/device` and `POST /v1/cli/token` ignore the Authorization header - so
  login now uses a new `getAnonymousClient()` that needs no stored token. It is
  deliberately uncached, so it cannot leak into later authenticated calls, and the
  client cache is reset once the new token is saved.

## 0.4.0

### Minor Changes

- 02994f4: Add `cf sync`: a multi-project, bidirectional env-file sync service.

  Registers project directories in `~/.config/cryptflare/sync.json`, binding each
  `.env`-shaped file to one environment, and keeps them reconciled against
  CryptFlare in both directions. Ships `cf sync install-service` to generate a
  systemd user unit for unattended operation.
  - Three-way merge against a recorded baseline, so local edits push up and
    remote rotations pull down without guessing direction. Remote change
    detection reads the version from `secrets.list`, so values are only decrypted
    for keys that actually changed.
  - Guarded push: keys already present remotely are updated; keys new to a local
    file are reported, never auto-created. Deletion is never propagated either
    way.
  - Conflicts resolve remote-wins with the local value preserved in a
    `.cf-conflict-<timestamp>` sidecar.
  - Writes preserve comments, ordering, `export` prefixes, and any line the CLI
    does not manage. Multi-line quoted values are detected and left alone.

  Subcommands: `add`, `list`, `remove`, `enable`, `disable`, `status`, `run`,
  `watch`, `install-service`. The existing `cf pull` / `cf push` / `cf diff` /
  `cf daemon` commands are unchanged.

## 0.3.0

### Minor Changes

- 8fb25cf: Expose access-token IP allowlist on the TypeScript SDK and CLI.
  - `tokens.create` and `tokens.update` accept an optional `ipAllowlist?: string[]` (max 50 entries; IPv4 / IPv6 addresses or CIDR blocks). Requests from outside the list are rejected with `403 ACCESS_TOKEN_IP_BLOCKED`.
  - `tokens.update` accepts `ipAllowlist: null` to clear an existing allowlist; omitting the field leaves it unchanged.
  - New CLI flag `cf token create --ip-allow=10.0.0.0/8,203.0.113.5,...` (comma-separated). `cf token list` shows the allowlist size per token.

  Mirrors the long-standing service-token allowlist behaviour for personal access tokens.

- cfe749b: `audit.export(...)` SDK method + `cf audit export` CLI command.

  ```ts
  const stream = await client.audit.export({
    startDate: '2026-04-01T00:00:00Z',
    endDate: '2026-04-30T23:59:59Z',
  })
  // stream is a ReadableStream<Uint8Array> of JSON Lines.
  ```

  ```bash
  cf audit export --start 2026-04-01T00:00:00Z --end 2026-04-30T23:59:59Z --file audit-april.jsonl
  ```

  Streams the API's `POST /v1/organisations/:org/audit/export` JSON Lines response directly to disk (or stdout when `--file -`). No buffering, so memory stays flat for arbitrarily large exports up to the server's 100 000-row + 366-day caps. Throttled server-side to one request per hour per organisation.

  Closes the audit-export loop end to end (API endpoint shipped previously).

- 718b5cf: Client-side permission gate for destructive commands.

  `cf secret rotate`, `cf secret delete`, `cf secret rollback`, `cf token create`, `cf token revoke`, and `cf workspace delete` now check the bearer token's scopes via `auth.whoami` before issuing the destructive API request. A missing scope prints `Insufficient permission. Need: X. Have: Y.` and exits non-zero before any state changes.

  Permissions are cached for 5 minutes per (token, server) pair under the existing `conf` config so commands don't hammer `/v1/auth/whoami`. `cf logout` clears the cache alongside the bearer token.

  The server is still the source of truth; this is defensive UX so a misconfigured token fails fast instead of after a destructive request has already partially landed.

- 6621c52: Expose secret version history on `cf secret`.
  - `cf secret versions <key>` lists every historical version (metadata only).
  - `cf secret reveal-version <key> <version>` decrypts a specific past version.
  - `cf secret rollback <key> <version>` creates a new version with the value from the chosen historical version. Requires `--yes` to confirm.

  The backend endpoints + TypeScript SDK methods already shipped; this commit wires them through the CLI so version history is available without the dashboard.

- 3367583: `cf sync daemon` - long-running polling loop that keeps a local `.env` file in lockstep with a remote workspace/environment.

  ```
  cf sync daemon --workspace prod --env production --file .env
  ```

  - Pulls every secret in the scope, writes them to the target file atomically (`.env.tmp` -> rename), and rewatches.
  - Default poll interval 30s. Five consecutive no-change polls double the interval up to a 5-minute ceiling so an idle scope does not hammer the API; a change resets the interval. ±10 % jitter avoids a thundering herd across multiple daemons.
  - SIGTERM / SIGINT triggers a clean shutdown after the in-flight pull completes; the file is never half-written.
  - `--once` runs a single pass (useful in CI).
  - `requires secrets:read` (gated by the new client-side RBAC helper before the first pull).

  SSE-driven streaming is tracked as a server-side follow-up; switching from poll to push is a one-line change in the daemon loop once `/v1/secrets/stream` ships.

### Patch Changes

- Updated dependencies [8fb25cf]
- Updated dependencies [cfe749b]
  - @cryptflare/sdk@0.4.0

## 0.2.1

### Patch Changes

- 09e31bf: Implement package version synchronization
  - Adds a new script `sync:package-versions` to update in-source VERSION constants
    of published packages (CLI and SDK) to match the version defined in their respective package.json files.
  - Integrates version synchronization into the `test`, `test:run`, and `typecheck` scripts across CLI and SDK packages.
  - Updates the root `version-packages` script to run version synchronization after changing the version.
  - Adds a CI workflow step to verify that in-source VERSION constants match package.json before running tests.
  - Implements a new utility script `scripts/sync-package-versions.mjs` to handle the version syncing logic.
  - Updates the CLI and SDK packages to use the new version synchronization script for build and test steps.

- Updated dependencies [09e31bf]
- Updated dependencies [8d8c10f]
  - @cryptflare/sdk@0.3.0

## 0.2.0

### Minor Changes

- 4ce9bfd: - Add `cf init` interactive setup wizard. Walks you through picking a default org, workspace, and environment after authenticating, then writes them to your config so you can drop the `-w` and `-e` flags from every subsequent command. `--yes` accepts the first match at every step for scripted setups.
  - Add `cf doctor` diagnostic checklist - Node version, config file, saved credential, API reachability + token introspection, default org/workspace/environment presence, and CLI version vs npm latest. Exits non-zero only on hard failures so it is safe to run from CI / runbooks. `--json` for machine-readable output.
  - Add `cf telemetry on|off|status` command. Opt-in only, honours `DO_NOT_TRACK=1` and `CF_TELEMETRY=on|off` overrides.
  - Add `cf update [--check]` for self-update against npm. Detects the package manager that installed the CLI (`npm`, `pnpm`, `bun`, `yarn`) from `npm_config_user_agent` and runs the matching global-install command.
  - Fix `version` constant drift; new test asserts it matches `package.json`.
  - New runtime dependency on `prompts` for the interactive wizard.

### Patch Changes

- 9f37e22: Update package manifest and build configurations
  - Update repository URLs in package.json files to use git+https:// format
  - Adjust package exports in mcp-client and sdk/typescript to support modern module resolution (default/types/require)
  - Update tsup configuration to output both esm and cjs formats for better type compatibility

- Updated dependencies [9f37e22]
- Updated dependencies [4ce9bfd]
  - @cryptflare/sdk@0.2.0

## 0.1.0

Initial public release. Built on top of `@cryptflare/sdk@^0.1.0`.

### Added

- `cf auth login` browser device flow plus `cf auth status`, `cf auth logout`, `cf whoami`.
- `cf secret` family - list, get, set, rotate, delete, move.
- `cf pod` family - list, get, create, update, delete, tree.
- `cf pull / push / diff` for syncing remote secrets with local `.env` files.
- `cf run -- <cmd>` injects decrypted secrets as env vars.
- `cf env -f shell|dotenv|json` exports secrets in machine-readable formats.
- `cf org`, `cf workspace`, `cf environment`, `cf token` resource commands.
- `cf status` showing plan usage and limits.
- `cf config get/set/unset` for managing local defaults.
- Env-var configuration: `CF_TOKEN`, `CF_ORG`, `CF_WORKSPACE`, `CF_ENVIRONMENT`, `CF_API_URL`, `NO_COLOR`.
