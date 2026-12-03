/** Claude Code's directory name under `projects/` for a cwd (verified in docs/notes/claude-data.md). */
export function projectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/** Spec 7.1: drop a trailing `/.claude/worktrees/<name>` and take the basename. */
export function projectName(cwd: string): string {
  const trimmed = cwd.replace(/\/+$/, '');
  const root = trimmed.replace(/\/\.claude\/worktrees\/[^/]+$/, '');
  return root.split('/').pop() || root || cwd;
}
