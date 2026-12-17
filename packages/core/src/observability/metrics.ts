export type RecallStage = 'search' | 'fetch' | 'extract' | 'context'

export interface RecallObservationInput {
  readonly stage: RecallStage
  readonly discoveredCount: number
  readonly retainedCount: number
  readonly droppedReasons?: Readonly<Record<string, number>>
}

export interface RecallObservation {
  readonly stage: RecallStage
  readonly discoveredCount: number
  readonly retainedCount: number
  readonly droppedReasons: Readonly<Record<string, number>>
  readonly recall: number
}

export interface SizeEstimate {
  readonly bytes: number
  readonly estimatedTokens: number
}

export interface ContextCompositionInput {
  readonly systemPrompt: SizeEstimate
  readonly messages: SizeEstimate
  readonly toolSchema: SizeEstimate
  readonly toolResults: SizeEstimate
  readonly projected: SizeEstimate
}

export interface ContextComposition {
  readonly systemPrompt: SizeEstimate
  readonly messages: SizeEstimate
  readonly toolSchema: SizeEstimate
  readonly toolResults: SizeEstimate
  readonly raw: SizeEstimate
  readonly projected: SizeEstimate
}

export type TimingStage =
  | 'queue'
  | 'dns'
  | 'connect'
  | 'ttfb'
  | 'download'
  | 'provider-request'
  | 'streaming'
  | 'tool'
  | 'parse'
  | 'parsing'
  | 'artifact-io'
  | 'retry-wait'

export interface TimingSegment {
  readonly stage: TimingStage
  readonly durationMs: number
}

export interface TimingBreakdown {
  readonly stages: readonly TimingSegment[]
  readonly totalMs: number
}

export function createRecallObservation(input: RecallObservationInput): RecallObservation {
  return {
    stage: input.stage,
    discoveredCount: input.discoveredCount,
    retainedCount: input.retainedCount,
    droppedReasons: { ...input.droppedReasons },
    recall: input.discoveredCount === 0 ? 0 : input.retainedCount / input.discoveredCount,
  }
}

export function createContextComposition(input: ContextCompositionInput): ContextComposition {
  const raw: SizeEstimate = {
    bytes:
      input.systemPrompt.bytes +
      input.messages.bytes +
      input.toolSchema.bytes +
      input.toolResults.bytes,
    estimatedTokens:
      input.systemPrompt.estimatedTokens +
      input.messages.estimatedTokens +
      input.toolSchema.estimatedTokens +
      input.toolResults.estimatedTokens,
  }

  if (input.projected.bytes > raw.bytes || input.projected.estimatedTokens > raw.estimatedTokens) {
    throw new Error('projected context size cannot exceed raw context size')
  }

  return {
    systemPrompt: { ...input.systemPrompt },
    messages: { ...input.messages },
    toolSchema: { ...input.toolSchema },
    toolResults: { ...input.toolResults },
    raw,
    projected: { ...input.projected },
  }
}

export function createTimingBreakdown(stages: readonly TimingSegment[]): TimingBreakdown {
  return {
    stages: stages.map((stage) => ({ ...stage })),
    totalMs: stages.reduce((total, stage) => total + stage.durationMs, 0),
  }
}
