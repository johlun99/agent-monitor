import { describe, it, expect } from 'vitest';
import { projectSlug, projectName } from '../../../src/server/sources/claude/paths.js';

describe('paths', () => {
  it('projectSlug replaces every non-alphanumeric character with a dash', () => {
    expect(projectSlug('/Users/x/personal/ai-monitor')).toBe('-Users-x-personal-ai-monitor');
    expect(projectSlug('/Users/x/work/shop-api/.claude/worktrees/c')).toBe('-Users-x-work-shop-api--claude-worktrees-c');
    expect(projectSlug('/Users/x/work/sommar_nöjen')).toBe('-Users-x-work-sommar-n-jen');
  });

  it('projectName strips a worktree suffix and takes the basename', () => {
    expect(projectName('/Users/x/work/shop-api/.claude/worktrees/c')).toBe('shop-api');
    expect(projectName('/Users/x/work/shop-api/.claude/worktrees/c/')).toBe('shop-api');
    expect(projectName('/Users/x/personal/ai-monitor')).toBe('ai-monitor');
    expect(projectName('/Users/x/personal/ai-monitor/')).toBe('ai-monitor');
    expect(projectName('/Users/x/work/shop-api/.claude/worktrees/c/sub')).toBe('sub');
  });
});
