export declare const defaultProfileDir: (home: string, platform?: NodeJS.Platform) => string;
export declare function openCommand(o: {
  argv: string[];
  env: Record<string, string | undefined>;
  home: string;
  cwd: string;
  platform?: NodeJS.Platform;
}): { command: 'open'; args: string[]; url: string; profileDir: string };
