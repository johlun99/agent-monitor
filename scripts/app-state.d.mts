export declare function statePaths(o: { env: Record<string, string | undefined>; home: string }): {
  stateDir: string;
  pidFile: string;
  logFile: string;
};
export declare function planStop(o: {
  pidText: string | undefined;
  isAlive: (pid: number) => boolean;
  commandOf: (pid: number) => string | undefined;
}): { action: 'not-running' | 'stale' | 'kill'; pid?: number; message: string };
