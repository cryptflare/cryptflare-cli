# Background sync service

Declares the per-user job that runs `cf sync watch` on each platform. `cf sync install-service` writes it and `cf sync uninstall-service` removes it.

## Standards

| Standard                                                                                | What it governs                               |
| --------------------------------------------------------------------------------------- | --------------------------------------------- |
| [local-sync-service](../../../../../docs/guides/local-sync-service.md)                  | What the service runs and the hands-off setup |
| [code-organisation](../../../../../.standards/docs/standards/core/code-organisation.md) | One platform per file, file size              |
| [folder-readme](../../../../../.standards/docs/standards/core/folder-readme.md)         | This README                                   |

## Local rules

| Rule              | What this folder does                                                                                                                                                                               | Why                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| systemd hardening | Only `NoNewPrivileges`, `RestrictSUIDSGID`, `RestrictRealtime` and `LockPersonality`. No capability or mount-namespace options (`ProtectKernelModules`, `ProtectSystem`, `PrivateTmp` and the rest) | A user manager cannot apply them. On systemd 249 under WSL every start failed with `218/CAPABILITIES` |
| Restart cap       | `StartLimitIntervalSec` and `StartLimitBurst` go in `[Unit]`                                                                                                                                        | In `[Service]` systemd ignores them and restarts forever                                              |
| Unit revision     | Any change installed units need bumps `UNIT_REVISION` in `systemd.ts`                                                                                                                               | Every machine then rewrites its unit, keeping its `ExecStart`, the next time `cf` runs                |

## Contents

| Path              | Purpose                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `spec.ts`         | What every platform runs (`ServiceSpec`, `watchArgs`) and the systemd unit path                     |
| `systemd.ts`      | Linux user unit text, its revision marker, and `repairInstalledUnit`, run before every `cf` command |
| `systemd.test.ts` | Unit text and repair tests                                                                          |
| `launchd.ts`      | macOS launchd user agent plist                                                                      |
| `windows.ts`      | Windows scheduled task and its launcher script                                                      |
| `service.test.ts` | launchd and Windows tests                                                                           |
