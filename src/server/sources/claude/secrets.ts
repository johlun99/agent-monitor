/** What a masked secret is shown as. */
export const MASK = '•••';

/** A value after `=` or a space: a quoted string or a run without whitespace (never a following flag). */
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|(?!-)[^\s;&|]+)`;

/** Token-shaped strings; the recognisable prefix is kept, the rest masked. Each needs a digit to avoid plain words. */
const TOKENS: [RegExp, string][] = [
  [/(?<![\w-])sk-ant-(?=[\w-]*\d)[\w-]{8,}/g, `sk-ant-${MASK}`],
  [/(?<![\w-])sk-(?=[\w-]*\d)[\w-]{16,}/g, `sk-${MASK}`],
  [/(?<![\w-])gh([po])_(?=\w*\d)\w{16,}/g, `gh$1_${MASK}`],
  [/(?<![\w-])github_pat_\w{16,}/g, `github_pat_${MASK}`],
  [/(?<![\w-])xox([abpr])-(?=[\w-]*\d)[\w-]{10,}/g, `xox$1-${MASK}`],
  [/(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/g, `AKIA${MASK}`],
];

const RULES: [RegExp, string][] = [
  // URL credentials: scheme://user:pass@ → scheme://user:•••@
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, `$1:${MASK}@`],
  // HTTP auth headers. Bearer: a token with a digit or one of ._~+/=- in it ("Bearer token" in prose and
  // "Bearer $TOKEN" stay as they are)
  [/\b(Bearer\s+)(?=[^\s"'`$]*[\d._~+/=-])[^\s"'`$]+/gi, `$1${MASK}`],
  // Basic: a base64 run with a digit or + / = in it, so "Basic authentication" in a commit message stays
  [/\b(Basic\s+)(?=[A-Za-z0-9+/=._~-]*[\d+/=])[A-Za-z0-9+/=._~-]{8,}/gi, `$1${MASK}`],
  ...TOKENS,
  // --password x, --token=x, --api-key x
  [new RegExp(String.raw`(--(?:password|token|api[-_]key))([= ]+)${VALUE}`, 'gi'), `$1$2${MASK}`],

  // -p<password> attached, only for the MySQL family (mkdir -p, cp -p and friends stay as they are)
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)\b[^;&|\n]*?\s-p)(?!\s)[^\s;&|]+/g, `$1${MASK}`],
];

/**
 * Masks obvious credentials in a command or other tool target before it is shown on the screen
 * (and served over the API). Runs before truncation, so a cut never leaves half a secret visible.
 */
export function maskSecrets(text: string): string {
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out.replace(NAME_VALUE, (all, name: string) => (isSecretName(name) ? `${name}=${MASK}` : all));
}

const NAME_VALUE = new RegExp(String.raw`\b(\w+)=${VALUE}`, 'g');

/**
 * A name that says it holds a secret: one of the words as a whole `_`-separated part (`API_KEY`, `DB_PASSWORD`,
 * `AWS_SECRET_ACCESS_KEY`, `token`), or a name ending in one of the longer words (`GITHUBTOKEN`). `KEYBOARD_LAYOUT`,
 * `TOKENIZER_PATH` and `MONKEY` are not secrets.
 */
function isSecretName(name: string): boolean {
  return /(^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)(_|$)/i.test(name) || /(TOKEN|SECRET|PASSWORD|PASSWD)$/i.test(name);
}
