import Dexie, { type Table } from 'dexie';
import type {
  BallEvent,
  BowlingStyle,
  FormatCareerStats,
  FranchiseLeague,
  Match,
  MatchFormat,
  Player,
  PlayerBattingStats,
  PlayerBowlingStats,
  PlayerRole,
  Team,
  Tournament,
} from '../types/cricket';

const DELETED_PLAYER_IDS_KEY = 'bcg_deleted_player_ids_v1';

export function getDeletedPlayerIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_PLAYER_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function recordDeletedPlayerId(playerId: string): void {
  if (!playerId) return;
  const ids = getDeletedPlayerIds();
  ids.add(playerId);
  try {
    localStorage.setItem(DELETED_PLAYER_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore storage errors
  }
}

export class BCGDatabase extends Dexie {
  teams!: Table<Team, string>;
  players!: Table<Player, string>;
  matches!: Table<Match, string>;
  ballEvents!: Table<BallEvent, number>;
  tournaments!: Table<Tournament, string>;

  constructor() {
    super('BCGCricketDB');

    this.version(1).stores({
      teams: 'id, name, shortName',
      players: 'id, teamId, name, role',
      matches: 'id, tournamentId, status, format, createdAt',
      ballEvents: '++id, matchId, [matchId+inningsNumber], timestamp',
      tournaments: 'id, status, createdAt',
    });

    this.version(2)
      .stores({
        teams: 'id, name, shortName, category',
        players: 'id, teamId, name, role',
        matches: 'id, tournamentId, status, format, createdAt',
        ballEvents: '++id, matchId, [matchId+inningsNumber], timestamp',
        tournaments: 'id, status, createdAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table('players')
          .toCollection()
          .modify((p: Player) => {
            if (!p.formats) {
              const isFranchise =
                p.teamId.startsWith('ipl_') || p.teamId.startsWith('bbl_');
              p.formats = isFranchise ? ['T20'] : ['T20', 'ODI', 'TEST'];
            }
            if (!p.formatStats) p.formatStats = {};
          });
      });

    this.version(3)
      .stores({
        teams: 'id, name, shortName, category',
        players: 'id, teamId, name, role',
        matches: 'id, tournamentId, status, format, createdAt',
        ballEvents: '++id, matchId, [matchId+inningsNumber], timestamp',
        tournaments: 'id, status, createdAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table('players')
          .toCollection()
          .modify((p: Player) => {
            if (!p.leagueStats) p.leagueStats = {};
            if (p.totalMatches === undefined) p.totalMatches = 0;
          });
      });
  }
}

export const db = new BCGDatabase();

export function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function linkMatchingNameProfiles(
  playerMap: Map<string, Player>
): boolean {
  const byNormName = new Map<string, Player[]>();
  for (const p of playerMap.values()) {
    const norm = normalizePlayerName(p.name);
    if (!norm) continue;
    const list = byNormName.get(norm) ?? [];
    list.push(p);
    byNormName.set(norm, list);
  }

  let changed = false;
  for (const group of byNormName.values()) {
    if (group.length < 2) continue;
    const allIds = group.map((g) => g.id);
    for (const p of group) {
      const others = allIds.filter((id) => id !== p.id);
      const prev = p.linkedPlayerIds ?? [];
      if (
        prev.length !== others.length ||
        others.some((id) => !prev.includes(id))
      ) {
        p.linkedPlayerIds = others;
        changed = true;
      }
    }
  }
  return changed;
}

export function createEmptyBattingStats(): PlayerBattingStats {
  return {
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    notOuts: 0,
    highest: 0,
    thirties: 0,
    fifties: 0,
    hundreds: 0,
    twoHundreds: 0,
  };
}

export function createEmptyBowlingStats(): PlayerBowlingStats {
  return {
    runsConceded: 0,
    overs: 0,
    ballsBowled: 0,
    maidens: 0,
    wickets: 0,
  };
}

export function createEmptyFormatCareerStats(): FormatCareerStats {
  return {
    matches: 0,
    batting: createEmptyBattingStats(),
    bowling: createEmptyBowlingStats(),
  };
}

const ASSOCIATE_TEAM_IDS = new Set([
  'team_ned',
  'team_sco',
  'team_usa',
  'team_nam',
  'team_nep',
  'team_oma',
  'team_can',
  'team_ita',
  'team_uae',
]);

export function createEmptyPlayer(
  id: string,
  teamId: string,
  name: string,
  role: PlayerRole,
  flags?: {
    isCaptain?: boolean;
    isViceCaptain?: boolean;
    isWicketkeeper?: boolean;
    isOverseas?: boolean;
    bowlingStyle?: BowlingStyle;
    formats?: MatchFormat[];
  }
): Player {
  const isFranchise = teamId.startsWith('ipl_') || teamId.startsWith('bbl_');
  const isAssociate = ASSOCIATE_TEAM_IDS.has(teamId);

  const assignedFormats: MatchFormat[] =
    flags?.formats ??
    (isFranchise
      ? ['T20']
      : isAssociate
      ? ['T20', 'ODI']
      : ['T20', 'ODI', 'TEST']);

  return {
    id,
    teamId,
    name,
    role,
    bowlingStyle: flags?.bowlingStyle ?? 'RM',
    isCaptain: flags?.isCaptain ?? false,
    isViceCaptain: flags?.isViceCaptain ?? false,
    isWicketkeeper: flags?.isWicketkeeper ?? false,
    isOverseas: flags?.isOverseas ?? false,
    linkedPlayerIds: [],
    formats: assignedFormats,
    formatStats: {},
    leagueStats: {},
    totalMatches: 0,
    batting: createEmptyBattingStats(),
    bowling: createEmptyBowlingStats(),
  };
}

function detectMatchLeague(match: Match): FranchiseLeague | null {
  if (match.teamAId.startsWith('ipl_') || match.teamBId.startsWith('ipl_')) {
    return 'IPL';
  }
  if (match.teamAId.startsWith('bbl_') || match.teamBId.startsWith('bbl_')) {
    return 'BBL';
  }
  return null;
}

export function accumulateMatchIntoPlayerStats(
  playerMap: Map<string, Player>,
  match: Match
): void {
  const fmt = match.format;
  const league = detectMatchLeague(match);

  const playersByNormName = new Map<string, Player[]>();
  for (const p of playerMap.values()) {
    const key = normalizePlayerName(p.name);
    const list = playersByNormName.get(key) ?? [];
    list.push(p);
    playersByNormName.set(key, list);
  }

  const getMatchingRecords = (playerId: string): Player[] => {
    const primary = playerMap.get(playerId);
    if (!primary) return [];
    const matchesByName = playersByNormName.get(normalizePlayerName(primary.name));
    return matchesByName && matchesByName.length > 0 ? matchesByName : [primary];
  };

  const ensureBucket = (target: Player): FormatCareerStats => {
    if (league) {
      if (!target.leagueStats) target.leagueStats = {};
      if (!target.leagueStats[league]) {
        target.leagueStats[league] = createEmptyFormatCareerStats();
      }
      return target.leagueStats[league]!;
    }
    if (!target.formatStats) target.formatStats = {};
    if (!target.formatStats[fmt]) {
      target.formatStats[fmt] = createEmptyFormatCareerStats();
    }
    return target.formatStats[fmt]!;
  };

  const appearedCanonicalNames = new Set<string>();
  for (const pid of [...match.playingXIA, ...match.playingXIB]) {
    const primary = playerMap.get(pid);
    if (!primary) continue;
    const norm = normalizePlayerName(primary.name);
    if (appearedCanonicalNames.has(norm)) continue;
    appearedCanonicalNames.add(norm);

    for (const target of getMatchingRecords(pid)) {
      target.totalMatches = (target.totalMatches ?? 0) + 1;
      const bucket = ensureBucket(target);
      bucket.matches += 1;
    }
  }

  for (const innings of match.inningsList) {
    Object.values(innings.battingCard).forEach((card, idx) => {
      const didBat =
        card.balls > 0 || card.isOut || idx <= innings.wickets + 1;
      if (!didBat) return;

      const targets = getMatchingRecords(card.playerId);
      for (const target of targets) {
        const bucket = ensureBucket(target);
        for (const batTarget of [target.batting, bucket.batting]) {
          batTarget.runs += card.runs;
          batTarget.balls += card.balls;
          batTarget.fours += card.fours;
          batTarget.sixes += card.sixes;
          if (!card.isOut) batTarget.notOuts += 1;
          if (card.runs > batTarget.highest) batTarget.highest = card.runs;
          if (card.runs >= 200) batTarget.twoHundreds += 1;
          else if (card.runs >= 100) batTarget.hundreds += 1;
          else if (card.runs >= 50) batTarget.fifties += 1;
          else if (card.runs >= 30) batTarget.thirties += 1;
        }
      }
    });

    Object.values(innings.bowlingCard).forEach((card) => {
      if (card.ballsBowled === 0) return;

      const targets = getMatchingRecords(card.playerId);
      for (const target of targets) {
        const bucket = ensureBucket(target);
        for (const bowlTarget of [target.bowling, bucket.bowling]) {
          bowlTarget.ballsBowled += card.ballsBowled;
          bowlTarget.overs =
            Math.floor(bowlTarget.ballsBowled / 6) +
            (bowlTarget.ballsBowled % 6) / 10;
          bowlTarget.runsConceded += card.runsConceded;
          bowlTarget.maidens += card.maidens;
          bowlTarget.wickets += card.wickets;
        }
      }
    });
  }
}

/**
 * Recomputes all player career/format/league stats cleanly from all currently
 * COMPLETED or TIED matches in IndexedDB (used when a completed match is replayed).
 */
export async function rebuildAllPlayerStatsFromMatches(): Promise<void> {
  const [allPlayers, allCompletedMatches] = await Promise.all([
    db.players.toArray(),
    db.matches
      .filter((m) => m.status === 'COMPLETED' || m.status === 'TIED')
      .toArray(),
  ]);

  const playerMap = new Map<string, Player>();
  for (const p of allPlayers) {
    const clone = structuredClone(p);
    clone.batting = createEmptyBattingStats();
    clone.bowling = createEmptyBowlingStats();
    clone.formatStats = {};
    clone.leagueStats = {};
    clone.totalMatches = 0;
    playerMap.set(clone.id, clone);
  }

  allCompletedMatches.sort((a, b) => a.createdAt - b.createdAt);
  for (const m of allCompletedMatches) {
    accumulateMatchIntoPlayerStats(playerMap, m);
  }

  linkMatchingNameProfiles(playerMap);
  await db.players.bulkPut(Array.from(playerMap.values()));
}

export async function exportPlayersJson(): Promise<string> {
  const allPlayers = await db.players.toArray();
  return JSON.stringify(allPlayers, null, 2);
}

/**
 * Non-destructively imports players from JSON: adds missing players without
 * overwriting existing players' stats/history, while updating differentiated
 * all-rounder roles when specified.
 */
export async function importPlayersJsonNonDestructive(
  rawJson: string
): Promise<{
  addedCount: number;
  updatedRoleCount: number;
  skippedCount: number;
  unmatchedTeams: string[];
}> {
  const parsed = JSON.parse(rawJson);

  type IncomingPlayerEntry = Partial<Player> & {
    teamId?: string;
    formats?: MatchFormat[];
  };
  type SquadWrapperEntry = {
    teamId?: string;
    teamName?: string;
    shortName?: string;
    format?: MatchFormat;
    players?: IncomingPlayerEntry[];
  };

  const rawItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.teams)
    ? parsed.teams
    : Array.isArray(parsed?.players)
    ? parsed.players
    : [];

  if (rawItems.length === 0) {
    throw new Error('JSON must contain an array of players or squad entries.');
  }

  let addedCount = 0;
  let updatedRoleCount = 0;
  let skippedCount = 0;
  const unmatchedTeams: string[] = [];

  await db.transaction('rw', db.teams, db.players, async () => {
    const [allTeams, existingPlayers] = await Promise.all([
      db.teams.toArray(),
      db.players.toArray(),
    ]);

    const playerMap = new Map<string, Player>(
      existingPlayers.map((p) => [p.id, structuredClone(p)])
    );

    const resolveTeam = (entry: {
      teamId?: string;
      shortName?: string;
      teamName?: string;
    }): Team | undefined =>
      allTeams.find((t) => entry.teamId && t.id === entry.teamId) ??
      allTeams.find(
        (t) =>
          entry.shortName &&
          t.shortName.trim().toLowerCase() === entry.shortName.trim().toLowerCase()
      ) ??
      allTeams.find(
        (t) =>
          entry.teamName &&
          t.name.trim().toLowerCase() === entry.teamName.trim().toLowerCase()
      );

    const flattened: Array<{
      team: Team;
      format?: MatchFormat;
      player: IncomingPlayerEntry;
    }> = [];

    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as SquadWrapperEntry & IncomingPlayerEntry;

      if (Array.isArray(obj.players)) {
        const team = resolveTeam(obj);
        if (!team) {
          unmatchedTeams.push(obj.teamId ?? obj.shortName ?? obj.teamName ?? 'unknown');
          continue;
        }
        for (const p of obj.players) {
          flattened.push({ team, format: obj.format, player: p });
        }
      } else {
        const team = resolveTeam(obj);
        if (!team) {
          unmatchedTeams.push(obj.teamId ?? obj.shortName ?? obj.teamName ?? 'unknown');
          continue;
        }
        flattened.push({ team, format: obj.formats?.[0], player: obj });
      }
    }

    const differentiableRoles = new Set<PlayerRole>([
      'BATTING_ALL_ROUNDER',
      'BOWLING_ALL_ROUNDER',
      'ALL_ROUNDER',
    ]);

    for (let i = 0; i < flattened.length; i++) {
      const { team, format, player: inc } = flattened[i];
      if (!inc?.name?.trim()) continue;

      const isFranchise =
        team.category === 'IPL' ||
        team.category === 'BBL' ||
        team.id.startsWith('ipl_') ||
        team.id.startsWith('bbl_');

      const normName = normalizePlayerName(inc.name);
      const existingSameTeam = Array.from(playerMap.values()).find(
        (p) => p.teamId === team.id && normalizePlayerName(p.name) === normName
      );

      if (existingSameTeam) {
        let changed = false;
        if (
          inc.role &&
          differentiableRoles.has(inc.role) &&
          existingSameTeam.role !== inc.role
        ) {
          existingSameTeam.role = inc.role;
          changed = true;
          updatedRoleCount += 1;
        }
        const incomingFormats =
          Array.isArray(inc.formats) && inc.formats.length > 0
            ? inc.formats
            : format && !isFranchise
            ? [format]
            : [];
        if (incomingFormats.length > 0 && !isFranchise) {
          const mergedFmts = Array.from(
            new Set<MatchFormat>([
              ...(existingSameTeam.formats ?? []),
              ...incomingFormats,
            ])
          );
          if (mergedFmts.length !== (existingSameTeam.formats ?? []).length) {
            existingSameTeam.formats = mergedFmts;
            changed = true;
          }
        }
        if (changed) {
          playerMap.set(existingSameTeam.id, existingSameTeam);
        } else {
          skippedCount += 1;
        }
      } else {
        const newId =
          inc.id && !playerMap.has(inc.id)
            ? inc.id
            : `${team.id}_imp_${Date.now()}_${i}`;

        const formatsToAssign = isFranchise
          ? ['T20' as MatchFormat]
          : Array.isArray(inc.formats) && inc.formats.length > 0
          ? inc.formats
          : format
          ? [format]
          : undefined;

        const created = createEmptyPlayer(
          newId,
          team.id,
          inc.name.trim(),
          inc.role ?? 'BATTER',
          {
            bowlingStyle: inc.bowlingStyle ?? 'RM',
            isCaptain: Boolean(inc.isCaptain),
            isViceCaptain: Boolean(inc.isViceCaptain),
            isWicketkeeper:
              Boolean(inc.isWicketkeeper) || inc.role === 'WICKETKEEPER',
            isOverseas: Boolean(inc.isOverseas),
            formats: formatsToAssign,
          }
        );
        playerMap.set(created.id, created);
        addedCount += 1;
      }
    }

    linkMatchingNameProfiles(playerMap);
    await db.players.bulkPut(Array.from(playerMap.values()));
  });

  return { addedCount, updatedRoleCount, skippedCount, unmatchedTeams };
}

export async function exportDatabaseBackupJson(): Promise<string> {
  const [teams, players, matches, ballEvents, tournaments] = await Promise.all([
    db.teams.toArray(),
    db.players.toArray(),
    db.matches.toArray(),
    db.ballEvents.toArray(),
    db.tournaments.toArray(),
  ]);

  return JSON.stringify(
    {
      version: 3,
      exportedAt: new Date().toISOString(),
      teams,
      players,
      matches,
      ballEvents,
      tournaments,
    },
    null,
    2
  );
}

export async function importDatabaseBackupJson(rawJson: string) {
  const parsed = JSON.parse(rawJson);
  if (
    !Array.isArray(parsed.teams) ||
    !Array.isArray(parsed.players) ||
    !Array.isArray(parsed.matches) ||
    !Array.isArray(parsed.ballEvents) ||
    !Array.isArray(parsed.tournaments)
  ) {
    throw new Error('Invalid backup JSON payload.');
  }

  const cleanedBalls: BallEvent[] = parsed.ballEvents.map((ev: BallEvent) => {
    const copy = { ...ev };
    delete copy.id;
    return copy;
  });

  await db.transaction(
    'rw',
    db.teams,
    db.players,
    db.matches,
    db.ballEvents,
    db.tournaments,
    async () => {
      await Promise.all([
        db.teams.clear(),
        db.players.clear(),
        db.matches.clear(),
        db.ballEvents.clear(),
        db.tournaments.clear(),
      ]);
      await Promise.all([
        db.teams.bulkPut(parsed.teams),
        db.players.bulkPut(parsed.players),
        db.matches.bulkPut(parsed.matches),
        db.ballEvents.bulkAdd(cleanedBalls),
        db.tournaments.bulkPut(parsed.tournaments),
      ]);
    }
  );

  return {
    teamsCount: parsed.teams.length,
    playersCount: parsed.players.length,
    matchesCount: parsed.matches.length,
    tournamentsCount: parsed.tournaments.length,
  };
}

let seedingPromise: Promise<void> | null = null;
export function seedInitialDataIfEmpty(): Promise<void> {
  if (seedingPromise) return seedingPromise;
  seedingPromise = (async () => {
    const existing = await db.teams.count();
    if (existing === 0) {
      await db.transaction('rw', db.teams, db.players, async () => {
        await db.teams.bulkPut([]);
        await db.players.bulkPut([]);
      });
    }
    const allPlayers = await db.players.toArray();
    const map = new Map(allPlayers.map((p) => [p.id, structuredClone(p)]));
    if (linkMatchingNameProfiles(map)) {
      await db.players.bulkPut(Array.from(map.values()));
    }
  })().finally(() => {
    seedingPromise = null;
  });
  return seedingPromise;
}