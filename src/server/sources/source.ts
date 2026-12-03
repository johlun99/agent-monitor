import type { Agent } from '../../shared/model.js';

export interface Source { readonly id: string; snapshot(): Promise<Agent[]>; watchPaths(): string[] }
