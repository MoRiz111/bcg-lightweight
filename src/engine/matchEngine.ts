import {
  accumulateMatchIntoPlayerStats,
  db,
  linkMatchingNameProfiles,
  rebuildAllPlayerStatsFromMatches,
} from '../db/database';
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
  PlayerRole,
} from '../types/cricket';
import {
  evaluateDrsTrigger,
  resolveDrsReview,
  rollBallOutcome,
  rollDynamicTestDailyOvers,
} from './probabilities';

// ================= SIMULATION CANCELLATION CONTROLLER =================
const stoppedSimulationKeys = new Set<string>();

export function stopSimulation(key: string): void {
  if (key) stoppedSimulationKeys.add(key);
}

export function clearSimulationStop(key: string): void {
  if (key) stoppedSimulationKeys.delete(key);
}

export function isSimulationStopped(key: string): boolean {
  return Boolean(key && stoppedSimulationKeys.has(key));
}

function getSquadIndex(playerId: string): number {
  const match = playerId.match(/_(\d+)$/);
  return match ? parseInt(match[1], 10) : 999;
}

export function sortRealisticBattingOrder(xi: Player[]): Player[] {
  const rolePriority: Record<PlayerRole, number> = {
    BATTER: 1,
    WICKETKEEPER: 1,
    BATTING_ALL_ROUNDER: 2,
    ALL_ROUNDER: 3,
    BOWLING_ALL_ROUNDER: 4,
    BOWLER: 5,
  };

  return [...xi].sort((a, b) => {
    const pDiff = rolePriority[a.role] - rolePriority[b.role];
    if (pDiff !== 0) return pDiff;
    return getSquadIndex(a.id) - getSquadIndex(b.id);
  });
}

export interface BalancedXIOptions {
  maxOverseas?: number;
  captainId?: string;
  viceCaptainId?: string;
  wicketkeeperId?: string;
}

export function buildBalancedPlayingXI(
  squad: Player[],
  optionsOrIsIpl: boolean | BalancedXIOptions
): Player[] {
  const opts: BalancedXIOptions =
    typeof optionsOrIsIpl === 'boolean'
      ? { maxOverseas: optionsOrIsIpl ? 4 : undefined }
      : optionsOrIsIpl;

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
    if (
      opts.maxOverseas !== undefined &&
      p.isOverseas &&
      overseasCount >= opts.maxOverseas
    ) {
      return false;
    }
    return true;
  };

  const pick = (p: Player) => {
    selected.push(p);
    usedIds.add(p.id);
    usedNames.add(p.name.trim().toLowerCase());
    if (p.isOverseas) overseasCount += 1;
  };

  const captainPlayer =
    (opts.captainId
      ? uniqueSquad.find((p) => p.id === opts.captainId)
      : undefined) ?? uniqueSquad.find((p) => p.isCaptain);
  if (captainPlayer && canPick(captainPlayer)) pick(captainPlayer);

  const vcPlayer =
    (opts.viceCaptainId
      ? uniqueSquad.find((p) => p.id === opts.viceCaptainId)
      : undefined) ?? uniqueSquad.find((p) => p.isViceCaptain);
  if (vcPlayer && canPick(vcPlayer)) pick(vcPlayer);

  const wkPlayer =
    (opts.wicketkeeperId
      ? uniqueSquad.find((p) => p.id === opts.wicketkeeperId)
      : undefined) ??
    uniqueSquad.find((p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper);
  if (wkPlayer && canPick(wkPlayer)) pick(wkPlayer);

  const keepers = uniqueSquad.filter(
    (p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper
  );
  const batters = uniqueSquad.filter(
    (p) => p.role === 'BATTER' && !p.isWicketkeeper
  );
  const battingAllRounders = uniqueSquad.filter(
    (p) => p.role === 'BATTING_ALL_ROUNDER'
  );
  const allRounders = uniqueSquad.filter((p) => p.role === 'ALL_ROUNDER');
  const bowlingAllRounders = uniqueSquad.filter(
    (p) => p.role === 'BOWLING_ALL_ROUNDER'
  );
  const bowlers = uniqueSquad.filter((p) => p.role === 'BOWLER');

  if (!selected.some((p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper)) {
    for (const wk of keepers) {
      if (canPick(wk)) {
        pick(wk);
        break;
      }
    }
  }

  const targetPrimaryBowlers =
    allRounders.length + bowlingAllRounders.length >= 2 ? 4 : 5;
  for (const bowl of [...bowlers, ...bowlingAllRounders]) {
    const currentBowlers = selected.filter(
      (p) => p.role === 'BOWLER' || p.role === 'BOWLING_ALL_ROUNDER'
    ).length;
    if (currentBowlers >= targetPrimaryBowlers) break;
    if (canPick(bowl)) pick(bowl);
  }

  const targetBattersAndKeepers = 5;
  for (const bat of [...batters, ...battingAllRounders, ...keepers]) {
    const currentBatWkCount = selected.filter(
      (p) =>
        p.role === 'BATTER' ||
        p.role === 'BATTING_ALL_ROUNDER' ||
        p.role === 'WICKETKEEPER'
    ).length;
    if (currentBatWkCount >= targetBattersAndKeepers) break;
    if (canPick(bat)) pick(bat);
  }

  for (const ar of [...allRounders, ...battingAllRounders, ...bowlingAllRounders]) {
    if (selected.length >= 11) break;
    if (canPick(ar)) pick(ar);
  }

  for (const p of [
    ...batters,
    ...battingAllRounders,
    ...allRounders,
    ...bowlingAllRounders,
    ...bowlers,
    ...keepers,
  ]) {
    if (selected.length >= 11) break;
    if (canPick(p)) pick(p);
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
  const resolvedSingleKeeperId =
    uniqueBowlXI.find((p) => p.id === activeWicketkeeperId)?.id ??
    uniqueBowlXI.find((p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper)
      ?.id ??
    uniqueBowlXI[2]?.id ??
    uniqueBowlXI[0]?.id ??
    '';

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
    activeWicketkeeperId: resolvedSingleKeeperId,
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

function sumCumulativeTestRuns(
  match: Match,
  inningsListOverride?: Innings[]
): { teamARuns: number; teamBRuns: number } {
  const list = inningsListOverride ?? match.inningsList ?? [];
  let teamARuns = 0;
  let teamBRuns = 0;
  for (const inn of list) {
    if (inn.battingTeamId === match.teamAId) {
      teamARuns += inn.runs;
    } else if (inn.battingTeamId === match.teamBId) {
      teamBRuns += inn.runs;
    }
  }
  return { teamARuns, teamBRuns };
}

/**
 * Ends a Test match by an innings ONLY when the follow-on was enforced in Innings 3
 * and the following-on side's combined total across both of its innings is still
 * strictly less than the leading team's 1st innings total.
 */
async function checkAndApplyTestInningsVictory(
  match: Match,
  updatedInningsList: Innings[],
  state: MatchState,
  eventPrefix?: string
): Promise<{ ended: boolean; resultText?: string }> {
  if (
    match.format !== 'TEST' ||
    state.isSuperOver ||
    updatedInningsList.length < 3
  ) {
    return { ended: false };
  }

  const lastInn = updatedInningsList[updatedInningsList.length - 1];
  const inn1 = updatedInningsList[0];
  if (!lastInn || !inn1) return { ended: false };

  if (
    state.followOnEnforced &&
    lastInn.inningsNumber === 3 &&
    lastInn.battingTeamId !== inn1.battingTeamId
  ) {
    const trailingTeamId = lastInn.battingTeamId;
    const leadingTeamId = inn1.battingTeamId;

    const trailingCombinedRuns = updatedInningsList
      .filter((inn) => inn.battingTeamId === trailingTeamId)
      .reduce((sum, inn) => sum + inn.runs, 0);

    const leadingFirstInningsRuns = inn1.runs;

    if (leadingFirstInningsRuns > trailingCombinedRuns) {
      const margin = leadingFirstInningsRuns - trailingCombinedRuns;
      const winningTeam = await db.teams.get(leadingTeamId);
      const resultText = `${
        winningTeam?.name ?? 'Team'
      } won by an innings and ${margin} runs`;

      match.status = 'COMPLETED';
      match.result = resultText;
      state.pendingTransition = null;
      state.lastBallOutcome = eventPrefix
        ? `${eventPrefix} • ${resultText}`
        : resultText;

      return { ended: true, resultText };
    }
  }

  return { ended: false };
}

function inferWinningTeamId(
  match: Match,
  teamAName?: string,
  teamBName?: string
): string | undefined {
  const res = match.result ?? '';
  if (!res || res === 'Test Match Drawn' || res === 'Match Tied!') {
    return undefined;
  }
  if (teamAName && res.startsWith(teamAName)) return match.teamAId;
  if (teamBName && res.startsWith(teamBName)) return match.teamBId;
  return undefined;
}

export async function buildMomSummaryForPlayer(
  match: Match,
  playerId: string
): Promise<string> {
  const allPlayers = await db.players.toArray();
  const p = allPlayers.find((pl) => pl.id === playerId);
  const name = p?.name ?? 'Player';

  let totalRuns = 0;
  let totalBalls = 0;
  let totalWkts = 0;
  let totalRunsGiven = 0;
  let totalBallsBowled = 0;

  for (const inn of match.inningsList) {
    const bat = inn.battingCard[playerId];
    if (bat && bat.balls > 0) {
      totalRuns += bat.runs;
      totalBalls += bat.balls;
    }
    const bowl = inn.bowlingCard[playerId];
    if (bowl && bowl.ballsBowled > 0) {
      totalWkts += bowl.wickets;
      totalRunsGiven += bowl.runsConceded;
      totalBallsBowled += bowl.ballsBowled;
    }
  }

  const parts: string[] = [];
  if (totalBalls > 0 || totalRuns > 0) {
    parts.push(`${totalRuns} (${totalBalls})`);
  }
  if (totalBallsBowled > 0) {
    const ovStr = `${Math.floor(totalBallsBowled / 6)}.${
      totalBallsBowled % 6
    }`;
    parts.push(`${totalWkts}/${totalRunsGiven} (${ovStr} ov)`);
  }

  return parts.length > 0 ? `${name} — ${parts.join(' & ')}` : name;
}

export async function computeAndAssignPlayerOfTheMatch(
  matchId: string
): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match) return;
  if (match.status !== 'COMPLETED' && match.status !== 'TIED') return;

  const teamA = await db.teams.get(match.teamAId);
  const teamB = await db.teams.get(match.teamBId);
  const winningTeamId = inferWinningTeamId(
    match,
    teamA?.name,
    teamB?.name
  );

  const playerTeamLookup = new Map<string, string>();
  for (const pid of match.playingXIA) playerTeamLookup.set(pid, match.teamAId);
  for (const pid of match.playingXIB) playerTeamLookup.set(pid, match.teamBId);

  const candidateIds = Array.from(
    new Set([...match.playingXIA, ...match.playingXIB])
  );
  if (candidateIds.length === 0) return;

  const scores = new Map<string, number>();
  for (const pid of candidateIds) {
    const pts =
      winningTeamId && playerTeamLookup.get(pid) === winningTeamId ? 6 : 0;
    scores.set(pid, pts);
  }

  const matchWicketsByPlayer = new Map<string, number>();

  for (const inn of match.inningsList) {
    for (const card of Object.values(inn.battingCard)) {
      if (!card.isOut || !card.dismissalText) continue;
      const dText = card.dismissalText;
      const catcherMatch = dText.match(/^c\s+(?:†)?(.+?)\s+b\s+/);
      const stumperMatch = dText.match(/^st\s+†(.+?)\s+b\s+/);
      const runOutMatch = dText.match(/^run out\s+\((.+?)\)/);

      if (catcherMatch) {
        const fName = catcherMatch[1].trim();
        const fielder = Object.values(inn.bowlingCard).find(
          (b) => b.name === fName
        );
        if (fielder) {
          scores.set(
            fielder.playerId,
            (scores.get(fielder.playerId) ?? 0) + 6
          );
        }
      } else if (stumperMatch) {
        const kName = stumperMatch[1].trim();
        const keeper = Object.values(inn.bowlingCard).find(
          (b) => b.name === kName
        );
        if (keeper) {
          scores.set(
            keeper.playerId,
            (scores.get(keeper.playerId) ?? 0) + 6
          );
        }
      } else if (runOutMatch) {
        const roName = runOutMatch[1].trim();
        const involved = Object.values(inn.bowlingCard).find(
          (b) => b.name === roName
        );
        if (involved) {
          scores.set(
            involved.playerId,
            (scores.get(involved.playerId) ?? 0) + 8
          );
        }
      }
    }

    for (const card of Object.values(inn.battingCard)) {
      if (!scores.has(card.playerId)) continue;
      const didBat = card.balls > 0 || card.runs > 0 || card.isOut;
      if (!didBat) continue;

      let batPts = card.runs * 1.0;
      const sr = card.balls > 0 ? (card.runs / card.balls) * 100 : 0;

      if (match.format === 'T20') {
        if (card.runs >= 30) batPts += 6;
        if (card.runs >= 50) batPts += 12;
        if (card.runs >= 100) batPts += 25;
        if (card.balls >= 10) {
          if (sr >= 160) batPts += 8;
          else if (sr >= 135) batPts += 4;
          else if (sr < 100) batPts -= 4;
        }
        if (card.runs === 0 && card.isOut) batPts -= 3;
      } else if (match.format === 'ODI') {
        if (card.runs >= 50) batPts += 10;
        if (card.runs >= 100) batPts += 25;
        if (card.runs >= 150) batPts += 40;
        if (card.runs >= 200) batPts += 60;
        if (card.balls >= 15) {
          if (sr >= 115) batPts += 6;
          else if (sr >= 95) batPts += 3;
          else if (sr < 65) batPts -= 4;
        }
        if (card.runs === 0 && card.isOut) batPts -= 2.5;
      } else {
        if (card.runs >= 50) batPts += 8;
        if (card.runs >= 100) batPts += 22;
        if (card.runs >= 150) batPts += 38;
        if (card.runs >= 200) batPts += 55;
        if (card.balls >= 25) {
          if (sr >= 65) batPts += 4;
          else if (sr < 30 && card.runs < 20) batPts -= 2;
        }
        if (card.runs === 0 && card.isOut) batPts -= 1.5;
      }

      scores.set(card.playerId, (scores.get(card.playerId) ?? 0) + batPts);
    }

    for (const card of Object.values(inn.bowlingCard)) {
      if (!scores.has(card.playerId)) continue;
      if (card.ballsBowled === 0 && card.wickets === 0) continue;

      matchWicketsByPlayer.set(
        card.playerId,
        (matchWicketsByPlayer.get(card.playerId) ?? 0) + card.wickets
      );

      let bowlPts = 0;
      const trueOvers = card.ballsBowled / 6;
      const econ = trueOvers > 0 ? card.runsConceded / trueOvers : 0;

      if (match.format === 'T20') {
        bowlPts += card.wickets * 24;
        if (card.wickets >= 5) bowlPts += 35;
        else if (card.wickets === 4) bowlPts += 22;
        else if (card.wickets === 3) bowlPts += 12;
        bowlPts += card.maidens * 5;
        if (trueOvers >= 2) {
          if (econ <= 6.0) bowlPts += 8;
          else if (econ <= 7.5) bowlPts += 4;
          else if (econ >= 10.5) bowlPts -= 5;
        }
      } else if (match.format === 'ODI') {
        bowlPts += card.wickets * 20;
        if (card.wickets >= 5) bowlPts += 28;
        else if (card.wickets === 4) bowlPts += 16;
        else if (card.wickets === 3) bowlPts += 8;
        bowlPts += card.maidens * 4;
        if (trueOvers >= 5) {
          if (econ <= 4.0) bowlPts += 6;
          else if (econ <= 5.0) bowlPts += 3;
          else if (econ >= 7.0) bowlPts -= 4;
        }
      } else {
        bowlPts += card.wickets * 16;
        if (card.wickets >= 5) bowlPts += 22;
        else if (card.wickets === 4) bowlPts += 12;
        else if (card.wickets === 3) bowlPts += 6;
        bowlPts += card.maidens * 2.5;
        if (trueOvers >= 8) {
          if (econ <= 2.2) bowlPts += 4;
          else if (econ <= 3.0) bowlPts += 2;
          else if (econ >= 4.5) bowlPts -= 2;
        }
      }

      scores.set(card.playerId, (scores.get(card.playerId) ?? 0) + bowlPts);
    }
  }

  if (match.format === 'TEST') {
    for (const [pid, totalW] of matchWicketsByPlayer.entries()) {
      if (totalW >= 10 && scores.has(pid)) {
        scores.set(pid, (scores.get(pid) ?? 0) + 10);
      }
    }
  }

  let bestId = candidateIds[0];
  let bestScore = -Infinity;
  for (const pid of candidateIds) {
    const s = scores.get(pid) ?? 0;
    if (s > bestScore) {
      bestScore = s;
      bestId = pid;
    }
  }

  const summary = await buildMomSummaryForPlayer(match, bestId);
  await db.matches.update(matchId, {
    autoPlayerOfTheMatchId: bestId,
    playerOfTheMatchId: match.playerOfTheMatchId ?? bestId,
    playerOfTheMatchSummary: summary,
  });
}

export async function setManualPlayerOfTheMatch(
  matchId: string,
  playerId: string
): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match) return;
  const summary = await buildMomSummaryForPlayer(match, playerId);
  await db.matches.update(matchId, {
    playerOfTheMatchId: playerId,
    playerOfTheMatchSummary: summary,
  });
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

  const specialistBowlers = eligibleCards.filter(
    (b) => playerMap.get(b.playerId)?.role === 'BOWLER'
  );
  const bowlingAllRounders = eligibleCards.filter(
    (b) => playerMap.get(b.playerId)?.role === 'BOWLING_ALL_ROUNDER'
  );
  const primaryPool = [...specialistBowlers, ...bowlingAllRounders];

  const standardAllRounders = eligibleCards.filter(
    (b) => playerMap.get(b.playerId)?.role === 'ALL_ROUNDER'
  );

  const battingAllRounders = eligibleCards.filter(
    (b) => playerMap.get(b.playerId)?.role === 'BATTING_ALL_ROUNDER'
  );

  const nonBattersPool = [...primaryPool, ...standardAllRounders];

  let pool = eligibleCards;
  if (nonBattersPool.length > 0) {
    if (battingAllRounders.length > 0 && Math.random() < 0.13) {
      pool = [...nonBattersPool, ...battingAllRounders];
    } else {
      pool = nonBattersPool;
    }
  } else if (battingAllRounders.length > 0) {
    pool = battingAllRounders;
  }

  const maxSpecialistOvers =
    specialistBowlers.length > 0
      ? Math.max(
          ...specialistBowlers.map((b) => Math.floor(b.ballsBowled / 6))
        )
      : 0;
  const avgSpecialistOvers =
    specialistBowlers.length > 0
      ? specialistBowlers.reduce(
          (sum, b) => sum + Math.floor(b.ballsBowled / 6),
          0
        ) / specialistBowlers.length
      : 0;

  const continueProb = match.format === 'TEST' ? 0.65 : 0.55;
  if (
    isEligible(otherEndBowlerId) &&
    pool.some((b) => b.playerId === otherEndBowlerId)
  ) {
    const partnerOvers = Math.floor(
      (innings.bowlingCard[otherEndBowlerId]?.ballsBowled ?? 0) / 6
    );
    const starvedSpecialistExists = specialistBowlers.some(
      (sb) =>
        sb.playerId !== otherEndBowlerId &&
        maxSpecialistOvers - Math.floor(sb.ballsBowled / 6) >= 2
    );
    if (
      !starvedSpecialistExists &&
      partnerOvers < maxOvers &&
      Math.random() < continueProb
    ) {
      return otherEndBowlerId;
    }
  }

  const weighted = pool.map((b) => {
    const role = playerMap.get(b.playerId)?.role ?? 'BOWLER';
    const oversBowled = Math.floor(b.ballsBowled / 6);

    let weight =
      role === 'BOWLER'
        ? 4.2
        : role === 'BOWLING_ALL_ROUNDER'
        ? 3.1
        : role === 'ALL_ROUNDER'
        ? 1.35
        : role === 'BATTING_ALL_ROUNDER'
        ? 0.2
        : 0.35;

    if (role === 'BOWLER') {
      if (oversBowled < avgSpecialistOvers) {
        weight *= 1.85;
      }
      if (maxSpecialistOvers - oversBowled >= 2) {
        weight *= 2.2;
      }
      if (match.format !== 'TEST' && oversBowled === 0) {
        weight *= 1.45;
      }
    } else if (role === 'BOWLING_ALL_ROUNDER') {
      if (oversBowled < avgSpecialistOvers) {
        weight *= 1.35;
      }
    } else if (role === 'ALL_ROUNDER') {
      if (oversBowled >= 2 && match.format === 'T20') weight *= 0.45;
      if (oversBowled >= 4 && match.format === 'ODI') weight *= 0.45;
    }

    if (b.wickets > 0) weight += b.wickets * 0.45;
    if (oversBowled >= maxOvers - 1) weight *= 0.75;

    weight *= 0.65 + Math.random() * 0.9;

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
  linkMatchingNameProfiles(playerMap);

  await db.players.bulkPut(Array.from(playerMap.values()));
}

async function finalizeCompletedMatchSideEffects(matchId: string): Promise<void> {
  const latest = await db.matches.get(matchId);
  if (!latest) return;
  if (latest.status === 'COMPLETED' || !latest.allowSuperOver) {
    await syncCareerStats(latest);
    await computeAndAssignPlayerOfTheMatch(latest.id);
    if (latest.tournamentId) {
      const { syncMatchToTournament } = await import('./tournamentEngine');
      await syncMatchToTournament(latest.id);
    }
  }
}

export async function replayMatch(matchId: string): Promise<void> {
  const existingMatch = await db.matches.get(matchId);
  if (!existingMatch) return;

  const wasCounted =
    existingMatch.status === 'COMPLETED' || existingMatch.status === 'TIED';
  const tournamentId = existingMatch.tournamentId;
  const fixtureId = existingMatch.fixtureId;

  const allPlayers = await db.players.toArray();
  const teamAPlayers = existingMatch.playingXIA
    .map((id) => allPlayers.find((p) => p.id === id))
    .filter((p): p is Player => Boolean(p));
  const teamBPlayers = existingMatch.playingXIB
    .map((id) => allPlayers.find((p) => p.id === id))
    .filter((p): p is Player => Boolean(p));

  const isTest = existingMatch.format === 'TEST';
  const day1Roll = isTest ? rollDynamicTestDailyOvers() : null;
  const totalOvers =
    existingMatch.format === 'T20'
      ? 20
      : existingMatch.format === 'ODI'
      ? 50
      : 450;

  const firstInnings = buildInnings(
    1,
    existingMatch.teamAId,
    existingMatch.teamBId,
    teamAPlayers,
    teamBPlayers,
    existingMatch.wicketkeeperBId,
    existingMatch.format,
    undefined,
    false
  );

  const resetMatch: Match = {
    ...existingMatch,
    status: 'LIVE',
    result: undefined,
    autoPlayerOfTheMatchId: undefined,
    playerOfTheMatchId: undefined,
    playerOfTheMatchSummary: undefined,
    totalOvers,
    state: {
      strikerId: teamAPlayers[0]?.id ?? existingMatch.playingXIA[0],
      nonStrikerId: teamAPlayers[1]?.id ?? existingMatch.playingXIA[1],
      currentBowlerId:
        existingMatch.openingBowlersB?.[0] ??
        teamBPlayers[10]?.id ??
        existingMatch.playingXIB[10],
      currentOver: 0,
      currentBall: 0,
      totalRuns: 0,
      wickets: 0,
      target: undefined,
      innings: 1,
      isFreeHit: false,
      isSuperOver: false,
      superOverCount: 0,
      followOnEnforced: false,
      lastBallOutcome: isTest
        ? `Match replayed — Day 1 Begins! (${day1Roll!.note})`
        : 'Match replayed — Innings 1 begins!',
      lastDrsEvent: null,
      lastMilestone: null,
      pendingTransition: null,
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
  };

  await db.transaction('rw', db.matches, db.ballEvents, async () => {
    await db.ballEvents.where('matchId').equals(matchId).delete();
    await db.matches.put(resetMatch);
  });

  if (wasCounted) {
    await rebuildAllPlayerStatsFromMatches();
  }

  if (tournamentId) {
    const { rollbackAndRecalculateTournamentAfterReplay } = await import(
      './tournamentEngine'
    );
    await rollbackAndRecalculateTournamentAfterReplay(tournamentId, fixtureId);
  }
}

export async function confirmPendingTransition(
  matchId: string,
  enforceFollowOn?: boolean
): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || !match.state.pendingTransition) return;

  const pending = match.state.pendingTransition;
  const state: MatchState = {
    ...match.state,
    pendingTransition: null,
    lastDrsEvent: null,
    lastMilestone: null,
  };

  if (pending.type === 'MATCH_END') {
    if (
      pending.finalStatus === 'TIED' &&
      match.allowSuperOver &&
      match.infiniteSuperOvers
    ) {
      match.state = state;
      await db.matches.put(match);
      await startSuperOver(match.id);
      return;
    }

    match.status = pending.finalStatus ?? 'COMPLETED';
    match.result = pending.finalResult ?? 'Match Completed';
    match.state = state;
    await db.matches.put(match);

    await finalizeCompletedMatchSideEffects(match.id);
    return;
  }

  const currentInnings = match.inningsList[match.inningsList.length - 1];
  const nextInningsNum =
    pending.nextInningsNumber ??
    ((currentInnings.inningsNumber + 1) as 2 | 3 | 4);
  const allPlayers = await db.players.toArray();

  let nextBatTeamId = currentInnings.bowlingTeamId;
  let nextBowlTeamId = currentInnings.battingTeamId;

  if (pending.type === 'FOLLOW_ON') {
    const shouldEnforce = Boolean(enforceFollowOn);
    state.followOnEnforced = shouldEnforce;
    if (
      shouldEnforce &&
      pending.followOnBattingTeamId &&
      pending.followOnBowlingTeamId
    ) {
      nextBatTeamId = pending.followOnBattingTeamId;
      nextBowlTeamId = pending.followOnBowlingTeamId;
    } else if (pending.normalBattingTeamId && pending.normalBowlingTeamId) {
      nextBatTeamId = pending.normalBattingTeamId;
      nextBowlTeamId = pending.normalBowlingTeamId;
    }
  } else if (
    match.format === 'TEST' &&
    !state.isSuperOver &&
    state.followOnEnforced &&
    nextInningsNum === 4
  ) {
    const inn1BatTeam = match.inningsList[0]?.battingTeamId;
    const inn2BatTeam = match.inningsList[1]?.battingTeamId;
    if (inn1BatTeam && inn2BatTeam) {
      nextBatTeamId = inn1BatTeam;
      nextBowlTeamId = inn2BatTeam;
    }
  }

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

  let nextTarget = pending.nextTarget;
  if (
    nextInningsNum === 4 &&
    nextTarget === undefined &&
    match.format === 'TEST'
  ) {
    const { teamARuns, teamBRuns } = sumCumulativeTestRuns(match);
    const batTeamRunsSoFar =
      nextBatTeamId === match.teamAId ? teamARuns : teamBRuns;
    const bowlTeamRunsSoFar =
      nextBatTeamId === match.teamAId ? teamBRuns : teamARuns;
    nextTarget = bowlTeamRunsSoFar - batTeamRunsSoFar + 1;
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
  state.lastBallOutcome =
    pending.type === 'FOLLOW_ON' && enforceFollowOn
      ? `Follow-on enforced! Innings 3 begins with the trailing team batting again.`
      : nextTarget
      ? `Innings ${nextInningsNum} begins! Target: ${nextTarget}`
      : `Innings ${nextInningsNum} begins!`;

  match.state = state;
  await db.matches.put(match);
}

export async function deleteMatch(matchId: string): Promise<void> {
  await db.transaction('rw', db.matches, db.ballEvents, async () => {
    await db.ballEvents.where('matchId').equals(matchId).delete();
    await db.matches.delete(matchId);
  });
}

function getDefaultOpeningPair(xi: Player[]): [string, string] {
  const pureBowlers = xi.filter((p) => p.role === 'BOWLER');
  const bowlingAllRounders = xi.filter((p) => p.role === 'BOWLING_ALL_ROUNDER');
  const allRounders = xi.filter((p) => p.role === 'ALL_ROUNDER');
  const pool = [...pureBowlers, ...bowlingAllRounders, ...allRounders];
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
    captainAId?: string;
    captainBId?: string;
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
  const isTeamABbl =
    teamAObj?.category === 'BBL' || teamAId.startsWith('bbl_');
  const isTeamBBbl =
    teamBObj?.category === 'BBL' || teamBId.startsWith('bbl_');

  const isFranchiseA = isTeamAIpl || isTeamABbl;
  const isFranchiseB = isTeamBIpl || isTeamBBbl;

  const formatPoolA = isFranchiseA
    ? allA
    : allA.filter((p) => !p.formats || p.formats.includes(format));
  const formatPoolB = isFranchiseB
    ? allB
    : allB.filter((p) => !p.formats || p.formats.includes(format));

  const eligibleA = formatPoolA.length >= 11 ? formatPoolA : allA;
  const eligibleB = formatPoolB.length >= 11 ? formatPoolB : allB;

  const formatLeaderA = isFranchiseA
    ? {
        captainId: teamAObj?.captainId,
        viceCaptainId: teamAObj?.viceCaptainId,
        wicketkeeperId: teamAObj?.wicketkeeperId,
      }
    : teamAObj?.formatLeadership?.[format];

  const formatLeaderB = isFranchiseB
    ? {
        captainId: teamBObj?.captainId,
        viceCaptainId: teamBObj?.viceCaptainId,
        wicketkeeperId: teamBObj?.wicketkeeperId,
      }
    : teamBObj?.formatLeadership?.[format];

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
      : buildBalancedPlayingXI(eligibleA, {
          maxOverseas: isTeamAIpl ? 4 : isTeamABbl ? 3 : undefined,
          captainId:
            options?.captainAId ??
            formatLeaderA?.captainId ??
            teamAObj?.captainId,
          viceCaptainId: formatLeaderA?.viceCaptainId ?? teamAObj?.viceCaptainId,
          wicketkeeperId:
            options?.wicketkeeperAId ??
            formatLeaderA?.wicketkeeperId ??
            teamAObj?.wicketkeeperId,
        });

  const teamBPlayers =
    resolvedManualB.length === 11
      ? resolvedManualB
      : buildBalancedPlayingXI(eligibleB, {
          maxOverseas: isTeamBIpl ? 4 : isTeamBBbl ? 3 : undefined,
          captainId:
            options?.captainBId ??
            formatLeaderB?.captainId ??
            teamBObj?.captainId,
          viceCaptainId: formatLeaderB?.viceCaptainId ?? teamBObj?.viceCaptainId,
          wicketkeeperId:
            options?.wicketkeeperBId ??
            formatLeaderB?.wicketkeeperId ??
            teamBObj?.wicketkeeperId,
        });

  const rawCapA =
    options?.captainAId ?? formatLeaderA?.captainId ?? teamAObj?.captainId;
  const resolvedCaptainAId =
    (rawCapA && teamAPlayers.some((p) => p.id === rawCapA)
      ? rawCapA
      : teamAPlayers.find((p) => p.isCaptain)?.id) ?? teamAPlayers[0].id;

  const rawCapB =
    options?.captainBId ?? formatLeaderB?.captainId ?? teamBObj?.captainId;
  const resolvedCaptainBId =
    (rawCapB && teamBPlayers.some((p) => p.id === rawCapB)
      ? rawCapB
      : teamBPlayers.find((p) => p.isCaptain)?.id) ?? teamBPlayers[0].id;

  const openingBowlersA =
    options?.openingBowlersA ?? getDefaultOpeningPair(teamAPlayers);
  const openingBowlersB =
    options?.openingBowlersB ?? getDefaultOpeningPair(teamBPlayers);

  const rawWkA =
    options?.wicketkeeperAId ??
    formatLeaderA?.wicketkeeperId ??
    teamAObj?.wicketkeeperId;
  const wicketkeeperAId =
    (rawWkA && teamAPlayers.some((p) => p.id === rawWkA)
      ? rawWkA
      : teamAPlayers.find((p) => p.isWicketkeeper || p.role === 'WICKETKEEPER')
          ?.id) ?? teamAPlayers[2].id;

  const rawWkB =
    options?.wicketkeeperBId ??
    formatLeaderB?.wicketkeeperId ??
    teamBObj?.wicketkeeperId;
  const wicketkeeperBId =
    (rawWkB && teamBPlayers.some((p) => p.id === rawWkB)
      ? rawWkB
      : teamBPlayers.find((p) => p.isWicketkeeper || p.role === 'WICKETKEEPER')
          ?.id) ?? teamBPlayers[2].id;

  const isTest = format === 'TEST';
  const day1Roll = isTest
    ? rollDynamicTestDailyOvers({
        venueName: `${teamAObj?.name ?? 'Host'} vs ${
          teamBObj?.name ?? 'Visitor'
        }`,
      })
    : null;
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
    captainAId: resolvedCaptainAId,
    captainBId: resolvedCaptainBId,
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
      followOnEnforced: false,
      lastBallOutcome: isTest
        ? `Day 1 Begins! (${day1Roll!.note})`
        : 'Match started!',
      lastDrsEvent: null,
      lastMilestone: null,
      pendingTransition: null,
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
  const teamAPlayers = match.playingXIA.map(
    (id) => allPlayers.find((p) => p.id === id)!
  );
  const teamBPlayers = match.playingXIB.map(
    (id) => allPlayers.find((p) => p.id === id)!
  );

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
    lastMilestone: null,
    pendingTransition: null,
  };

  await db.matches.put(match);
}

export async function declareTestInnings(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || match.status !== 'LIVE' || match.format !== 'TEST') return;
  if (match.state.innings >= 4) return;

  if (match.state.pendingTransition) {
    await confirmPendingTransition(matchId, false);
    return;
  }

  const inningsIdx = match.inningsList.length - 1;
  const innings = structuredClone(match.inningsList[inningsIdx]);
  innings.isDeclared = true;
  const updatedInningsList = [...match.inningsList];
  updatedInningsList[inningsIdx] = innings;
  match.inningsList = updatedInningsList;

  match.state.dayDelayOvers = (match.state.dayDelayOvers ?? 0) + 2;
  recalculateTestDayTarget(match.state);

  const batTeam = await db.teams.get(innings.battingTeamId);
  const bowlTeam = await db.teams.get(innings.bowlingTeamId);

  const inningsWin = await checkAndApplyTestInningsVictory(
    match,
    updatedInningsList,
    match.state,
    'INNINGS DECLARED!'
  );
  if (inningsWin.ended) {
    await db.matches.put(match);
    await finalizeCompletedMatchSideEffects(match.id);
    return;
  }

  const nextInningsNum = (innings.inningsNumber + 1) as 2 | 3 | 4;
  let nextTarget: number | undefined = undefined;
  if (nextInningsNum === 4) {
    const { teamARuns, teamBRuns } = sumCumulativeTestRuns(
      match,
      updatedInningsList
    );
    const nextBatId = bowlTeam?.id ?? innings.bowlingTeamId;
    nextTarget =
      nextBatId === match.teamAId
        ? teamBRuns - teamARuns + 1
        : teamARuns - teamBRuns + 1;
  }

  match.state.lastBallOutcome = `INNINGS DECLARED! ${batTeam?.name} declare at ${innings.runs}/${innings.wickets} (${innings.overs} ov)`;
  match.state.pendingTransition = {
    type: 'INNINGS_BREAK',
    title: `${batTeam?.name ?? 'Batting Team'} Declared (${innings.runs}/${
      innings.wickets
    })`,
    subtitle: nextTarget
      ? `Innings ${nextInningsNum} Target: ${nextTarget} runs`
      : `Ready to start Innings ${nextInningsNum}`,
    nextInningsNumber: nextInningsNum,
    nextTarget,
  };

  await db.matches.put(match);
}

export async function playNextBall(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || match.status !== 'LIVE') return;

  if (match.state.pendingTransition) {
    await confirmPendingTransition(matchId, false);
    return;
  }

  const isTestMatch = match.format === 'TEST' && !match.state.isSuperOver;
  const state: MatchState = {
    ...match.state,
    lastDrsEvent: null,
    lastMilestone: null,
  };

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
  const prevStrikerRuns = striker.runs;
  const prevBowlerWickets = bowler.wickets;

  const allPlayersForLookup = await db.players.toArray();
  const strikerProfile = allPlayersForLookup.find(
    (p) => p.id === striker.playerId
  );
  const bowlerProfile = allPlayersForLookup.find((p) => p.id === bowler.playerId);

  const outcome = rollBallOutcome(match.format, {
    batterRole: strikerProfile?.role,
    batterRunsInInnings: striker.runs,
    batterBallsInInnings: striker.balls,
    bowlerRole: bowlerProfile?.role,
    currentOver: state.currentOver,
    totalOvers: match.totalOvers,
  });

  let isWicket = outcome.isWicket;
  if (state.isFreeHit && isWicket && outcome.dismissalType !== 'RUN_OUT') {
    isWicket = false;
  }

  let effectiveRuns = outcome.runs;
  let effectiveExtrasType: ExtrasType = outcome.extrasType;
  let effectiveExtraRuns = outcome.extraRuns;

  if (effectiveExtrasType === 'WIDE') {
    const completedRuns = Math.max(0, outcome.runs);
    effectiveRuns = completedRuns;
    effectiveExtraRuns = 1;
  }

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
  if (effectiveExtrasType === 'WIDE') innings.extras.wides += totalBallRuns;
  if (effectiveExtrasType === 'NO_BALL')
    innings.extras.noBalls += effectiveExtraRuns;
  if (effectiveExtrasType === 'BYE') innings.extras.byes += effectiveExtraRuns;
  if (effectiveExtrasType === 'LEG_BYE')
    innings.extras.legByes += effectiveExtraRuns;
  innings.extras.total +=
    effectiveExtrasType === 'WIDE' ? totalBallRuns : effectiveExtraRuns;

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

    const batterLineSummary = `${striker.runs}(${striker.balls})(${striker.fours}x4,${striker.sixes}x6)`;

    outcomeLabel =
      drsReviewEvent?.verdict === 'OVERTURNED'
        ? `WICKET! (${striker.dismissalText}) [DRS Overturned] • ${batterLineSummary}`
        : `WICKET! (${striker.dismissalText}) • ${batterLineSummary}`;

    if (innings.wickets < maxWickets) {
      const nextBatterId = innings.battingOrder[innings.wickets + 1];
      if (nextBatterId) state.strikerId = nextBatterId;
    }
  } else if (effectiveExtrasType === 'WIDE') {
    outcomeLabel =
      effectiveRuns > 0
        ? `${effectiveExtraRuns}wd + ${effectiveRuns} (${totalBallRuns} runs)`
        : `${effectiveExtraRuns}wd`;
  } else if (effectiveExtrasType) {
    outcomeLabel = `${effectiveExtraRuns}${
      effectiveExtrasType === 'NO_BALL'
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

  const milestoneCallouts: string[] = [];
  if (prevStrikerRuns < 200 && striker.runs >= 200) {
    milestoneCallouts.push(
      `👑 DOUBLE CENTURY! ${striker.name} reaches 200* (${striker.balls} balls)!`
    );
  } else if (prevStrikerRuns < 100 && striker.runs >= 100) {
    milestoneCallouts.push(
      `💯 CENTURY! ${striker.name} reaches 100 (${striker.balls} balls)!`
    );
  } else if (prevStrikerRuns < 50 && striker.runs >= 50) {
    milestoneCallouts.push(
      `🎉 FIFTY! ${striker.name} reaches 50 (${striker.balls} balls)!`
    );
  }

  if (prevBowlerWickets < 5 && bowler.wickets >= 5) {
    milestoneCallouts.push(
      `🔥 FIVE-WICKET HAUL! ${bowler.name} (${bowler.wickets}/${bowler.runsConceded})!`
    );
  } else if (prevBowlerWickets < 3 && bowler.wickets >= 3) {
    milestoneCallouts.push(
      `⚡ 3-WICKET HAUL! ${bowler.name} (${bowler.wickets}/${bowler.runsConceded})!`
    );
  }

  const milestoneText =
    milestoneCallouts.length > 0 ? milestoneCallouts.join(' • ') : undefined;
  state.lastMilestone = milestoneText ?? null;

  if (drsReviewEvent && drsReviewEvent.verdict !== 'OVERTURNED') {
    const tag =
      drsReviewEvent.verdict === 'UMPIRES_CALL'
        ? `[DRS: Umpire's Call]`
        : `[DRS: ${drsReviewEvent.reviewingTeamShortName} Lost Review]`;
    outcomeLabel = `${outcomeLabel} ${tag}`;
  }

  if (milestoneText) {
    outcomeLabel = `${outcomeLabel} • ${milestoneText}`;
  }

  state.isFreeHit =
    match.format !== 'TEST' && effectiveExtrasType === 'NO_BALL';

  if (totalBallRuns % 2 === 1) {
    [state.strikerId, state.nonStrikerId] = [
      state.nonStrikerId,
      state.strikerId,
    ];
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

      [state.strikerId, state.nonStrikerId] = [
        state.nonStrikerId,
        state.strikerId,
      ];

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
  const updatedInningsList = [...match.inningsList];
  updatedInningsList[inningsIdx] = innings;
  match.inningsList = updatedInningsList;

  const oversFinished = !isTestMatch && state.currentOver >= match.totalOvers;
  const allOut = innings.wickets >= maxWickets;
  const targetChased =
    innings.target !== undefined && innings.runs >= innings.target;

  const isFinalInnings = isTestMatch
    ? innings.inningsNumber === 4
    : innings.inningsNumber === 2;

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
    milestoneText,
    commentary: state.lastBallOutcome,
    timestamp: Date.now(),
  };

  if (allOut && !targetChased) {
    const inningsWin = await checkAndApplyTestInningsVictory(
      match,
      updatedInningsList,
      state,
      `${eventOver}.${eventBall} ${bowler.name} to ${striker.name}: ${outcomeLabel}`
    );
    if (inningsWin.ended) {
      ballEvent.commentary = state.lastBallOutcome;
      match.state = state;
      await db.transaction('rw', db.matches, db.ballEvents, async () => {
        await db.matches.put(match);
        await db.ballEvents.add(ballEvent);
      });
      await finalizeCompletedMatchSideEffects(match.id);
      return;
    }
  }

  if (!isFinalInnings && (oversFinished || allOut)) {
    if (isTestMatch) {
      state.dayDelayOvers = (state.dayDelayOvers ?? 0) + 2;
      recalculateTestDayTarget(state);
    }

    const nextInningsNum = (innings.inningsNumber + 1) as 2 | 3 | 4;
    let nextTarget: number | undefined = undefined;
    if (!isTestMatch) {
      nextTarget = innings.runs + 1;
    } else if (nextInningsNum === 4) {
      const { teamARuns, teamBRuns } = sumCumulativeTestRuns(
        match,
        updatedInningsList
      );
      nextTarget =
        innings.bowlingTeamId === match.teamAId
          ? teamBRuns - teamARuns + 1
          : teamARuns - teamBRuns + 1;
    }

    const inn1 = updatedInningsList[0];
    if (
      isTestMatch &&
      innings.inningsNumber === 2 &&
      inn1 &&
      inn1.runs > innings.runs
    ) {
      const lead = inn1.runs - innings.runs;
      const followOnMargin = match.totalOvers <= 270 ? 150 : 200;
      if (lead >= followOnMargin) {
        const leadingTeamObj = await db.teams.get(inn1.battingTeamId);
        const trailingTeamObj = await db.teams.get(innings.battingTeamId);
        state.pendingTransition = {
          type: 'FOLLOW_ON',
          title: `Follow-On Opportunity — ${
            leadingTeamObj?.name ?? 'Leading Team'
          } lead by ${lead} runs`,
          subtitle: `${
            leadingTeamObj?.shortName ?? 'LEAD'
          } can enforce the follow-on on ${
            trailingTeamObj?.shortName ?? 'TRAIL'
          } (margin ≥ ${followOnMargin} runs)`,
          nextInningsNumber: 3,
          followOnBattingTeamId: innings.battingTeamId,
          followOnBowlingTeamId: inn1.battingTeamId,
          normalBattingTeamId: inn1.battingTeamId,
          normalBowlingTeamId: innings.battingTeamId,
        };
      }
    }

    if (!state.pendingTransition) {
      const batTeamObj = await db.teams.get(innings.battingTeamId);
      const bowlTeamObj = await db.teams.get(innings.bowlingTeamId);

      state.pendingTransition = {
        type: 'INNINGS_BREAK',
        title: `End of Innings ${innings.inningsNumber} — ${
          batTeamObj?.shortName ?? 'BAT'
        } ${innings.runs}/${innings.wickets} (${innings.overs} ov)`,
        subtitle: nextTarget
          ? `${bowlTeamObj?.name ?? 'Chasing Team'} need ${nextTarget} runs to win`
          : `${
              bowlTeamObj?.name ?? 'Next Team'
            } up to bat in Innings ${nextInningsNum}`,
        nextInningsNumber: nextInningsNum,
        nextTarget,
      };
    }
  } else if (isFinalInnings && (targetChased || oversFinished || allOut)) {
    const battingTeam = await db.teams.get(innings.battingTeamId);
    const bowlingTeam = await db.teams.get(innings.bowlingTeamId);

    const { teamARuns, teamBRuns } = sumCumulativeTestRuns(
      match,
      updatedInningsList
    );
    const battingTotal = isTestMatch
      ? innings.battingTeamId === match.teamAId
        ? teamARuns
        : teamBRuns
      : innings.runs;
    const bowlingTotal = isTestMatch
      ? innings.bowlingTeamId === match.teamAId
        ? teamARuns
        : teamBRuns
      : updatedInningsList[0].runs;

    let finalStatus: 'COMPLETED' | 'TIED' = 'COMPLETED';
    let finalResult = '';

    if (targetChased) {
      finalStatus = 'COMPLETED';
      finalResult = `${battingTeam?.name} won by ${
        maxWickets - innings.wickets
      } wickets`;
    } else if (battingTotal < bowlingTotal) {
      finalStatus = 'COMPLETED';
      finalResult = `${bowlingTeam?.name} won by ${
        bowlingTotal - battingTotal
      } runs`;
    } else if (isTestMatch && allOut && battingTotal === bowlingTotal) {
      finalStatus = 'TIED';
      finalResult = 'Test Match Tied!';
    } else {
      finalStatus = 'TIED';
      finalResult = 'Match Tied!';
    }

    state.pendingTransition = {
      type: 'MATCH_END',
      title: finalResult,
      subtitle: `${battingTeam?.shortName ?? 'BAT'} ${innings.runs}/${
        innings.wickets
      } (${innings.overs} ov)`,
      finalStatus,
      finalResult,
    };
  }

  if (
    isTestMatch &&
    match.status === 'LIVE' &&
    !state.pendingTransition &&
    completedOverThisBall &&
    (state.dayOversBowled ?? 0) >= (state.dayOversTarget ?? 90)
  ) {
    const finishedDay = state.currentDay ?? 1;
    const bowledToday = state.dayOversBowled ?? 0;
    const activeInn = updatedInningsList[updatedInningsList.length - 1];
    const activeBatTeam = await db.teams.get(activeInn.battingTeamId);

    if (finishedDay >= 5) {
      state.lastBallOutcome = `STUMPS — Day 5 Ended (${bowledToday} overs bowled). Test Match Drawn!`;
      state.pendingTransition = {
        type: 'MATCH_END',
        title: 'Test Match Drawn',
        subtitle: `Day 5 Stumps • ${activeBatTeam?.shortName ?? 'BAT'} ${
          activeInn.runs
        }/${activeInn.wickets}`,
        finalStatus: 'COMPLETED',
        finalResult: 'Test Match Drawn',
      };
    } else {
      const nextDay = finishedDay + 1;
      const nextDayRoll = rollDynamicTestDailyOvers({
        venueName: `${activeBatTeam?.name ?? 'Host'}`,
      });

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
      ballEvent.commentary = stumpsMsg;
    }
  }

  match.state = state;

  await db.transaction('rw', db.matches, db.ballEvents, async () => {
    await db.matches.put(match);
    await db.ballEvents.add(ballEvent);
  });
}

export async function playFullOver(matchId: string): Promise<void> {
  const initial = await db.matches.get(matchId);
  if (!initial || initial.status !== 'LIVE') return;
  if (initial.state.pendingTransition) {
    await confirmPendingTransition(matchId, false);
    return;
  }

  const startOver = initial.state.currentOver;
  const startInnings = initial.state.innings;
  const startDay = initial.state.currentDay;

  for (let i = 0; i < 15; i++) {
    const current = await db.matches.get(matchId);
    if (
      !current ||
      current.status !== 'LIVE' ||
      current.state.pendingTransition ||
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
  clearSimulationStop(matchId);
  try {
    const initial = await db.matches.get(matchId);
    if (!initial || initial.status !== 'LIVE' || initial.state.innings !== 1) {
      return;
    }

    for (let i = 0; i < 2000; i++) {
      if (isSimulationStopped(matchId)) break;
      const current = await db.matches.get(matchId);
      if (!current || current.status !== 'LIVE') break;
      if (current.state.pendingTransition) {
        await confirmPendingTransition(matchId, false);
        const after = await db.matches.get(matchId);
        if (!after || after.state.innings !== 1) break;
        continue;
      }
      if (current.state.innings !== 1) break;
      await playNextBall(matchId);
      if (isSimulationStopped(matchId)) break;
    }
  } finally {
    clearSimulationStop(matchId);
  }
}

export async function simulateCurrentDay(matchId: string): Promise<void> {
  clearSimulationStop(matchId);
  try {
    const initial = await db.matches.get(matchId);
    if (!initial || initial.status !== 'LIVE') return;
    const startDay = initial.state.currentDay ?? 1;

    for (let i = 0; i < 800; i++) {
      if (isSimulationStopped(matchId)) break;
      const current = await db.matches.get(matchId);
      if (!current || current.status !== 'LIVE') break;
      if (current.state.pendingTransition) {
        const enforce =
          current.state.pendingTransition.type === 'FOLLOW_ON';
        await confirmPendingTransition(matchId, enforce);
        continue;
      }
      if ((current.state.currentDay ?? 1) !== startDay) break;
      await playNextBall(matchId);
      if (isSimulationStopped(matchId)) break;
    }
  } finally {
    clearSimulationStop(matchId);
  }
}

export async function simulateCurrentInnings(matchId: string): Promise<void> {
  clearSimulationStop(matchId);
  try {
    const initial = await db.matches.get(matchId);
    if (!initial || initial.status !== 'LIVE') return;
    const startInnings = initial.state.innings;

    for (let i = 0; i < 2500; i++) {
      if (isSimulationStopped(matchId)) break;
      const current = await db.matches.get(matchId);
      if (!current || current.status !== 'LIVE') break;
      if (current.state.pendingTransition) {
        const enforce =
          current.state.pendingTransition.type === 'FOLLOW_ON';
        await confirmPendingTransition(matchId, enforce);
        const after = await db.matches.get(matchId);
        if (!after || after.state.innings !== startInnings) break;
        continue;
      }
      if (current.state.innings !== startInnings) break;
      await playNextBall(matchId);
      if (isSimulationStopped(matchId)) break;
    }
  } finally {
    clearSimulationStop(matchId);
  }
}

export async function simulateFullMatch(matchId: string): Promise<void> {
  clearSimulationStop(matchId);
  try {
    for (let i = 0; i < 3600; i++) {
      if (isSimulationStopped(matchId)) break;
      const current = await db.matches.get(matchId);
      if (
        !current ||
        current.status === 'COMPLETED' ||
        current.status === 'TIED'
      ) {
        break;
      }
      if (current.state.pendingTransition) {
        const enforce =
          current.state.pendingTransition.type === 'FOLLOW_ON';
        await confirmPendingTransition(matchId, enforce);
        continue;
      }
      await playNextBall(matchId);
      if (isSimulationStopped(matchId)) break;
    }
  } finally {
    clearSimulationStop(matchId);
  }
}

export async function playEntireMatch(matchId: string): Promise<void> {
  await simulateFullMatch(matchId);
}