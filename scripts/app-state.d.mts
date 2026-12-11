export declare function statePaths(o: { env: Record<string, string | undefined>; home: string; platform?: NodeJS.Platform }): {
  stateDir: string;
  pidFile: string;
  logFile: string;
};
export type Exec = (cmd: string, args: string[]) => { status: number; stdout: string; stderr: string };
export declare const realExec: Exec;
export declare function jobTarget(o: { label: string; uid: number }): string;
export declare function jobState(o: { label: string; uid: number; exec: Exec }): { loaded: boolean; running: boolean; pid?: number };
export declare function planStop(o: { label: string; uid: number; unload?: boolean; exec: Exec }): {
  action: 'not-loaded' | 'not-running' | 'kill' | 'bootout';
  pid?: number;
  command?: string[];
  message: string;
};
