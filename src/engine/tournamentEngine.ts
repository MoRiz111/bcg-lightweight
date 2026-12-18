import { db, rebuildAllPlayerStatsFromMatches } from '../db/database';
import type {
  Match,
  MatchFormat,
  PointsTableEntry,
  Team,
  Tournament,
  TournamentFixture,
} from '../types/cricket';
import {
  clearSimulationStop,
  computeAndAssignPlayerOfTheMatch,
  confirmPendingTransition,
  deleteMatch,
  isSimulationStopped,
  playNextBall,
  startQuickMatch,
} from './matchEngine';

export interface TournamentPreset {
  formatType: Tournament['formatType'];
  label: string;
  matchFormat: MatchFormat;
  defaultTeamCount: number;
  allowGroupStageTie: boolean;
}

export interface FixtureLineupOverrides {
  batFirstTeamId?: string;
  bowlFirstTeamId?: string;
  captainAId?: string;
  captainBId?: string;
  playingXIA?: string[];
  playingXIB?: string[];
  openingBowlersA?: [string, string];
  openingBowlersB?: [string, string];
  wicketkeeperAId?: string;
  wicketkeeperBId?: string;
  tossSummary?: string;
}

export interface UnifiedBilateralSeriesView {
  id: string;
  name: string;
  sourceType: 'STANDALONE' | 'WTC_SERIES';
  sourceLabel: string;
  parentTournamentId?: string;
  deletableTournamentId?: string;
  seriesLabel?: string;
  matchFormat: MatchFormat;
  teamAId: string;
  teamBId: string;
  teamAWins: number;
  teamBWins: number;
  seriesWinnerText: string;
  status: 'ACTIVE' | 'COMPLETED';
  manOfTheSeriesId?: string;
  manOfTheSeriesSummary?: string;
  fixtures: TournamentFixture[];
  matches: Match[];
}

interface ExtendedFixture extends TournamentFixture {
  linkedSourceFixtureId?: string;
  linkedSourceTournamentId?: string;
}

interface ExtendedPointsEntry extends PointsTableEntry {
  draws?: number;
  pointsContested?: number;
  pct?: number;
}

interface ExtendedTournament extends Tournament {
  fixtures: ExtendedFixture[];
  pointsTable: ExtendedPointsEntry[];
  linkedSeriesIds?: string[];
  wtcSeriesMosOverrides?: Record<string, { playerId: string; summary: string }>;
  autoManOfTheSeriesId?: string;
  squadByTeamId?: Record<string, string[]>;
}

export const WTC_TEAM_IDS = [
  'team_aus',
  'team_ban',
  'team_eng',
  'team_ind',
  'team_nz',
  'team_pak',
  'team_sa',
  'team_sl',
  'team_wi',
];

export const ODI_WC_2023_TEAM_IDS = [
  'team_ind',
  'team_aus',
  'team_sa',
  'team_nz',
  'team_pak',
  'team_afg',
  'team_eng',
  'team_ban',
  'team_sl',
  'team_ned',
];

export const T20_WC_2026_TEAM_IDS = [
  'team_ind',
  'team_aus',
  'team_eng',
  'team_nz',
  'team_sa',
  'team_wi',
  'team_pak',
  'team_sl',
  'team_afg',
  'team_ire',
  'team_zim',
  'team_ned',
  'team_sco',
  'team_usa',
  'team_nam',
  'team_nep',
  'team_oma',
  'team_can',
  'team_ita',
  'team_uae',
];

export const TOURNAMENT_PRESETS: TournamentPreset[] = [
  {
    formatType: 'BILATERAL',
    label: 'Bilateral Series (2 Teams)',
    matchFormat: 'T20',
    defaultTeamCount: 2,
    allowGroupStageTie: false,
  },
  {
    formatType: 'IPL',
    label: 'Indian Premier League (IPL)',
    matchFormat: 'T20',
    defaultTeamCount: 10,
    allowGroupStageTie: true,
  },
  {
    formatType: 'BBL',
    label: 'Big Bash League (BBL)',
    matchFormat: 'T20',
    defaultTeamCount: 8,
    allowGroupStageTie: true,
  },
  {
    formatType: 'WTC',
    label: 'ICC World Test Championship (2025–27)',
    matchFormat: 'TEST',
    defaultTeamCount: 9,
    allowGroupStageTie: true,
  },
  {
    formatType: 'T20_WC_2026',
    label: '2026 ICC T20 World Cup (20 Teams)',
    matchFormat: 'T20',
    defaultTeamCount: 20,
    allowGroupStageTie: false,
  },
  {
    formatType: 'ODI_WC_2023',
    label: '2023 ICC ODI World Cup (10 Teams)',
    matchFormat: 'ODI',
    defaultTeamCount: 10,
    allowGroupStageTie: false,
  },
];

function makeBasePointsEntry(
  teamId: string,
  group?: string
): ExtendedPointsEntry {
  return {
    teamId,
    ...(group ? { group } : {}),
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    ties: 0,
    draws: 0,
    points: 0,
    pointsContested: 0,
    pct: 0,
    runsScored: 0,
    oversFaced: 0,
    runsConceded: 0,
    oversBowled: 0,
    netRunRate: 0,
  };
}

function buildRoundRobinFixtures(
  teamIds: string[],
  stage: 'GROUP' = 'GROUP',
  group?: string,
  startMatchNumber = 1
): ExtendedFixture[] {
  const teams = [...teamIds];
  if (teams.length % 2 === 1) {
    teams.push('BYE');
  }

  const n = teams.length;
  const totalRounds = n - 1;
  const half = n / 2;
  const fixtures: ExtendedFixture[] = [];
  let matchNumber = startMatchNumber;
  let lastPlayedTeams = new Set<string>();

  for (let round = 0; round < totalRounds; round++) {
    const roundPairs: [string, string][] = [];

    for (let i = 0; i < half; i++) {
      const home = teams[i];
      const away = teams[n - 1 - i];
      if (home !== 'BYE' && away !== 'BYE') {
        roundPairs.push(round % 2 === 0 ? [home, away] : [away, home]);
      }
    }

    roundPairs.sort((a, b) => {
      const aOverlap =
        (lastPlayedTeams.has(a[0]) ? 1 : 0) + (lastPlayedTeams.has(a[1]) ? 1 : 0);
      const bOverlap =
        (lastPlayedTeams.has(b[0]) ? 1 : 0) + (lastPlayedTeams.has(b[1]) ? 1 : 0);
      return aOverlap - bOverlap;
    });

    for (const [tA, tB] of roundPairs) {
      fixtures.push({
        id: `fix_${matchNumber}_${Date.now() + matchNumber}`,
        matchNumber,
        stage,
        ...(group ? { group } : {}),
        teamAId: tA,
        teamBId: tB,
        status: 'UPCOMING',
      });
      lastPlayedTeams = new Set([tA, tB]);
      matchNumber++;
    }

    const fixed = teams[0];
    const rest = teams.slice(1);
    const popped = rest.pop();
    if (popped) rest.unshift(popped);
    teams.splice(0, teams.length, fixed, ...rest);
  }

  return fixtures;
}

function buildBblFortyLeagueFixtures(teamIds: string[]): ExtendedFixture[] {
  const n = teamIds.length;
  if (n < 2) return [];
  const totalLeagueMatches = 40;
  const matchesPerTeam = new Map<string, number>();
  const pairCounts = new Map<string, number>();
  for (const id of teamIds) matchesPerTeam.set(id, 0);

  const pairKey = (a: string, b: string) => [a, b].sort().join('__');
  const fixtures: ExtendedFixture[] = [];
  let recentTeams = new Set<string>();

  for (let m = 1; m <= totalLeagueMatches; m++) {
    let bestPair: [string, string] | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = teamIds[i];
        const b = teamIds[j];
        const cA = matchesPerTeam.get(a) ?? 0;
        const cB = matchesPerTeam.get(b) ?? 0;
        if (cA >= 10 || cB >= 10) continue;

        const pKey = pairKey(a, b);
        const pCount = pairCounts.get(pKey) ?? 0;
        const consecutivePenalty =
          (recentTeams.has(a) ? 1000 : 0) + (recentTeams.has(b) ? 1000 : 0);
        const score = consecutivePenalty + pCount * 50 + (cA + cB) * 5;

        if (score < bestScore) {
          bestScore = score;
          bestPair = m % 2 === 0 ? [b, a] : [a, b];
        }
      }
    }

    if (!bestPair) {
      for (let i = 0; i < n && !bestPair; i++) {
        for (let j = i + 1; j < n; j++) {
          if (
            (matchesPerTeam.get(teamIds[i]) ?? 0) < 10 &&
            (matchesPerTeam.get(teamIds[j]) ?? 0) < 10
          ) {
            bestPair = [teamIds[i], teamIds[j]];
            break;
          }
        }
      }
    }

    const [tA, tB] = bestPair ?? [teamIds[0], teamIds[1]];
    matchesPerTeam.set(tA, (matchesPerTeam.get(tA) ?? 0) + 1);
    matchesPerTeam.set(tB, (matchesPerTeam.get(tB) ?? 0) + 1);
    const pKey = pairKey(tA, tB);
    pairCounts.set(pKey, (pairCounts.get(pKey) ?? 0) + 1);
    recentTeams = new Set([tA, tB]);

    fixtures.push({
      id: `fix_bbl_${m}_${Date.now() + m}`,
      matchNumber: m,
      stage: 'GROUP',
      teamAId: tA,
      teamBId: tB,
      status: 'UPCOMING',
    });
  }

  return fixtures;
}

function buildT20WcFourGroupSetup(teamIds: string[]): {
  pointsTable: ExtendedPointsEntry[];
  fixtures: ExtendedFixture[];
} {
  const groupNames = ['Group A', 'Group B', 'Group C', 'Group D'];
  const groups: Record<string, string[]> = {
    'Group A': [],
    'Group B': [],
    'Group C': [],
    'Group D': [],
  };

  teamIds.forEach((tid, idx) => {
    const cycle = Math.floor(idx / 4);
    const pos = idx % 4;
    const groupIdx = cycle % 2 === 0 ? pos : 3 - pos;
    groups[groupNames[groupIdx]].push(tid);
  });

  const pointsTable: ExtendedPointsEntry[] = [];
  const perGroupFixtures: ExtendedFixture[][] = [];

  for (const gName of groupNames) {
    const gTeams = groups[gName];
    for (const tid of gTeams) {
      pointsTable.push(makeBasePointsEntry(tid, gName));
    }
    perGroupFixtures.push(buildRoundRobinFixtures(gTeams, 'GROUP', gName, 1));
  }

  const interleaved: ExtendedFixture[] = [];
  const maxLen = Math.max(...perGroupFixtures.map((arr) => arr.length));
  let matchNumber = 1;

  for (let i = 0; i < maxLen; i++) {
    for (let g = 0; g < groupNames.length; g++) {
      const item = perGroupFixtures[g][i];
      if (item) {
        interleaved.push({
          ...item,
          id: `fix_t20wc_${matchNumber}_${Date.now() + matchNumber}`,
          matchNumber,
        });
        matchNumber++;
      }
    }
  }

  return { pointsTable, fixtures: interleaved };
}

function buildBilateralFixtures(
  teamAId: string,
  teamBId: string,
  seriesLength: number
): ExtendedFixture[] {
  const fixtures: ExtendedFixture[] = [];
  for (let m = 1; m <= seriesLength; m++) {
    const swapOrder = m % 2 === 0;
    fixtures.push({
      id: `fix_bil_${m}_${Date.now() + m}`,
      matchNumber: m,
      stage: 'BILATERAL',
      teamAId: swapOrder ? teamBId : teamAId,
      teamBId: swapOrder ? teamAId : teamBId,
      status: 'UPCOMING',
    });
  }
  return fixtures;
}

function normalizeSquadMap(
  teamIds: string[],
  squadByTeamId?: Record<string, string[]>
): Record<string, string[]> | undefined {
  if (!squadByTeamId) return undefined;
  const entries = Object.entries(squadByTeamId)
    .filter(
      ([tid, ids]) =>
        teamIds.includes(tid) && Array.isArray(ids) && ids.length > 0
    )
    .map(([tid, ids]) => [tid, Array.from(new Set(ids.filter(Boolean)))] as const);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export async function createTournament(
  name: string,
  formatType: Tournament['formatType'],
  matchFormat: MatchFormat,
  teamIds: string[],
  bilateralMatchCount = 3,
  squadByTeamId?: Record<string, string[]>
): Promise<string> {
  const id = `tourn_${Date.now()}`;
  const normalizedSquadByTeamId = normalizeSquadMap(teamIds, squadByTeamId);

  if (formatType === 'T20_WC_2026' && teamIds.length === 20) {
    const { pointsTable, fixtures } = buildT20WcFourGroupSetup(teamIds);
    const tournament: ExtendedTournament = {
      id,
      name,
      formatType,
      matchFormat,
      teamIds,
      fixtures,
      pointsTable,
      status: 'ACTIVE',
      createdAt: Date.now(),
      ...(normalizedSquadByTeamId
        ? { squadByTeamId: normalizedSquadByTeamId }
        : {}),
    };
    await db.tournaments.add(tournament);
    return id;
  }

  const pointsTable = teamIds.map((teamId) => makeBasePointsEntry(teamId));

  const fixtures =
    formatType === 'WTC'
      ? []
      : formatType === 'BILATERAL'
      ? buildBilateralFixtures(teamIds[0], teamIds[1], bilateralMatchCount)
      : formatType === 'BBL' && teamIds.length === 8
      ? buildBblFortyLeagueFixtures(teamIds)
      : buildRoundRobinFixtures(teamIds);

  const tournament: ExtendedTournament = {
    id,
    name,
    formatType,
    matchFormat,
    teamIds,
    fixtures,
    pointsTable,
    status: 'ACTIVE',
    createdAt: Date.now(),
    ...(normalizedSquadByTeamId
      ? { squadByTeamId: normalizedSquadByTeamId }
      : {}),
  };

  await db.tournaments.add(tournament);
  return id;
}

export async function addWtcBilateralSeries(
  tournamentId: string,
  teamAId: string,
  teamBId: string,
  numTests: number,
  seriesLabel?: string
): Promise<void> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament || tournament.formatType !== 'WTC') return;
  if (teamAId === teamBId) return;

  const teamA = await db.teams.get(teamAId);
  const teamB = await db.teams.get(teamBId);
  const label =
    seriesLabel?.trim() ||
    `${teamA?.name ?? 'Team A'} tour of ${teamB?.name ?? 'Team B'}`;

  let nextMatchNum = tournament.fixtures.length + 1;
  for (let m = 1; m <= numTests; m++) {
    const swapHome = m % 2 === 0;
    tournament.fixtures.push({
      id: `fix_wtc_${nextMatchNum}_${Date.now() + nextMatchNum}`,
      matchNumber: nextMatchNum,
      stage: 'WTC_SERIES',
      seriesLabel: label,
      teamAId: swapHome ? teamBId : teamAId,
      teamBId: swapHome ? teamAId : teamBId,
      status: 'UPCOMING',
    });
    nextMatchNum++;
  }

  await db.tournaments.put(tournament);
}

export async function linkExistingBilateralSeriesToWtc(
  wtcTournamentId: string,
  bilateralTournamentId: string
): Promise<void> {
  const wtc = (await db.tournaments.get(wtcTournamentId)) as
    | ExtendedTournament
    | undefined;
  const bil = (await db.tournaments.get(bilateralTournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!wtc || wtc.formatType !== 'WTC' || !bil) return;

  const linked = new Set(wtc.linkedSeriesIds ?? []);
  linked.add(bil.id);
  wtc.linkedSeriesIds = Array.from(linked);

  const bilMatches = await db.matches
    .where('tournamentId')
    .equals(bil.id)
    .toArray();

  for (const fix of bil.fixtures ?? []) {
    const mObj = bilMatches.find(
      (m) => m.id === fix.matchId || m.fixtureId === fix.id
    );
    const existingFix = (wtc.fixtures ?? []).find(
      (f) =>
        f.linkedSourceFixtureId === fix.id ||
        (fix.matchId && f.matchId === fix.matchId)
    );

    const isCompletedMatch =
      fix.status === 'COMPLETED' ||
      mObj?.status === 'COMPLETED' ||
      mObj?.status === 'TIED';

    const resolvedStatus: TournamentFixture['status'] = isCompletedMatch
      ? 'COMPLETED'
      : mObj?.status === 'LIVE' || fix.status === 'LIVE'
      ? 'LIVE'
      : 'UPCOMING';

    if (!existingFix) {
      wtc.fixtures.push({
        ...fix,
        id: `fix_wtc_link_${fix.id}`,
        linkedSourceFixtureId: fix.id,
        linkedSourceTournamentId: bil.id,
        matchId: fix.matchId ?? mObj?.id,
        matchNumber: wtc.fixtures.length + 1,
        stage: 'WTC_SERIES',
        seriesLabel: bil.name,
        status: resolvedStatus,
        winnerTeamId: fix.winnerTeamId ?? mObj?.winnerTeamId,
        loserTeamId: fix.loserTeamId,
        result: fix.result ?? mObj?.result,
      });

      if (isCompletedMatch && mObj) {
        await applyCompletedMatchToWtcStandings(wtc, mObj);
      }
    } else {
      const wasNotCompleted = existingFix.status !== 'COMPLETED';
      existingFix.linkedSourceFixtureId = fix.id;
      existingFix.linkedSourceTournamentId = bil.id;
      existingFix.matchId = existingFix.matchId ?? fix.matchId ?? mObj?.id;
      existingFix.status = resolvedStatus;
      existingFix.winnerTeamId =
        existingFix.winnerTeamId ?? fix.winnerTeamId ?? mObj?.winnerTeamId;
      existingFix.loserTeamId = existingFix.loserTeamId ?? fix.loserTeamId;
      existingFix.result = existingFix.result ?? fix.result ?? mObj?.result;

      if (isCompletedMatch && wasNotCompleted && mObj) {
        await applyCompletedMatchToWtcStandings(wtc, mObj);
      }
    }
  }

  const allTMatches = await db.matches
    .where('tournamentId')
    .equals(wtc.id)
    .toArray();
  const allLinkedMatches =
    linked.size > 0
      ? await db.matches
          .where('tournamentId')
          .anyOf(Array.from(linked))
          .toArray()
      : [];
  const completedPool = [...allTMatches, ...allLinkedMatches].filter(
    (m) => m.status === 'COMPLETED' || m.status === 'TIED'
  );
  const allT = await db.teams.toArray();
  const tMap = Object.fromEntries(allT.map((t) => [t.id, t]));
  wtc.pointsTable = sortWtcPointsTableWithContext(
    wtc.pointsTable,
    tMap,
    completedPool,
    wtc.fixtures ?? []
  );

  await db.tournaments.put(wtc);
}

export async function scheduleWtcFinal(tournamentId: string): Promise<void> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament || tournament.formatType !== 'WTC') return;
  if ((tournament.fixtures ?? []).some((f) => f.stage === 'FINAL')) return;
  if ((tournament.pointsTable ?? []).length < 2) return;

  const sorted = sortPointsTable(tournament.pointsTable, 'WTC');
  tournament.fixtures.push({
    id: `fix_wtc_final_${Date.now()}`,
    matchNumber: tournament.fixtures.length + 1,
    stage: 'FINAL',
    seriesLabel: 'ICC World Test Championship Final',
    teamAId: sorted[0].teamId,
    teamBId: sorted[1].teamId,
    status: 'UPCOMING',
  });

  await db.tournaments.put(tournament);
}

function isLeagueStage(stage: TournamentFixture['stage']): boolean {
  return stage === 'GROUP' || stage === 'WTC_SERIES';
}

export async function moveTournamentFixture(
  tournamentId: string,
  fixtureId: string,
  targetIndex: number
): Promise<{ ok: boolean; error?: string }> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament) return { ok: false, error: 'Tournament not found.' };

  const currentIdx = (tournament.fixtures ?? []).findIndex(
    (f) => f.id === fixtureId
  );
  if (currentIdx === -1) return { ok: false, error: 'Fixture not found.' };

  const movingFix = tournament.fixtures[currentIdx];
  if (movingFix.status !== 'UPCOMING') {
    return { ok: false, error: 'Only UPCOMING matches can be reordered.' };
  }

  const clampedTarget = Math.max(
    0,
    Math.min(tournament.fixtures.length - 1, targetIndex)
  );
  if (clampedTarget === currentIdx) return { ok: true };

  if (tournament.fixtures[clampedTarget].status !== 'UPCOMING') {
    return {
      ok: false,
      error: 'Cannot move above an already completed or live match.',
    };
  }

  const updated = [...tournament.fixtures];
  updated.splice(currentIdx, 1);
  updated.splice(clampedTarget, 0, movingFix);

  if (isLeagueStage(movingFix.stage)) {
    const prevFix = clampedTarget > 0 ? updated[clampedTarget - 1] : undefined;
    const nextFix =
      clampedTarget < updated.length - 1
        ? updated[clampedTarget + 1]
        : undefined;

    const movingTeams = [movingFix.teamAId, movingFix.teamBId];

    for (const adj of [prevFix, nextFix]) {
      if (!adj || !isLeagueStage(adj.stage)) continue;
      const conflictTeamId = movingTeams.find(
        (tid) => tid === adj.teamAId || tid === adj.teamBId
      );
      if (conflictTeamId) {
        const teamObj = await db.teams.get(conflictTeamId);
        return {
          ok: false,
          error: `Cannot schedule ${
            teamObj?.name ?? conflictTeamId
          } in consecutive league matches (Match #${
            clampedTarget + 1
          } would touch Match #${
            adj === prevFix ? clampedTarget : clampedTarget + 2
          }).`,
        };
      }
    }
  }

  tournament.fixtures = updated.map((f, idx) => ({
    ...f,
    matchNumber: idx + 1,
  }));

  await db.tournaments.put(tournament);
  return { ok: true };
}

export interface ImportedFixtureParseResult {
  pairs: [string, string][];
  consecutiveWarnings: string[];
  error?: string;
}

export function parseRealLifeFixturesInput(
  rawInput: string,
  tournamentTeams: Team[]
): ImportedFixtureParseResult {
  const byToken = new Map<string, Team>();
  for (const t of tournamentTeams) {
    byToken.set(t.shortName.trim().toLowerCase(), t);
    byToken.set(t.name.trim().toLowerCase(), t);
    byToken.set(t.id.trim().toLowerCase(), t);
  }

  const rawLines: [string, string][] = [];
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      pairs: [],
      consecutiveWarnings: [],
      error: 'Please enter at least one fixture.',
    };
  }

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        return {
          pairs: [],
          consecutiveWarnings: [],
          error: 'JSON must be an array of [TeamA, TeamB] pairs.',
        };
      }
      for (const item of parsed) {
        if (Array.isArray(item) && item.length >= 2) {
          rawLines.push([String(item[0]), String(item[1])]);
        } else if (
          item &&
          typeof item === 'object' &&
          'teamA' in item &&
          'teamB' in item
        ) {
          const obj = item as { teamA: unknown; teamB: unknown };
          rawLines.push([String(obj.teamA), String(obj.teamB)]);
        } else {
          return {
            pairs: [],
            consecutiveWarnings: [],
            error: `Invalid JSON entry: ${JSON.stringify(item)}`,
          };
        }
      }
    } catch {
      return {
        pairs: [],
        consecutiveWarnings: [],
        error: 'Invalid JSON syntax.',
      };
    }
  } else {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      const cleaned = line.replace(/^(match\s*\d+\s*[:.-]|\d+[.)])\s*/i, '');
      const parts = cleaned.split(/\s+(?:vs\.?|v)\s+/i);
      if (parts.length !== 2) {
        return {
          pairs: [],
          consecutiveWarnings: [],
          error: `Could not parse line "${line}". Expected format: "IND vs PAK".`,
        };
      }
      rawLines.push([parts[0].trim(), parts[1].trim()]);
    }
  }

  const resolvedPairs: [string, string][] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const [rawA, rawB] = rawLines[i];
    const teamA = byToken.get(rawA.toLowerCase());
    const teamB = byToken.get(rawB.toLowerCase());

    if (!teamA) {
      return {
        pairs: [],
        consecutiveWarnings: [],
        error: `Match #${i + 1}: "${rawA}" is not in this tournament.`,
      };
    }
    if (!teamB) {
      return {
        pairs: [],
        consecutiveWarnings: [],
        error: `Match #${i + 1}: "${rawB}" is not in this tournament.`,
      };
    }
    if (teamA.id === teamB.id) {
      return {
        pairs: [],
        consecutiveWarnings: [],
        error: `Match #${i + 1}: A team cannot play itself (${teamA.name}).`,
      };
    }
    resolvedPairs.push([teamA.id, teamB.id]);
  }

  const consecutiveWarnings: string[] = [];
  for (let i = 1; i < resolvedPairs.length; i++) {
    const prev = resolvedPairs[i - 1];
    const curr = resolvedPairs[i];
    const overlap = curr.find((id) => prev.includes(id));
    if (overlap) {
      const tObj = tournamentTeams.find((t) => t.id === overlap);
      consecutiveWarnings.push(
        `${tObj?.name ?? overlap} plays consecutive matches (#${i} and #${i + 1})`
      );
    }
  }

  return { pairs: resolvedPairs, consecutiveWarnings };
}

export async function importRealLifeFixtures(
  tournamentId: string,
  pairs: [string, string][]
): Promise<void> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament || pairs.length === 0) return;

  const groupLookup = new Map<string, string>();
  for (const entry of tournament.pointsTable ?? []) {
    if (entry.group) groupLookup.set(entry.teamId, entry.group);
  }

  const completedOrLive = (tournament.fixtures ?? []).filter(
    (f) => f.status !== 'UPCOMING'
  );
  let nextNum = completedOrLive.length + 1;

  const newFixtures: ExtendedFixture[] = pairs.map(([tA, tB]) => {
    const groupA = groupLookup.get(tA);
    const groupB = groupLookup.get(tB);
    const sharedGroup = groupA && groupA === groupB ? groupA : undefined;

    const fix: ExtendedFixture = {
      id: `fix_imp_${nextNum}_${Date.now() + nextNum}`,
      matchNumber: nextNum,
      stage: tournament.formatType === 'WTC' ? 'WTC_SERIES' : 'GROUP',
      ...(sharedGroup ? { group: sharedGroup } : {}),
      teamAId: tA,
      teamBId: tB,
      status: 'UPCOMING',
    };
    nextNum++;
    return fix;
  });

  tournament.fixtures = [...completedOrLive, ...newFixtures].map((f, idx) => ({
    ...f,
    matchNumber: idx + 1,
  }));

  await db.tournaments.put(tournament);
}

function getEffectiveNrrOvers(
  wickets: number,
  oversCompleted: number,
  ballsInCurrentOver: number,
  allottedOvers: number
): number {
  if (wickets >= 10) return allottedOvers;
  return oversCompleted + ballsInCurrentOver / 6;
}

function sortWtcPointsTableWithContext(
  table: ExtendedPointsEntry[],
  teamsMap: Record<string, Team>,
  completedTestMatches: Match[],
  allFixtures: ExtendedFixture[]
): ExtendedPointsEntry[] {
  const h2hPoints = new Map<string, number>();
  const h2hWins = new Map<string, number>();
  const runsScoredTotal = new Map<string, number>();
  const wicketsLostTotal = new Map<string, number>();
  const runsConcededTotal = new Map<string, number>();
  const wicketsTakenTotal = new Map<string, number>();
  const seriesWinsByTeam = new Map<string, number>();

  for (const m of completedTestMatches) {
    const tA = teamsMap[m.teamAId];
    const tB = teamsMap[m.teamBId];
    const isDraw = m.result === 'Test Match Drawn';
    let winId: string | undefined;
    if (m.status === 'COMPLETED' && !isDraw && m.result) {
      if (tA && m.result.startsWith(tA.name)) winId = m.teamAId;
      else if (tB && m.result.startsWith(tB.name)) winId = m.teamBId;
    }

    const pA = isDraw ? 4 : !winId ? 6 : winId === m.teamAId ? 12 : 0;
    const pB = isDraw ? 4 : !winId ? 6 : winId === m.teamBId ? 12 : 0;
    h2hPoints.set(
      `${m.teamAId}__${m.teamBId}`,
      (h2hPoints.get(`${m.teamAId}__${m.teamBId}`) ?? 0) + pA
    );
    h2hPoints.set(
      `${m.teamBId}__${m.teamAId}`,
      (h2hPoints.get(`${m.teamBId}__${m.teamAId}`) ?? 0) + pB
    );
    if (winId) {
      const opp = winId === m.teamAId ? m.teamBId : m.teamAId;
      h2hWins.set(`${winId}__${opp}`, (h2hWins.get(`${winId}__${opp}`) ?? 0) + 1);
    }

    for (const inn of m.inningsList ?? []) {
      runsScoredTotal.set(
        inn.battingTeamId,
        (runsScoredTotal.get(inn.battingTeamId) ?? 0) + inn.runs
      );
      wicketsLostTotal.set(
        inn.battingTeamId,
        (wicketsLostTotal.get(inn.battingTeamId) ?? 0) + inn.wickets
      );
      runsConcededTotal.set(
        inn.bowlingTeamId,
        (runsConcededTotal.get(inn.bowlingTeamId) ?? 0) + inn.runs
      );
      wicketsTakenTotal.set(
        inn.bowlingTeamId,
        (wicketsTakenTotal.get(inn.bowlingTeamId) ?? 0) + inn.wickets
      );
    }
  }

  const seriesGroups = new Map<string, ExtendedFixture[]>();
  for (const f of allFixtures) {
    if (f.stage !== 'WTC_SERIES') continue;
    const key = f.seriesLabel ?? [f.teamAId, f.teamBId].sort().join('__');
    const arr = seriesGroups.get(key) ?? [];
    arr.push(f);
    seriesGroups.set(key, arr);
  }
  for (const grp of seriesGroups.values()) {
    if (grp.length === 0 || !grp.every((x) => x.status === 'COMPLETED')) continue;
    const pairIds = Array.from(
      new Set(grp.flatMap((x) => [x.teamAId, x.teamBId]))
    );
    if (pairIds.length !== 2) continue;
    const [id1, id2] = pairIds;
    const w1 = grp.filter((x) => x.winnerTeamId === id1).length;
    const w2 = grp.filter((x) => x.winnerTeamId === id2).length;
    if (w1 > w2) seriesWinsByTeam.set(id1, (seriesWinsByTeam.get(id1) ?? 0) + 1);
    else if (w2 > w1)
      seriesWinsByTeam.set(id2, (seriesWinsByTeam.get(id2) ?? 0) + 1);
  }

  const getQuotient = (tid: string): number => {
    const scored = runsScoredTotal.get(tid) ?? 0;
    const lost = Math.max(1, wicketsLostTotal.get(tid) ?? 1);
    const conceded = runsConcededTotal.get(tid) ?? 0;
    const taken = Math.max(1, wicketsTakenTotal.get(tid) ?? 1);
    return scored / lost - conceded / taken;
  };

  return [...table].sort((a, b) => {
    const pctDiff = (b.pct ?? 0) - (a.pct ?? 0);
    if (Math.abs(pctDiff) > 0.001) return pctDiff;

    const h2hPtsA = h2hPoints.get(`${a.teamId}__${b.teamId}`) ?? 0;
    const h2hPtsB = h2hPoints.get(`${b.teamId}__${a.teamId}`) ?? 0;
    if (h2hPtsB !== h2hPtsA) return h2hPtsB - h2hPtsA;

    const h2hWA = h2hWins.get(`${a.teamId}__${b.teamId}`) ?? 0;
    const h2hWB = h2hWins.get(`${b.teamId}__${a.teamId}`) ?? 0;
    if (h2hWB !== h2hWA) return h2hWB - h2hWA;

    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (a.losses !== b.losses) return a.losses - b.losses;

    const swA = seriesWinsByTeam.get(a.teamId) ?? 0;
    const swB = seriesWinsByTeam.get(b.teamId) ?? 0;
    if (swB !== swA) return swB - swA;

    const qDiff = getQuotient(b.teamId) - getQuotient(a.teamId);
    if (Math.abs(qDiff) > 0.001) return qDiff;

    const nameA = teamsMap[a.teamId]?.name ?? a.teamId;
    const nameB = teamsMap[b.teamId]?.name ?? b.teamId;
    return nameA.localeCompare(nameB);
  });
}

function sortPointsTable(
  table: ExtendedPointsEntry[],
  formatType: Tournament['formatType']
): ExtendedPointsEntry[] {
  return [...table].sort((a, b) => {
    if (formatType === 'WTC') {
      const pctDiff = (b.pct ?? 0) - (a.pct ?? 0);
      if (Math.abs(pctDiff) > 0.001) return pctDiff;
      if (b.points !== a.points) return b.points - a.points;
      return b.wins - a.wins;
    }
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return b.netRunRate - a.netRunRate;
  });
}

async function applyCompletedMatchToWtcStandings(
  tournament: ExtendedTournament,
  match: Match
): Promise<void> {
  const entryA = (tournament.pointsTable ?? []).find(
    (e) => e.teamId === match.teamAId
  );
  const entryB = (tournament.pointsTable ?? []).find(
    (e) => e.teamId === match.teamBId
  );
  if (!entryA || !entryB) return;

  const teamA = await db.teams.get(match.teamAId);
  const teamB = await db.teams.get(match.teamBId);
  const isDraw = match.result === 'Test Match Drawn';
  let winnerTeamId: string | undefined;
  if (match.status === 'COMPLETED' && !isDraw && match.result) {
    if (teamA && match.result.startsWith(teamA.name)) winnerTeamId = teamA.id;
    else if (teamB && match.result.startsWith(teamB.name))
      winnerTeamId = teamB.id;
  }

  entryA.matchesPlayed += 1;
  entryB.matchesPlayed += 1;
  entryA.pointsContested = (entryA.pointsContested ?? 0) + 12;
  entryB.pointsContested = (entryB.pointsContested ?? 0) + 12;

  if (isDraw) {
    entryA.draws = (entryA.draws ?? 0) + 1;
    entryB.draws = (entryB.draws ?? 0) + 1;
    entryA.points += 4;
    entryB.points += 4;
  } else if (!winnerTeamId) {
    entryA.ties += 1;
    entryB.ties += 1;
    entryA.points += 6;
    entryB.points += 6;
  } else if (winnerTeamId === entryA.teamId) {
    entryA.wins += 1;
    entryA.points += 12;
    entryB.losses += 1;
  } else {
    entryB.wins += 1;
    entryB.points += 12;
    entryA.losses += 1;
  }

  for (const entry of [entryA, entryB]) {
    const contested = entry.pointsContested ?? 0;
    entry.pct =
      contested > 0
        ? Number(((entry.points / contested) * 100).toFixed(2))
        : 0;
  }
}

export async function computeManOfTheSeries(
  matches: Match[],
  winningTeamId?: string
): Promise<{ playerId?: string; summary?: string }> {
  const completed = (matches ?? []).filter(
    (m) => m.status === 'COMPLETED' || m.status === 'TIED'
  );
  if (completed.length === 0) return {};

  const totalScores = new Map<string, number>();
  const totalsSummary = new Map<
    string,
    {
      runs: number;
      balls: number;
      wkts: number;
      runsGiven: number;
      ballsBowled: number;
    }
  >();

  for (const m of completed) {
    const tA = await db.teams.get(m.teamAId);
    const tB = await db.teams.get(m.teamBId);
    const res = m.result ?? '';
    const matchWinTeamId =
      winningTeamId ??
      (tA && res.startsWith(tA.name)
        ? m.teamAId
        : tB && res.startsWith(tB.name)
        ? m.teamBId
        : undefined);

    const sideMap = new Map<string, string>();
    for (const pid of m.playingXIA ?? []) sideMap.set(pid, m.teamAId);
    for (const pid of m.playingXIB ?? []) sideMap.set(pid, m.teamBId);

    for (const pid of Array.from(sideMap.keys())) {
      const boost = matchWinTeamId && sideMap.get(pid) === matchWinTeamId ? 6 : 0;
      totalScores.set(pid, (totalScores.get(pid) ?? 0) + boost);
      if (!totalsSummary.has(pid)) {
        totalsSummary.set(pid, {
          runs: 0,
          balls: 0,
          wkts: 0,
          runsGiven: 0,
          ballsBowled: 0,
        });
      }
    }

    for (const inn of m.inningsList ?? []) {
      for (const card of Object.values(inn.battingCard ?? {})) {
        if (!sideMap.has(card.playerId)) continue;
        const agg = totalsSummary.get(card.playerId)!;
        if (card.balls > 0 || card.runs > 0) {
          agg.runs += card.runs;
          agg.balls += card.balls;
        }
        let pts = card.runs * 1.0;
        if (m.format === 'T20') {
          if (card.runs >= 30) pts += 6;
          if (card.runs >= 50) pts += 12;
          if (card.runs >= 100) pts += 25;
          if (card.runs === 0 && card.isOut) pts -= 3;
        } else {
          if (card.runs >= 50) pts += m.format === 'ODI' ? 10 : 8;
          if (card.runs >= 100) pts += m.format === 'ODI' ? 25 : 22;
          if (card.runs >= 150) pts += m.format === 'ODI' ? 40 : 38;
          if (card.runs >= 200) pts += m.format === 'ODI' ? 60 : 55;
        }
        totalScores.set(card.playerId, (totalScores.get(card.playerId) ?? 0) + pts);
      }

      for (const card of Object.values(inn.bowlingCard ?? {})) {
        if (!sideMap.has(card.playerId)) continue;
        const agg = totalsSummary.get(card.playerId)!;
        if (card.ballsBowled > 0) {
          agg.wkts += card.wickets;
          agg.runsGiven += card.runsConceded;
          agg.ballsBowled += card.ballsBowled;
        }
        const wMult = m.format === 'T20' ? 24 : m.format === 'ODI' ? 20 : 16;
        let pts = card.wickets * wMult + card.maidens * 3;
        if (card.wickets >= 5) pts += 20;
        else if (card.wickets === 3) pts += 8;
        totalScores.set(card.playerId, (totalScores.get(card.playerId) ?? 0) + pts);
      }
    }
  }

  let bestId: string | undefined;
  let bestScore = -Infinity;
  for (const [pid, sc] of totalScores.entries()) {
    if (sc > bestScore) {
      bestScore = sc;
      bestId = pid;
    }
  }
  if (!bestId) return {};

  const player = await db.players.get(bestId);
  const agg = totalsSummary.get(bestId);
  const parts: string[] = [];
  if (agg && (agg.balls > 0 || agg.runs > 0)) {
    parts.push(`${agg.runs} runs`);
  }
  if (agg && agg.ballsBowled > 0) {
    parts.push(`${agg.wkts} wkts`);
  }
  const summary =
    parts.length > 0
      ? `${player?.name ?? 'Player'} — ${parts.join(' & ')}`
      : player?.name ?? 'Player';

  return { playerId: bestId, summary };
}

export async function setManualManOfTheSeries(
  tournamentId: string,
  playerId: string,
  seriesLabel?: string
): Promise<void> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament) return;

  const matches = await db.matches
    .where('tournamentId')
    .equals(tournamentId)
    .toArray();
  const filteredMatches = seriesLabel
    ? matches.filter((m) => {
        const fix = (tournament.fixtures ?? []).find(
          (f) => f.id === m.fixtureId
        );
        return fix?.seriesLabel === seriesLabel;
      })
    : matches;

  const computed = await computeManOfTheSeries(
    filteredMatches.length > 0 ? filteredMatches : matches
  );
  const player = await db.players.get(playerId);
  const summaryText = player?.name ?? computed.summary ?? 'Player';

  if (seriesLabel) {
    tournament.wtcSeriesMosOverrides = {
      ...(tournament.wtcSeriesMosOverrides ?? {}),
      [seriesLabel]: { playerId, summary: summaryText },
    };
  } else {
    tournament.manOfTheSeriesId = playerId;
    tournament.manOfTheSeriesSummary = summaryText;
  }

  await db.tournaments.put(tournament);
}

export async function getAllBilateralSeriesItems(): Promise<
  UnifiedBilateralSeriesView[]
> {
  const [rawEvents, allMatches, allTeams] = await Promise.all([
    db.tournaments.orderBy('createdAt').reverse().toArray(),
    db.matches.toArray(),
    db.teams.toArray(),
  ]);

  const events = rawEvents as ExtendedTournament[];
  const teamsMap = Object.fromEntries(allTeams.map((t) => [t.id, t]));
  const existingStandaloneIds = new Set(
    events.filter((e) => e.formatType === 'BILATERAL').map((e) => e.id)
  );
  const result: UnifiedBilateralSeriesView[] = [];

  for (const ev of events) {
    const evMatches = allMatches.filter((m) => m.tournamentId === ev.id);

    if (ev.formatType === 'BILATERAL') {
      const fixList = Array.isArray(ev.fixtures) ? ev.fixtures : [];
      const tAId = ev.teamIds?.[0] ?? fixList[0]?.teamAId ?? '';
      const tBId = ev.teamIds?.[1] ?? fixList[0]?.teamBId ?? '';
      const tA = teamsMap[tAId];
      const tB = teamsMap[tBId];

      const wA = fixList.filter((f) => f.winnerTeamId === tAId).length;
      const wB = fixList.filter((f) => f.winnerTeamId === tBId).length;
      const doneCount = fixList.filter((f) => {
        const lm =
          allMatches.find((m) => m.id === f.matchId) ??
          allMatches.find((m) => m.fixtureId === f.id);
        return (
          f.status === 'COMPLETED' ||
          lm?.status === 'COMPLETED' ||
          lm?.status === 'TIED'
        );
      }).length;

      const allDone = fixList.length > 0 && doneCount === fixList.length;

      let winnerText = `${wA}–${wB} (${doneCount}/${fixList.length} played)`;
      let winnerTeamId: string | undefined;
      if (ev.status === 'COMPLETED' || allDone) {
        if (wA > wB) {
          winnerTeamId = tAId;
          winnerText = `${tA?.name ?? 'Team A'} won the series (${wA}–${wB})`;
        } else if (wB > wA) {
          winnerTeamId = tBId;
          winnerText = `${tB?.name ?? 'Team B'} won the series (${wB}–${wA})`;
        } else {
          winnerText = `Series Drawn (${wA}–${wB})`;
        }
      } else if (doneCount > 0) {
        if (wA > wB) winnerText = `${tA?.name ?? 'Team A'} lead ${wA}–${wB}`;
        else if (wB > wA) winnerText = `${tB?.name ?? 'Team B'} lead ${wB}–${wA}`;
        else winnerText = `Series Level ${wA}–${wB}`;
      }

      const linkedWtc = events.find(
        (other) =>
          other.formatType === 'WTC' &&
          (other.linkedSeriesIds ?? []).includes(ev.id)
      );

      const mos = await computeManOfTheSeries(evMatches, winnerTeamId);

      result.push({
        id: ev.id,
        name: ev.name,
        sourceType: 'STANDALONE',
        sourceLabel: linkedWtc
          ? `Bilateral Series • Linked to ${linkedWtc.name}`
          : 'Bilateral Series',
        deletableTournamentId: ev.id,
        matchFormat: ev.matchFormat,
        teamAId: tAId,
        teamBId: tBId,
        teamAWins: wA,
        teamBWins: wB,
        seriesWinnerText: winnerText,
        status: ev.status === 'COMPLETED' || allDone ? 'COMPLETED' : 'ACTIVE',
        manOfTheSeriesId: ev.manOfTheSeriesId ?? mos.playerId,
        manOfTheSeriesSummary: ev.manOfTheSeriesSummary ?? mos.summary,
        fixtures: fixList,
        matches: evMatches,
      });
    } else if (ev.formatType === 'WTC') {
      const linkedIds = new Set(ev.linkedSeriesIds ?? []);
      const wtcSeriesFix = (ev.fixtures ?? []).filter((f) => {
        if (f.stage !== 'WTC_SERIES') return false;
        if (
          f.linkedSourceTournamentId &&
          existingStandaloneIds.has(f.linkedSourceTournamentId)
        ) {
          return false;
        }
        if (f.seriesLabel && linkedIds.size > 0) {
          const matchingStandalone = events.find(
            (other) =>
              linkedIds.has(other.id) &&
              existingStandaloneIds.has(other.id) &&
              other.name === f.seriesLabel
          );
          if (matchingStandalone) return false;
        }
        return true;
      });

      const groupsMap = new Map<string, ExtendedFixture[]>();

      for (const f of wtcSeriesFix) {
        const key = f.seriesLabel ?? `${f.teamAId}__${f.teamBId}`;
        const list = groupsMap.get(key) ?? [];
        list.push(f);
        groupsMap.set(key, list);
      }

      for (const [grpKey, grpFix] of groupsMap.entries()) {
        const sortedGrpFix = [...grpFix].sort(
          (a, b) => a.matchNumber - b.matchNumber
        );
        const tAId = sortedGrpFix[0]?.teamAId ?? '';
        const tBId =
          sortedGrpFix.find((f) => f.teamBId !== tAId)?.teamBId ??
          sortedGrpFix[0]?.teamBId ??
          '';
        const tA = teamsMap[tAId];
        const tB = teamsMap[tBId];

        const wA = sortedGrpFix.filter((f) => f.winnerTeamId === tAId).length;
        const wB = sortedGrpFix.filter((f) => f.winnerTeamId === tBId).length;
        const doneCount = sortedGrpFix.filter(
          (f) => f.status === 'COMPLETED'
        ).length;
        const allDone =
          sortedGrpFix.length > 0 &&
          sortedGrpFix.every((f) => f.status === 'COMPLETED');

        let winnerText = `${wA}–${wB} (${doneCount}/${sortedGrpFix.length} Tests played)`;
        let winnerTeamId: string | undefined;
        if (allDone) {
          if (wA > wB) {
            winnerTeamId = tAId;
            winnerText = `${tA?.name ?? 'Team A'} won the Test series (${wA}–${wB})`;
          } else if (wB > wA) {
            winnerTeamId = tBId;
            winnerText = `${tB?.name ?? 'Team B'} won the Test series (${wB}–${wA})`;
          } else {
            winnerText = `Test Series Drawn (${wA}–${wB})`;
          }
        } else if (doneCount > 0) {
          if (wA > wB) winnerText = `${tA?.name ?? 'Team A'} lead ${wA}–${wB}`;
          else if (wB > wA)
            winnerText = `${tB?.name ?? 'Team B'} lead ${wB}–${wA}`;
          else winnerText = `Series Level ${wA}–${wB}`;
        }

        const fixIdsInSeries = new Set(sortedGrpFix.map((f) => f.id));
        const seriesMatches = evMatches.filter(
          (m) => m.fixtureId && fixIdsInSeries.has(m.fixtureId)
        );
        const mos = await computeManOfTheSeries(seriesMatches, winnerTeamId);
        const override = ev.wtcSeriesMosOverrides?.[grpKey];

        result.push({
          id: `${ev.id}::${grpKey}`,
          name:
            sortedGrpFix[0]?.seriesLabel ??
            `${tA?.name ?? 'Team A'} vs ${tB?.name ?? 'Team B'} Test Series`,
          sourceType: 'WTC_SERIES',
          sourceLabel: `WTC • ${ev.name}`,
          parentTournamentId: ev.id,
          seriesLabel: sortedGrpFix[0]?.seriesLabel ?? grpKey,
          matchFormat: 'TEST',
          teamAId: tAId,
          teamBId: tBId,
          teamAWins: wA,
          teamBWins: wB,
          seriesWinnerText: winnerText,
          status: allDone ? 'COMPLETED' : 'ACTIVE',
          manOfTheSeriesId: override?.playerId ?? mos.playerId,
          manOfTheSeriesSummary: override?.summary ?? mos.summary,
          fixtures: sortedGrpFix,
          matches: seriesMatches,
        });
      }
    }
  }

  return result;
}

export async function syncMatchToTournament(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || !match.tournamentId || !match.fixtureId) return;
  if (match.status !== 'COMPLETED' && match.status !== 'TIED') return;

  await computeAndAssignPlayerOfTheMatch(match.id);

  const tournament = (await db.tournaments.get(match.tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament) return;

  const fixture = (tournament.fixtures ?? []).find(
    (f) => f.id === match.fixtureId
  );
  if (!fixture) return;

  const inn1 = match.inningsList[0];
  const inn2 = match.inningsList[1];
  const allottedOvers =
    match.format === 'T20' ? 20 : match.format === 'ODI' ? 50 : 450;

  const teamA = await db.teams.get(match.teamAId);
  const teamB = await db.teams.get(match.teamBId);
  let winnerTeamId: string | undefined;
  const isDraw = match.result === 'Test Match Drawn';

  if (match.status === 'COMPLETED' && !isDraw && match.result) {
    if (teamA && match.result.startsWith(teamA.name)) {
      winnerTeamId = teamA.id;
    } else if (teamB && match.result.startsWith(teamB.name)) {
      winnerTeamId = teamB.id;
    } else if (match.format !== 'TEST' && inn2 && inn1 && inn2.runs > inn1.runs) {
      winnerTeamId = inn2.battingTeamId;
    } else if (match.format !== 'TEST' && inn1 && inn2 && inn1.runs > inn2.runs) {
      winnerTeamId = inn1.battingTeamId;
    }
  }

  const loserTeamId =
    winnerTeamId === match.teamAId
      ? match.teamBId
      : winnerTeamId === match.teamBId
      ? match.teamAId
      : undefined;

  const firstTimeSync = fixture.status !== 'COMPLETED';
  fixture.status = 'COMPLETED';
  fixture.matchId = fixture.matchId ?? match.id;
  fixture.winnerTeamId = winnerTeamId;
  fixture.loserTeamId = loserTeamId;
  fixture.result = match.result;

  if (fixture.stage === 'BILATERAL') {
    if (firstTimeSync) {
      const entryA = (tournament.pointsTable ?? []).find(
        (e) => e.teamId === match.teamAId
      );
      const entryB = (tournament.pointsTable ?? []).find(
        (e) => e.teamId === match.teamBId
      );

      if (entryA && entryB) {
        entryA.matchesPlayed += 1;
        entryB.matchesPlayed += 1;

        if (inn1 && inn2 && match.format !== 'TEST') {
          const inn1Overs = getEffectiveNrrOvers(
            inn1.wickets,
            Math.floor(inn1.overs),
            inn1.ballsInCurrentOver,
            allottedOvers
          );
          const inn2Overs = getEffectiveNrrOvers(
            inn2.wickets,
            Math.floor(inn2.overs),
            inn2.ballsInCurrentOver,
            allottedOvers
          );

          const batFirstEntry =
            inn1.battingTeamId === entryA.teamId ? entryA : entryB;
          const batSecondEntry =
            inn2.battingTeamId === entryA.teamId ? entryA : entryB;

          batFirstEntry.runsScored += inn1.runs;
          batFirstEntry.oversFaced += inn1Overs;
          batFirstEntry.runsConceded += inn2.runs;
          batFirstEntry.oversBowled += inn2Overs;

          batSecondEntry.runsScored += inn2.runs;
          batSecondEntry.oversFaced += inn2Overs;
          batSecondEntry.runsConceded += inn1.runs;
          batSecondEntry.oversBowled += inn1Overs;
        }

        if (isDraw) {
          entryA.draws = (entryA.draws ?? 0) + 1;
          entryB.draws = (entryB.draws ?? 0) + 1;
          entryA.points += 1;
          entryB.points += 1;
        } else if (!winnerTeamId) {
          entryA.ties += 1;
          entryB.ties += 1;
          entryA.points += 1;
          entryB.points += 1;
        } else if (winnerTeamId === entryA.teamId) {
          entryA.wins += 1;
          entryA.points += 2;
          entryB.losses += 1;
        } else {
          entryB.wins += 1;
          entryB.points += 2;
          entryA.losses += 1;
        }

        for (const entry of [entryA, entryB]) {
          const forRate =
            entry.oversFaced > 0 ? entry.runsScored / entry.oversFaced : 0;
          const againstRate =
            entry.oversBowled > 0 ? entry.runsConceded / entry.oversBowled : 0;
          entry.netRunRate = Number((forRate - againstRate).toFixed(3));
        }
      }
    }

    tournament.pointsTable = sortPointsTable(
      tournament.pointsTable,
      tournament.formatType
    );

    const allSeriesDone = (tournament.fixtures ?? []).every(
      (f) => f.status === 'COMPLETED'
    );

    const allSeriesMatches = await db.matches
      .where('tournamentId')
      .equals(tournament.id)
      .toArray();
    const mos = await computeManOfTheSeries(allSeriesMatches, winnerTeamId);
    if (mos.playerId) {
      tournament.autoManOfTheSeriesId = mos.playerId;
      tournament.manOfTheSeriesId = tournament.manOfTheSeriesId ?? mos.playerId;
      tournament.manOfTheSeriesSummary =
        tournament.manOfTheSeriesSummary ?? mos.summary;
    }

    if (allSeriesDone) {
      tournament.status = 'COMPLETED';
      const row1 = tournament.pointsTable[0];
      const row2 = tournament.pointsTable[1];
      const t1 = row1 ? await db.teams.get(row1.teamId) : undefined;
      const t2 = row2 ? await db.teams.get(row2.teamId) : undefined;

      if (row1 && row2 && row1.wins > row2.wins) {
        tournament.championTeamId = row1.teamId;
        tournament.seriesResultText = `${t1?.name ?? 'Team 1'} won the ${
          tournament.fixtures.length
        }-match ${tournament.matchFormat} series ${row1.wins}–${row2.wins}`;
      } else if (row1 && row2 && row2.wins > row1.wins) {
        tournament.championTeamId = row2.teamId;
        tournament.seriesResultText = `${t2?.name ?? 'Team 2'} won the ${
          tournament.fixtures.length
        }-match ${tournament.matchFormat} series ${row2.wins}–${row1.wins}`;
      } else if (row1 && row2) {
        tournament.seriesResultText = `${tournament.fixtures.length}-match ${tournament.matchFormat} series drawn ${row1.wins}–${row2.wins}`;
      }
    }

    await db.tournaments.put(tournament);

    const allTournaments = (await db.tournaments.toArray()) as ExtendedTournament[];
    for (const wtc of allTournaments) {
      if (
        wtc.formatType === 'WTC' &&
        (wtc.linkedSeriesIds ?? []).includes(tournament.id)
      ) {
        const linkedFix = (wtc.fixtures ?? []).find(
          (f) =>
            f.linkedSourceFixtureId === fixture.id || f.matchId === match.id
        );
        if (linkedFix) {
          const wtcFirstSync = linkedFix.status !== 'COMPLETED';
          linkedFix.status = 'COMPLETED';
          linkedFix.matchId = linkedFix.matchId ?? match.id;
          linkedFix.winnerTeamId = winnerTeamId;
          linkedFix.loserTeamId = loserTeamId;
          linkedFix.result = match.result;

          if (wtcFirstSync) {
            await applyCompletedMatchToWtcStandings(wtc, match);
          }

          const wtcMatches = await db.matches
            .where('tournamentId')
            .equals(wtc.id)
            .toArray();
          const linkedBilMatches =
            (wtc.linkedSeriesIds ?? []).length > 0
              ? await db.matches
                  .where('tournamentId')
                  .anyOf(wtc.linkedSeriesIds ?? [])
                  .toArray()
              : [];
          const completedWtc = [...wtcMatches, ...linkedBilMatches].filter(
            (m) => m.status === 'COMPLETED' || m.status === 'TIED'
          );
          const allT = await db.teams.toArray();
          const tMap = Object.fromEntries(allT.map((t) => [t.id, t]));
          wtc.pointsTable = sortWtcPointsTableWithContext(
            wtc.pointsTable,
            tMap,
            completedWtc,
            wtc.fixtures ?? []
          );
          await db.tournaments.put(wtc);
        }
      }
    }
    return;
  }

  if (
    tournament.formatType === 'WTC' &&
    fixture.linkedSourceTournamentId &&
    fixture.linkedSourceFixtureId
  ) {
    const sourceBil = (await db.tournaments.get(
      fixture.linkedSourceTournamentId
    )) as ExtendedTournament | undefined;
    if (sourceBil) {
      const sourceFix = (sourceBil.fixtures ?? []).find(
        (f) => f.id === fixture.linkedSourceFixtureId
      );
      if (sourceFix && sourceFix.status !== 'COMPLETED') {
        sourceFix.status = 'COMPLETED';
        sourceFix.matchId = sourceFix.matchId ?? match.id;
        sourceFix.winnerTeamId = winnerTeamId;
        sourceFix.loserTeamId = loserTeamId;
        sourceFix.result = match.result;

        const entryA = (sourceBil.pointsTable ?? []).find(
          (e) => e.teamId === match.teamAId
        );
        const entryB = (sourceBil.pointsTable ?? []).find(
          (e) => e.teamId === match.teamBId
        );
        if (entryA && entryB) {
          entryA.matchesPlayed += 1;
          entryB.matchesPlayed += 1;
          if (isDraw) {
            entryA.draws = (entryA.draws ?? 0) + 1;
            entryB.draws = (entryB.draws ?? 0) + 1;
            entryA.points += 1;
            entryB.points += 1;
          } else if (!winnerTeamId) {
            entryA.ties += 1;
            entryB.ties += 1;
            entryA.points += 1;
            entryB.points += 1;
          } else if (winnerTeamId === entryA.teamId) {
            entryA.wins += 1;
            entryA.points += 2;
            entryB.losses += 1;
          } else {
            entryB.wins += 1;
            entryB.points += 2;
            entryA.losses += 1;
          }
        }

        sourceBil.pointsTable = sortPointsTable(
          sourceBil.pointsTable,
          sourceBil.formatType
        );

        const allBilDone = (sourceBil.fixtures ?? []).every(
          (f) => f.status === 'COMPLETED'
        );
        if (allBilDone) {
          sourceBil.status = 'COMPLETED';
          const row1 = sourceBil.pointsTable[0];
          const row2 = sourceBil.pointsTable[1];
          const t1 = row1 ? await db.teams.get(row1.teamId) : undefined;
          const t2 = row2 ? await db.teams.get(row2.teamId) : undefined;
          if (row1 && row2 && row1.wins > row2.wins) {
            sourceBil.championTeamId = row1.teamId;
            sourceBil.seriesResultText = `${t1?.name ?? 'Team 1'} won the ${
              sourceBil.fixtures.length
            }-match ${sourceBil.matchFormat} series ${row1.wins}–${row2.wins}`;
          } else if (row1 && row2 && row2.wins > row1.wins) {
            sourceBil.championTeamId = row2.teamId;
            sourceBil.seriesResultText = `${t2?.name ?? 'Team 2'} won the ${
              sourceBil.fixtures.length
            }-match ${sourceBil.matchFormat} series ${row2.wins}–${row1.wins}`;
          } else if (row1 && row2) {
            sourceBil.seriesResultText = `${sourceBil.fixtures.length}-match ${sourceBil.matchFormat} series drawn ${row1.wins}–${row2.wins}`;
          }
        }

        await db.tournaments.put(sourceBil);
      }
    }
  }

  if (!firstTimeSync) {
    await db.tournaments.put(tournament);
    return;
  }

  if (fixture.stage === 'GROUP' || fixture.stage === 'WTC_SERIES') {
    const isSuper8Match = fixture.group?.startsWith('Super 8') ?? false;

    const findEntry = (teamId: string) => {
      if (isSuper8Match) {
        return (tournament.pointsTable ?? []).find(
          (e) => e.teamId === teamId && e.group?.startsWith('Super 8')
        );
      }
      return (tournament.pointsTable ?? []).find(
        (e) => e.teamId === teamId && !e.group?.startsWith('Super 8')
      );
    };

    const entryA = findEntry(match.teamAId);
    const entryB = findEntry(match.teamBId);

    if (entryA && entryB) {
      entryA.matchesPlayed += 1;
      entryB.matchesPlayed += 1;

      if (tournament.formatType === 'WTC') {
        entryA.pointsContested = (entryA.pointsContested ?? 0) + 12;
        entryB.pointsContested = (entryB.pointsContested ?? 0) + 12;

        if (isDraw) {
          entryA.draws = (entryA.draws ?? 0) + 1;
          entryB.draws = (entryB.draws ?? 0) + 1;
          entryA.points += 4;
          entryB.points += 4;
        } else if (!winnerTeamId) {
          entryA.ties += 1;
          entryB.ties += 1;
          entryA.points += 6;
          entryB.points += 6;
        } else if (winnerTeamId === entryA.teamId) {
          entryA.wins += 1;
          entryA.points += 12;
          entryB.losses += 1;
        } else {
          entryB.wins += 1;
          entryB.points += 12;
          entryA.losses += 1;
        }

        for (const entry of [entryA, entryB]) {
          const contested = entry.pointsContested ?? 0;
          entry.pct =
            contested > 0
              ? Number(((entry.points / contested) * 100).toFixed(2))
              : 0;
        }
      } else if (inn1 && inn2) {
        const inn1Overs = getEffectiveNrrOvers(
          inn1.wickets,
          Math.floor(inn1.overs),
          inn1.ballsInCurrentOver,
          allottedOvers
        );
        const inn2Overs = getEffectiveNrrOvers(
          inn2.wickets,
          Math.floor(inn2.overs),
          inn2.ballsInCurrentOver,
          allottedOvers
        );

        const batFirstEntry =
          inn1.battingTeamId === entryA.teamId ? entryA : entryB;
        const batSecondEntry =
          inn2.battingTeamId === entryA.teamId ? entryA : entryB;

        batFirstEntry.runsScored += inn1.runs;
        batFirstEntry.oversFaced += inn1Overs;
        batFirstEntry.runsConceded += inn2.runs;
        batFirstEntry.oversBowled += inn2Overs;

        batSecondEntry.runsScored += inn2.runs;
        batSecondEntry.oversFaced += inn2Overs;
        batSecondEntry.runsConceded += inn1.runs;
        batSecondEntry.oversBowled += inn1Overs;

        if (!winnerTeamId) {
          entryA.ties += 1;
          entryB.ties += 1;
          entryA.points += 1;
          entryB.points += 1;
        } else if (winnerTeamId === entryA.teamId) {
          entryA.wins += 1;
          entryA.points += 2;
          entryB.losses += 1;
        } else {
          entryB.wins += 1;
          entryB.points += 2;
          entryA.losses += 1;
        }

        for (const entry of [entryA, entryB]) {
          const forRate =
            entry.oversFaced > 0 ? entry.runsScored / entry.oversFaced : 0;
          const againstRate =
            entry.oversBowled > 0 ? entry.runsConceded / entry.oversBowled : 0;
          entry.netRunRate = Number((forRate - againstRate).toFixed(3));
        }
      }
    }

    if (tournament.formatType === 'WTC') {
      const allTMatches = await db.matches
        .where('tournamentId')
        .equals(tournament.id)
        .toArray();
      const linkedIds = tournament.linkedSeriesIds ?? [];
      const linkedMatches =
        linkedIds.length > 0
          ? await db.matches.where('tournamentId').anyOf(linkedIds).toArray()
          : [];
      const completedT = [...allTMatches, ...linkedMatches].filter(
        (m) => m.status === 'COMPLETED' || m.status === 'TIED'
      );
      const allT = await db.teams.toArray();
      const tMap = Object.fromEntries(allT.map((t) => [t.id, t]));
      tournament.pointsTable = sortWtcPointsTableWithContext(
        tournament.pointsTable,
        tMap,
        completedT,
        tournament.fixtures ?? []
      );
      const mos = await computeManOfTheSeries(completedT);
      if (mos.playerId) {
        tournament.autoManOfTheSeriesId = mos.playerId;
        tournament.manOfTheSeriesId =
          tournament.manOfTheSeriesId ?? mos.playerId;
        tournament.manOfTheSeriesSummary =
          tournament.manOfTheSeriesSummary ?? mos.summary;
      }
      await db.tournaments.put(tournament);
      return;
    }

    tournament.pointsTable = sortPointsTable(
      tournament.pointsTable,
      tournament.formatType
    );

    if (
      tournament.formatType === 'T20_WC_2026' &&
      tournament.teamIds.length === 20
    ) {
      const stage1Fixtures = (tournament.fixtures ?? []).filter(
        (f) => f.stage === 'GROUP' && !f.group?.startsWith('Super 8')
      );
      const super8Fixtures = (tournament.fixtures ?? []).filter(
        (f) => f.stage === 'GROUP' && f.group?.startsWith('Super 8')
      );
      const hasKnockouts = (tournament.fixtures ?? []).some(
        (f) => f.stage === 'SEMI_FINAL' || f.stage === 'FINAL'
      );

      if (
        stage1Fixtures.every((f) => f.status === 'COMPLETED') &&
        super8Fixtures.length === 0
      ) {
        const getTop2 = (gName: string) =>
          sortPointsTable(
            tournament.pointsTable.filter((e) => e.group === gName),
            'T20_WC_2026'
          ).slice(0, 2);

        const [a1, a2] = getTop2('Group A');
        const [b1, b2] = getTop2('Group B');
        const [c1, c2] = getTop2('Group C');
        const [d1, d2] = getTop2('Group D');

        if (a1 && a2 && b1 && b2 && c1 && c2 && d1 && d2) {
          const s8Group1Ids = [a1.teamId, b2.teamId, c1.teamId, d2.teamId];
          const s8Group2Ids = [b1.teamId, a2.teamId, d1.teamId, c2.teamId];

          for (const tid of s8Group1Ids) {
            tournament.pointsTable.push(
              makeBasePointsEntry(tid, 'Super 8 Group 1')
            );
          }
          for (const tid of s8Group2Ids) {
            tournament.pointsTable.push(
              makeBasePointsEntry(tid, 'Super 8 Group 2')
            );
          }

          const g1Fix = buildRoundRobinFixtures(
            s8Group1Ids,
            'GROUP',
            'Super 8 Group 1',
            1
          );
          const g2Fix = buildRoundRobinFixtures(
            s8Group2Ids,
            'GROUP',
            'Super 8 Group 2',
            1
          );

          let nextNum = tournament.fixtures.length + 1;
          for (let i = 0; i < Math.max(g1Fix.length, g2Fix.length); i++) {
            if (g1Fix[i]) {
              tournament.fixtures.push({
                ...g1Fix[i],
                id: `fix_s8_${nextNum}_${Date.now() + nextNum}`,
                matchNumber: nextNum++,
              });
            }
            if (g2Fix[i]) {
              tournament.fixtures.push({
                ...g2Fix[i],
                id: `fix_s8_${nextNum}_${Date.now() + nextNum}`,
                matchNumber: nextNum++,
              });
            }
          }
        }
      } else if (
        super8Fixtures.length > 0 &&
        super8Fixtures.every((f) => f.status === 'COMPLETED') &&
        !hasKnockouts
      ) {
        const s8G1 = sortPointsTable(
          tournament.pointsTable.filter((e) => e.group === 'Super 8 Group 1'),
          'T20_WC_2026'
        );
        const s8G2 = sortPointsTable(
          tournament.pointsTable.filter((e) => e.group === 'Super 8 Group 2'),
          'T20_WC_2026'
        );

        if (s8G1.length >= 2 && s8G2.length >= 2) {
          const nextNum = tournament.fixtures.length + 1;
          tournament.fixtures.push(
            {
              id: `fix_sf1_${Date.now()}`,
              matchNumber: nextNum,
              stage: 'SEMI_FINAL',
              teamAId: s8G1[0].teamId,
              teamBId: s8G2[1].teamId,
              status: 'UPCOMING',
            },
            {
              id: `fix_sf2_${Date.now() + 1}`,
              matchNumber: nextNum + 1,
              stage: 'SEMI_FINAL',
              teamAId: s8G2[0].teamId,
              teamBId: s8G1[1].teamId,
              status: 'UPCOMING',
            }
          );
        }
      }

      await db.tournaments.put(tournament);
      return;
    }

    const allGroupDone = (tournament.fixtures ?? [])
      .filter((f) => f.stage === 'GROUP')
      .every((f) => f.status === 'COMPLETED');
    const hasKnockouts = (tournament.fixtures ?? []).some(
      (f) => f.stage !== 'GROUP'
    );

    if (allGroupDone && !hasKnockouts) {
      const nextNum = tournament.fixtures.length + 1;

      if (tournament.pointsTable.length >= 4) {
        if (tournament.formatType === 'IPL') {
          tournament.fixtures.push(
            {
              id: `fix_q1_${Date.now()}`,
              matchNumber: nextNum,
              stage: 'QUALIFIER_1',
              teamAId: tournament.pointsTable[0].teamId,
              teamBId: tournament.pointsTable[1].teamId,
              status: 'UPCOMING',
            },
            {
              id: `fix_elim_${Date.now() + 1}`,
              matchNumber: nextNum + 1,
              stage: 'ELIMINATOR',
              teamAId: tournament.pointsTable[2].teamId,
              teamBId: tournament.pointsTable[3].teamId,
              status: 'UPCOMING',
            }
          );
        } else if (tournament.formatType === 'BBL') {
          tournament.fixtures.push(
            {
              id: `fix_bbl_qual_${Date.now()}`,
              matchNumber: nextNum,
              stage: 'QUALIFIER',
              teamAId: tournament.pointsTable[0].teamId,
              teamBId: tournament.pointsTable[1].teamId,
              status: 'UPCOMING',
            },
            {
              id: `fix_bbl_ko_${Date.now() + 1}`,
              matchNumber: nextNum + 1,
              stage: 'KNOCKOUT',
              teamAId: tournament.pointsTable[2].teamId,
              teamBId: tournament.pointsTable[3].teamId,
              status: 'UPCOMING',
            }
          );
        } else {
          tournament.fixtures.push(
            {
              id: `fix_sf1_${Date.now()}`,
              matchNumber: nextNum,
              stage: 'SEMI_FINAL',
              teamAId: tournament.pointsTable[0].teamId,
              teamBId: tournament.pointsTable[3].teamId,
              status: 'UPCOMING',
            },
            {
              id: `fix_sf2_${Date.now() + 1}`,
              matchNumber: nextNum + 1,
              stage: 'SEMI_FINAL',
              teamAId: tournament.pointsTable[1].teamId,
              teamBId: tournament.pointsTable[2].teamId,
              status: 'UPCOMING',
            }
          );
        }
      } else if (tournament.pointsTable.length >= 2) {
        tournament.fixtures.push({
          id: `fix_final_${Date.now()}`,
          matchNumber: nextNum,
          stage: 'FINAL',
          teamAId: tournament.pointsTable[0].teamId,
          teamBId: tournament.pointsTable[1].teamId,
          status: 'UPCOMING',
        });
      }
    }
  } else if (
    fixture.stage === 'QUALIFIER_1' ||
    fixture.stage === 'ELIMINATOR'
  ) {
    const q1 = (tournament.fixtures ?? []).find(
      (f) => f.stage === 'QUALIFIER_1'
    );
    const elim = (tournament.fixtures ?? []).find(
      (f) => f.stage === 'ELIMINATOR'
    );
    const hasQ2 = (tournament.fixtures ?? []).some(
      (f) => f.stage === 'QUALIFIER_2'
    );

    if (
      !hasQ2 &&
      q1?.status === 'COMPLETED' &&
      q1.loserTeamId &&
      elim?.status === 'COMPLETED' &&
      elim.winnerTeamId
    ) {
      tournament.fixtures.push({
        id: `fix_q2_${Date.now()}`,
        matchNumber: tournament.fixtures.length + 1,
        stage: 'QUALIFIER_2',
        teamAId: q1.loserTeamId,
        teamBId: elim.winnerTeamId,
        status: 'UPCOMING',
      });
    }
  } else if (fixture.stage === 'QUALIFIER_2') {
    const q1 = (tournament.fixtures ?? []).find(
      (f) => f.stage === 'QUALIFIER_1'
    );
    const hasFinal = (tournament.fixtures ?? []).some(
      (f) => f.stage === 'FINAL'
    );

    if (!hasFinal && q1?.winnerTeamId && winnerTeamId) {
      tournament.fixtures.push({
        id: `fix_final_${Date.now()}`,
        matchNumber: tournament.fixtures.length + 1,
        stage: 'FINAL',
        teamAId: q1.winnerTeamId,
        teamBId: winnerTeamId,
        status: 'UPCOMING',
      });
    }
  } else if (
    fixture.stage === 'QUALIFIER' ||
    fixture.stage === 'KNOCKOUT'
  ) {
    const qual = (tournament.fixtures ?? []).find(
      (f) => f.stage === 'QUALIFIER'
    );
    const ko = (tournament.fixtures ?? []).find((f) => f.stage === 'KNOCKOUT');
    const hasChallenger = (tournament.fixtures ?? []).some(
      (f) => f.stage === 'CHALLENGER'
    );

    if (
      !hasChallenger &&
      qual?.status === 'COMPLETED' &&
      qual.loserTeamId &&
      ko?.status === 'COMPLETED' &&
      ko.winnerTeamId
    ) {
      tournament.fixtures.push({
        id: `fix_bbl_chal_${Date.now()}`,
        matchNumber: tournament.fixtures.length + 1,
        stage: 'CHALLENGER',
        teamAId: qual.loserTeamId,
        teamBId: ko.winnerTeamId,
        status: 'UPCOMING',
      });
    }
  } else if (fixture.stage === 'CHALLENGER') {
    const qual = (tournament.fixtures ?? []).find(
      (f) => f.stage === 'QUALIFIER'
    );
    const hasFinal = (tournament.fixtures ?? []).some(
      (f) => f.stage === 'FINAL'
    );

    if (!hasFinal && qual?.winnerTeamId && winnerTeamId) {
      tournament.fixtures.push({
        id: `fix_bbl_final_${Date.now()}`,
        matchNumber: tournament.fixtures.length + 1,
        stage: 'FINAL',
        teamAId: qual.winnerTeamId,
        teamBId: winnerTeamId,
        status: 'UPCOMING',
      });
    }
  } else if (fixture.stage === 'SEMI_FINAL') {
    const semiFinals = (tournament.fixtures ?? []).filter(
      (f) => f.stage === 'SEMI_FINAL'
    );
    const hasFinal = (tournament.fixtures ?? []).some(
      (f) => f.stage === 'FINAL'
    );
    if (
      !hasFinal &&
      semiFinals.length === 2 &&
      semiFinals.every((sf) => sf.status === 'COMPLETED' && sf.winnerTeamId)
    ) {
      tournament.fixtures.push({
        id: `fix_final_${Date.now()}`,
        matchNumber: tournament.fixtures.length + 1,
        stage: 'FINAL',
        teamAId: semiFinals[0].winnerTeamId!,
        teamBId: semiFinals[1].winnerTeamId!,
        status: 'UPCOMING',
      });
    }
  } else if (fixture.stage === 'FINAL') {
    if (winnerTeamId) {
      tournament.championTeamId = winnerTeamId;
      tournament.status = 'COMPLETED';
    } else if (tournament.formatType === 'WTC' && isDraw) {
      tournament.championTeamId = fixture.teamAId;
      tournament.seriesResultText =
        'WTC Final Drawn — Trophy Shared (Top Seed Retained)';
      tournament.status = 'COMPLETED';
    }
  }

  const allDoneAfter = (tournament.fixtures ?? []).every(
    (f) => f.status === 'COMPLETED'
  );
  if (allDoneAfter && tournament.formatType !== 'WTC') {
    const allTMatches = await db.matches
      .where('tournamentId')
      .equals(tournament.id)
      .toArray();
    const mos = await computeManOfTheSeries(
      allTMatches,
      tournament.championTeamId
    );
    if (mos.playerId) {
      tournament.autoManOfTheSeriesId = mos.playerId;
      tournament.manOfTheSeriesId = tournament.manOfTheSeriesId ?? mos.playerId;
      tournament.manOfTheSeriesSummary =
        tournament.manOfTheSeriesSummary ?? mos.summary;
    }
  }

  await db.tournaments.put(tournament);
}

export async function launchTournamentFixture(
  tournamentId: string,
  fixtureId: string,
  overrides?: FixtureLineupOverrides
): Promise<string> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament) throw new Error('Tournament not found');
  const fixture = (tournament.fixtures ?? []).find((f) => f.id === fixtureId);
  if (!fixture) throw new Error('Fixture not found');

  if (fixture.linkedSourceTournamentId && fixture.linkedSourceFixtureId) {
    const canonicalMatchId = await launchTournamentFixture(
      fixture.linkedSourceTournamentId,
      fixture.linkedSourceFixtureId,
      overrides
    );
    fixture.matchId = canonicalMatchId;
    fixture.status = 'LIVE';
    await db.tournaments.put(tournament);
    return canonicalMatchId;
  }

  if (fixture.matchId) return fixture.matchId;

  const isKnockout =
    fixture.stage !== 'GROUP' &&
    fixture.stage !== 'WTC_SERIES' &&
    fixture.stage !== 'BILATERAL';
  const allowSuperOver =
    tournament.matchFormat !== 'TEST' &&
    (isKnockout ||
      (tournament.formatType !== 'IPL' && tournament.formatType !== 'BBL'));

  const batFirstId = overrides?.batFirstTeamId ?? fixture.teamAId;
  const bowlFirstId = overrides?.bowlFirstTeamId ?? fixture.teamBId;

  const matchId = await startQuickMatch(
    batFirstId,
    bowlFirstId,
    tournament.matchFormat,
    {
      playingXIA: overrides?.playingXIA,
      playingXIB: overrides?.playingXIB,
      captainAId: overrides?.captainAId,
      captainBId: overrides?.captainBId,
      openingBowlersA: overrides?.openingBowlersA,
      openingBowlersB: overrides?.openingBowlersB,
      wicketkeeperAId: overrides?.wicketkeeperAId,
      wicketkeeperBId: overrides?.wicketkeeperBId,
      allowSuperOver,
      infiniteSuperOvers: isKnockout && tournament.matchFormat !== 'TEST',
    }
  );

  await db.matches.update(matchId, {
    tournamentId: tournament.id,
    fixtureId: fixture.id,
    ...(overrides?.tossSummary ? { tossSummary: overrides.tossSummary } : {}),
  });

  fixture.matchId = matchId;
  fixture.status = 'LIVE';
  await db.tournaments.put(tournament);

  if (fixture.stage === 'BILATERAL') {
    const allEvents = (await db.tournaments.toArray()) as ExtendedTournament[];
    for (const wtc of allEvents) {
      if (
        wtc.formatType === 'WTC' &&
        (wtc.linkedSeriesIds ?? []).includes(tournament.id)
      ) {
        const wtcFix = (wtc.fixtures ?? []).find(
          (f) => f.linkedSourceFixtureId === fixture.id
        );
        if (wtcFix) {
          wtcFix.matchId = matchId;
          wtcFix.status = 'LIVE';
          await db.tournaments.put(wtc);
        }
      }
    }
  }

  return matchId;
}

export async function simulateTournamentFixture(
  tournamentId: string,
  fixtureId: string,
  overrides?: FixtureLineupOverrides
): Promise<void> {
  const stopKey = `fix:${fixtureId}`;
  clearSimulationStop(stopKey);

  try {
    const matchId = await launchTournamentFixture(
      tournamentId,
      fixtureId,
      overrides
    );
    clearSimulationStop(matchId);

    for (let i = 0; i < 3600; i++) {
      if (
        isSimulationStopped(stopKey) ||
        isSimulationStopped(matchId) ||
        isSimulationStopped(tournamentId)
      ) {
        break;
      }
      const current = await db.matches.get(matchId);
      if (
        !current ||
        current.status === 'COMPLETED' ||
        current.status === 'TIED'
      ) {
        break;
      }
      if (current.state.pendingTransition) {
        await confirmPendingTransition(matchId);
        continue;
      }
      await playNextBall(matchId);
      if (
        isSimulationStopped(stopKey) ||
        isSimulationStopped(matchId) ||
        isSimulationStopped(tournamentId)
      ) {
        break;
      }
    }

    const latest = await db.matches.get(matchId);
    if (latest && (latest.status === 'COMPLETED' || latest.status === 'TIED')) {
      await syncMatchToTournament(matchId);
    }
  } finally {
    clearSimulationStop(stopKey);
  }
}

export async function deleteTournament(tournamentId: string): Promise<void> {
  const linkedMatches = await db.matches
    .where('tournamentId')
    .equals(tournamentId)
    .toArray();

  for (const m of linkedMatches) {
    await deleteMatch(m.id);
  }
  await db.tournaments.delete(tournamentId);
}

export async function updateTournamentGroups(
  tournamentId: string,
  nextGroupAssignments: Record<string, string>
): Promise<{ ok: boolean; error?: string }> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament) {
    return { ok: false, error: 'Tournament not found.' };
  }

  const hasStartedGroupMatch = (tournament.fixtures ?? []).some(
    (f) => f.stage === 'GROUP' && f.status !== 'UPCOMING'
  );
  if (hasStartedGroupMatch) {
    return {
      ok: false,
      error:
        'Groups cannot be modified after group matches have started or completed.',
    };
  }

  const groupNames = Array.from(
    new Set(
      Object.values(nextGroupAssignments)
        .map((g) => g.trim())
        .filter(Boolean)
    )
  );

  if (groupNames.length < 2) {
    return {
      ok: false,
      error: 'At least two groups are required.',
    };
  }

  const teamsByGroup: Record<string, string[]> = Object.fromEntries(
    groupNames.map((g) => [g, []])
  );

  for (const tid of tournament.teamIds) {
    const assignedGroup =
      nextGroupAssignments[tid] && teamsByGroup[nextGroupAssignments[tid]]
        ? nextGroupAssignments[tid]
        : groupNames[0];
    teamsByGroup[assignedGroup].push(tid);
  }

  const nextPointsTable: ExtendedPointsEntry[] = [];
  const perGroupFixtures: ExtendedFixture[][] = [];

  for (const gName of groupNames) {
    const gTeams = teamsByGroup[gName] ?? [];
    for (const tid of gTeams) {
      nextPointsTable.push(makeBasePointsEntry(tid, gName));
    }
    perGroupFixtures.push(buildRoundRobinFixtures(gTeams, 'GROUP', gName, 1));
  }

  const nonGroupFixtures = (tournament.fixtures ?? []).filter(
    (f) => f.stage !== 'GROUP'
  );

  const regeneratedGroupFixtures: ExtendedFixture[] = [];
  const maxLen = Math.max(0, ...perGroupFixtures.map((arr) => arr.length));
  let matchNumber = 1;

  for (let i = 0; i < maxLen; i++) {
    for (let g = 0; g < groupNames.length; g++) {
      const item = perGroupFixtures[g]?.[i];
      if (item) {
        regeneratedGroupFixtures.push({
          ...item,
          id: `fix_grp_${matchNumber}_${Date.now() + matchNumber}`,
          matchNumber: matchNumber++,
        });
      }
    }
  }

  const reindexedTailFixtures = nonGroupFixtures.map((f) => ({
    ...f,
    matchNumber: matchNumber++,
  }));

  tournament.pointsTable = nextPointsTable;
  tournament.fixtures = [...regeneratedGroupFixtures, ...reindexedTailFixtures];

  await db.tournaments.put(tournament);
  return { ok: true };
}

export async function updateTournamentTeamSquad(
  tournamentId: string,
  teamId: string,
  playerIds: string[]
): Promise<{ ok: boolean; error?: string }> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament) {
    return { ok: false, error: 'Tournament not found.' };
  }

  const uniquePlayerIds = Array.from(new Set(playerIds.filter(Boolean)));
  if (uniquePlayerIds.length < 11) {
    return {
      ok: false,
      error: 'A series or tournament squad must contain at least 11 players.',
    };
  }

  tournament.squadByTeamId = {
    ...(tournament.squadByTeamId ?? {}),
    [teamId]: uniquePlayerIds,
  };

  await db.tournaments.put(tournament);
  return { ok: true };
}

export async function rollbackAndRecalculateTournamentAfterReplay(
  tournamentId: string,
  fixtureId?: string
): Promise<void> {
  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament) return;

  const allMatches = await db.matches
    .where('tournamentId')
    .equals(tournamentId)
    .toArray();

  for (const fix of tournament.fixtures ?? []) {
    if (fixtureId && fix.id === fixtureId) {
      fix.status = 'LIVE';
      fix.winnerTeamId = undefined;
      fix.loserTeamId = undefined;
      fix.result = undefined;
    } else if (!fix.matchId) {
      fix.status = 'UPCOMING';
      fix.winnerTeamId = undefined;
      fix.loserTeamId = undefined;
      fix.result = undefined;
    } else {
      const mObj = allMatches.find((m) => m.id === fix.matchId);
      if (mObj && (mObj.status === 'COMPLETED' || mObj.status === 'TIED')) {
        fix.status = 'COMPLETED';
        fix.result = mObj.result;
      } else {
        fix.status = 'LIVE';
        fix.winnerTeamId = undefined;
        fix.loserTeamId = undefined;
        fix.result = undefined;
      }
    }
  }

  for (const entry of tournament.pointsTable ?? []) {
    entry.matchesPlayed = 0;
    entry.wins = 0;
    entry.losses = 0;
    entry.ties = 0;
    entry.draws = 0;
    entry.points = 0;
    entry.pointsContested = 0;
    entry.pct = 0;
    entry.runsScored = 0;
    entry.oversFaced = 0;
    entry.runsConceded = 0;
    entry.oversBowled = 0;
    entry.netRunRate = 0;
  }

  tournament.status = 'ACTIVE';
  tournament.championTeamId = undefined;
  tournament.seriesResultText = undefined;
  tournament.autoManOfTheSeriesId = undefined;
  tournament.manOfTheSeriesId = undefined;
  tournament.manOfTheSeriesSummary = undefined;

  await db.tournaments.put(tournament);

  const stillCompleted = allMatches
    .filter((m) => m.status === 'COMPLETED' || m.status === 'TIED')
    .sort((a, b) => a.createdAt - b.createdAt);

  for (const m of stillCompleted) {
    const refreshedT = await db.tournaments.get(tournamentId);
    const fix = refreshedT?.fixtures.find((f) => f.id === m.fixtureId);
    if (fix) {
      fix.status = 'UPCOMING';
      fix.winnerTeamId = undefined;
      fix.loserTeamId = undefined;
      fix.result = undefined;
      await db.tournaments.put(refreshedT!);
    }
    await syncMatchToTournament(m.id);
  }
}

export async function removeWtcBilateralSeries(
  tournamentId: string,
  seriesKey: string
): Promise<{ ok: boolean; error?: string }> {
  const tournament = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (!tournament || tournament.formatType !== 'WTC') {
    return { ok: false, error: 'WTC tournament not found.' };
  }

  const allFixtures = tournament.fixtures ?? [];
  const matchingFixtures = allFixtures.filter(
    (f) =>
      f.stage === 'WTC_SERIES' &&
      (f.seriesLabel === seriesKey ||
        [f.teamAId, f.teamBId].sort().join('__') === seriesKey)
  );

  if (matchingFixtures.length === 0) {
    return { ok: false, error: 'Series not found in WTC schedule.' };
  }

  const removedFixtureIds = new Set(matchingFixtures.map((f) => f.id));
  const linkedSourceFixtureIds = new Set(
    matchingFixtures
      .map((f) => f.linkedSourceFixtureId)
      .filter((id): id is string => Boolean(id))
  );

  const allEvents = (await db.tournaments.toArray()) as ExtendedTournament[];
  const matchedLabels = new Set(
    matchingFixtures.map((f) => f.seriesLabel).filter(Boolean)
  );
  const linkedSourceTournamentIds = new Set(
    matchingFixtures
      .map((f) => f.linkedSourceTournamentId)
      .filter((id): id is string => Boolean(id))
  );

  const candidateLinkedIds = new Set<string>([
    ...(tournament.linkedSeriesIds ?? []).filter((id) =>
      linkedSourceTournamentIds.size > 0
        ? linkedSourceTournamentIds.has(id)
        : true
    ),
    ...allEvents
      .filter(
        (ev) =>
          ev.formatType === 'BILATERAL' &&
          (linkedSourceTournamentIds.has(ev.id) || matchedLabels.has(ev.name))
      )
      .map((ev) => ev.id),
  ]);

  const otherWtcEvents = allEvents.filter(
    (ev) => ev.formatType === 'WTC' && ev.id !== tournamentId
  );
  const safeLinkedIdsToDelete = new Set<string>();
  for (const linkedId of candidateLinkedIds) {
    const stillReferenced = otherWtcEvents.some((other) => {
      const refsLinked = (other.linkedSeriesIds ?? []).includes(linkedId);
      const refsFixture = (other.fixtures ?? []).some(
        (f) => f.linkedSourceTournamentId === linkedId
      );
      return refsLinked || refsFixture;
    });
    if (!stillReferenced) {
      safeLinkedIdsToDelete.add(linkedId);
    }
  }

  const allDbMatches = await db.matches.toArray();
  const removedMatchIdSet = new Set<string>(
    matchingFixtures
      .map((f) => f.matchId)
      .filter((id): id is string => Boolean(id))
  );

  for (const m of allDbMatches) {
    if (
      (m.tournamentId === tournamentId &&
        (removedFixtureIds.has(m.fixtureId ?? '') ||
          linkedSourceFixtureIds.has(m.fixtureId ?? ''))) ||
      (m.tournamentId && safeLinkedIdsToDelete.has(m.tournamentId))
    ) {
      removedMatchIdSet.add(m.id);
    }
  }

  const removedMatchIds = Array.from(removedMatchIdSet);
  const hadCompletedMatches =
    matchingFixtures.some((f) => f.status === 'COMPLETED') ||
    removedMatchIds.length > 0;

  if (removedMatchIds.length > 0) {
    await db.transaction('rw', db.matches, db.ballEvents, async () => {
      for (const mId of removedMatchIds) {
        await db.ballEvents.where('matchId').equals(mId).delete();
        await db.matches.delete(mId);
      }
    });
  }

  tournament.fixtures = allFixtures
    .filter((f) => !removedFixtureIds.has(f.id))
    .map((f, idx) => ({
      ...f,
      matchNumber: idx + 1,
    }));

  if (tournament.wtcSeriesMosOverrides) {
    const nextOverrides = { ...tournament.wtcSeriesMosOverrides };
    for (const fix of matchingFixtures) {
      if (fix.seriesLabel) delete nextOverrides[fix.seriesLabel];
    }
    delete nextOverrides[seriesKey];
    tournament.wtcSeriesMosOverrides = nextOverrides;
  }

  if (tournament.linkedSeriesIds?.length && candidateLinkedIds.size > 0) {
    tournament.linkedSeriesIds = tournament.linkedSeriesIds.filter(
      (id) => !candidateLinkedIds.has(id)
    );
  }

  for (const entry of tournament.pointsTable ?? []) {
    entry.matchesPlayed = 0;
    entry.wins = 0;
    entry.losses = 0;
    entry.ties = 0;
    entry.draws = 0;
    entry.points = 0;
    entry.pointsContested = 0;
    entry.pct = 0;
    entry.runsScored = 0;
    entry.oversFaced = 0;
    entry.runsConceded = 0;
    entry.oversBowled = 0;
    entry.netRunRate = 0;
  }

  tournament.status = 'ACTIVE';
  tournament.championTeamId = undefined;
  tournament.seriesResultText = undefined;
  tournament.autoManOfTheSeriesId = undefined;
  tournament.manOfTheSeriesId = undefined;
  tournament.manOfTheSeriesSummary = undefined;

  await db.tournaments.put(tournament);

  const remainingFixtureIds = new Set(
    (tournament.fixtures ?? []).map((f) => f.id)
  );
  const remainingMatches = (await db.matches.toArray()).filter(
    (m) =>
      !removedMatchIdSet.has(m.id) &&
      (m.tournamentId === tournamentId ||
        (m.fixtureId && remainingFixtureIds.has(m.fixtureId)))
  );

  const completedRemaining = remainingMatches
    .filter((m) => m.status === 'COMPLETED' || m.status === 'TIED')
    .sort((a, b) => a.createdAt - b.createdAt);

  const refreshed = (await db.tournaments.get(tournamentId)) as
    | ExtendedTournament
    | undefined;
  if (refreshed) {
    for (const m of completedRemaining) {
      const fix = refreshed.fixtures.find(
        (f) => f.id === m.fixtureId || f.matchId === m.id
      );
      if (fix) {
        fix.status = 'UPCOMING';
        fix.winnerTeamId = undefined;
        fix.loserTeamId = undefined;
        fix.result = undefined;
      }
    }
    await db.tournaments.put(refreshed);
    for (const m of completedRemaining) {
      await syncMatchToTournament(m.id);
    }
  }

  if (hadCompletedMatches) {
    await rebuildAllPlayerStatsFromMatches();
  }

  return { ok: true };
}