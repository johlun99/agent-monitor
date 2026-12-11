export interface Window {
  pct: number;
  resetsAt: number;
}
export interface Limits {
  fiveHour: Window;
  sevenDay: Window;
}
export declare function parseRateLimits(input: unknown): Limits | undefined;
export declare function formatStatusLine(l: Limits | undefined, now: number): string;
export declare function writeUsage(dir: string, l: Limits, now: number): void;
export declare function dataDir(env: Record<string, string | undefined>, home: string, platform?: NodeJS.Platform): string;
