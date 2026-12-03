/**
 * The GitHub repository of a directory, for callers that are not running in
 * it: the local MCP server (the agent's working directory) and `cf sync init`
 * (the repository being set up).
 */

import {
  runGh,
  splitRepo,
  viewRepo,
  type GhRunner,
  type GitHubRepo,
} from '@/lib/github-push/gh-repo'
import { repoFromGitRemote, type GitRunner } from '@/lib/github-push/remote'

export type LocalRepo = {
  repo: GitHubRepo
  /** True when gh read the repository, so admin is known and GitHub environments can be managed. */
  checked: boolean
}

/**
 * The repository named, or the one `origin` points at. gh is asked for the
 * viewer's permission when it is available; without it the repository is
 * still found, with `checked: false`.
 *
 * @returns null when nothing is named and the directory has no GitHub remote.
 */
export function localRepo(
  cwd: string,
  named?: string,
  deps: { gh?: GhRunner; git?: GitRunner } = {},
): LocalRepo | null {
  const found = named ? splitRepo(named) : repoFromGitRemote(cwd, deps.git)
  if (!found) return null
  try {
    return { repo: viewRepo(`${found.owner}/${found.name}`, deps.gh ?? runGh), checked: true }
  } catch {
    return { repo: { ...found, admin: false }, checked: false }
  }
}
