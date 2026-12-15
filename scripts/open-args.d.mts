export declare const defaultProfileDir: (
  home: string,
  platform?: NodeJS.Platform,
  env?: Record<string, string | undefined>,
) => string;
export declare function openCommand(o: {
  argv: string[];
  env: Record<string, string | undefined>;
  home: string;
  cwd: string;
  platform?: NodeJS.Platform;
  which?: (name: string) => string | undefined;
}): { command: string; args: string[]; url: string; profileDir: string; detached: boolean };
