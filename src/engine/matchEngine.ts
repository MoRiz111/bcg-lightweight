import { accumulateMatchIntoPlayerStats, db } from '../db/database';
import type {
  BallEvent,
  BatterInningsCard,
  BowlerInningsCard,
  DismissalType,
  DrsReason,
  DrsReviewEvent,
  ExtrasType,
  Innings,
  Match,
  MatchFormat,
  MatchState,
  Player,
} from '../types/cricket';
import {
  evaluateDrsTrigger,
  resolveDrsReview,
  rollBallOutcome,
  rollDynamicTestDailyOvers,
} from './probabilities';

function getSquadIndex(playerId: string): number {
  const match = playerId.match(/_(\d+)$/);
  return match ? parseInt(match[1], 10) : 999;
}

export function sortRealisticBattingOrder(xi: Player[]): Player[] {
  const rolePriority: Record<Player['role'], number> = {
    BATTER: 1,
    WICKETKEEPER: 1,
    ALL_ROUNDER: 2,
    BOWLER: 3,
  };

  return [...xi].sort((a, b) => {
    const pDiff = rolePriority[a.role] - rolePriority[b.role];
    if (pDiff !== 0) return pDiff;
    return getSquadIndex(a.id) - getSquadIndex(b.id);
  });
}

export function buildBalancedPlayingXI(
  squad: Player[],
  isIplTeam: boolean
): Player[] {
  const uniqueSquad: Player[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (const p of [...squad].sort(
    (a, b) => getSquadIndex(a.id) - getSquadIndex(b.id)
  )) {
    const normName = p.name.trim().toLowerCase();
    if (seenIds.has(p.id) || seenNames.has(normName)) continue;
    seenIds.add(p.id);
    seenNames.add(normName);
    uniqueSquad.push(p);
  }

  const selected: Player[] = [];
  const usedIds = new Set<string>();
  const usedNames = new Set<string>();
  let overseasCount = 0;

  const canPick = (p: Player): boolean => {
    const normName = p.name.trim().toLowerCase();
    if (usedIds.has(p.id) || usedNames.has(normName) || selected.length >= 11) {
      return false;
    }
    if (isIplTeam && p.isOverseas && overseasCount >= 4) return false;
    return true;
  };

  const pick = (p: Player) => {
    selected.push(p);
    usedIds.add(p.id);
    usedNames.add(p.name.trim().toLowerCase());
    if (p.isOverseas) overseasCount += 1;
  };

  const keepers = uniqueSquad.filter(
    (p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper
  );
  const batters = uniqueSquad.filter(
    (p) => p.role === 'BATTER' && !p.isWicketkeeper
  );
  const allRounders = uniqueSquad.filter((p) => p.role === 'ALL_ROUNDER');
  const bowlers = uniqueSquad.filter((p) => p.role === 'BOWLER');

  for (const wk of keepers) {
    if (canPick(wk)) {
      pick(wk);
      break;
    }
  }

  const targetBowlers = allRounders.length >= 2 ? 4 : 5;
  let pickedBowlers = 0;
  for (const bowl of bowlers) {
    if (pickedBowlers >= targetBowlers) break;
    if (canPick(bowl)) {
      pick(bowl);
      pickedBowlers += 1;
    }
  }

  const targetBattersAndKeepers = 5;
  for (const bat of [...batters, ...keepers]) {
    const currentBatWkCount = selected.filter(
      (p) => p.role === 'BATTER' || p.role === 'WICKETKEEPER'
    ).length;
    if (currentBatWkCount >= targetBattersAndKeepers) break;
    if (canPick(bat)) {
      pick(bat);
    }
  }

  for (const ar of allRounders) {
    if (selected.length >= 11) break;
    if (canPick(ar)) {
      pick(ar);
    }
  }

  for (const p of [...batters, ...allRounders, ...bowlers, ...keepers]) {
    if (selected.length >= 11) break;
    if (canPick(p)) {
      pick(p);
    }
  }

  return sortRealisticBattingOrder(selected);
}

function buildInnings(
  inningsNumber: 1 | 2 | 3 | 4,
  battingTeamId: string,
  bowlingTeamId: string,
  battingXI: Player[],
  bowlingXI: Player[],
  activeWicketkeeperId: string,
  format: MatchFormat,
  target?: number,
  isSuperOver = false
): Innings {
  const uniqueBatXI = Array.from(
    new Map(battingXI.map((p) => [p.id, p])).values()
  );
  const uniqueBowlXI = Array.from(
    new Map(bowlingXI.map((p) => [p.id, p])).values()
  );

  const battingCard: Record<string, BatterInningsCard> = {};
  uniqueBatXI.forEach((p) => {
    battingCard[p.id] = {
      playerId: p.id,
      name: p.name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
    };
  });

  const bowlingCard: Record<string, BowlerInningsCard> = {};
  uniqueBowlXI.forEach((p) => {
    bowlingCard[p.id] = {
      playerId: p.id,
      name: p.name,
      overs: 0,
      ballsBowled: 0,
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
      currentOverRuns: 0,
    };
  });

  const initialDrsQuota = isSuperOver ? 1 : format === 'TEST' ? 3 : 2;

  return {
    inningsNumber,
    battingTeamId,
    bowlingTeamId,
    runs: 0,
    wickets: 0,
    overs: 0,
    ballsInCurrentOver: 0,
    target,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    battingDrsRemaining: initialDrsQuota,
    bowlingDrsRemaining: initialDrsQuota,
    battingCard,
    bowlingCard,
    battingOrder: uniqueBatXI.map((p) => p.id),
    bowlingOrder: [],
    activeWicketkeeperId,
  };
}

function formatDrsReasonLabel(reason: DrsReason): string {
  switch (reason) {
    case 'LBW':
      return 'LBW';
    case 'CAUGHT_BEHIND':
      return 'Caught Behind';
    case 'LEG_BYE_LBW':
      return 'Leg Bye LBW';
    case 'WIDE_EDGE':
      return 'Wide Edge';
  }
}

function recalculateTestDayTarget(state: MatchState): void {
  const baseTarget = state.dayBaseOversTarget ?? 90;
  const delayDeduction = Math.floor(state.dayDelayOvers ?? 0);

  const paceBalls = state.dayPaceBalls ?? 0;
  const spinBalls = state.daySpinBalls ?? 0;
  const totalDayBalls = paceBalls + spinBalls;

  let paceAdjustment = 0;
  if (totalDayBalls >= 30) {
    const paceRatio = paceBalls / totalDayBalls;
    const spinRatio = spinBalls / totalDayBalls;

    if (paceRatio > 0.65) {
      const severity = Math.min(1, (paceRatio - 0.65) / 0.35);
      paceAdjustment = -Math.max(1, Math.round(1 + severity * 3));
    } else if (spinRatio > 0.55) {
      const bonus = Math.min(1, (spinRatio - 0.55) / 0.45);
      paceAdjustment = Math.max(1, Math.round(1 + bonus));
    }
  }

  state.dayAppliedPaceAdjust = paceAdjustment;
  const rawEffective = baseTarget - delayDeduction + paceAdjustment;
  const minFloor = Math.max(40, state.dayOversBowled ?? 0);
  state.dayOversTarget = Math.max(minFloor, Math.min(98, rawEffective));
}

export async function getNextSpellBowler(
  match: Match,
  justFinishedBowlerId: string,
  otherEndBowlerId?: string
): Promise<string> {
  const innings = match.inningsList[match.inningsList.length - 1];
  const openingPair =
    innings.bowlingTeamId === match.teamAId
      ? match.openingBowlersA
      : match.openingBowlersB;

  const maxOvers = match.state.isSuperOver
    ? 1
    : match.format === 'T20'
    ? 4
    : match.format === 'ODI'
    ? 10
    : 999;

  const isEligible = (playerId?: string): playerId is string => {
    if (!playerId) return false;
    if (playerId === justFinishedBowlerId) return false;
    if (playerId === innings.activeWicketkeeperId) return false;
    const card = innings.bowlingCard[playerId];
    if (!card) return false;
    return Math.floor(card.ballsBowled / 6) < maxOvers;
  };

  if (match.state.currentOver === 1 && isEligible(openingPair?.[1])) {
    return openingPair[1];
  }

  const allPlayers = await db.players.toArray();
  const playerMap = new Map(allPlayers.map((p) => [p.id, p]));

  const eligibleCards = Object.values(innings.bowlingCard).filter((b) =>
    isEligible(b.playerId)
  );

  if (eligibleCards.length === 0) return justFinishedBowlerId;

  const primaryPool = eligibleCards.filter((b) => {
    const role = playerMap.get(b.playerId)?.role;
    return role === 'BOWLER' || role === 'ALL_ROUNDER';
  });

  const pool = primaryPool.length > 0 ? primaryPool : eligibleCards;

  const continueProb = match.format === 'TEST' ? 0.72 : 0.65;
  if (
    isEligible(otherEndBowlerId) &&
    pool.some((b) => b.playerId === otherEndBowlerId) &&
    Math.random() < continueProb
  ) {
    return otherEndBowlerId;
  }

  const weighted = pool.map((b) => {
    const profile = playerMap.get(b.playerId);
    const oversBowled = Math.floor(b.ballsBowled / 6);

    let weight = profile?.role === 'BOWLER' ? 3.2 : 1.5;

    if (b.wickets > 0) weight += b.wickets * 0.6;
    if (oversBowled === 0) weight += 0.9;
    if (oversBowled >= maxOvers - 1) weight *= 0.85;

    weight *= 0.5 + Math.random() * 1.25;

    return { playerId: b.playerId, weight };
  });

  const totalWeight = weighted.reduce((sum, w) => sum + w.weight, 0);
  let r = Math.random() * totalWeight;
  for (const item of weighted) {
    r -= item.weight;
    if (r <= 0) return item.playerId;
  }

  return weighted[weighted.length - 1].playerId;
}

export function getSuggestedNextBowler(match: Match): string {
  const innings = match.inningsList[match.inningsList.length - 1];
  const maxOvers = match.state.isSuperOver
    ? 1
    : match.format === 'T20'
    ? 4
    : match.format === 'ODI'
    ? 10
    : 999;

  const eligible = Object.values(innings.bowlingCard).filter(
    (b) =>
      b.playerId !== match.state.currentBowlerId &&
      b.playerId !== innings.activeWicketkeeperId &&
      Math.floor(b.ballsBowled / 6) < maxOvers
  );

  if (eligible.length === 0) return match.state.currentBowlerId;
  return eligible[Math.floor(Math.random() * eligible.length)].playerId;
}

export async function selectNextBowler(
  matchId: string,
  bowlerId: string
): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || match.status !== 'LIVE') return;
  if (match.state.currentBall !== 0) return;

  match.state.currentBowlerId = bowlerId;
  await db.matches.put(match);
}

export async function swapActiveWicketkeeper(
  matchId: string,
  newKeeperId: string
): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match) return;
  const innings = match.inningsList[match.inningsList.length - 1];
  const previousKeeperId = innings.activeWicketkeeperId;
  const replacementPlayer = await db.players.get(newKeeperId);

  const isGenuineKeeper =
    replacementPlayer?.role === 'WICKETKEEPER' ||
    Boolean(replacementPlayer?.isWicketkeeper);

  innings.activeWicketkeeperId = newKeeperId;

  if (isGenuineKeeper) {
    innings.standInReturnKeeperId = undefined;
    if (innings.bowlingTeamId === match.teamAId) {
      match.wicketkeeperAId = newKeeperId;
    } else {
      match.wicketkeeperBId = newKeeperId;
    }
  } else {
    innings.standInReturnKeeperId =
      innings.standInReturnKeeperId ?? previousKeeperId;
  }

  await db.matches.put(match);
}

export async function adjustBattingOrder(
  matchId: string,
  newBattingOrder: string[]
): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || match.status !== 'LIVE') return;
  const innings = match.inningsList[match.inningsList.length - 1];
  innings.battingOrder = newBattingOrder;

  if (match.state.currentOver === 0 && match.state.currentBall === 0) {
    match.state.strikerId = newBattingOrder[0];
    match.state.nonStrikerId = newBattingOrder[1];
  }

  await db.matches.put(match);
}

export async function dismissStumpsNotification(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || !match.state.stumpsNotification) return;
  match.state.stumpsNotification = null;
  await db.matches.put(match);
}

async function syncCareerStats(match: Match): Promise<void> {
  const allPlayers = await db.players.toArray();
  const playerMap = new Map(allPlayers.map((p) => [p.id, structuredClone(p)]));

  accumulateMatchIntoPlayerStats(playerMap, match);

  await db.players.bulkPut(Array.from(playerMap.values()));
}

function getDefaultOpeningPair(xi: Player[]): [string, string] {
  const pureBowlers = xi.filter((p) => p.role === 'BOWLER');
  const allRounders = xi.filter((p) => p.role === 'ALL_ROUNDER');
  const pool = [...pureBowlers, ...allRounders];
  const b1 = pool[0]?.id ?? xi[xi.length - 1].id;
  const b2 = pool[1]?.id ?? xi[xi.length - 2].id;
  return [b1, b2];
}

export async function startQuickMatch(
  teamAId: string,
  teamBId: string,
  format: MatchFormat = 'T20',
  options?: {
    playingXIA?: string[];
    playingXIB?: string[];
    openingBowlersA?: [string, string];
    openingBowlersB?: [string, string];
    wicketkeeperAId?: string;
    wicketkeeperBId?: string;
    allowSuperOver?: boolean;
    infiniteSuperOvers?: boolean;
  }
): Promise<string> {
  const teamAObj = await db.teams.get(teamAId);
  const teamBObj = await db.teams.get(teamBId);
  const allA = await db.players.where('teamId').equals(teamAId).toArray();
  const allB = await db.players.where('teamId').equals(teamBId).toArray();

  const isTeamAIpl =
    teamAObj?.category === 'IPL' || teamAId.startsWith('ipl_');
  const isTeamBIpl =
    teamBObj?.category === 'IPL' || teamBId.startsWith('ipl_');

  const formatPoolA = isTeamAIpl
    ? allA
    : allA.filter((p) => !p.formats || p.formats.includes(format));
  const formatPoolB = isTeamBIpl
    ? allB
    : allB.filter((p) => !p.formats || p.formats.includes(format));

  const eligibleA = formatPoolA.length >= 11 ? formatPoolA : allA;
  const eligibleB = formatPoolB.length >= 11 ? formatPoolB : allB;

  const resolvedManualA =
    options?.playingXIA && options.playingXIA.length === 11
      ? options.playingXIA
          .map((id) => allA.find((p) => p.id === id))
          .filter((p): p is Player => Boolean(p))
      : [];

  const resolvedManualB =
    options?.playingXIB && options.playingXIB.length === 11
      ? options.playingXIB
          .map((id) => allB.find((p) => p.id === id))
          .filter((p): p is Player => Boolean(p))
      : [];

  const teamAPlayers =
    resolvedManualA.length === 11
      ? resolvedManualA
      : buildBalancedPlayingXI(eligibleA, isTeamAIpl);

  const teamBPlayers =
    resolvedManualB.length === 11
      ? resolvedManualB
      : buildBalancedPlayingXI(eligibleB, isTeamBIpl);

  const openingBowlersA =
    options?.openingBowlersA ?? getDefaultOpeningPair(teamAPlayers);
  const openingBowlersB =
    options?.openingBowlersB ?? getDefaultOpeningPair(teamBPlayers);

  const formatLeaderA = teamAObj?.formatLeadership?.[format];
  const formatLeaderB = teamBObj?.formatLeadership?.[format];

  const wicketkeeperAId =
    options?.wicketkeeperAId ??
    (formatLeaderA?.wicketkeeperId &&
    teamAPlayers.some((p) => p.id === formatLeaderA.wicketkeeperId)
      ? formatLeaderA.wicketkeeperId
      : teamAPlayers.find((p) => p.isWicketkeeper || p.role === 'WICKETKEEPER')
          ?.id) ??
    teamAPlayers[2].id;

  const wicketkeeperBId =
    options?.wicketkeeperBId ??
    (formatLeaderB?.wicketkeeperId &&
    teamBPlayers.some((p) => p.id === formatLeaderB.wicketkeeperId)
      ? formatLeaderB.wicketkeeperId
      : teamBPlayers.find((p) => p.isWicketkeeper || p.role === 'WICKETKEEPER')
          ?.id) ??
    teamBPlayers[2].id;

  const isTest = format === 'TEST';
  const day1Roll = isTest ? rollDynamicTestDailyOvers() : null;
  const totalOvers = format === 'T20' ? 20 : format === 'ODI' ? 50 : 450;

  const firstInnings = buildInnings(
    1,
    teamAId,
    teamBId,
    teamAPlayers,
    teamBPlayers,
    wicketkeeperBId,
    format,
    undefined,
    false
  );

  const matchId = `match_${Date.now()}`;
  const match: Match = {
    id: matchId,
    format,
    teamAId,
    teamBId,
    playingXIA: teamAPlayers.map((p) => p.id),
    playingXIB: teamBPlayers.map((p) => p.id),
    openingBowlersA,
    openingBowlersB,
    wicketkeeperAId,
    wicketkeeperBId,
    totalOvers,
    allowSuperOver: options?.allowSuperOver ?? !isTest,
    infiniteSuperOvers: options?.infiniteSuperOvers ?? false,
    status: 'LIVE',
    state: {
      strikerId: teamAPlayers[0].id,
      nonStrikerId: teamAPlayers[1].id,
      currentBowlerId: openingBowlersB[0],
      currentOver: 0,
      currentBall: 0,
      totalRuns: 0,
      wickets: 0,
      innings: 1,
      isFreeHit: false,
      isSuperOver: false,
      superOverCount: 0,
      lastBallOutcome: isTest
        ? `Day 1 Begins! (${day1Roll!.note})`
        : 'Match started!',
      lastDrsEvent: null,
      ...(isTest
        ? {
            currentDay: 1,
            dayOversBowled: 0,
            dayOversTarget: day1Roll!.overs,
            dayBaseOversTarget: day1Roll!.overs,
            totalMatchOvers: 0,
            dayPaceBalls: 0,
            daySpinBalls: 0,
            dayDelayOvers: 0,
            dayAppliedPaceAdjust: 0,
            stumpsNotification: null,
          }
        : {}),
    },
    inningsList: [firstInnings],
    createdAt: Date.now(),
  };

  await db.matches.add(match);
  return matchId;
}

export async function startSuperOver(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match) return;

  const allPlayers = await db.players.toArray();
  const teamAPlayers = match.playingXIA.map((id) => allPlayers.find((p) => p.id === id)!);
  const teamBPlayers = match.playingXIB.map((id) => allPlayers.find((p) => p.id === id)!);

  const openerBowler = match.openingBowlersA?.[0] ?? teamAPlayers[10].id;
  const keeperA =
    match.wicketkeeperAId ??
    teamAPlayers.find((p) => p.role === 'WICKETKEEPER')?.id ??
    teamAPlayers[2].id;

  const superInnings = buildInnings(
    1,
    match.teamBId,
    match.teamAId,
    teamBPlayers,
    teamAPlayers,
    keeperA,
    'T20',
    undefined,
    true
  );

  match.status = 'LIVE';
  match.totalOvers = 1;
  match.inningsList = [superInnings];
  match.state = {
    strikerId: teamBPlayers[0].id,
    nonStrikerId: teamBPlayers[1].id,
    currentBowlerId: openerBowler,
    currentOver: 0,
    currentBall: 0,
    totalRuns: 0,
    wickets: 0,
    innings: 1,
    isFreeHit: false,
    isSuperOver: true,
    superOverCount: match.state.superOverCount + 1,
    lastBallOutcome: `Super Over #${match.state.superOverCount + 1} started!`,
    lastDrsEvent: null,
  };

  await db.matches.put(match);
}

export async function declareTestInnings(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || match.status !== 'LIVE' || match.format !== 'TEST') return;
  if (match.state.innings >= 4) return;

  const inningsIdx = match.inningsList.length - 1;
  const innings = structuredClone(match.inningsList[inningsIdx]);
  innings.isDeclared = true;
  match.inningsList[inningsIdx] = innings;

  match.state.dayDelayOvers = (match.state.dayDelayOvers ?? 0) + 2;
  recalculateTestDayTarget(match.state);

  const nextInningsNum = (innings.inningsNumber + 1) as 2 | 3 | 4;
  const allPlayers = await db.players.toArray();
  const nextBatTeamId = innings.bowlingTeamId;
  const nextBowlTeamId = innings.battingTeamId;

  const nextBatXI = (
    nextBatTeamId === match.teamAId ? match.playingXIA : match.playingXIB
  ).map((id) => allPlayers.find((p) => p.id === id)!);

  const nextBowlXI = (
    nextBowlTeamId === match.teamAId ? match.playingXIA : match.playingXIB
  ).map((id) => allPlayers.find((p) => p.id === id)!);

  const nextOpeningBowler =
    nextBowlTeamId === match.teamAId
      ? match.openingBowlersA?.[0] ?? nextBowlXI[10].id
      : match.openingBowlersB?.[0] ?? nextBowlXI[10].id;

  const nextKeeper =
    nextBowlTeamId === match.teamAId
      ? match.wicketkeeperAId
      : match.wicketkeeperBId;

  let nextTarget: number | undefined = undefined;
  if (nextInningsNum === 4) {
    const teamARuns =
      match.inningsList[0].runs + (match.inningsList[2]?.runs ?? 0);
    const teamBRuns = match.inningsList[1].runs;
    nextTarget = teamARuns - teamBRuns + 1;
  }

  const nextInnings = buildInnings(
    nextInningsNum,
    nextBatTeamId,
    nextBowlTeamId,
    nextBatXI,
    nextBowlXI,
    nextKeeper,
    'TEST',
    nextTarget,
    false
  );

  match.inningsList.push(nextInnings);
  match.state = {
    ...match.state,
    strikerId: nextBatXI[0].id,
    nonStrikerId: nextBatXI[1].id,
    currentBowlerId: nextOpeningBowler,
    previousBowlerId: undefined,
    currentOver: 0,
    currentBall: 0,
    totalRuns: 0,
    wickets: 0,
    target: nextTarget,
    innings: nextInningsNum,
    isFreeHit: false,
    lastDrsEvent: null,
    lastBallOutcome: nextTarget
      ? `Innings Declared! Innings ${nextInningsNum} begins — Target: ${nextTarget}`
      : `Innings Declared! Innings ${nextInningsNum} begins!`,
  };

  await db.matches.put(match);
}

export async function playNextBall(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || match.status !== 'LIVE') return;

  const isTestMatch = match.format === 'TEST' && !match.state.isSuperOver;
  const state: MatchState = { ...match.state, lastDrsEvent: null };

  if (isTestMatch) {
    if (state.currentDay === undefined) state.currentDay = 1;
    if (state.dayOversBowled === undefined) state.dayOversBowled = 0;
    if (state.dayOversTarget === undefined) {
      const initRoll = rollDynamicTestDailyOvers();
      state.dayOversTarget = initRoll.overs;
      state.dayBaseOversTarget = initRoll.overs;
    }
    if (state.totalMatchOvers === undefined) state.totalMatchOvers = 0;
    if (state.dayPaceBalls === undefined) state.dayPaceBalls = 0;
    if (state.daySpinBalls === undefined) state.daySpinBalls = 0;
    if (state.dayDelayOvers === undefined) state.dayDelayOvers = 0;
  }

  const inningsIdx = match.inningsList.length - 1;
  const innings = structuredClone(match.inningsList[inningsIdx]);
  if (!innings.bowlingOrder) innings.bowlingOrder = [];
  if (innings.battingDrsRemaining === undefined) {
    innings.battingDrsRemaining = state.isSuperOver ? 1 : isTestMatch ? 3 : 2;
  }
  if (innings.bowlingDrsRemaining === undefined) {
    innings.bowlingDrsRemaining = state.isSuperOver ? 1 : isTestMatch ? 3 : 2;
  }

  if (!innings.bowlingOrder.includes(state.currentBowlerId)) {
    innings.bowlingOrder.push(state.currentBowlerId);
  }

  const striker = innings.battingCard[state.strikerId];
  const bowler = innings.bowlingCard[state.currentBowlerId];
  const outcome = rollBallOutcome(match.format);

  let isWicket = outcome.isWicket;
  if (state.isFreeHit && isWicket && outcome.dismissalType !== 'RUN_OUT') {
    isWicket = false;
  }

  let effectiveRuns = outcome.runs;
  let effectiveExtrasType: ExtrasType = outcome.extrasType;
  let effectiveExtraRuns = outcome.extraRuns;

  const allPlayersForLookup = await db.players.toArray();
  const bowlerProfile = allPlayersForLookup.find((p) => p.id === bowler.playerId);
  const style = bowlerProfile?.bowlingStyle ?? 'RM';
  const isOutrightFastBowler = style === 'RF' || style === 'LF';
  const isSpinBowler =
    style === 'OB' || style === 'LB' || style === 'SLA' || style === 'LWS';

  let effectiveDismissal: DismissalType | undefined = outcome.dismissalType;
  if (isWicket && effectiveDismissal === 'STUMPED' && isOutrightFastBowler) {
    effectiveDismissal = 'CAUGHT';
  }

  const fieldingIds = Object.keys(innings.bowlingCard).filter(
    (id) => id !== bowler.playerId
  );
  const isKeeperCatchFromFastStumping =
    effectiveDismissal === 'CAUGHT' &&
    outcome.dismissalType === 'STUMPED' &&
    isOutrightFastBowler;

  let chosenFielderId =
    effectiveDismissal === 'STUMPED' || isKeeperCatchFromFastStumping
      ? innings.activeWicketkeeperId
      : fieldingIds[Math.floor(Math.random() * fieldingIds.length)];

  const isKeeperCatch =
    effectiveDismissal === 'CAUGHT' &&
    chosenFielderId === innings.activeWicketkeeperId;

  const drsTrigger = evaluateDrsTrigger({
    isWicket,
    effectiveDismissal,
    isKeeperCatch,
    extrasType: effectiveExtrasType,
    runs: effectiveRuns,
    isFreeHit: state.isFreeHit,
    battingDrsRemaining: innings.battingDrsRemaining,
    bowlingDrsRemaining: innings.bowlingDrsRemaining,
  });

  let drsReviewEvent: DrsReviewEvent | undefined;
  let drsOverturned = false;

  if (drsTrigger.triggered && drsTrigger.side && drsTrigger.reason) {
    const verdict = resolveDrsReview();
    const reviewingTeamId =
      drsTrigger.side === 'BATTING'
        ? innings.battingTeamId
        : innings.bowlingTeamId;
    const reviewingTeamObj = await db.teams.get(reviewingTeamId);
    const reviewingShort =
      reviewingTeamObj?.shortName ??
      (drsTrigger.side === 'BATTING' ? 'BAT' : 'BOWL');
    const reasonLabel = formatDrsReasonLabel(drsTrigger.reason);

    const reviewRetained = verdict !== 'STRUCK_DOWN';
    if (!reviewRetained) {
      if (drsTrigger.side === 'BATTING') {
        innings.battingDrsRemaining = Math.max(
          0,
          innings.battingDrsRemaining - 1
        );
      } else {
        innings.bowlingDrsRemaining = Math.max(
          0,
          innings.bowlingDrsRemaining - 1
        );
      }
    }

    const reviewsRemainingAfter =
      drsTrigger.side === 'BATTING'
        ? innings.battingDrsRemaining
        : innings.bowlingDrsRemaining;

    let summaryText = '';

    if (verdict === 'OVERTURNED') {
      drsOverturned = true;

      if (drsTrigger.side === 'BATTING') {
        isWicket = false;
        effectiveDismissal = undefined;
        summaryText = `🟢 DRS REVIEW (${reviewingShort} - ${reasonLabel}): OVERTURNED! ${striker.name} is NOT OUT (Review Retained)`;
      } else {
        isWicket = true;

        if (
          drsTrigger.reason === 'LEG_BYE_LBW' ||
          drsTrigger.reason === 'LBW'
        ) {
          effectiveRuns = 0;
          effectiveExtrasType = null;
          effectiveExtraRuns = 0;
          effectiveDismissal = 'LBW';
          summaryText = `🟢 DRS REVIEW (${reviewingShort} - ${reasonLabel}): OVERTURNED! WICKET — lbw b ${bowler.name} (Review Retained)`;
        } else {
          effectiveRuns = 0;
          effectiveExtrasType = null;
          effectiveExtraRuns = 0;
          effectiveDismissal = 'CAUGHT';
          chosenFielderId = innings.activeWicketkeeperId;
          const keeperName =
            innings.bowlingCard[chosenFielderId]?.name ?? 'Keeper';
          summaryText = `🟢 DRS REVIEW (${reviewingShort} - ${reasonLabel}): OVERTURNED! WICKET — c †${keeperName} b ${bowler.name} (Review Retained)`;
        }
      }
    } else if (verdict === 'UMPIRES_CALL') {
      const callStanding = isWicket ? 'Out stands' : 'Not Out stands';
      summaryText = `🟡 DRS REVIEW (${reviewingShort} - ${reasonLabel}): UMPIRE'S CALL! ${callStanding} (Review Retained)`;
    } else {
      const callStanding = isWicket ? 'OUT STANDS' : 'NOT OUT STANDS';
      summaryText = `🔴 DRS REVIEW (${reviewingShort} - ${reasonLabel}): ${callStanding}! ${reviewingShort} lose a review (${reviewsRemainingAfter} left)`;
    }

    drsReviewEvent = {
      reviewingTeamId,
      reviewingTeamShortName: reviewingShort,
      reviewingSide: drsTrigger.side,
      reason: drsTrigger.reason,
      verdict,
      reviewRetained,
      reviewsRemainingAfter,
      summaryText,
    };

    state.lastDrsEvent = drsReviewEvent;
  }

  const isLegalDelivery =
    effectiveExtrasType !== 'WIDE' && effectiveExtrasType !== 'NO_BALL';
  const totalBallRuns = effectiveRuns + effectiveExtraRuns;

  innings.runs += totalBallRuns;
  if (effectiveExtrasType === 'WIDE') innings.extras.wides += effectiveExtraRuns;
  if (effectiveExtrasType === 'NO_BALL') innings.extras.noBalls += effectiveExtraRuns;
  if (effectiveExtrasType === 'BYE') innings.extras.byes += effectiveExtraRuns;
  if (effectiveExtrasType === 'LEG_BYE') innings.extras.legByes += effectiveExtraRuns;
  innings.extras.total += effectiveExtraRuns;

  if (effectiveExtrasType !== 'WIDE') striker.balls += 1;
  if (!effectiveExtrasType || effectiveExtrasType === 'NO_BALL') {
    striker.runs += effectiveRuns;
    if (effectiveRuns === 4) striker.fours += 1;
    if (effectiveRuns === 6) striker.sixes += 1;
  }

  if (effectiveExtrasType !== 'BYE' && effectiveExtrasType !== 'LEG_BYE') {
    bowler.runsConceded += totalBallRuns;
    bowler.currentOverRuns += totalBallRuns;
  }

  const fielderName = innings.bowlingCard[chosenFielderId]?.name ?? 'Sub';
  const isKeeperFielder = chosenFielderId === innings.activeWicketkeeperId;

  const maxWickets = state.isSuperOver ? 2 : 10;
  let outcomeLabel = `${totalBallRuns}`;

  if (drsReviewEvent && drsReviewEvent.verdict === 'OVERTURNED' && !isWicket) {
    outcomeLabel = `0 — NOT OUT (DRS Overturned!)`;
  } else if (isWicket) {
    innings.wickets += 1;
    striker.isOut = true;
    if (effectiveDismissal !== 'RUN_OUT') bowler.wickets += 1;

    striker.dismissalText =
      effectiveDismissal === 'CAUGHT'
        ? `c ${isKeeperFielder ? '†' : ''}${fielderName} b ${bowler.name}`
        : effectiveDismissal === 'RUN_OUT'
        ? `run out (${fielderName})`
        : effectiveDismissal === 'LBW'
        ? `lbw b ${bowler.name}`
        : effectiveDismissal === 'STUMPED'
        ? `st †${fielderName} b ${bowler.name}`
        : `b ${bowler.name}`;

    outcomeLabel =
      drsReviewEvent?.verdict === 'OVERTURNED'
        ? `WICKET! (${striker.dismissalText}) [DRS Overturned]`
        : `WICKET! (${striker.dismissalText})`;

    if (innings.wickets < maxWickets) {
      const nextBatterId = innings.battingOrder[innings.wickets + 1];
      if (nextBatterId) state.strikerId = nextBatterId;
    }
  } else if (effectiveExtrasType) {
    outcomeLabel = `${effectiveExtraRuns}${
      effectiveExtrasType === 'WIDE'
        ? 'wd'
        : effectiveExtrasType === 'NO_BALL'
        ? 'nb'
        : effectiveExtrasType === 'BYE'
        ? 'b'
        : 'lb'
    }`;
  } else if (effectiveRuns === 4) {
    outcomeLabel = 'FOUR!';
  } else if (effectiveRuns === 6) {
    outcomeLabel = 'SIX!';
  }

  if (drsReviewEvent && drsReviewEvent.verdict !== 'OVERTURNED') {
    const tag =
      drsReviewEvent.verdict === 'UMPIRES_CALL'
        ? `[DRS: Umpire's Call]`
        : `[DRS: ${drsReviewEvent.reviewingTeamShortName} Lost Review]`;
    outcomeLabel = `${outcomeLabel} ${tag}`;
  }

  state.isFreeHit = effectiveExtrasType === 'NO_BALL';

  if (totalBallRuns % 2 === 1) {
    [state.strikerId, state.nonStrikerId] = [state.nonStrikerId, state.strikerId];
  }

  const eventOver = state.currentOver;
  const eventBall = state.currentBall + 1;

  if (isTestMatch) {
    if (isWicket) {
      state.dayDelayOvers = (state.dayDelayOvers ?? 0) + 0.35;
    }
    if (drsReviewEvent) {
      state.dayDelayOvers = (state.dayDelayOvers ?? 0) + 0.4;
    }
    if (isLegalDelivery) {
      if (isOutrightFastBowler) {
        state.dayPaceBalls = (state.dayPaceBalls ?? 0) + 1;
      } else if (isSpinBowler) {
        state.daySpinBalls = (state.daySpinBalls ?? 0) + 1;
      }
    }
    recalculateTestDayTarget(state);
  }

  let completedOverThisBall = false;

  if (isLegalDelivery) {
    bowler.ballsBowled += 1;
    bowler.overs =
      Math.floor(bowler.ballsBowled / 6) + (bowler.ballsBowled % 6) / 10;
    innings.ballsInCurrentOver += 1;
    state.currentBall += 1;

    if (state.currentBall === 6) {
      completedOverThisBall = true;
      if (bowler.currentOverRuns === 0) bowler.maidens += 1;
      bowler.currentOverRuns = 0;

      if (innings.standInReturnKeeperId) {
        innings.activeWicketkeeperId = innings.standInReturnKeeperId;
        innings.standInReturnKeeperId = undefined;
      }

      state.currentOver += 1;
      state.currentBall = 0;
      innings.overs = state.currentOver;
      innings.ballsInCurrentOver = 0;

      if (isTestMatch) {
        state.dayOversBowled = (state.dayOversBowled ?? 0) + 1;
        state.totalMatchOvers = (state.totalMatchOvers ?? 0) + 1;
        recalculateTestDayTarget(state);
      }

      [state.strikerId, state.nonStrikerId] = [state.nonStrikerId, state.strikerId];

      const otherEndBowlerId = state.previousBowlerId;
      const justFinishedBowlerId = state.currentBowlerId;

      match.inningsList[inningsIdx] = innings;
      match.state = state;

      state.previousBowlerId = justFinishedBowlerId;
      state.currentBowlerId = await getNextSpellBowler(
        match,
        justFinishedBowlerId,
        otherEndBowlerId
      );
    } else {
      innings.overs = state.currentOver + state.currentBall / 10;
    }
  }

  state.totalRuns = innings.runs;
  state.wickets = innings.wickets;
  state.lastBallOutcome = `${eventOver}.${eventBall} ${bowler.name} to ${striker.name}: ${outcomeLabel}`;
  match.inningsList[inningsIdx] = innings;

  const oversFinished = !isTestMatch && state.currentOver >= match.totalOvers;
  const allOut = innings.wickets >= maxWickets;
  const targetChased =
    innings.target !== undefined && innings.runs >= innings.target;

  const isFinalInnings = isTestMatch
    ? innings.inningsNumber === 4
    : innings.inningsNumber === 2;

  let matchCompletedNow = false;

  if (!isFinalInnings && (oversFinished || allOut)) {
    if (isTestMatch) {
      state.dayDelayOvers = (state.dayDelayOvers ?? 0) + 2;
      recalculateTestDayTarget(state);
    }

    const nextInningsNum = (innings.inningsNumber + 1) as 2 | 3 | 4;
    const allPlayers = await db.players.toArray();
    const nextBatTeamId = innings.bowlingTeamId;
    const nextBowlTeamId = innings.battingTeamId;

    const nextBatXI = (
      nextBatTeamId === match.teamAId ? match.playingXIA : match.playingXIB
    ).map((id) => allPlayers.find((p) => p.id === id)!);

    const nextBowlXI = (
      nextBowlTeamId === match.teamAId ? match.playingXIA : match.playingXIB
    ).map((id) => allPlayers.find((p) => p.id === id)!);

    const nextOpeningBowler =
      nextBowlTeamId === match.teamAId
        ? match.openingBowlersA?.[0] ?? nextBowlXI[10].id
        : match.openingBowlersB?.[0] ?? nextBowlXI[10].id;

    const nextKeeper =
      nextBowlTeamId === match.teamAId
        ? match.wicketkeeperAId
        : match.wicketkeeperBId;

    let nextTarget: number | undefined = undefined;
    if (!isTestMatch) {
      nextTarget = innings.runs + 1;
    } else if (nextInningsNum === 4) {
      const teamARuns =
        match.inningsList[0].runs + (match.inningsList[2]?.runs ?? 0);
      const teamBRuns = match.inningsList[1].runs;
      nextTarget = teamARuns - teamBRuns + 1;
    }

    const nextInnings = buildInnings(
      nextInningsNum,
      nextBatTeamId,
      nextBowlTeamId,
      nextBatXI,
      nextBowlXI,
      nextKeeper,
      match.format,
      nextTarget,
      state.isSuperOver
    );

    match.inningsList.push(nextInnings);
    state.strikerId = nextBatXI[0].id;
    state.nonStrikerId = nextBatXI[1].id;
    state.currentBowlerId = nextOpeningBowler;
    state.previousBowlerId = undefined;
    state.currentOver = 0;
    state.currentBall = 0;
    state.totalRuns = 0;
    state.wickets = 0;
    state.target = nextTarget;
    state.innings = nextInningsNum;
    state.isFreeHit = false;
    state.lastBallOutcome = nextTarget
      ? `Innings ${nextInningsNum} begins! Target: ${nextTarget}`
      : `Innings ${nextInningsNum} begins!`;
  } else if (isFinalInnings && (targetChased || oversFinished || allOut)) {
    const battingTeam = await db.teams.get(innings.battingTeamId);
    const bowlingTeam = await db.teams.get(innings.bowlingTeamId);

    const battingTotal = isTestMatch
      ? match.inningsList[1].runs + innings.runs
      : innings.runs;
    const bowlingTotal = isTestMatch
      ? match.inningsList[0].runs + match.inningsList[2].runs
      : match.inningsList[0].runs;

    if (targetChased) {
      match.status = 'COMPLETED';
      match.result = `${battingTeam?.name} won by ${maxWickets - innings.wickets} wickets`;
      matchCompletedNow = true;
    } else if (battingTotal < bowlingTotal) {
      match.status = 'COMPLETED';
      match.result = `${bowlingTeam?.name} won by ${bowlingTotal - battingTotal} runs`;
      matchCompletedNow = true;
    } else if (isTestMatch && allOut && battingTotal === bowlingTotal) {
      match.status = 'TIED';
      match.result = 'Test Match Tied!';
      matchCompletedNow = true;
    } else {
      if (match.allowSuperOver && match.infiniteSuperOvers) {
        match.state = state;
        await db.matches.put(match);
        await startSuperOver(match.id);
        return;
      }
      match.status = 'TIED';
      match.result = 'Match Tied!';
      if (!match.allowSuperOver) matchCompletedNow = true;
    }
  }

  if (
    isTestMatch &&
    match.status === 'LIVE' &&
    completedOverThisBall &&
    (state.dayOversBowled ?? 0) >= (state.dayOversTarget ?? 90)
  ) {
    const finishedDay = state.currentDay ?? 1;
    const bowledToday = state.dayOversBowled ?? 0;
    const activeInn = match.inningsList[match.inningsList.length - 1];
    const activeBatTeam = await db.teams.get(activeInn.battingTeamId);

    if (finishedDay >= 5) {
      match.status = 'COMPLETED';
      match.result = 'Test Match Drawn';
      state.lastBallOutcome = `STUMPS — Day 5 Ended (${bowledToday} overs bowled). Test Match Drawn!`;
      matchCompletedNow = true;
    } else {
      const nextDay = finishedDay + 1;
      const nextDayRoll = rollDynamicTestDailyOvers();

      state.currentDay = nextDay;
      state.dayOversBowled = 0;
      state.dayOversTarget = nextDayRoll.overs;
      state.dayBaseOversTarget = nextDayRoll.overs;
      state.dayPaceBalls = 0;
      state.daySpinBalls = 0;
      state.dayDelayOvers = 0;
      state.dayAppliedPaceAdjust = 0;

      const stumpsMsg = `STUMPS — Day ${finishedDay} Ended (${bowledToday} overs bowled • ${
        activeBatTeam?.shortName ?? 'BAT'
      } ${activeInn.runs}/${activeInn.wickets}). Moving to Day ${nextDay} (${
        nextDayRoll.note
      }).`;

      state.stumpsNotification = stumpsMsg;
      state.lastBallOutcome = stumpsMsg;
    }
  }

  match.state = state;

  const ballEvent: BallEvent = {
    matchId: match.id,
    inningsNumber: innings.inningsNumber,
    over: eventOver,
    ball: eventBall,
    batsmanId: striker.playerId,
    bowlerId: bowler.playerId,
    runs: effectiveRuns,
    extrasType: effectiveExtrasType,
    extraRuns: effectiveExtraRuns,
    isWicket,
    dismissalType: effectiveDismissal,
    fielderId: isWicket ? chosenFielderId : undefined,
    isFreeHit: state.isFreeHit,
    drsReview: drsReviewEvent,
    drsOverturned,
    commentary: state.lastBallOutcome,
    timestamp: Date.now(),
  };

  await db.transaction('rw', db.matches, db.ballEvents, async () => {
    await db.matches.put(match);
    await db.ballEvents.add(ballEvent);
  });

  if (matchCompletedNow) {
    await syncCareerStats(match);
  }
}

export async function playFullOver(matchId: string): Promise<void> {
  const initial = await db.matches.get(matchId);
  if (!initial || initial.status !== 'LIVE') return;
  const startOver = initial.state.currentOver;
  const startInnings = initial.state.innings;
  const startDay = initial.state.currentDay;

  for (let i = 0; i < 15; i++) {
    const current = await db.matches.get(matchId);
    if (
      !current ||
      current.status !== 'LIVE' ||
      current.state.currentOver !== startOver ||
      current.state.innings !== startInnings ||
      current.state.currentDay !== startDay
    ) {
      break;
    }
    await playNextBall(matchId);
  }
}

export async function playFirstInnings(matchId: string): Promise<void> {
  const initial = await db.matches.get(matchId);
  if (!initial || initial.status !== 'LIVE' || initial.state.innings !== 1) {
    return;
  }

  for (let i = 0; i < 2000; i++) {
    const current = await db.matches.get(matchId);
    if (
      !current ||
      current.status !== 'LIVE' ||
      current.state.innings !== 1
    ) {
      break;
    }
    await playNextBall(matchId);
  }
}

export async function simulateCurrentDay(matchId: string): Promise<void> {
  const initial = await db.matches.get(matchId);
  if (!initial || initial.status !== 'LIVE') return;
  const startDay = initial.state.currentDay ?? 1;

  for (let i = 0; i < 800; i++) {
    const current = await db.matches.get(matchId);
    if (
      !current ||
      current.status !== 'LIVE' ||
      (current.state.currentDay ?? 1) !== startDay
    ) {
      break;
    }
    await playNextBall(matchId);
  }
}

export async function simulateCurrentInnings(matchId: string): Promise<void> {
  const initial = await db.matches.get(matchId);
  if (!initial || initial.status !== 'LIVE') return;
  const startInnings = initial.state.innings;

  for (let i = 0; i < 2500; i++) {
    const current = await db.matches.get(matchId);
    if (
      !current ||
      current.status !== 'LIVE' ||
      current.state.innings !== startInnings
    ) {
      break;
    }
    await playNextBall(matchId);
  }
}

export async function simulateFullMatch(matchId: string): Promise<void> {
  for (let i = 0; i < 3600; i++) {
    const current = await db.matches.get(matchId);
    if (
      !current ||
      current.status === 'COMPLETED' ||
      current.status === 'TIED'
    ) {
      break;
    }
    await playNextBall(matchId);
  }
}

export async function playEntireMatch(matchId: string): Promise<void> {
  await simulateFullMatch(matchId);
}