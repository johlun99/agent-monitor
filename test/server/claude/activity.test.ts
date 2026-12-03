import { describe, it, expect } from 'vitest';
import { summarizeToolInput, toolLabel } from '../../../src/server/sources/claude/activity.js';

describe('activity', () => {
  it.each([
    ['Read', { file_path: '/a/b/Sync.php' }, 'Sync.php'],
    ['Edit', { file_path: '/a/b/c.ts', old_string: 'x' }, 'c.ts'],
    ['Write', { file_path: 'rel/d.md' }, 'd.md'],
    ['Bash', { command: 'x'.repeat(100) }, 'x'.repeat(60) + '…'],
    ['Bash', { command: 'npm test' }, 'npm test'],
    ['Bash', { command: 'cd a &&\n  npm   test' }, 'cd a && npm test'],
    ['Grep', { pattern: 'foo' }, 'foo'],
    ['Glob', { pattern: '**/*.ts' }, '**/*.ts'],
    ['WebSearch', { query: 'q' }, 'q'],
    ['Agent', { description: 'd' }, 'd'],
    ['Task', { description: 'd' }, 'd'],
    ['Frobnicate', { file_path: '/a/b' }, undefined],
    ['Read', {}, undefined],
    ['Bash', { command: 42 }, undefined],
  ] as [string, Record<string, unknown>, string | undefined][])('%s %j → %s', (tool, input, expected) => {
    expect(summarizeToolInput(tool, input)).toBe(expected);
  });

  it.each([
    ['mcp__claude_ai_Asana__get_task', 'Asana · get_task'],
    ['mcp__plugin_postman_postman__getCollection', 'plugin postman postman · getCollection'],
    ['mcp__easel__chart', 'easel · chart'],
    ['mcp__claude_ai_Google_Calendar__list_events', 'Google Calendar · list_events'],
    ['Bash', 'Bash'],
    ['mcp__broken', 'mcp__broken'],
  ])('toolLabel %s → %s', (name, expected) => {
    expect(toolLabel(name)).toBe(expected);
  });
});
