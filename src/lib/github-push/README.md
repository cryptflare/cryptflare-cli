# github-push

Sets up pushes of CryptFlare environments to GitHub Actions secrets. Three callers share it: `cf github connect` (`packages/cli/src/commands/github.ts`), the local MCP tools `github_status` and `github_connect` (`lib/mcp/github-tool.ts`), and the `github` section of `.cryptflare.json` that `cf sync init` applies.

Governed by `docs/standards/security.md` (no personal token is stored; `gh` runs as its own process) and `docs/patterns/imports.md` (import through this folder's barrel).

| File                | Purpose                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `gh-repo.ts`        | Runs `gh` to find the repository, check admin access, list and create GitHub environments    |
| `remote.ts`         | Reads `owner/name` from the `origin` remote with git alone, for machines without `gh`        |
| `local-repo.ts`     | The repository of a directory: named or from the remote, with admin from `gh` when available |
| `targets.ts`        | Reads `--env <env>[:<github-environment>]` into push targets; spots connections that exist   |
| `install.ts`        | Finds the CryptFlare GitHub App installation on the repository's owner                       |
| `connect.ts`        | `planGithubPushes` (read-only: ids, installation, reach, existing) and `createPushes`        |
| `manifest-setup.ts` | Applies the manifest's `github` section; reports a missing install in one line, never throws |
| `connect.test.ts`   | Tests for the above against an in-memory API                                                 |
| `index.ts`          | Barrel                                                                                       |

`gh` is only used while setting up, and always as its own process, so its token never enters this process or reaches CryptFlare. The pushes run through the CryptFlare GitHub App installed on the owner, which mints a short-lived token per push.
