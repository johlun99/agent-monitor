import { describe, it, expect } from 'vitest';
import { maskSecrets, MASK } from '../../../src/server/sources/claude/secrets.js';

describe('maskSecrets', () => {
  it('uses ••• as the mask', () => {
    expect(MASK).toBe('•••');
  });

  it.each([
    ['curl -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.x.y" https://a', 'curl -H "Authorization: Bearer •••" https://a'],
    ['curl -H "authorization: bearer abc123"', 'curl -H "authorization: bearer •••"'],
    ['curl -H "Authorization: Basic dXNlcjpwYXNzd29yZA=="', 'curl -H "Authorization: Basic •••"'],
    ['psql --password=hunter2 -h db', 'psql --password=••• -h db'],
    ['psql --password hunter2 -h db', 'psql --password ••• -h db'],
    ['gh auth login --token ghx-1 --hostname x', 'gh auth login --token ••• --hostname x'],
    ['tool --api-key=abc123 run', 'tool --api-key=••• run'],
    ['tool --api-key "abc 123" run', 'tool --api-key ••• run'],
    ['export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnop1234', 'export ANTHROPIC_API_KEY=•••'],
    ['GITHUB_TOKEN=abc npm publish', 'GITHUB_TOKEN=••• npm publish'],
    ['DB_PASSWORD="s3cret word" ./run', 'DB_PASSWORD=••• ./run'],
    ["AWS_SECRET_ACCESS_KEY='x/y+z' aws s3 ls", 'AWS_SECRET_ACCESS_KEY=••• aws s3 ls'],
    ['MYSQL_PWD=root mysql', 'MYSQL_PWD=••• mysql'],
    ['API_KEY=abc ./run', 'API_KEY=••• ./run'],
    ['GITHUB_TOKEN=abc', 'GITHUB_TOKEN=•••'],
    ['AWS_SECRET_ACCESS_KEY=x aws', 'AWS_SECRET_ACCESS_KEY=••• aws'],
    ['GITHUBTOKEN=abc', 'GITHUBTOKEN=•••'],
    ['token=abc', 'token=•••'],
    ['passwd=x ./a', 'passwd=••• ./a'],
    ['git clone https://johan:hunter2@github.com/x/y.git', 'git clone https://johan:•••@github.com/x/y.git'],
    ['psql postgres://app:p%40ss@localhost/db', 'psql postgres://app:•••@localhost/db'],
    ['echo sk-ant-api03-AbCdEf1234567890xyz', 'echo sk-ant-•••'],
    ['echo sk-proj-AbCdEf1234567890xyzAB', 'echo sk-•••'],
    ['echo sk-AbCdEf1234567890xyzABCD', 'echo sk-•••'],
    ['git remote set-url origin ghp_AbCdEfGhIj1234567890KlMn', 'git remote set-url origin ghp_•••'],
    ['echo gho_AbCdEfGhIj1234567890KlMn', 'echo gho_•••'],
    ['echo github_pat_11ABCDEFG0123456789_abcdefghijk', 'echo github_pat_•••'],
    ['curl -d token=xoxb-1234567890-abcdefghij', 'curl -d token=•••'],
    ['slack xoxp-1234567890-abcdefghij', 'slack xoxp-•••'],
    ['aws configure set aws_access_key_id AKIAIOSFODNN7EXAMPLE', 'aws configure set aws_access_key_id AKIA•••'],
    ['mysql -uroot -pS3cret db', 'mysql -uroot -p••• db'],
    ['mysqldump -u root -phunter2 shop > dump.sql', 'mysqldump -u root -p••• shop > dump.sql'],
    ['mariadb -h db -pX1 -e "select 1"', 'mariadb -h db -p••• -e "select 1"'],
    ['mkdir -p out && mysql -pX db', 'mkdir -p out && mysql -p••• db'],
  ])('%s', (input, expected) => {
    expect(maskSecrets(input)).toBe(expected);
  });

  it.each([
    'mkdir -p dir',
    'mkdir -pv build/x',
    'npm test',
    'git commit -m "fix key handling"',
    'git commit -m "Basic setup"',
    'git commit -m "Basic authentication for the admin"',
    'git commit -m "Bearer token support"',
    'curl -H "Authorization: Bearer $TOKEN" https://a',
    'export PATH=/usr/local/bin:$PATH',
    'grep -rn token src',
    'ls -la ~/.ssh',
    'mysql -h db -u root shop',
    'mysql -p shop',
    'cp -pr a b && rsync -p x y',
    'open https://github.com/owner/repo/pull/1',
    'ssh git@github.com',
    'vitest run task-list-renderer-component.test.ts',
    'npm run open -- --theme=reef',
    'KEYBOARD_LAYOUT_FILE= ./x',
    'KEYBOARD_LAYOUT=us ./x',
    'TOKENIZER_PATH=/models/tok ./x',
    'MONKEY=1 ./x',
  ])('leaves %s unchanged', (input) => {
    expect(maskSecrets(input)).toBe(input);
  });
});
