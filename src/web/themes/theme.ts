import type { Agent, AgentState } from '../../shared/model.js';
import type { Viewport } from '../layout/viewport.js';

export type ThemeId = 'deepsea' | 'terminal' | 'constellation' | 'reef' | 'debug';
export interface SceneAgent extends Agent { hue: number; appearedAt: number; stateChangedAt: number; prevState?: AgentState; leavingSince?: number }
export interface Scene {
  now: number; offline: boolean; agents: SceneAgent[];
  counts: { working: number; waiting: number; parked: number; idle: number };   // waiting excludes parked
  projects: { name: string; hue: number; agentIds: string[] }[];               // stable order: first appearance
}
export interface Layer { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D; resize(w: number, h: number): void }
export interface ThemeEnv { createLayer(w: number, h: number): Layer }
export interface Theme {
  id: ThemeId; name: string;
  init(env: ThemeEnv): void; resize(v: Viewport): void;
  update(scene: Scene, dt: number): void; render(g: CanvasRenderingContext2D, scene: Scene, t: number): void;
  dispose(): void;
}
export type ThemeFactory = () => Theme;
