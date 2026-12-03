export declare const defaultProfileDir: (home: string) => string;
export declare function openCommand(o: {
  argv: string[];
  env: Record<string, string | undefined>;
  home: string;
  cwd: string;
}): { command: 'open'; args: string[]; url: string; profileDir: string };
