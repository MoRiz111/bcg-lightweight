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

export interface SquadJsonMergeEntry {
  teamId?: string;
  teamName?: string;
  name?: string;
  shortName?: string;
  format?: MatchFormat;
  players: {
    name: string;
    role?: PlayerRole;
    bowlingStyle?: BowlingStyle;
    isCaptain?: boolean;
    isViceCaptain?: boolean;
    isWicketkeeper?: boolean;
    isOverseas?: boolean;
    formats?: MatchFormat[];
  }[];
}

/**
 * Non-destructively merges a squad JSON object or array of squad objects
 * into existing teams & players without overwriting stats or removing formats.
 */
export async function mergeSquadJsonIntoDatabase(
  rawJson: string,
  defaultFormat: MatchFormat = 'T20'
): Promise<{
  teamsMatchedOrCreated: number;
  playersCreated: number;
  playersUpdated: number;
}> {
  const parsed = JSON.parse(rawJson);
  const entries: SquadJsonMergeEntry[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.squads)
    ? parsed.squads
    : [parsed];

  if (entries.length === 0 || !Array.isArray(entries[0]?.players)) {
    throw new Error(
      'Invalid squad JSON: expected a squad object or array with a "players" array.'
    );
  }

  let teamsMatchedOrCreated = 0;
  let playersCreated = 0;
  let playersUpdated = 0;

  await db.transaction('rw', db.teams, db.players, async () => {
    const allTeams = await db.teams.toArray();
    const allPlayers = await db.players.toArray();
    const playerMap = new Map(allPlayers.map((p) => [p.id, structuredClone(p)]));

    for (const entry of entries) {
      if (!Array.isArray(entry.players)) continue;

      const targetFormat: MatchFormat = entry.format ?? defaultFormat;
      const candId = (entry.teamId ?? '').trim().toLowerCase();
      const candShort = (entry.shortName ?? '').trim().toLowerCase();
      const candName = (entry.teamName ?? entry.name ?? '')
        .trim()
        .toLowerCase();

      let team = allTeams.find(
        (t) =>
          (candId && t.id.toLowerCase() === candId) ||
          (candShort && t.shortName.toLowerCase() === candShort) ||
          (candName && t.name.toLowerCase() === candName)
      );

      if (!team) {
        const generatedId =
          candId ||
          `team_${(candShort || candName || 'custom').replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
        team = {
          id: generatedId,
          name: entry.teamName ?? entry.name ?? candShort.toUpperCase() ?? 'Custom Team',
          shortName: (
            entry.shortName ??
            (entry.teamName ?? entry.name ?? 'CUS').slice(0, 3)
          ).toUpperCase(),
          category: 'INTERNATIONAL',
          isTestNation: true,
        };
        allTeams.push(team);
        await db.teams.add(team);
        teamsMatchedOrCreated += 1;
      } else {
        teamsMatchedOrCreated += 1;
      }

      const teamPlayers = Array.from(playerMap.values()).filter(
        (p) => p.teamId === team!.id
      );

      for (let i = 0; i < entry.players.length; i++) {
        const incoming = entry.players[i];
        if (!incoming?.name?.trim()) continue;
        const normName = normalizePlayerName(incoming.name);
        const existing = teamPlayers.find(
          (p) => normalizePlayerName(p.name) === normName
        );

        const incomingFormats = Array.from(
          new Set<MatchFormat>([
            ...(existing?.formats ?? []),
            ...(incoming.formats ?? []),
            targetFormat,
          ])
        );

        if (existing) {
          let didUpdate = false;
          if (
            (existing.formats ?? []).length !== incomingFormats.length ||
            incomingFormats.some((f) => !(existing.formats ?? []).includes(f))
          ) {
            existing.formats = incomingFormats;
            didUpdate = true;
          }
          if (
            incoming.role &&
            (incoming.role === 'BATTING_ALL_ROUNDER' ||
              incoming.role === 'BOWLING_ALL_ROUNDER' ||
              incoming.role === 'ALL_ROUNDER') &&
            existing.role !== incoming.role
          ) {
            existing.role = incoming.role;
            didUpdate = true;
          }
          if (didUpdate) {
            playerMap.set(existing.id, existing);
            playersUpdated += 1;
          }
        } else {
          const newPlayer = createEmptyPlayer(
            `${team.id}_merge_${Date.now()}_${i}`,
            team.id,
            incoming.name.trim(),
            incoming.role ?? 'BATTER',
            {
              bowlingStyle: incoming.bowlingStyle ?? 'RM',
              isCaptain: Boolean(incoming.isCaptain),
              isViceCaptain: Boolean(incoming.isViceCaptain),
              isWicketkeeper:
                Boolean(incoming.isWicketkeeper) ||
                incoming.role === 'WICKETKEEPER',
              isOverseas: Boolean(incoming.isOverseas),
              formats: incomingFormats,
            }
          );
          playerMap.set(newPlayer.id, newPlayer);
          teamPlayers.push(newPlayer);
          playersCreated += 1;
        }
      }
    }

    linkMatchingNameProfiles(playerMap);
    await db.players.bulkPut(Array.from(playerMap.values()));
  });

  return { teamsMatchedOrCreated, playersCreated, playersUpdated };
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