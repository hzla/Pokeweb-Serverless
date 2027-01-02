import type { TestBattleOpponentSnapshot } from "./testBattleOpponentStats";

export type WorkerSettings = {
  speed: number;
  scale: number;
  webgl: boolean;
  jit: boolean;
  frameSkip: boolean;
  paused: boolean;
  hidden: boolean;
};

export type DsInput = { keys: number; touched: number; x: number; y: number };

export type WorkerRequest =
  | { type: "init"; loader: string; wasm: string; display: OffscreenCanvas; software: OffscreenCanvas }
  | { type: "load"; rom: ArrayBuffer; save: Uint8Array; game: string; opponents: boolean; settings: WorkerSettings }
  | { type: "state" | "battery" }
  | { type: "restore"; bytes: Uint8Array };

export type WorkerCommand =
  | { id: number; request: WorkerRequest }
  | { type: "settings"; settings: WorkerSettings }
  | { type: "input"; input: DsInput }
  | { type: "step" }
  | { type: "audio"; port: MessagePort };

export type WorkerEvent =
  | { type: "reply"; id: number; bytes?: Uint8Array; error?: string }
  | { type: "fps"; fps: number; presented: number }
  | { type: "frame"; frame: number }
  | { type: "opponent"; snapshot?: TestBattleOpponentSnapshot }
  | { type: "display"; webgl: boolean }
  | { type: "fatal" | "jitFailure" | "webglFailure"; message: string };
