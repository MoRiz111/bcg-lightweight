import { db } from '../db/database';
import type {
  MatchFormat,
  PointsTableEntry,
  Team,
  Tournament,
  TournamentFixture,
} from '../types/cricket';
import { deleteMatch, simulateFullMatch, startQuickMatch } from './matchEngine';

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
  playingXIA?: string[];
  playingXIB?: string[];
  openingBowlersA?: [string, string];
  openingBowlersB?: [string, string];
  wicketkeeperAId?: string;
  wicketkeeperBId?: string;
  tossSummary?: string;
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

function buildRoundRobinFixtures(
  teamIds: string[],
  stage: 'GROUP' = 'GROUP',
  group?: string,
  startMatchNumber = 1
): TournamentFixture[] {
  const teams = [...teamIds];
  if (teams.length % 2 === 1) {
    teams.push('BYE');
  }

  const n = teams.length;
  const totalRounds = n - 1;
  const half = n / 2;
  const fixtures: TournamentFixture[] = [];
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
    rest.unshift(rest.pop()!);
    teams.splice(0, teams.length, fixed, ...rest);
  }

  return fixtures;
}

// Stage 1 of 20-Team 2026 T20 WC: 4 balanced groups of 5 teams (Group A, B, C, D)
function buildT20WcFourGroupSetup(teamIds: string[]): {
  pointsTable: PointsTableEntry[];
  fixtures: TournamentFixture[];
} {
  const groupNames = ['Group A', 'Group B', 'Group C', 'Group D'];
  const groups: Record<string, string[]> = {
    'Group A': [],
    'Group B': [],
    'Group C': [],
    'Group D': [],
  };

  // Distribute teams via snake seeding across the 4 groups so top teams are balanced
  teamIds.forEach((tid, idx) => {
    const cycle = Math.floor(idx / 4);
    const pos = idx % 4;
    const groupIdx = cycle % 2 === 0 ? pos : 3 - pos;
    groups[groupNames[groupIdx]].push(tid);
  });

  const pointsTable: PointsTableEntry[] = [];
  const perGroupFixtures: TournamentFixture[][] = [];

  for (const gName of groupNames) {
    const gTeams = groups[gName];
    for (const tid of gTeams) {
      pointsTable.push({
        teamId: tid,
        group: gName,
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
      });
    }
    perGroupFixtures.push(buildRoundRobinFixtures(gTeams, 'GROUP', gName, 1));
  }

  // Interleave matches across Group A, B, C, D so no team plays back-to-back
  const interleaved: TournamentFixture[] = [];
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
): TournamentFixture[] {
  const fixtures: TournamentFixture[] = [];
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

export async function createTournament(
  name: string,
  formatType: Tournament['formatType'],
  matchFormat: MatchFormat,
  teamIds: string[],
  bilateralMatchCount = 3
): Promise<string> {
  const id = `tourn_${Date.now()}`;

  if (formatType === 'T20_WC_2026' && teamIds.length === 20) {
    const { pointsTable, fixtures } = buildT20WcFourGroupSetup(teamIds);
    const tournament: Tournament = {
      id,
      name,
      formatType,
      matchFormat,
      teamIds,
      fixtures,
      pointsTable,
      status: 'ACTIVE',
      createdAt: Date.now(),
    };
    await db.tournaments.add(tournament);
    return id;
  }

  const pointsTable: PointsTableEntry[] = teamIds.map((teamId) => ({
    teamId,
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
  }));

  // WTC starts with an empty schedule so the user curates bilateral Test series
  const fixtures =
    formatType === 'WTC'
      ? []
      : formatType === 'BILATERAL'
      ? buildBilateralFixtures(teamIds[0], teamIds[1], bilateralMatchCount)
      : buildRoundRobinFixtures(teamIds);

  const tournament: Tournament = {
    id,
    name,
    formatType,
    matchFormat,
    teamIds,
    fixtures,
    pointsTable,
    status: 'ACTIVE',
    createdAt: Date.now(),
  };

  await db.tournaments.add(tournament);
  return id;
}

// Add a user-curated bilateral Test series inside an active WTC cycle
export async function addWtcBilateralSeries(
  tournamentId: string,
  teamAId: string,
  teamBId: string,
  numTests: number,
  seriesLabel?: string
): Promise<void> {
  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament || tournament.formatType !== 'WTC') return;
  if (teamAId === teamBId) return;

  const teamA = await db.teams.get(teamAId);
  const teamB = await db.teams.get(teamBId);
  const label =
    seriesLabel?.trim() ||
    `${teamA?.shortName ?? 'A'} vs ${teamB?.shortName ?? 'B'} (${numTests}-Test Series)`;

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

// Schedule the WTC Final (#1 vs #2 on PCT%) on demand
export async function scheduleWtcFinal(tournamentId: string): Promise<void> {
  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament || tournament.formatType !== 'WTC') return;
  if (tournament.fixtures.some((f) => f.stage === 'FINAL')) return;
  if (tournament.pointsTable.length < 2) return;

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

// Move an UPCOMING league fixture to `targetIndex`, blocking consecutive league matches for the same team
export async function moveTournamentFixture(
  tournamentId: string,
  fixtureId: string,
  targetIndex: number
): Promise<{ ok: boolean; error?: string }> {
  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament) return { ok: false, error: 'Tournament not found.' };

  const currentIdx = tournament.fixtures.findIndex((f) => f.id === fixtureId);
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

  // Consecutive-match guardrail for league/group matches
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

  // Re-number fixtures sequentially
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

// Parses lines like "IND vs PAK" or JSON [["IND","PAK"], ...] against tournament teams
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
          item.teamA &&
          item.teamB
        ) {
          rawLines.push([String(item.teamA), String(item.teamB)]);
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
      // Strip optional leading "Match 1:" or "1."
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
  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament || pairs.length === 0) return;

  const groupLookup = new Map<string, string>();
  for (const entry of tournament.pointsTable) {
    if (entry.group) groupLookup.set(entry.teamId, entry.group);
  }

  const completedOrLive = tournament.fixtures.filter(
    (f) => f.status !== 'UPCOMING'
  );
  let nextNum = completedOrLive.length + 1;

  const newFixtures: TournamentFixture[] = pairs.map(([tA, tB]) => {
    const groupA = groupLookup.get(tA);
    const groupB = groupLookup.get(tB);
    const sharedGroup = groupA && groupA === groupB ? groupA : undefined;

    const fix: TournamentFixture = {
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

function sortPointsTable(
  table: PointsTableEntry[],
  formatType: Tournament['formatType']
): PointsTableEntry[] {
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

export async function syncMatchToTournament(matchId: string): Promise<void> {
  const match = await db.matches.get(matchId);
  if (!match || !match.tournamentId || !match.fixtureId) return;
  if (match.status !== 'COMPLETED' && match.status !== 'TIED') return;

  const tournament = await db.tournaments.get(match.tournamentId);
  if (!tournament) return;

  const fixture = tournament.fixtures.find((f) => f.id === match.fixtureId);
  if (!fixture || fixture.status === 'COMPLETED') return;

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
    } else if (match.format !== 'TEST' && inn2 && inn2.runs > inn1.runs) {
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

  fixture.status = 'COMPLETED';
  fixture.winnerTeamId = winnerTeamId;
  fixture.loserTeamId = loserTeamId;
  fixture.result = match.result;

  // 1. BILATERAL SERIES PROGRESSION
  if (fixture.stage === 'BILATERAL') {
    const entryA = tournament.pointsTable.find(
      (e) => e.teamId === match.teamAId
    );
    const entryB = tournament.pointsTable.find(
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

    tournament.pointsTable = sortPointsTable(
      tournament.pointsTable,
      tournament.formatType
    );

    const allSeriesDone = tournament.fixtures.every(
      (f) => f.status === 'COMPLETED'
    );

    if (allSeriesDone) {
      tournament.status = 'COMPLETED';
      const row1 = tournament.pointsTable[0];
      const row2 = tournament.pointsTable[1];
      const t1 = await db.teams.get(row1.teamId);
      const t2 = await db.teams.get(row2.teamId);

      if (row1.wins > row2.wins) {
        tournament.championTeamId = row1.teamId;
        tournament.seriesResultText = `${t1?.name ?? 'Team 1'} won the ${
          tournament.fixtures.length
        }-match ${tournament.matchFormat} series ${row1.wins}–${row2.wins}`;
      } else if (row2.wins > row1.wins) {
        tournament.championTeamId = row2.teamId;
        tournament.seriesResultText = `${t2?.name ?? 'Team 2'} won the ${
          tournament.fixtures.length
        }-match ${tournament.matchFormat} series ${row2.wins}–${row1.wins}`;
      } else {
        tournament.seriesResultText = `${tournament.fixtures.length}-match ${tournament.matchFormat} series drawn ${row1.wins}–${row2.wins}`;
      }
    }

    await db.tournaments.put(tournament);
    return;
  }

  // 2. LEAGUE / GROUP STAGE (WTC_SERIES, GROUP, SUPER 8)
  if (fixture.stage === 'GROUP' || fixture.stage === 'WTC_SERIES') {
    const isSuper8Match = fixture.group?.startsWith('Super 8') ?? false;

    const findEntry = (teamId: string) => {
      if (isSuper8Match) {
        return tournament.pointsTable.find(
          (e) => e.teamId === teamId && e.group?.startsWith('Super 8')
        );
      }
      return tournament.pointsTable.find(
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

    tournament.pointsTable = sortPointsTable(
      tournament.pointsTable,
      tournament.formatType
    );

    // WTC does NOT auto-generate knockouts — user schedules WTC Final via button
    if (tournament.formatType === 'WTC') {
      await db.tournaments.put(tournament);
      return;
    }

    // 20-Team T20 World Cup Multi-Stage Progression:
    // Stage 1 (Groups A, B, C, D) -> Stage 2 (Super 8 Group 1 & Group 2) -> Stage 3 (Semi-Finals & Final)
    if (tournament.formatType === 'T20_WC_2026' && tournament.teamIds.length === 20) {
      const stage1Fixtures = tournament.fixtures.filter(
        (f) => f.stage === 'GROUP' && !f.group?.startsWith('Super 8')
      );
      const super8Fixtures = tournament.fixtures.filter(
        (f) => f.stage === 'GROUP' && f.group?.startsWith('Super 8')
      );
      const hasKnockouts = tournament.fixtures.some(
        (f) => f.stage === 'SEMI_FINAL' || f.stage === 'FINAL'
      );

      // Advance Top 2 from each of Group A, B, C, D into Super 8s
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
            tournament.pointsTable.push({
              teamId: tid,
              group: 'Super 8 Group 1',
              matchesPlayed: 0,
              wins: 0,
              losses: 0,
              ties: 0,
              points: 0,
              runsScored: 0,
              oversFaced: 0,
              runsConceded: 0,
              oversBowled: 0,
              netRunRate: 0,
            });
          }
          for (const tid of s8Group2Ids) {
            tournament.pointsTable.push({
              teamId: tid,
              group: 'Super 8 Group 2',
              matchesPlayed: 0,
              wins: 0,
              losses: 0,
              ties: 0,
              points: 0,
              runsScored: 0,
              oversFaced: 0,
              runsConceded: 0,
              oversBowled: 0,
              netRunRate: 0,
            });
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
        // Super 8s complete -> Semi-Final 1 (S8-1 #1 vs S8-2 #2) & Semi-Final 2 (S8-2 #1 vs S8-1 #2)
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

    // Standard single-table Group Stage completion (IPL, BBL, ODI_WC_2023, or custom T20 WC)
    const allGroupDone = tournament.fixtures
      .filter((f) => f.stage === 'GROUP')
      .every((f) => f.status === 'COMPLETED');
    const hasKnockouts = tournament.fixtures.some((f) => f.stage !== 'GROUP');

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
          // 2023 ODI WC & standard tournaments: #1 vs #4 and #2 vs #3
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
    const q1 = tournament.fixtures.find((f) => f.stage === 'QUALIFIER_1');
    const elim = tournament.fixtures.find((f) => f.stage === 'ELIMINATOR');
    const hasQ2 = tournament.fixtures.some((f) => f.stage === 'QUALIFIER_2');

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
    const q1 = tournament.fixtures.find((f) => f.stage === 'QUALIFIER_1');
    const hasFinal = tournament.fixtures.some((f) => f.stage === 'FINAL');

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
    const qual = tournament.fixtures.find((f) => f.stage === 'QUALIFIER');
    const ko = tournament.fixtures.find((f) => f.stage === 'KNOCKOUT');
    const hasChallenger = tournament.fixtures.some(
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
    const qual = tournament.fixtures.find((f) => f.stage === 'QUALIFIER');
    const hasFinal = tournament.fixtures.some((f) => f.stage === 'FINAL');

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
    const semiFinals = tournament.fixtures.filter(
      (f) => f.stage === 'SEMI_FINAL'
    );
    const hasFinal = tournament.fixtures.some((f) => f.stage === 'FINAL');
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

  await db.tournaments.put(tournament);
}

export async function launchTournamentFixture(
  tournamentId: string,
  fixtureId: string,
  overrides?: FixtureLineupOverrides
): Promise<string> {
  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament) throw new Error('Tournament not found');
  const fixture = tournament.fixtures.find((f) => f.id === fixtureId);
  if (!fixture) throw new Error('Fixture not found');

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