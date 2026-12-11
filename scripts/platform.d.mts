export type XdgName = 'XDG_DATA_HOME' | 'XDG_STATE_HOME' | 'XDG_CONFIG_HOME';
export interface AppPaths {
  dataDir: string;
  usageDir: string;
  profileDir: string;
  backupDir: string;
  binDir: string;
  stateDir: string;
  logFile: string;
  pidFile: string;
}
export declare function xdgDir(env: Record<string, string | undefined>, name: XdgName, home: string): string;
export declare function appPaths(o: { platform: NodeJS.Platform; env: Record<string, string | undefined>; home: string }): AppPaths;
export declare const BROWSERS: string[];
export type Which = (name: string) => string | undefined;
export declare function realCanExec(path: string): boolean;
export declare function findBrowser(o: { env: Record<string, string | undefined>; which: Which; canExec?: (path: string) => boolean }): string | undefined;
export declare function realWhich(name: string): string | undefined;
export declare function chromeBinary(o: { platform: NodeJS.Platform; env: Record<string, string | undefined>; which: Which; canExec?: (path: string) => boolean }): string;
