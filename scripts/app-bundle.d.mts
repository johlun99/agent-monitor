export declare const BUNDLE_NAME: string;
export declare function shellQuote(s: string): string;
export declare function infoPlist(o: { version: string }): string;
export declare function launcherScript(o: { repoDir: string; nodePath: string }): string;
export declare function installBundle(o: {
  dest: string;
  repoDir: string;
  nodePath: string;
  nodeVersion?: string;
}): Promise<string>;
export declare const BUNDLE_ID: string;
export declare function repoDirFrom(scriptUrl: string): string;
