/**
 * The GitHub repository a working copy belongs to, read from its git remote.
 *
 * Needs only git, not the GitHub CLI, so an agent or the sync service can
 * tell which repository it is in on a machine where `gh` is missing or
 * signed out.
 */

import spawn from 'cross-spawn'

const GIT_TIMEOUT_MS = 10_000

const GITHUB_REMOTE =
  /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/

/** `owner/name` from a GitHub remote URL, or null for any other host. */
export function parseGithubRemote(url: string): { owner: string; name: string } | null {
  const match = GITHUB_REMOTE.exec(url.trim())
  if (!match?.[1] || !match[2]) return null
  return { owner: match[1], name: match[2] }
}

/** Runs git in a directory and returns stdout, or null when it fails. */
export type GitRunner = (cwd: string, args: string[]) => string | null

const runGit: GitRunner = (cwd, args) => {
  const result = spawn.sync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  return result.status === 0 ? String(result.stdout ?? '') : null
}

/** The GitHub repository `origin` points at, or null when it is not on GitHub. */
export function repoFromGitRemote(
  cwd: string,
  git: GitRunner = runGit,
): { owner: string; name: string } | null {
  const url = git(cwd, ['remote', 'get-url', 'origin'])
  return url ? parseGithubRemote(url) : null
}
