import type { Agent, AgentState, Usage } from '../../shared/model.js';
import type { Viewport } from '../layout/viewport.js';

export type ThemeId = 'deepsea' | 'terminal' | 'constellation' | 'reef' | 'debug';
export interface SceneAgent extends Agent { hue: number; appearedAt: number; stateChangedAt: number; prevState?: AgentState; leavingSince?: number }
export interface Scene {
  now: number; offline: boolean; agents: SceneAgent[];
  counts: { working: number; waiting: number; parked: number; idle: number };   // waiting excludes parked
  projects: { name: string; hue: number; agentIds: string[] }[];               // stable order: first appearance
  /** No snapshot has arrived yet (and not offline): draw the background and HUD, but not the "Inga agenter igång" notice. */
  loading?: boolean;
  /** The mouse in CSS px relative to the canvas, and when it last moved (ms, same clock as `now`). Absent while the mouse is outside the window. */
  pointer?: ScenePointer;
  /** Token usage from the snapshot; absent when the server has none (or in a build without it). */
  usage?: Usage;
  /** The `U` toggle: whether a theme that draws usage should show it. Themes without a usage view ignore it. */
  usagePanel: boolean;
}
export interface ScenePointer { x: number; y: number; movedAt: number }
export interface Layer { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D; resize(w: number, h: number): void }
export interface ThemeEnv { createLayer(w: number, h: number): Layer }
export interface Theme {
  id: ThemeId; name: string;
  /** A full CSS `cursor` value, e.g. `url("data:image/svg+xml,…") 12 12, auto`. Without it the system pointer is shown. */
  cursor?: string;
  init(env: ThemeEnv): void; resize(v: Viewport): void;
  update(scene: Scene, dt: number): void; render(g: CanvasRenderingContext2D, scene: Scene, t: number): void;
  dispose(): void;
}
export type ThemeFactory = () => Theme;
