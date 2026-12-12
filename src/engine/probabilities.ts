import type {
  DismissalType,
  DrsReason,
  DrsVerdict,
  ExtrasType,
  MatchFormat,
} from '../types/cricket';

export interface DeliveryOutcome {
  runs: number;
  extrasType: ExtrasType;
  extraRuns: number;
  isWicket: boolean;
  dismissalType?: DismissalType;
}

interface WeightedOutcome {
  weight: number;
  outcome: DeliveryOutcome;
}

const T20_OUTCOMES: WeightedOutcome[] = [
  { weight: 32, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 35, outcome: { runs: 1, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 8, outcome: { runs: 2, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1, outcome: { runs: 3, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 11, outcome: { runs: 4, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 4.5, outcome: { runs: 6, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 2.5, outcome: { runs: 0, extrasType: 'WIDE', extraRuns: 1, isWicket: false } },
  { weight: 0.7, outcome: { runs: 0, extrasType: 'NO_BALL', extraRuns: 1, isWicket: false } },
  { weight: 0.5, outcome: { runs: 0, extrasType: 'BYE', extraRuns: 1, isWicket: false } },
  { weight: 0.8, outcome: { runs: 0, extrasType: 'LEG_BYE', extraRuns: 1, isWicket: false } },
  { weight: 4.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: true } },
];

const ODI_OUTCOMES: WeightedOutcome[] = [
  { weight: 44, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 33, outcome: { runs: 1, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 7, outcome: { runs: 2, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1, outcome: { runs: 3, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 8.5, outcome: { runs: 4, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.8, outcome: { runs: 6, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.5, outcome: { runs: 0, extrasType: 'WIDE', extraRuns: 1, isWicket: false } },
  { weight: 0.4, outcome: { runs: 0, extrasType: 'NO_BALL', extraRuns: 1, isWicket: false } },
  { weight: 0.3, outcome: { runs: 0, extrasType: 'BYE', extraRuns: 1, isWicket: false } },
  { weight: 0.5, outcome: { runs: 0, extrasType: 'LEG_BYE', extraRuns: 1, isWicket: false } },
  { weight: 2.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: true } },
];

const TEST_OUTCOMES: WeightedOutcome[] = [
  { weight: 64, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 20, outcome: { runs: 1, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 4.5, outcome: { runs: 2, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.0, outcome: { runs: 3, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 6.5, outcome: { runs: 4, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 0.4, outcome: { runs: 6, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 0.5, outcome: { runs: 0, extrasType: 'WIDE', extraRuns: 1, isWicket: false } },
  { weight: 0.4, outcome: { runs: 0, extrasType: 'NO_BALL', extraRuns: 1, isWicket: false } },
  { weight: 0.4, outcome: { runs: 0, extrasType: 'BYE', extraRuns: 1, isWicket: false } },
  { weight: 0.5, outcome: { runs: 0, extrasType: 'LEG_BYE', extraRuns: 1, isWicket: false } },
  { weight: 1.8, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: true } },
];

// Format-specific dismissal distributions (each summing to 100.0 units)
const T20_DISMISSAL_WEIGHTS: { type: DismissalType; weight: number }[] = [
  { type: 'CAUGHT', weight: 58.0 },
  { type: 'BOWLED', weight: 20.5 },
  { type: 'LBW', weight: 14.0 },
  { type: 'RUN_OUT', weight: 3.5 },
  { type: 'STUMPED', weight: 3.5 },
  { type: 'HIT_WICKET', weight: 0.5 },
];

const ODI_DISMISSAL_WEIGHTS: { type: DismissalType; weight: number }[] = [
  { type: 'CAUGHT', weight: 56.75 },
  { type: 'BOWLED', weight: 21.0 },
  { type: 'LBW', weight: 16.5 },
  { type: 'RUN_OUT', weight: 2.75 },
  { type: 'STUMPED', weight: 2.5 },
  { type: 'HIT_WICKET', weight: 0.5 },
];

const TEST_DISMISSAL_WEIGHTS: { type: DismissalType; weight: number }[] = [
  { type: 'CAUGHT', weight: 57.7 },
  { type: 'BOWLED', weight: 21.0 },
  { type: 'LBW', weight: 18.25 },
  { type: 'RUN_OUT', weight: 1.25 },
  { type: 'STUMPED', weight: 1.5 },
  { type: 'HIT_WICKET', weight: 0.3 },
];

function pickWeighted<T>(items: { weight: number; value: T }[]): T {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item.value;
  }
  return items[items.length - 1].value;
}

export function rollBallOutcome(format: MatchFormat): DeliveryOutcome {
  const table =
    format === 'T20'
      ? T20_OUTCOMES
      : format === 'ODI'
      ? ODI_OUTCOMES
      : TEST_OUTCOMES;

  const chosen = pickWeighted(
    table.map((row) => ({ weight: row.weight, value: row.outcome }))
  );

  if (!chosen.isWicket) return { ...chosen };

  const dismissalTable =
    format === 'T20'
      ? T20_DISMISSAL_WEIGHTS
      : format === 'ODI'
      ? ODI_DISMISSAL_WEIGHTS
      : TEST_DISMISSAL_WEIGHTS;

  const dismissalType = pickWeighted(
    dismissalTable.map((d) => ({ weight: d.weight, value: d.type }))
  );

  return {
    ...chosen,
    dismissalType,
  };
}

export interface DrsTriggerCheck {
  triggered: boolean;
  side?: 'BATTING' | 'BOWLING';
  reason?: DrsReason;
}

export function evaluateDrsTrigger(params: {
  isWicket: boolean;
  effectiveDismissal?: DismissalType;
  isKeeperCatch: boolean;
  extrasType: ExtrasType;
  runs: number;
  isFreeHit: boolean;
  battingDrsRemaining: number;
  bowlingDrsRemaining: number;
}): DrsTriggerCheck {
  const {
    isWicket,
    effectiveDismissal,
    isKeeperCatch,
    extrasType,
    runs,
    isFreeHit,
    battingDrsRemaining,
    bowlingDrsRemaining,
  } = params;

  if (isFreeHit) {
    return { triggered: false };
  }

  // A. Batting Team Reviews (Out given, battingDrsRemaining > 0)
  if (isWicket) {
    if (battingDrsRemaining <= 0) return { triggered: false };

    if (effectiveDismissal === 'LBW') {
      if (Math.random() < 0.3) {
        return { triggered: true, side: 'BATTING', reason: 'LBW' };
      }
      return { triggered: false };
    }

    if (effectiveDismissal === 'CAUGHT' && isKeeperCatch) {
      if (Math.random() < 0.3) {
        return { triggered: true, side: 'BATTING', reason: 'CAUGHT_BEHIND' };
      }
      return { triggered: false };
    }

    return { triggered: false };
  }

  // B. Bowling Team Reviews (Not Out given, bowlingDrsRemaining > 0)
  if (bowlingDrsRemaining <= 0) return { triggered: false };

  if (extrasType === 'LEG_BYE') {
    if (Math.random() < 0.2) {
      return { triggered: true, side: 'BOWLING', reason: 'LEG_BYE_LBW' };
    }
    return { triggered: false };
  }

  if (extrasType === 'WIDE') {
    if (Math.random() < 0.05) {
      return { triggered: true, side: 'BOWLING', reason: 'WIDE_EDGE' };
    }
    return { triggered: false };
  }

  if (extrasType === null && runs === 0) {
    const roll = Math.random();
    if (roll < 0.02) {
      return { triggered: true, side: 'BOWLING', reason: 'LBW' };
    }
    if (roll < 0.04) {
      return { triggered: true, side: 'BOWLING', reason: 'CAUGHT_BEHIND' };
    }
  }

  return { triggered: false };
}

export function resolveDrsReview(): DrsVerdict {
  const r = Math.random();
  if (r < 0.25) return 'OVERTURNED';
  if (r < 0.45) return 'UMPIRES_CALL';
  return 'STRUCK_DOWN';
}

export function rollDynamicTestDailyOvers(): {
  overs: number;
  note: string;
} {
  const base = 90;
  const tempoDrift = -4.0 + Math.random() * 7.5;
  const hasWeatherDelay = Math.random() < 0.15;
  const weatherLoss = hasWeatherDelay ? 6 + Math.random() * 22 : 0;

  const raw = base + tempoDrift - weatherLoss;
  const clamped = Math.max(45, Math.min(96, Math.round(raw)));

  const note = hasWeatherDelay
    ? `Weather/light delay trimmed ~${Math.round(weatherLoss)} overs (${clamped} overs scheduled)`
    : `${clamped} overs scheduled`;

  return { overs: clamped, note };
}