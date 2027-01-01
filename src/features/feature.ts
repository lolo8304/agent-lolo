import type { TelemetryEvent } from './telemetry/schema.ts';
import type Anthropic from '@anthropic-ai/sdk';
import type { FileAccessRequest } from './file-access/index.ts';
import type { ToolCommand } from '../tools/command.ts';

export type ModelRequest = Anthropic.MessageCreateParamsNonStreaming & {
  /** Ollama sampling control, absent from the installed SDK request interface. */
  temperature?: number;
};
export type ModelCall = (request: ModelRequest) => Promise<Anthropic.Message>;

export type ToolCall = Pick<Anthropic.ToolUseBlock, 'id' | 'name' | 'input'> & { alwaysConfirm?: boolean; fileAccess?: readonly FileAccessRequest[] };

export interface ContextAddition {
  kind: 'guidance' | 'skill';
  path: string;
  change: 'added' | 'updated';
}
export interface ContextCompaction {
  tokens: number;
  steps: number;
  toolRounds: number;
}
export type NotifyContextAdded = (addition: ContextAddition) => Promise<void>;

/** Optional policy and presentation hooks. */
export interface HarnessFeature {
  readonly name: string;
  /** Best-effort metadata only: no prompts, arguments, outputs or exception text. */
  onTelemetry?(event: TelemetryEvent): void | Promise<void>;
  /** Runtime-bound commands, registered through the normal authorization pipeline. */
  readonly tools?: readonly ToolCommand[];
  /** A manual turn starts before any request projections; phases have separate features. */
  onTurnStart?(prompt: string, history: readonly Anthropic.MessageParam[]): void | Promise<void>;
  /** Stop inference and remaining tools after a complete result batch. */
  pauseReason?(): string | undefined;
  onModelStart?(request?: ModelRequest): void | Promise<void>;
  onModelFirstToken?(): void;
  onModelEnd?(): void | Promise<void>;
  onModelRetry?(attempt: number, maxRetries: number): void | Promise<void>;
  fork?(phaseName: string): HarnessFeature;
  onPhaseStart?(name: string): void | Promise<void>;
  onPhaseEnd?(name: string, note: string): void | Promise<void>;
  onContextCompacted?(counters: ContextCompaction): void | Promise<void>;
  onContextAdded?(addition: ContextAddition): void | Promise<void>;
  beforeModelRequest?(request: ModelRequest, callModel: ModelCall, notifyContextAdded?: NotifyContextAdded): ModelRequest | Promise<ModelRequest>;
  /** Changes only when a new smaller context projection is successfully applied. */
  contextCompactionVersion?(): number;
  /** Explicit bounded request reduction; never renews an exhausted task budget. */
  compactContext?(request: ModelRequest, callModel: ModelCall): ModelRequest | Promise<ModelRequest>;
  transformToolResult?(result: Anthropic.ToolResultBlockParam): Anthropic.ToolResultBlockParam | Promise<Anthropic.ToolResultBlockParam>;
  onUsage?(usage: Anthropic.Usage): void | Promise<void>;
  authorizeFile?(access: FileAccessRequest, call: ToolCall): boolean | Promise<boolean>;
  authorizeTool?(call: ToolCall, command: ToolCommand | undefined): boolean | Promise<boolean>;
  onToolStart?(call: ToolCall): void | Promise<void>;
  onToolEnd?(call: ToolCall, result: Anthropic.ToolResultBlockParam): void | Promise<void>;
  onText?(text: string): void | Promise<void>;
}
