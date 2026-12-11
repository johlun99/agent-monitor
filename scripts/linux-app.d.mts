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
