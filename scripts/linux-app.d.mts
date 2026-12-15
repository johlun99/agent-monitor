import type { Exec } from './app-state.mjs';
export declare const DESKTOP_FILE: string;
export declare const OWNER_MARK: string;
export declare function unitName(label: string): string;
export declare function systemdQuote(s: string): string;
export declare function systemdExecQuote(s: string): string;
export declare function desktopExecQuote(s: string): string;
export declare function systemdUnit(o: { label: string; wrapperPath: string; port: number; claudeHome?: string }): string;
export declare function desktopEntry(o: { launcherPath: string; iconPath: string }): string;
export declare function linuxLauncherScript(o: {
  repoDir: string;
  nodePath: string;
  label: string;
  unitPath: string;
  port: number;
  logFile: string;
}): string;
export declare function unitState(o: { unit: string; exec: Exec }): { loaded: boolean; running: boolean; pid?: number };
export declare function planStopLinux(o: { unit: string; unload?: boolean; exec: Exec }): {
  action: 'not-loaded' | 'not-running' | 'stop' | 'unsupported';
  pid?: number;
  command?: string[];
  message: string;
};
export declare function installLinuxApp(o: {
  repoDir: string;
  nodePath: string;
  nodeVersion?: string;
  dataDir: string;
  unitDir: string;
  applicationsDir: string;
  label?: string;
  port?: number | string;
  logFile: string;
  claudeHome?: string;
  /** Defaults to os.homedir(); nothing may be installed under <home>/.claude. */
  home?: string;
  exec?: Exec;
  log?: (m: string) => void;
}): Promise<string>;
export declare function uninstallLinuxApp(o: {
  dataDir: string;
  unitDir: string;
  applicationsDir: string;
  label?: string;
  exec?: Exec;
  log?: (m: string) => void;
  logFile: string;
  profileDir: string;
  repoDir?: string;
  /** Where the usage data is (appPaths().usageDir); only named in the log, never removed. */
  usageDir?: string;
}): Promise<void>;
