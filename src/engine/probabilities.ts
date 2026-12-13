import type {
  DismissalType,
  DrsReason,
  DrsVerdict,
  ExtrasType,
  MatchFormat,
  PlayerRole,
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

// Base tables summing to exactly 100.0 weight units
const T20_OUTCOMES: WeightedOutcome[] = [
  { weight: 32.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 35.0, outcome: { runs: 1, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 8.0, outcome: { runs: 2, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.0, outcome: { runs: 3, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 11.0, outcome: { runs: 4, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 4.5, outcome: { runs: 6, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 2.5, outcome: { runs: 0, extrasType: 'WIDE', extraRuns: 1, isWicket: false } },
  { weight: 0.7, outcome: { runs: 0, extrasType: 'NO_BALL', extraRuns: 1, isWicket: false } },
  { weight: 0.5, outcome: { runs: 0, extrasType: 'BYE', extraRuns: 1, isWicket: false } },
  { weight: 0.8, outcome: { runs: 0, extrasType: 'LEG_BYE', extraRuns: 1, isWicket: false } },
  { weight: 4.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: true } },
];

const ODI_OUTCOMES: WeightedOutcome[] = [
  { weight: 44.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 33.0, outcome: { runs: 1, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 7.0, outcome: { runs: 2, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.0, outcome: { runs: 3, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 8.5, outcome: { runs: 4, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.8, outcome: { runs: 6, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 1.5, outcome: { runs: 0, extrasType: 'WIDE', extraRuns: 1, isWicket: false } },
  { weight: 0.4, outcome: { runs: 0, extrasType: 'NO_BALL', extraRuns: 1, isWicket: false } },
  { weight: 0.3, outcome: { runs: 0, extrasType: 'BYE', extraRuns: 1, isWicket: false } },
  { weight: 0.5, outcome: { runs: 0, extrasType: 'LEG_BYE', extraRuns: 1, isWicket: false } },
  { weight: 2.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: true } },
];

const TEST_OUTCOMES: WeightedOutcome[] = [
  { weight: 64.0, outcome: { runs: 0, extrasType: null, extraRuns: 0, isWicket: false } },
  { weight: 20.0, outcome: { runs: 1, extrasType: null, extraRuns: 0, isWicket: false } },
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

/**
 * Applies a strict zero-sum transfer of `amount` from `donorIdx` to `recipientIdx`
 * (clamped safely so `donorIdx` never goes below `minDonorWeight`), returning exact delta moved.
 */
function transferZeroSum(
  weights: number[],
  donorIdx: number,
  recipientIdx: number,
  amount: number,
  minDonorWeight = 0.2
): void {
  if (donorIdx === recipientIdx || amount <= 0) return;
  const available = Math.max(0, weights[donorIdx] - minDonorWeight);
  const moved = Math.min(amount, available);
  if (moved <= 0) return;
  weights[donorIdx] -= moved;
  weights[recipientIdx] += moved;
}

export interface BallRollContext {
  batterRole?: PlayerRole;
  batterRuns?: number;
  currentOver?: number;
}

function findOutcomeIndex(
  table: WeightedOutcome[],
  predicate: (o: DeliveryOutcome) => boolean
): number {
  return table.findIndex((row) => predicate(row.outcome));
}

export function rollBallOutcome(
  format: MatchFormat,
  context?: BallRollContext
): DeliveryOutcome {
  const baseTable =
    format === 'T20'
      ? T20_OUTCOMES
      : format === 'ODI'
      ? ODI_OUTCOMES
      : TEST_OUTCOMES;

  const weights = baseTable.map((row) => row.weight);

  const idxDot = findOutcomeIndex(
    baseTable,
    (o) => !o.isWicket && o.extrasType === null && o.runs === 0
  );
  const idxOne = findOutcomeIndex(
    baseTable,
    (o) => !o.isWicket && o.extrasType === null && o.runs === 1
  );
  const idxTwo = findOutcomeIndex(
    baseTable,
    (o) => !o.isWicket && o.extrasType === null && o.runs === 2
  );
  const idxFour = findOutcomeIndex(
    baseTable,
    (o) => !o.isWicket && o.extrasType === null && o.runs === 4
  );
  const idxSix = findOutcomeIndex(
    baseTable,
    (o) => !o.isWicket && o.extrasType === null && o.runs === 6
  );
  const idxWicket = findOutcomeIndex(baseTable, (o) => o.isWicket);

  const role = context?.batterRole;
  const over = context?.currentOver ?? 0;
  const runsScoredByBatter = context?.batterRuns ?? 0;

  // 1. Batter Role Zero-Sum Adjustments
  if (role === 'BATTER' || role === 'BATTING_ALL_ROUNDER') {
    // Boost 4 and 6 (1.08x), deducting exact delta from 0 (and 1 if needed)
    if (idxFour !== -1 && idxSix !== -1 && idxDot !== -1) {
      const add4 = weights[idxFour] * 0.08;
      const add6 = weights[idxSix] * 0.08;
      const totalBoost = add4 + add6;
      const fromDot = Math.min(totalBoost, Math.max(0, weights[idxDot] - 0.5));
      weights[idxDot] -= fromDot;
      const rem = totalBoost - fromDot;
      if (rem > 0 && idxOne !== -1) {
        transferZeroSum(weights, idxOne, idxDot, rem, 0.5);
      }
      weights[idxFour] += add4;
      weights[idxSix] += add6;
    }
  } else if (role === 'BOWLING_ALL_ROUNDER') {
    // Boost WICKET (1.06x) and 0 (1.05x), deducting exact delta from 4 and 6
    if (idxWicket !== -1 && idxDot !== -1 && idxFour !== -1 && idxSix !== -1) {
      const addW = weights[idxWicket] * 0.06;
      const addD = weights[idxDot] * 0.05;
      const totalBoost = addW + addD;
      const half = totalBoost / 2;
      const from4 = Math.min(half, Math.max(0, weights[idxFour] - 0.3));
      const from6 = Math.min(totalBoost - from4, Math.max(0, weights[idxSix] - 0.2));
      weights[idxFour] -= from4;
      weights[idxSix] -= from6;
      const leftOver = totalBoost - from4 - from6;
      if (leftOver > 0 && idxOne !== -1) {
        transferZeroSum(weights, idxOne, idxFour, leftOver, 0.5);
      }
      weights[idxWicket] += addW;
      weights[idxDot] += addD;
    }
  } else if (role === 'BOWLER') {
    // Tailender: boost 0 (1.12x) and WICKET (1.20x), deducting exact delta from 4, 6, and 1
    if (idxDot !== -1 && idxWicket !== -1) {
      const addD = weights[idxDot] * 0.12;
      const addW = weights[idxWicket] * 0.20;
      let rem = addD + addW;
      for (const donorIdx of [idxFour, idxSix, idxOne]) {
        if (rem <= 0 || donorIdx === -1) break;
        const avail = Math.max(0, weights[donorIdx] - 0.2);
        const take = Math.min(rem, avail);
        weights[donorIdx] -= take;
        rem -= take;
      }
      weights[idxDot] += addD;
      weights[idxWicket] += addW;
    }
  }

  // 2. Match Phase Zero-Sum Adjustments
  if (format === 'T20' && over >= 15) {
    // Death overs (16-20): boost 4, 6, WICKET from 0 and 1
    if (idxFour !== -1 && idxSix !== -1 && idxWicket !== -1) {
      const boost = 1.4 + 0.8 + 0.9;
      let rem = boost;
      for (const donor of [idxDot, idxOne]) {
        if (rem <= 0 || donor === -1) break;
        const avail = Math.max(0, weights[donor] - 0.5);
        const take = Math.min(rem, avail);
        weights[donor] -= take;
        rem -= take;
      }
      const actualMoved = boost - rem;
      weights[idxFour] += actualMoved * (1.4 / 3.1);
      weights[idxSix] += actualMoved * (0.8 / 3.1);
      weights[idxWicket] += actualMoved * (0.9 / 3.1);
    }
  } else if (format === 'ODI' && over >= 40) {
    // Death overs (41-50): boost 4, 6, WICKET from 0 and 1
    if (idxFour !== -1 && idxSix !== -1 && idxWicket !== -1) {
      const boost = 1.2 + 0.6 + 0.7;
      let rem = boost;
      for (const donor of [idxDot, idxOne]) {
        if (rem <= 0 || donor === -1) break;
        const avail = Math.max(0, weights[donor] - 0.5);
        const take = Math.min(rem, avail);
        weights[donor] -= take;
        rem -= take;
      }
      const actualMoved = boost - rem;
      weights[idxFour] += actualMoved * (1.2 / 2.5);
      weights[idxSix] += actualMoved * (0.6 / 2.5);
      weights[idxWicket] += actualMoved * (0.7 / 2.5);
    }
  } else if (format === 'TEST' && over < 25) {
    // New ball in Test: boost WICKET and 0 from 4 and 2
    if (idxWicket !== -1 && idxDot !== -1 && idxFour !== -1 && idxTwo !== -1) {
      const boost = 0.6 + 1.4;
      const from4 = Math.min(1.4, Math.max(0, weights[idxFour] - 0.5));
      const from2 = Math.min(boost - from4, Math.max(0, weights[idxTwo] - 0.5));
      weights[idxFour] -= from4;
      weights[idxTwo] -= from2;
      const moved = from4 + from2;
      weights[idxWicket] += moved * (0.6 / 2.0);
      weights[idxDot] += moved * (1.4 / 2.0);
    }
  }

  // 3. Set Batter (50+ runs) Zero-Sum Adjustment: boost 4 and 6, reduce WICKET risk
  if (
    runsScoredByBatter >= 50 &&
    idxFour !== -1 &&
    idxSix !== -1 &&
    idxWicket !== -1
  ) {
    const wicketRelief = Math.min(0.65, Math.max(0, weights[idxWicket] - 0.3));
    if (wicketRelief > 0) {
      weights[idxWicket] -= wicketRelief;
      weights[idxFour] += wicketRelief * 0.7;
      weights[idxSix] += wicketRelief * 0.3;
    }
  }

  const chosen = pickWeighted(
    baseTable.map((row, i) => ({ weight: weights[i], value: row.outcome }))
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

/**
 * Dynamically rolls scheduled daily overs for a Test day, factoring in
 * weather risk, bad light, and rare match delays (sightscreen, rain squall, stoppage).
 */
export function rollDynamicTestDailyOvers(options?: {
  venue?: string;
  isBadLight?: boolean;
}): {
  overs: number;
  note: string;
} {
  const base = 90;
  const tempoDrift = -3.5 + Math.random() * 6.5; // continuous [-3.5, +3.0]

  const venueLower = (options?.venue ?? '').toLowerCase();
  const higherWeatherRisk =
    venueLower.includes('lord') ||
    venueLower.includes('manchester') ||
    venueLower.includes('leeds') ||
    venueLower.includes('auckland') ||
    venueLower.includes('wellington');

  const weatherChance = higherWeatherRisk ? 0.22 : 0.14;
  const hasWeatherDelay = Math.random() < weatherChance;
  const weatherLoss = hasWeatherDelay ? 5 + Math.random() * 24 : 0;

  const badLightTriggered =
    Boolean(options?.isBadLight) || Math.random() < 0.12;
  const badLightLoss = badLightTriggered ? 3 + Math.random() * 11 : 0;

  // Rare match delay (~5% chance: sightscreen/ball-change/medical/crowd/floodlight stoppage)
  const hasRareDelay = Math.random() < 0.05;
  const rareDelayLoss = hasRareDelay ? 2 + Math.random() * 8 : 0;

  const totalDeduction = weatherLoss + badLightLoss + rareDelayLoss;
  const raw = base + tempoDrift - totalDeduction;
  const clamped = Math.max(40, Math.min(96, Math.round(raw)));

  const reasons: string[] = [];
  if (hasWeatherDelay) {
    reasons.push(`weather/rain (~${Math.round(weatherLoss)} ov)`);
  }
  if (badLightTriggered) {
    reasons.push(`bad light (~${Math.round(badLightLoss)} ov)`);
  }
  if (hasRareDelay) {
    reasons.push(`rare stoppage (~${Math.round(rareDelayLoss)} ov)`);
  }

  const note =
    reasons.length > 0
      ? `Delays: ${reasons.join(', ')} — ${clamped} overs scheduled`
      : `${clamped} overs scheduled (clear conditions)`;

  return { overs: clamped, note };
}