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
    // ignore storage quota errors
  }
}

export function unrecordDeletedPlayerId(playerId: string): void {
  if (!playerId) return;
  const ids = getDeletedPlayerIds();
  if (ids.delete(playerId)) {
    try {
      localStorage.setItem(
        DELETED_PLAYER_IDS_KEY,
        JSON.stringify(Array.from(ids))
      );
    } catch {
      // ignore storage quota errors
    }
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
  role: Player['role'],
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

function getPlayerProgressScore(p: Player): number {
  return (
    (p.totalMatches ?? 0) * 1000 +
    (p.batting?.runs ?? 0) * 10 +
    (p.batting?.balls ?? 0) +
    (p.bowling?.ballsBowled ?? 0) * 2 +
    (p.bowling?.wickets ?? 0) * 50
  );
}

const ASSOCIATE_TEAMS: Team[] = [
  {
    id: 'team_ned',
    name: 'Netherlands',
    shortName: 'NED',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'ned_1',
    viceCaptainId: 'ned_3',
    wicketkeeperId: 'ned_1',
    formatLeadership: {
      T20: { captainId: 'ned_1', viceCaptainId: 'ned_3', wicketkeeperId: 'ned_1' },
      ODI: { captainId: 'ned_1', viceCaptainId: 'ned_3', wicketkeeperId: 'ned_1' },
    },
  },
  {
    id: 'team_sco',
    name: 'Scotland',
    shortName: 'SCO',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'sco_nt_1',
    viceCaptainId: 'sco_nt_4',
    wicketkeeperId: 'sco_nt_3',
    formatLeadership: {
      T20: { captainId: 'sco_nt_1', viceCaptainId: 'sco_nt_4', wicketkeeperId: 'sco_nt_3' },
      ODI: { captainId: 'sco_nt_1', viceCaptainId: 'sco_nt_4', wicketkeeperId: 'sco_nt_3' },
    },
  },
  {
    id: 'team_usa',
    name: 'USA',
    shortName: 'USA',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'usa_1',
    viceCaptainId: 'usa_4',
    wicketkeeperId: 'usa_1',
    formatLeadership: {
      T20: { captainId: 'usa_1', viceCaptainId: 'usa_4', wicketkeeperId: 'usa_1' },
      ODI: { captainId: 'usa_1', viceCaptainId: 'usa_4', wicketkeeperId: 'usa_1' },
    },
  },
  {
    id: 'team_nam',
    name: 'Namibia',
    shortName: 'NAM',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'nam_1',
    viceCaptainId: 'nam_5',
    wicketkeeperId: 'nam_3',
    formatLeadership: {
      T20: { captainId: 'nam_1', viceCaptainId: 'nam_5', wicketkeeperId: 'nam_3' },
      ODI: { captainId: 'nam_1', viceCaptainId: 'nam_5', wicketkeeperId: 'nam_3' },
    },
  },
  {
    id: 'team_nep',
    name: 'Nepal',
    shortName: 'NEP',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'nep_1',
    viceCaptainId: 'nep_4',
    wicketkeeperId: 'nep_2',
    formatLeadership: {
      T20: { captainId: 'nep_1', viceCaptainId: 'nep_4', wicketkeeperId: 'nep_2' },
      ODI: { captainId: 'nep_1', viceCaptainId: 'nep_4', wicketkeeperId: 'nep_2' },
    },
  },
  {
    id: 'team_oma',
    name: 'Oman',
    shortName: 'OMA',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'oma_1',
    viceCaptainId: 'oma_5',
    wicketkeeperId: 'oma_3',
    formatLeadership: {
      T20: { captainId: 'oma_1', viceCaptainId: 'oma_5', wicketkeeperId: 'oma_3' },
      ODI: { captainId: 'oma_1', viceCaptainId: 'oma_5', wicketkeeperId: 'oma_3' },
    },
  },
  {
    id: 'team_can',
    name: 'Canada',
    shortName: 'CAN',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'can_1',
    viceCaptainId: 'can_5',
    wicketkeeperId: 'can_3',
    formatLeadership: {
      T20: { captainId: 'can_1', viceCaptainId: 'can_5', wicketkeeperId: 'can_3' },
      ODI: { captainId: 'can_1', viceCaptainId: 'can_5', wicketkeeperId: 'can_3' },
    },
  },
  {
    id: 'team_ita',
    name: 'Italy',
    shortName: 'ITA',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'ita_1',
    viceCaptainId: 'ita_5',
    wicketkeeperId: 'ita_3',
    formatLeadership: {
      T20: { captainId: 'ita_1', viceCaptainId: 'ita_5', wicketkeeperId: 'ita_3' },
      ODI: { captainId: 'ita_1', viceCaptainId: 'ita_5', wicketkeeperId: 'ita_3' },
    },
  },
  {
    id: 'team_uae',
    name: 'United Arab Emirates',
    shortName: 'UAE',
    category: 'INTERNATIONAL',
    isTestNation: false,
    captainId: 'uae_1',
    viceCaptainId: 'uae_4',
    wicketkeeperId: 'uae_3',
    formatLeadership: {
      T20: { captainId: 'uae_1', viceCaptainId: 'uae_4', wicketkeeperId: 'uae_3' },
      ODI: { captainId: 'uae_1', viceCaptainId: 'uae_4', wicketkeeperId: 'uae_3' },
    },
  },
];

const ASSOCIATE_PLAYERS: Player[] = [
  createEmptyPlayer('ned_1', 'team_ned', 'Scott Edwards', 'WICKETKEEPER', { isCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ned_2', 'team_ned', "Max O'Dowd", 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ned_3', 'team_ned', 'Bas de Leede', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('ned_4', 'team_ned', 'Vikramjit Singh', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ned_5', 'team_ned', 'Sybrand Engelbrecht', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ned_6', 'team_ned', 'Teja Nidamanuru', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ned_7', 'team_ned', 'Michael Levitt', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ned_8', 'team_ned', 'Noah Croes', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ned_9', 'team_ned', 'Logan van Beek', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ned_10', 'team_ned', 'Roelof van der Merwe', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ned_11', 'team_ned', 'Tim Pringle', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ned_12', 'team_ned', 'Paul van Meekeren', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ned_13', 'team_ned', 'Aryan Dutt', 'BOWLER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ned_14', 'team_ned', 'Vivian Kingma', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ned_15', 'team_ned', 'Kyle Klein', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('sco_nt_1', 'team_sco', 'Richie Berrington', 'BATTER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_nt_2', 'team_sco', 'George Munsey', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_nt_3', 'team_sco', 'Matthew Cross', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_nt_4', 'team_sco', 'Brandon McMullen', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('sco_nt_5', 'team_sco', 'Michael Leask', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sco_nt_6', 'team_sco', 'Charlie Tear', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_nt_7', 'team_sco', 'Oli Hairs', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sco_nt_8', 'team_sco', 'Jack Jarvis', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sco_nt_9', 'team_sco', 'Chris Greaves', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('sco_nt_10', 'team_sco', 'Mark Watt', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('sco_nt_11', 'team_sco', 'Brad Wheal', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sco_nt_12', 'team_sco', 'Safyaan Sharif', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sco_nt_13', 'team_sco', 'Chris Sole', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sco_nt_14', 'team_sco', 'Hamza Tahir', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('sco_nt_15', 'team_sco', 'Brad Currie', 'BOWLER', { bowlingStyle: 'LFM' }),

  createEmptyPlayer('usa_1', 'team_usa', 'Monank Patel', 'WICKETKEEPER', { isCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('usa_2', 'team_usa', 'Andries Gous', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('usa_3', 'team_usa', 'Steven Taylor', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('usa_4', 'team_usa', 'Aaron Jones', 'BATTER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('usa_5', 'team_usa', 'Nitish Kumar', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('usa_6', 'team_usa', 'Corey Anderson', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('usa_7', 'team_usa', 'Milind Kumar', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('usa_8', 'team_usa', 'Harmeet Singh', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('usa_9', 'team_usa', 'Shadley van Schalkwyk', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('usa_10', 'team_usa', 'Saurabh Netravalkar', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('usa_11', 'team_usa', 'Ali Khan', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('usa_12', 'team_usa', 'Jasdeep Singh', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('usa_13', 'team_usa', 'Nosthush Kenjige', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('usa_14', 'team_usa', 'Juanoy Drysdale', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('usa_15', 'team_usa', 'Shayan Jahangir', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),

  createEmptyPlayer('nam_1', 'team_nam', 'Gerhard Erasmus', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('nam_2', 'team_nam', 'Nikolaas Davin', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('nam_3', 'team_nam', 'Zane Green', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('nam_4', 'team_nam', 'Jan Frylinck', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('nam_5', 'team_nam', 'JJ Smit', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('nam_6', 'team_nam', 'David Wiese', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nam_7', 'team_nam', 'Malan Kruger', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('nam_8', 'team_nam', 'Michael van Lingen', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('nam_9', 'team_nam', 'JP Kotze', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('nam_10', 'team_nam', 'Ruben Trumpelmann', 'BOWLER', { bowlingStyle: 'LF' }),
  createEmptyPlayer('nam_11', 'team_nam', 'Bernard Scholtz', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('nam_12', 'team_nam', 'Tangeni Lungameni', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('nam_13', 'team_nam', 'Ben Shikongo', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nam_14', 'team_nam', 'Jack Brassell', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nam_15', 'team_nam', 'Dylan Leicher', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),

  createEmptyPlayer('nep_1', 'team_nep', 'Rohit Paudel', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('nep_2', 'team_nep', 'Aasif Sheikh', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('nep_3', 'team_nep', 'Kushal Bhurtel', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('nep_4', 'team_nep', 'Dipendra Singh Airee', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('nep_5', 'team_nep', 'Kushal Malla', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('nep_6', 'team_nep', 'Anil Sah', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('nep_7', 'team_nep', 'Sundeep Jora', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('nep_8', 'team_nep', 'Gulshan Jha', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nep_9', 'team_nep', 'Sompal Kami', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nep_10', 'team_nep', 'Karan KC', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nep_11', 'team_nep', 'Sandeep Lamichhane', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('nep_12', 'team_nep', 'Lalit Rajbanshi', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('nep_13', 'team_nep', 'Abinash Bohara', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nep_14', 'team_nep', 'Pratis GC', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('nep_15', 'team_nep', 'Sagar Dhakal', 'BOWLER', { bowlingStyle: 'SLA' }),

  createEmptyPlayer('oma_1', 'team_oma', 'Aqib Ilyas', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('oma_2', 'team_oma', 'Kashyap Prajapati', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('oma_3', 'team_oma', 'Pratik Athavale', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('oma_4', 'team_oma', 'Zeeshan Maqsood', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('oma_5', 'team_oma', 'Ayaan Khan', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('oma_6', 'team_oma', 'Khalid Kail', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('oma_7', 'team_oma', 'Shoaib Khan', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('oma_8', 'team_oma', 'Mohammad Nadeem', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('oma_9', 'team_oma', 'Mehran Khan', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('oma_10', 'team_oma', 'Naseem Khushi', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('oma_11', 'team_oma', 'Bilal Khan', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('oma_12', 'team_oma', 'Kaleemullah', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('oma_13', 'team_oma', 'Fayyaz Butt', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('oma_14', 'team_oma', 'Shakeel Ahmed', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('oma_15', 'team_oma', 'Rafiullah', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('can_1', 'team_can', 'Saad Bin Zafar', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('can_2', 'team_can', 'Aaron Johnson', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('can_3', 'team_can', 'Shreyas Movva', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('can_4', 'team_can', 'Navneet Dhaliwal', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('can_5', 'team_can', 'Nicholas Kirton', 'BATTER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('can_6', 'team_can', 'Pargat Singh', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('can_7', 'team_can', 'Dilpreet Bajwa', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('can_8', 'team_can', 'Harsh Thaker', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('can_9', 'team_can', 'Ravinderpal Singh', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('can_10', 'team_can', 'Dilon Heyliger', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('can_11', 'team_can', 'Kaleem Sana', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('can_12', 'team_can', 'Jeremy Gordon', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('can_13', 'team_can', 'Junaid Siddiqui', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('can_14', 'team_can', 'Rishiv Joshi', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('can_15', 'team_can', 'Akhil Kumar', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('ita_1', 'team_ita', 'Gareth Berg', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('ita_2', 'team_ita', 'Justin Mosca', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ita_3', 'team_ita', 'Marcus Campopiano', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('ita_4', 'team_ita', 'Anthony Mosca', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ita_5', 'team_ita', 'Harry Manenti', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('ita_6', 'team_ita', 'Joe Burns', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ita_7', 'team_ita', 'Wayne Madsen', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ita_8', 'team_ita', 'Grant Stewart', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ita_9', 'team_ita', 'Gian-Piero Meade', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ita_10', 'team_ita', 'Ben Manenti', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ita_11', 'team_ita', 'Crishan Kalugamage', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('ita_12', 'team_ita', 'Jaspreet Singh', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ita_13', 'team_ita', 'Thomas Draca', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ita_14', 'team_ita', 'Stefano di Bartolomeo', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('ita_15', 'team_ita', 'Zain Ali', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('uae_1', 'team_uae', 'Muhammad Waseem', 'BATTER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('uae_2', 'team_uae', 'Alishan Sharafu', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('uae_3', 'team_uae', 'Vriitya Aravind', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('uae_4', 'team_uae', 'Basil Hameed', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('uae_5', 'team_uae', 'Asif Khan', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('uae_6', 'team_uae', 'Aryansh Sharma', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('uae_7', 'team_uae', 'Vishnu Sukumaran', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('uae_8', 'team_uae', 'Aayan Afzal Khan', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('uae_9', 'team_uae', 'Ali Naseer', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('uae_10', 'team_uae', 'Junaid Siddique', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('uae_11', 'team_uae', 'Zahoor Khan', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('uae_12', 'team_uae', 'Karthik Meiyappan', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('uae_13', 'team_uae', 'Muhammad Jawadullah', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('uae_14', 'team_uae', 'Raja Akif', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('uae_15', 'team_uae', 'Omid Shafi Rahman', 'BOWLER', { bowlingStyle: 'RFM' }),
];

const STARTER_TEAMS: Team[] = [
  {
    id: 'team_ind',
    name: 'India',
    shortName: 'IND',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'ind_1',
    viceCaptainId: 'ind_7',
    wicketkeeperId: 'ind_3',
    formatLeadership: {
      T20: { captainId: 'ind_1', viceCaptainId: 'ind_7', wicketkeeperId: 'ind_3' },
      ODI: { captainId: 'ind_1', viceCaptainId: 'ind_7', wicketkeeperId: 'ind_5' },
      TEST: { captainId: 'ind_1', viceCaptainId: 'ind_9', wicketkeeperId: 'ind_5' },
    },
  },
  {
    id: 'team_nz',
    name: 'New Zealand',
    shortName: 'NZ',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'nz_1',
    viceCaptainId: 'nz_8',
    wicketkeeperId: 'nz_3',
    formatLeadership: {
      T20: { captainId: 'nz_1', viceCaptainId: 'nz_8', wicketkeeperId: 'nz_3' },
      ODI: { captainId: 'nz_1', viceCaptainId: 'nz_6', wicketkeeperId: 'nz_4' },
      TEST: { captainId: 'nz_6', viceCaptainId: 'nz_12', wicketkeeperId: 'nz_4' },
    },
  },
  {
    id: 'team_aus',
    name: 'Australia',
    shortName: 'AUS',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'aus_1',
    viceCaptainId: 'aus_2',
    wicketkeeperId: 'aus_3',
    formatLeadership: {
      T20: { captainId: 'aus_1', viceCaptainId: 'aus_2', wicketkeeperId: 'aus_3' },
      ODI: { captainId: 'aus_10', viceCaptainId: 'aus_1', wicketkeeperId: 'aus_3' },
      TEST: { captainId: 'aus_10', viceCaptainId: 'aus_2', wicketkeeperId: 'aus_3' },
    },
  },
  {
    id: 'team_eng',
    name: 'England',
    shortName: 'ENG',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'eng_1',
    viceCaptainId: 'eng_3',
    wicketkeeperId: 'eng_2',
    formatLeadership: {
      T20: { captainId: 'eng_1', viceCaptainId: 'eng_3', wicketkeeperId: 'eng_2' },
      ODI: { captainId: 'eng_1', viceCaptainId: 'eng_7', wicketkeeperId: 'eng_3' },
      TEST: { captainId: 'eng_1', viceCaptainId: 'eng_9', wicketkeeperId: 'eng_8' },
    },
  },
  {
    id: 'team_sa',
    name: 'South Africa',
    shortName: 'SA',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'sa_1',
    viceCaptainId: 'sa_3',
    wicketkeeperId: 'sa_3',
    formatLeadership: {
      T20: { captainId: 'sa_1', viceCaptainId: 'sa_3', wicketkeeperId: 'sa_3' },
      ODI: { captainId: 'sa_1', viceCaptainId: 'sa_5', wicketkeeperId: 'sa_3' },
      TEST: { captainId: 'sa_1', viceCaptainId: 'sa_10', wicketkeeperId: 'sa_6' },
    },
  },
  {
    id: 'team_wi',
    name: 'West Indies',
    shortName: 'WI',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'wi_1',
    viceCaptainId: 'wi_2',
    wicketkeeperId: 'wi_2',
    formatLeadership: {
      T20: { captainId: 'wi_1', viceCaptainId: 'wi_2', wicketkeeperId: 'wi_2' },
      ODI: { captainId: 'wi_3', viceCaptainId: 'wi_12', wicketkeeperId: 'wi_3' },
      TEST: { captainId: 'wi_9', viceCaptainId: 'wi_12', wicketkeeperId: 'wi_3' },
    },
  },
  {
    id: 'team_pak',
    name: 'Pakistan',
    shortName: 'PAK',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'pak_1',
    viceCaptainId: 'pak_8',
    wicketkeeperId: 'pak_3',
    formatLeadership: {
      T20: { captainId: 'pak_1', viceCaptainId: 'pak_8', wicketkeeperId: 'pak_3' },
      ODI: { captainId: 'pak_3', viceCaptainId: 'pak_1', wicketkeeperId: 'pak_3' },
      TEST: { captainId: 'pak_3', viceCaptainId: 'pak_2', wicketkeeperId: 'pak_3' },
    },
  },
  {
    id: 'team_sl',
    name: 'Sri Lanka',
    shortName: 'SL',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'sl_1',
    viceCaptainId: 'sl_7',
    wicketkeeperId: 'sl_2',
    formatLeadership: {
      T20: { captainId: 'sl_1', viceCaptainId: 'sl_7', wicketkeeperId: 'sl_2' },
      ODI: { captainId: 'sl_1', viceCaptainId: 'sl_2', wicketkeeperId: 'sl_2' },
      TEST: { captainId: 'sl_5', viceCaptainId: 'sl_2', wicketkeeperId: 'sl_2' },
    },
  },
  {
    id: 'team_afg',
    name: 'Afghanistan',
    shortName: 'AFG',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'afg_1',
    viceCaptainId: 'afg_3',
    wicketkeeperId: 'afg_2',
    formatLeadership: {
      T20: { captainId: 'afg_1', viceCaptainId: 'afg_3', wicketkeeperId: 'afg_2' },
      ODI: { captainId: 'afg_3', viceCaptainId: 'afg_1', wicketkeeperId: 'afg_2' },
      TEST: { captainId: 'afg_3', viceCaptainId: 'afg_1', wicketkeeperId: 'afg_2' },
    },
  },
  {
    id: 'team_ban',
    name: 'Bangladesh',
    shortName: 'BAN',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'ban_1',
    viceCaptainId: 'ban_7',
    wicketkeeperId: 'ban_1',
    formatLeadership: {
      T20: { captainId: 'ban_1', viceCaptainId: 'ban_7', wicketkeeperId: 'ban_1' },
      ODI: { captainId: 'ban_7', viceCaptainId: 'ban_10', wicketkeeperId: 'ban_1' },
      TEST: { captainId: 'ban_7', viceCaptainId: 'ban_1', wicketkeeperId: 'ban_1' },
    },
  },
  {
    id: 'team_ire',
    name: 'Ireland',
    shortName: 'IRE',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'ire_1',
    viceCaptainId: 'ire_3',
    wicketkeeperId: 'ire_3',
    formatLeadership: {
      T20: { captainId: 'ire_1', viceCaptainId: 'ire_3', wicketkeeperId: 'ire_3' },
      ODI: { captainId: 'ire_1', viceCaptainId: 'ire_4', wicketkeeperId: 'ire_3' },
      TEST: { captainId: 'ire_2', viceCaptainId: 'ire_3', wicketkeeperId: 'ire_3' },
    },
  },
  {
    id: 'team_zim',
    name: 'Zimbabwe',
    shortName: 'ZIM',
    category: 'INTERNATIONAL',
    isTestNation: true,
    captainId: 'zim_1',
    viceCaptainId: 'zim_6',
    wicketkeeperId: 'zim_3',
    formatLeadership: {
      T20: { captainId: 'zim_1', viceCaptainId: 'zim_6', wicketkeeperId: 'zim_3' },
      ODI: { captainId: 'zim_1', viceCaptainId: 'zim_3', wicketkeeperId: 'zim_3' },
      TEST: { captainId: 'zim_1', viceCaptainId: 'zim_10', wicketkeeperId: 'zim_3' },
    },
  },

  ...ASSOCIATE_TEAMS,

  { id: 'ipl_rcb', name: 'Royal Challengers Bengaluru', shortName: 'RCB', category: 'IPL', captainId: 'rcb_3', viceCaptainId: 'rcb_2', wicketkeeperId: 'rcb_1' },
  { id: 'ipl_gt', name: 'Gujarat Titans', shortName: 'GT', category: 'IPL', captainId: 'gt_1', viceCaptainId: 'gt_8', wicketkeeperId: 'gt_3' },
  { id: 'ipl_csk', name: 'Chennai Super Kings', shortName: 'CSK', category: 'IPL', captainId: 'csk_1', viceCaptainId: 'csk_2', wicketkeeperId: 'csk_2' },
  { id: 'ipl_mi', name: 'Mumbai Indians', shortName: 'MI', category: 'IPL', captainId: 'mi_5', viceCaptainId: 'mi_3', wicketkeeperId: 'mi_2' },
  { id: 'ipl_kkr', name: 'Kolkata Knight Riders', shortName: 'KKR', category: 'IPL', captainId: 'kkr_1', viceCaptainId: 'kkr_7', wicketkeeperId: 'kkr_2' },
  { id: 'ipl_srh', name: 'Sunrisers Hyderabad', shortName: 'SRH', category: 'IPL', captainId: 'srh_8', viceCaptainId: 'srh_2', wicketkeeperId: 'srh_3' },
  { id: 'ipl_rr', name: 'Rajasthan Royals', shortName: 'RR', category: 'IPL', captainId: 'rr_4', viceCaptainId: 'rr_1', wicketkeeperId: 'rr_3' },
  { id: 'ipl_dc', name: 'Delhi Capitals', shortName: 'DC', category: 'IPL', captainId: 'dc_6', viceCaptainId: 'dc_1', wicketkeeperId: 'dc_1' },
  { id: 'ipl_pbks', name: 'Punjab Kings', shortName: 'PBKS', category: 'IPL', captainId: 'pbks_3', viceCaptainId: 'pbks_6', wicketkeeperId: 'pbks_2' },
  { id: 'ipl_lsg', name: 'Lucknow Super Giants', shortName: 'LSG', category: 'IPL', captainId: 'lsg_4', viceCaptainId: 'lsg_3', wicketkeeperId: 'lsg_4' },

  { id: 'bbl_str', name: 'Adelaide Strikers', shortName: 'STR', category: 'BBL', captainId: 'str_1', viceCaptainId: 'str_2', wicketkeeperId: 'str_2' },
  { id: 'bbl_hea', name: 'Brisbane Heat', shortName: 'HEA', category: 'BBL', captainId: 'hea_1', viceCaptainId: 'hea_3', wicketkeeperId: 'hea_10' },
  { id: 'bbl_hur', name: 'Hobart Hurricanes', shortName: 'HUR', category: 'BBL', captainId: 'hur_1', viceCaptainId: 'hur_2', wicketkeeperId: 'hur_3' },
  { id: 'bbl_ren', name: 'Melbourne Renegades', shortName: 'REN', category: 'BBL', captainId: 'ren_1', viceCaptainId: 'ren_2', wicketkeeperId: 'ren_3' },
  { id: 'bbl_sta', name: 'Melbourne Stars', shortName: 'STA', category: 'BBL', captainId: 'sta_1', viceCaptainId: 'sta_2', wicketkeeperId: 'sta_5' },
  { id: 'bbl_sco', name: 'Perth Scorchers', shortName: 'SCO', category: 'BBL', captainId: 'sco_1', viceCaptainId: 'sco_2', wicketkeeperId: 'sco_11' },
  { id: 'bbl_six', name: 'Sydney Sixers', shortName: 'SIX', category: 'BBL', captainId: 'six_1', viceCaptainId: 'six_2', wicketkeeperId: 'six_4' },
  { id: 'bbl_thu', name: 'Sydney Thunder', shortName: 'THU', category: 'BBL', captainId: 'thu_1', viceCaptainId: 'thu_5', wicketkeeperId: 'thu_2' },
];

const BBL_PLAYERS: Player[] = [
  createEmptyPlayer('str_1', 'bbl_str', 'Matt Short', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('str_2', 'bbl_str', 'Alex Carey', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('str_3', 'bbl_str', 'Mark Chapman', 'BATTER', { isOverseas: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('str_4', 'bbl_str', 'Haris Rauf', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('str_5', 'bbl_str', 'Ben Stokes', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('str_6', 'bbl_str', 'Lloyd Pope', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('str_7', 'bbl_str', 'Henry Thornton', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('str_8', 'bbl_str', 'Jason Sangha', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('str_9', 'bbl_str', 'Thomas Kelly', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('str_10', 'bbl_str', 'Mackenzie Harvey', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('str_11', 'bbl_str', 'Liam Scott', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('str_12', 'bbl_str', 'Tom Straker', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('str_13', 'bbl_str', 'Jake Lehmann', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('str_14', 'bbl_str', 'Brendan Doggett', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('str_15', 'bbl_str', 'Cameron Boyce', 'BOWLER', { bowlingStyle: 'LB' }),

  createEmptyPlayer('hea_1', 'bbl_hea', 'Xavier Bartlett', 'BOWLER', { isCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('hea_2', 'bbl_hea', 'Usman Khawaja', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('hea_3', 'bbl_hea', 'Marnus Labuschagne', 'BATTER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('hea_4', 'bbl_hea', 'Matt Renshaw', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('hea_5', 'bbl_hea', 'Michael Neser', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('hea_6', 'bbl_hea', 'Spencer Johnson', 'BOWLER', { bowlingStyle: 'LF' }),
  createEmptyPlayer('hea_7', 'bbl_hea', 'Tom Curran', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('hea_8', 'bbl_hea', 'Bevon Jacobs', 'BATTER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('hea_9', 'bbl_hea', 'Tim Robinson', 'BATTER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('hea_10', 'bbl_hea', 'Jimmy Peirson', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('hea_11', 'bbl_hea', 'Max Bryant', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('hea_12', 'bbl_hea', 'Matthew Kuhnemann', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('hea_13', 'bbl_hea', 'Mitchell Swepson', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('hea_14', 'bbl_hea', 'Nathan McSweeney', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('hea_15', 'bbl_hea', 'Will Prestwidge', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('hur_1', 'bbl_hur', 'Nathan Ellis', 'BOWLER', { isCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('hur_2', 'bbl_hur', 'Tim David', 'BATTER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('hur_3', 'bbl_hur', 'Ben McDermott', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('hur_4', 'bbl_hur', 'Riley Meredith', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('hur_5', 'bbl_hur', 'Mitchell Owen', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('hur_6', 'bbl_hur', 'Shai Hope', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('hur_7', 'bbl_hur', 'Rishad Hossain', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('hur_8', 'bbl_hur', 'Nikhil Chaudhary', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('hur_9', 'bbl_hur', 'Adam Zampa', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('hur_10', 'bbl_hur', 'Beau Webster', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('hur_11', 'bbl_hur', 'Jake Weatherald', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('hur_12', 'bbl_hur', 'Caleb Jewell', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('hur_13', 'bbl_hur', 'Matthew Wade', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('hur_14', 'bbl_hur', 'Billy Stanlake', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('hur_15', 'bbl_hur', 'Paddy Dooley', 'BOWLER', { bowlingStyle: 'SLA' }),

  createEmptyPlayer('ren_1', 'bbl_ren', 'Will Sutherland', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('ren_2', 'bbl_ren', 'Jake Fraser-McGurk', 'BATTER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('ren_3', 'bbl_ren', 'Jonny Bairstow', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ren_4', 'bbl_ren', 'Jason Behrendorff', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('ren_5', 'bbl_ren', 'Michael Bracewell', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('ren_6', 'bbl_ren', 'Josh Brown', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ren_7', 'bbl_ren', 'Chris Lynn', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ren_8', 'bbl_ren', 'Mustafizur Rahman', 'BOWLER', { isOverseas: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('ren_9', 'bbl_ren', 'Brendan Doggett', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('ren_10', 'bbl_ren', 'Ben Manenti', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ren_11', 'bbl_ren', 'Tom Rogers', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ren_12', 'bbl_ren', 'Kane Richardson', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ren_13', 'bbl_ren', 'Jonathan Wells', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ren_14', 'bbl_ren', 'Fergus O’Neill', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ren_15', 'bbl_ren', 'Tim Seifert', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),

  createEmptyPlayer('sta_1', 'bbl_sta', 'Marcus Stoinis', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sta_2', 'bbl_sta', 'Glenn Maxwell', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sta_3', 'bbl_sta', 'Finn Allen', 'BATTER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sta_4', 'bbl_sta', 'Hilton Cartwright', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sta_5', 'bbl_sta', 'Sam Harper', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sta_6', 'bbl_sta', 'Todd Murphy', 'BOWLER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sta_7', 'bbl_sta', 'Craig Overton', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('sta_8', 'bbl_sta', 'Jamie Overton', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('sta_9', 'bbl_sta', 'Peter Siddle', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sta_10', 'bbl_sta', 'Mitchell Swepson', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('sta_11', 'bbl_sta', 'Campbell Kellaway', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sta_12', 'bbl_sta', 'Beau Webster', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sta_13', 'bbl_sta', 'Scott Boland', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sta_14', 'bbl_sta', 'Tom Rogers', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sta_15', 'bbl_sta', 'Joel Paris', 'BOWLER', { bowlingStyle: 'LFM' }),

  createEmptyPlayer('sco_1', 'bbl_sco', 'Ashton Turner', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sco_2', 'bbl_sco', 'Mitchell Marsh', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('sco_3', 'bbl_sco', 'Ashton Agar', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('sco_4', 'bbl_sco', 'Cooper Connolly', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('sco_5', 'bbl_sco', 'Aaron Hardie', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sco_6', 'bbl_sco', 'Lance Morris', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sco_7', 'bbl_sco', 'Zak Crawley', 'BATTER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sco_8', 'bbl_sco', 'Aneurin Donald', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_9', 'bbl_sco', 'Calvin Harrison', 'BOWLER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('sco_10', 'bbl_sco', 'Mahli Beardman', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sco_11', 'bbl_sco', 'Joel Curtis', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_12', 'bbl_sco', 'Jhye Richardson', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sco_13', 'bbl_sco', 'Josh Inglis', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sco_14', 'bbl_sco', 'Andrew Tye', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sco_15', 'bbl_sco', 'Nick Hobson', 'BATTER', { bowlingStyle: 'RM' }),

  createEmptyPlayer('six_1', 'bbl_six', 'Steve Smith', 'BATTER', { isCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('six_2', 'bbl_six', 'Sean Abbott', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('six_3', 'bbl_six', 'Ben Dwarshuis', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('six_4', 'bbl_six', 'Josh Philippe', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('six_5', 'bbl_six', 'Tim Seifert', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('six_6', 'bbl_six', 'Chris Jordan', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('six_7', 'bbl_six', 'Jafer Chohan', 'BOWLER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('six_8', 'bbl_six', 'Jack Edwards', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('six_9', 'bbl_six', 'Jordan Silk', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('six_10', 'bbl_six', 'Hayden Kerr', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('six_11', 'bbl_six', 'Oliver Davies', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('six_12', 'bbl_six', 'Moises Henriques', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('six_13', 'bbl_six', 'Todd Murphy', 'BOWLER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('six_14', 'bbl_six', 'Kurtis Patterson', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('six_15', 'bbl_six', 'Mitchell Starc', 'BOWLER', { bowlingStyle: 'LF' }),

  createEmptyPlayer('thu_1', 'bbl_thu', 'Cameron Bancroft', 'BATTER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('thu_2', 'bbl_thu', 'Sam Billings', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('thu_3', 'bbl_thu', 'Trent Boult', 'BOWLER', { isOverseas: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('thu_4', 'bbl_thu', 'Lockie Ferguson', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('thu_5', 'bbl_thu', 'Chris Green', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('thu_6', 'bbl_thu', 'Matthew Gilkes', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('thu_7', 'bbl_thu', 'Ryan Hadley', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('thu_8', 'bbl_thu', 'Daniel Sams', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('thu_9', 'bbl_thu', 'Nathan McAndrew', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('thu_10', 'bbl_thu', 'Tanveer Sangha', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('thu_11', 'bbl_thu', 'Oliver Davies', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('thu_12', 'bbl_thu', 'David Warner', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('thu_13', 'bbl_thu', 'Jason Sangha', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('thu_14', 'bbl_thu', 'Liam Hatcher', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('thu_15', 'bbl_thu', 'Sam Konstas', 'BATTER', { bowlingStyle: 'RM' }),
];

const STARTER_PLAYERS: Player[] = [
  createEmptyPlayer('ind_1', 'team_ind', 'Shreyas Iyer', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('ind_2', 'team_ind', 'Abhishek Sharma', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ind_3', 'team_ind', 'Sanju Samson', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ind_4', 'team_ind', 'Vaibhav Sooryavanshi', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ind_5', 'team_ind', 'Ishan Kishan', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ind_6', 'team_ind', 'Tilak Varma', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ind_7', 'team_ind', 'Axar Patel', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('ind_8', 'team_ind', 'Shivam Dube', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ind_9', 'team_ind', 'Nitish Kumar Reddy', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ind_10', 'team_ind', 'Naman Dhir', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ind_11', 'team_ind', 'Arshdeep Singh', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('ind_12', 'team_ind', 'Bhuvneshwar Kumar', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ind_13', 'team_ind', 'Varun Chakaravarthy', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('ind_14', 'team_ind', 'Kuldeep Yadav', 'BOWLER', { bowlingStyle: 'LWS' }),
  createEmptyPlayer('ind_15', 'team_ind', 'Mayank Yadav', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('ind_16', 'team_ind', 'Prince Yadav', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('nz_1', 'team_nz', 'Mitchell Santner', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('nz_2', 'team_nz', 'Finn Allen', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('nz_3', 'team_nz', 'Tim Seifert', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('nz_4', 'team_nz', 'Devon Conway', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('nz_5', 'team_nz', 'Glenn Phillips', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('nz_6', 'team_nz', 'Daryl Mitchell', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('nz_7', 'team_nz', 'Mark Chapman', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('nz_8', 'team_nz', 'Michael Bracewell', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('nz_9', 'team_nz', 'Bevon Jacobs', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('nz_10', 'team_nz', 'Zak Foulkes', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nz_11', 'team_nz', 'Nathan Smith', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nz_12', 'team_nz', 'Matt Henry', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nz_13', 'team_nz', 'Lockie Ferguson', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('nz_14', 'team_nz', 'Adam Milne', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('nz_15', 'team_nz', 'Kyle Jamieson', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('nz_16', 'team_nz', 'Jacob Duffy', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('aus_1', 'team_aus', 'Mitchell Marsh', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('aus_2', 'team_aus', 'Travis Head', 'BATTER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('aus_3', 'team_aus', 'Josh Inglis', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('aus_4', 'team_aus', 'Glenn Maxwell', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('aus_5', 'team_aus', 'Marcus Stoinis', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('aus_6', 'team_aus', 'Tim David', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('aus_7', 'team_aus', 'Cameron Green', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('aus_8', 'team_aus', 'Matthew Short', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('aus_9', 'team_aus', 'Jake Fraser-McGurk', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('aus_10', 'team_aus', 'Pat Cummins', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('aus_11', 'team_aus', 'Mitchell Starc', 'BOWLER', { bowlingStyle: 'LF' }),
  createEmptyPlayer('aus_12', 'team_aus', 'Adam Zampa', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('aus_13', 'team_aus', 'Josh Hazlewood', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('aus_14', 'team_aus', 'Nathan Ellis', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('aus_15', 'team_aus', 'Spencer Johnson', 'BOWLER', { bowlingStyle: 'LF' }),

  createEmptyPlayer('eng_1', 'team_eng', 'Harry Brook', 'BATTER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('eng_2', 'team_eng', 'Phil Salt', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('eng_3', 'team_eng', 'Jos Buttler', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('eng_4', 'team_eng', 'Will Jacks', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('eng_5', 'team_eng', 'Liam Livingstone', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('eng_6', 'team_eng', 'Jacob Bethell', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('eng_7', 'team_eng', 'Sam Curran', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('eng_8', 'team_eng', 'Jamie Smith', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('eng_9', 'team_eng', 'Ben Duckett', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('eng_10', 'team_eng', 'Jofra Archer', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('eng_11', 'team_eng', 'Adil Rashid', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('eng_12', 'team_eng', 'Mark Wood', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('eng_13', 'team_eng', 'Reece Topley', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('eng_14', 'team_eng', 'Gus Atkinson', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('eng_15', 'team_eng', 'Brydon Carse', 'BOWLER', { bowlingStyle: 'RF' }),

  createEmptyPlayer('sa_1', 'team_sa', 'Aiden Markram', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sa_2', 'team_sa', 'Reeza Hendricks', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sa_3', 'team_sa', 'Heinrich Klaasen', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sa_4', 'team_sa', 'Tristan Stubbs', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sa_5', 'team_sa', 'David Miller', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sa_6', 'team_sa', 'Ryan Rickelton', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sa_7', 'team_sa', 'Marco Jansen', 'ALL_ROUNDER', { bowlingStyle: 'LF' }),
  createEmptyPlayer('sa_8', 'team_sa', 'Donovan Ferreira', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sa_9', 'team_sa', 'Patrick Kruger', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sa_10', 'team_sa', 'Kagiso Rabada', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sa_11', 'team_sa', 'Anrich Nortje', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sa_12', 'team_sa', 'Keshav Maharaj', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('sa_13', 'team_sa', 'Tabraiz Shamsi', 'BOWLER', { bowlingStyle: 'LWS' }),
  createEmptyPlayer('sa_14', 'team_sa', 'Gerald Coetzee', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sa_15', 'team_sa', 'Ottneil Baartman', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('wi_1', 'team_wi', 'Rovman Powell', 'BATTER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('wi_2', 'team_wi', 'Nicholas Pooran', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('wi_3', 'team_wi', 'Shai Hope', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('wi_4', 'team_wi', 'Brandon King', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('wi_5', 'team_wi', 'Shimron Hetmyer', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('wi_6', 'team_wi', 'Sherfane Rutherford', 'BATTER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('wi_7', 'team_wi', 'Andre Russell', 'ALL_ROUNDER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('wi_8', 'team_wi', 'Romario Shepherd', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('wi_9', 'team_wi', 'Roston Chase', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('wi_10', 'team_wi', 'Akeal Hosein', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('wi_11', 'team_wi', 'Gudakesh Motie', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('wi_12', 'team_wi', 'Alzarri Joseph', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('wi_13', 'team_wi', 'Shamar Joseph', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('wi_14', 'team_wi', 'Obed McCoy', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('wi_15', 'team_wi', 'Matthew Forde', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('pak_1', 'team_pak', 'Salman Ali Agha', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('pak_2', 'team_pak', 'Babar Azam', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('pak_3', 'team_pak', 'Mohammad Rizwan', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pak_4', 'team_pak', 'Fakhar Zaman', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('pak_5', 'team_pak', 'Saim Ayub', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('pak_6', 'team_pak', 'Usman Khan', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pak_7', 'team_pak', 'Iftikhar Ahmed', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('pak_8', 'team_pak', 'Shadab Khan', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('pak_9', 'team_pak', 'Jahandad Khan', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('pak_10', 'team_pak', 'Shaheen Shah Afridi', 'BOWLER', { bowlingStyle: 'LF' }),
  createEmptyPlayer('pak_11', 'team_pak', 'Naseem Shah', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('pak_12', 'team_pak', 'Haris Rauf', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('pak_13', 'team_pak', 'Abrar Ahmed', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('pak_14', 'team_pak', 'Abbas Afridi', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('pak_15', 'team_pak', 'Sufiyan Muqeem', 'BOWLER', { bowlingStyle: 'LWS' }),

  createEmptyPlayer('sl_1', 'team_sl', 'Charith Asalanka', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('sl_2', 'team_sl', 'Kusal Mendis', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('sl_3', 'team_sl', 'Pathum Nissanka', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sl_4', 'team_sl', 'Kusal Perera', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('sl_5', 'team_sl', 'Kamindu Mendis', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sl_6', 'team_sl', 'Avishka Fernando', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sl_7', 'team_sl', 'Wanindu Hasaranga', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('sl_8', 'team_sl', 'Dasun Shanaka', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('sl_9', 'team_sl', 'Dunith Wellalage', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('sl_10', 'team_sl', 'Maheesh Theekshana', 'BOWLER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('sl_11', 'team_sl', 'Matheesha Pathirana', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sl_12', 'team_sl', 'Nuwan Thushara', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('sl_13', 'team_sl', 'Dushmantha Chameera', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('sl_14', 'team_sl', 'Binura Fernando', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('sl_15', 'team_sl', 'Jeffrey Vandersay', 'BOWLER', { bowlingStyle: 'LB' }),

  createEmptyPlayer('afg_1', 'team_afg', 'Rashid Khan', 'BOWLER', { isCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('afg_2', 'team_afg', 'Rahmanullah Gurbaz', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('afg_3', 'team_afg', 'Ibrahim Zadran', 'BATTER', { isViceCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('afg_4', 'team_afg', 'Sediqullah Atal', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('afg_5', 'team_afg', 'Azmatullah Omarzai', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('afg_6', 'team_afg', 'Mohammad Nabi', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('afg_7', 'team_afg', 'Gulbadin Naib', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('afg_8', 'team_afg', 'Karim Janat', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('afg_9', 'team_afg', 'Mohammad Ishaq', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('afg_10', 'team_afg', 'Noor Ahmad', 'BOWLER', { bowlingStyle: 'LWS' }),
  createEmptyPlayer('afg_11', 'team_afg', 'Fazalhaq Farooqi', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('afg_12', 'team_afg', 'Naveen-ul-Haq', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('afg_13', 'team_afg', 'Mujeeb Ur Rahman', 'BOWLER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('afg_14', 'team_afg', 'AM Ghazanfar', 'BOWLER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('afg_15', 'team_afg', 'Fareed Ahmad', 'BOWLER', { bowlingStyle: 'LFM' }),

  createEmptyPlayer('ban_1', 'team_ban', 'Litton Das', 'WICKETKEEPER', { isCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ban_2', 'team_ban', 'Tanzid Hasan', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ban_3', 'team_ban', 'Towhid Hridoy', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ban_4', 'team_ban', 'Jaker Ali', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ban_5', 'team_ban', 'Parvez Hossain Emon', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('ban_6', 'team_ban', 'Shamim Hossain', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ban_7', 'team_ban', 'Mehidy Hasan Miraz', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('ban_8', 'team_ban', 'Mahedi Hasan', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ban_9', 'team_ban', 'Rishad Hossain', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('ban_10', 'team_ban', 'Taskin Ahmed', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('ban_11', 'team_ban', 'Mustafizur Rahman', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('ban_12', 'team_ban', 'Tanzim Hasan Sakib', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ban_13', 'team_ban', 'Shoriful Islam', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('ban_14', 'team_ban', 'Hasan Mahmud', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ban_15', 'team_ban', 'Nasum Ahmed', 'BOWLER', { bowlingStyle: 'SLA' }),

  createEmptyPlayer('ire_1', 'team_ire', 'Paul Stirling', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('ire_2', 'team_ire', 'Andrew Balbirnie', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ire_3', 'team_ire', 'Lorcan Tucker', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ire_4', 'team_ire', 'Harry Tector', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('ire_5', 'team_ire', 'Ross Adair', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ire_6', 'team_ire', 'Curtis Campher', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ire_7', 'team_ire', 'George Dockrell', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('ire_8', 'team_ire', 'Gareth Delany', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('ire_9', 'team_ire', 'Neil Rock', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('ire_10', 'team_ire', 'Mark Adair', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ire_11', 'team_ire', 'Josh Little', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('ire_12', 'team_ire', 'Barry McCarthy', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ire_13', 'team_ire', 'Craig Young', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('ire_14', 'team_ire', 'Ben White', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('ire_15', 'team_ire', 'Matthew Humphreys', 'BOWLER', { bowlingStyle: 'SLA' }),

  createEmptyPlayer('zim_1', 'team_zim', 'Sikandar Raza', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('zim_2', 'team_zim', 'Brian Bennett', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('zim_3', 'team_zim', 'Clive Madande', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('zim_4', 'team_zim', 'Tadiwanashe Marumani', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('zim_5', 'team_zim', 'Dion Myers', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('zim_6', 'team_zim', 'Ryan Burl', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('zim_7', 'team_zim', 'Wessly Madhevere', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('zim_8', 'team_zim', 'Tashinga Musekiwa', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('zim_9', 'team_zim', 'Jonathan Campbell', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('zim_10', 'team_zim', 'Blessing Muzarabani', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('zim_11', 'team_zim', 'Richard Ngarava', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('zim_12', 'team_zim', 'Wellington Masakadza', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('zim_13', 'team_zim', 'Trevor Gwandu', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('zim_14', 'team_zim', 'Tinotenda Maposa', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('zim_15', 'team_zim', 'Brandon Mavuta', 'BOWLER', { bowlingStyle: 'LB' }),

  ...ASSOCIATE_PLAYERS,

  createEmptyPlayer('rcb_1', 'ipl_rcb', 'Phil Salt', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('rcb_2', 'ipl_rcb', 'Virat Kohli', 'BATTER', { isViceCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('rcb_3', 'ipl_rcb', 'Rajat Patidar', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('rcb_4', 'ipl_rcb', 'Venkatesh Iyer', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('rcb_5', 'ipl_rcb', 'Devdutt Padikkal', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('rcb_6', 'ipl_rcb', 'Jitesh Sharma', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('rcb_7', 'ipl_rcb', 'Tim David', 'BATTER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('rcb_8', 'ipl_rcb', 'Krunal Pandya', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('rcb_9', 'ipl_rcb', 'Bhuvneshwar Kumar', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_10', 'ipl_rcb', 'Josh Hazlewood', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_11', 'ipl_rcb', 'Jacob Duffy', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_12', 'ipl_rcb', 'Romario Shepherd', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_13', 'ipl_rcb', 'Jacob Bethell', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('rcb_14', 'ipl_rcb', 'Nuwan Thushara', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_15', 'ipl_rcb', 'Jordan Cox', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('rcb_16', 'ipl_rcb', 'Yash Dayal', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('rcb_17', 'ipl_rcb', 'Suyash Sharma', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('rcb_18', 'ipl_rcb', 'Rasikh Salam', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_19', 'ipl_rcb', 'Swapnil Singh', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('rcb_20', 'ipl_rcb', 'Kanishk Chouhan', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('rcb_21', 'ipl_rcb', 'Abhinandan Singh', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rcb_22', 'ipl_rcb', 'Vicky Ostwal', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),

  createEmptyPlayer('gt_1', 'ipl_gt', 'Shubman Gill', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('gt_2', 'ipl_gt', 'Sai Sudharsan', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('gt_3', 'ipl_gt', 'Jos Buttler', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('gt_4', 'ipl_gt', 'Washington Sundar', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('gt_5', 'ipl_gt', 'Shahrukh Khan', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('gt_6', 'ipl_gt', 'Rahul Tewatia', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('gt_7', 'ipl_gt', 'Jason Holder', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('gt_8', 'ipl_gt', 'Rashid Khan', 'ALL_ROUNDER', { isViceCaptain: true, isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('gt_9', 'ipl_gt', 'Kagiso Rabada', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('gt_10', 'ipl_gt', 'Mohammed Siraj', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('gt_11', 'ipl_gt', 'Prasidh Krishna', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('gt_12', 'ipl_gt', 'Glenn Phillips', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('gt_13', 'ipl_gt', 'Tom Banton', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('gt_14', 'ipl_gt', 'Luke Wood', 'BOWLER', { isOverseas: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('gt_15', 'ipl_gt', 'Connor Esterhuizen', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('gt_16', 'ipl_gt', 'Sai Kishore', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('gt_17', 'ipl_gt', 'Arshad Khan', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('gt_18', 'ipl_gt', 'Anuj Rawat', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('gt_19', 'ipl_gt', 'Kumar Kushagra', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('gt_20', 'ipl_gt', 'Nishant Sindhu', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('gt_21', 'ipl_gt', 'Manav Suthar', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('gt_22', 'ipl_gt', 'Ishant Sharma', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('csk_1', 'ipl_csk', 'Ruturaj Gaikwad', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('csk_2', 'ipl_csk', 'Sanju Samson', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('csk_3', 'ipl_csk', 'Dewald Brevis', 'BATTER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('csk_4', 'ipl_csk', 'Shivam Dube', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('csk_5', 'ipl_csk', 'Matthew Short', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('csk_6', 'ipl_csk', 'MS Dhoni', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('csk_7', 'ipl_csk', 'Anshul Kamboj', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('csk_8', 'ipl_csk', 'Noor Ahmad', 'BOWLER', { isOverseas: true, bowlingStyle: 'LWS' }),
  createEmptyPlayer('csk_9', 'ipl_csk', 'Matt Henry', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('csk_10', 'ipl_csk', 'Khaleel Ahmed', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('csk_11', 'ipl_csk', 'Rahul Chahar', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('csk_12', 'ipl_csk', 'Nathan Ellis', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('csk_13', 'ipl_csk', 'Akeal Hosein', 'BOWLER', { isOverseas: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('csk_14', 'ipl_csk', 'Jamie Overton', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('csk_15', 'ipl_csk', 'Zak Foulkes', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('csk_16', 'ipl_csk', 'Sarfaraz Khan', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('csk_17', 'ipl_csk', 'Urvil Patel', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('csk_18', 'ipl_csk', 'Prashant Veer', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('csk_19', 'ipl_csk', 'Kartik Sharma', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('csk_20', 'ipl_csk', 'Mukesh Choudhary', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('csk_21', 'ipl_csk', 'Shreyas Gopal', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('csk_22', 'ipl_csk', 'Gurjapneet Singh', 'BOWLER', { bowlingStyle: 'LFM' }),

  createEmptyPlayer('mi_1', 'ipl_mi', 'Rohit Sharma', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('mi_2', 'ipl_mi', 'Ryan Rickelton', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('mi_3', 'ipl_mi', 'Suryakumar Yadav', 'BATTER', { isViceCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('mi_4', 'ipl_mi', 'Tilak Varma', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('mi_5', 'ipl_mi', 'Hardik Pandya', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('mi_6', 'ipl_mi', 'Will Jacks', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('mi_7', 'ipl_mi', 'Naman Dhir', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('mi_8', 'ipl_mi', 'Mitchell Santner', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('mi_9', 'ipl_mi', 'Deepak Chahar', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('mi_10', 'ipl_mi', 'Jasprit Bumrah', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('mi_11', 'ipl_mi', 'Trent Boult', 'BOWLER', { isOverseas: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('mi_12', 'ipl_mi', 'Quinton de Kock', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('mi_13', 'ipl_mi', 'Sherfane Rutherford', 'BATTER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('mi_14', 'ipl_mi', 'Allah Ghazanfar', 'BOWLER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('mi_15', 'ipl_mi', 'Corbin Bosch', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('mi_16', 'ipl_mi', 'Robin Minz', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('mi_17', 'ipl_mi', 'Shardul Thakur', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('mi_18', 'ipl_mi', 'Raj Angad Bawa', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('mi_19', 'ipl_mi', 'Mayank Markande', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('mi_20', 'ipl_mi', 'Ashwani Kumar', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('mi_21', 'ipl_mi', 'Atharva Ankolekar', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('mi_22', 'ipl_mi', 'Danish Malewar', 'BATTER', { bowlingStyle: 'OB' }),

  createEmptyPlayer('kkr_1', 'ipl_kkr', 'Ajinkya Rahane', 'BATTER', { isCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_2', 'ipl_kkr', 'Tim Seifert', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_3', 'ipl_kkr', 'Angkrish Raghuvanshi', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('kkr_4', 'ipl_kkr', 'Cameron Green', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('kkr_5', 'ipl_kkr', 'Rinku Singh', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('kkr_6', 'ipl_kkr', 'Ramandeep Singh', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_7', 'ipl_kkr', 'Sunil Narine', 'ALL_ROUNDER', { isViceCaptain: true, isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('kkr_8', 'ipl_kkr', 'Harshit Rana', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('kkr_9', 'ipl_kkr', 'Varun Chakaravarthy', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('kkr_10', 'ipl_kkr', 'Matheesha Pathirana', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('kkr_11', 'ipl_kkr', 'Vaibhav Arora', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('kkr_12', 'ipl_kkr', 'Finn Allen', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('kkr_13', 'ipl_kkr', 'Rachin Ravindra', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('kkr_14', 'ipl_kkr', 'Rovman Powell', 'BATTER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_15', 'ipl_kkr', 'Manish Pandey', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_16', 'ipl_kkr', 'Rahul Tripathi', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_17', 'ipl_kkr', 'Anukul Roy', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('kkr_18', 'ipl_kkr', 'Umran Malik', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('kkr_19', 'ipl_kkr', 'Akash Deep', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('kkr_20', 'ipl_kkr', 'Kartik Tyagi', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('kkr_21', 'ipl_kkr', 'Tejasvi Singh', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('kkr_22', 'ipl_kkr', 'Prashant Solanki', 'BOWLER', { bowlingStyle: 'LB' }),

  createEmptyPlayer('srh_1', 'ipl_srh', 'Travis Head', 'BATTER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('srh_2', 'ipl_srh', 'Abhishek Sharma', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('srh_3', 'ipl_srh', 'Ishan Kishan', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('srh_4', 'ipl_srh', 'Heinrich Klaasen', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('srh_5', 'ipl_srh', 'Nitish Kumar Reddy', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('srh_6', 'ipl_srh', 'Liam Livingstone', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('srh_7', 'ipl_srh', 'Aniket Verma', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('srh_8', 'ipl_srh', 'Pat Cummins', 'BOWLER', { isCaptain: true, isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('srh_9', 'ipl_srh', 'Harshal Patel', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('srh_10', 'ipl_srh', 'Mohammed Shami', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('srh_11', 'ipl_srh', 'Jaydev Unadkat', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('srh_12', 'ipl_srh', 'Kamindu Mendis', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('srh_13', 'ipl_srh', 'Brydon Carse', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('srh_14', 'ipl_srh', 'Eshan Malinga', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('srh_15', 'ipl_srh', 'Abhinav Manohar', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('srh_16', 'ipl_srh', 'Smaran Ravichandran', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('srh_17', 'ipl_srh', 'Salil Arora', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('srh_18', 'ipl_srh', 'Shivam Mavi', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('srh_19', 'ipl_srh', 'Zeeshan Ansari', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('srh_20', 'ipl_srh', 'Sakib Hussain', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('srh_21', 'ipl_srh', 'Krains Fuletra', 'ALL_ROUNDER', { bowlingStyle: 'LWS' }),
  createEmptyPlayer('srh_22', 'ipl_srh', 'Onkar Tarmale', 'BOWLER', { bowlingStyle: 'RFM' }),

  createEmptyPlayer('rr_1', 'ipl_rr', 'Yashasvi Jaiswal', 'BATTER', { isViceCaptain: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('rr_2', 'ipl_rr', 'Vaibhav Sooryavanshi', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('rr_3', 'ipl_rr', 'Dhruv Jurel', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('rr_4', 'ipl_rr', 'Riyan Parag', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('rr_5', 'ipl_rr', 'Shimron Hetmyer', 'BATTER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('rr_6', 'ipl_rr', 'Ravindra Jadeja', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('rr_7', 'ipl_rr', 'Sam Curran', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('rr_8', 'ipl_rr', 'Jofra Archer', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('rr_9', 'ipl_rr', 'Ravi Bishnoi', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('rr_10', 'ipl_rr', 'Tushar Deshpande', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rr_11', 'ipl_rr', 'Sandeep Sharma', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rr_12', 'ipl_rr', 'Nandre Burger', 'BOWLER', { isOverseas: true, bowlingStyle: 'LF' }),
  createEmptyPlayer('rr_13', 'ipl_rr', 'Kwena Maphaka', 'BOWLER', { isOverseas: true, bowlingStyle: 'LF' }),
  createEmptyPlayer('rr_14', 'ipl_rr', 'Adam Milne', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('rr_15', 'ipl_rr', 'Donovan Ferreira', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('rr_16', 'ipl_rr', 'Shubham Dubey', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('rr_17', 'ipl_rr', 'Yudhvir Singh', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rr_18', 'ipl_rr', 'Kuldeep Sen', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('rr_19', 'ipl_rr', 'Vignesh Puthur', 'BOWLER', { bowlingStyle: 'LWS' }),
  createEmptyPlayer('rr_20', 'ipl_rr', 'Sushant Mishra', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('rr_21', 'ipl_rr', 'Brijesh Sharma', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('rr_22', 'ipl_rr', 'Yash Raj Punia', 'BOWLER', { bowlingStyle: 'LB' }),

  createEmptyPlayer('dc_1', 'ipl_dc', 'KL Rahul', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('dc_2', 'ipl_dc', 'Pathum Nissanka', 'BATTER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('dc_3', 'ipl_dc', 'Abishek Porel', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('dc_4', 'ipl_dc', 'Tristan Stubbs', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('dc_5', 'ipl_dc', 'David Miller', 'BATTER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('dc_6', 'ipl_dc', 'Axar Patel', 'ALL_ROUNDER', { isCaptain: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('dc_7', 'ipl_dc', 'Ashutosh Sharma', 'BATTER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('dc_8', 'ipl_dc', 'Vipraj Nigam', 'ALL_ROUNDER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('dc_9', 'ipl_dc', 'Mitchell Starc', 'BOWLER', { isOverseas: true, bowlingStyle: 'LF' }),
  createEmptyPlayer('dc_10', 'ipl_dc', 'Kuldeep Yadav', 'BOWLER', { bowlingStyle: 'LWS' }),
  createEmptyPlayer('dc_11', 'ipl_dc', 'T. Natarajan', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('dc_12', 'ipl_dc', 'Lungi Ngidi', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('dc_13', 'ipl_dc', 'Dushmantha Chameera', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('dc_14', 'ipl_dc', 'Kyle Jamieson', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('dc_15', 'ipl_dc', 'Rehan Ahmed', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('dc_16', 'ipl_dc', 'Nitish Rana', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('dc_17', 'ipl_dc', 'Karun Nair', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('dc_18', 'ipl_dc', 'Sameer Rizvi', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('dc_19', 'ipl_dc', 'Mukesh Kumar', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('dc_20', 'ipl_dc', 'Auqib Dar', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('dc_21', 'ipl_dc', 'Prithvi Shaw', 'BATTER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('dc_22', 'ipl_dc', 'Ajay Mandal', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),

  createEmptyPlayer('pbks_1', 'ipl_pbks', 'Priyansh Arya', 'BATTER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('pbks_2', 'ipl_pbks', 'Prabhsimran Singh', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pbks_3', 'ipl_pbks', 'Shreyas Iyer', 'BATTER', { isCaptain: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('pbks_4', 'ipl_pbks', 'Nehal Wadhera', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('pbks_5', 'ipl_pbks', 'Marcus Stoinis', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pbks_6', 'ipl_pbks', 'Shashank Singh', 'ALL_ROUNDER', { isViceCaptain: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pbks_7', 'ipl_pbks', 'Marco Jansen', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'LF' }),
  createEmptyPlayer('pbks_8', 'ipl_pbks', 'Azmatullah Omarzai', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('pbks_9', 'ipl_pbks', 'Harpreet Brar', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('pbks_10', 'ipl_pbks', 'Arshdeep Singh', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('pbks_11', 'ipl_pbks', 'Yuzvendra Chahal', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('pbks_12', 'ipl_pbks', 'Lockie Ferguson', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('pbks_13', 'ipl_pbks', 'Xavier Bartlett', 'BOWLER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('pbks_14', 'ipl_pbks', 'Mitch Owen', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pbks_15', 'ipl_pbks', 'Cooper Connolly', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'SLA' }),
  createEmptyPlayer('pbks_16', 'ipl_pbks', 'Ben Dwarshuis', 'BOWLER', { isOverseas: true, bowlingStyle: 'LFM' }),
  createEmptyPlayer('pbks_17', 'ipl_pbks', 'Vishnu Vinod', 'WICKETKEEPER', { isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('pbks_18', 'ipl_pbks', 'Vijaykumar Vyshak', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('pbks_19', 'ipl_pbks', 'Yash Thakur', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('pbks_20', 'ipl_pbks', 'Suryansh Shedge', 'ALL_ROUNDER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('pbks_21', 'ipl_pbks', 'Musheer Khan', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('pbks_22', 'ipl_pbks', 'Pravin Dubey', 'BOWLER', { bowlingStyle: 'LB' }),

  createEmptyPlayer('lsg_1', 'ipl_lsg', 'Mitchell Marsh', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'RFM' }),
  createEmptyPlayer('lsg_2', 'ipl_lsg', 'Aiden Markram', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('lsg_3', 'ipl_lsg', 'Nicholas Pooran', 'WICKETKEEPER', { isViceCaptain: true, isWicketkeeper: true, isOverseas: true, bowlingStyle: 'OB' }),
  createEmptyPlayer('lsg_4', 'ipl_lsg', 'Rishabh Pant', 'WICKETKEEPER', { isCaptain: true, isWicketkeeper: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('lsg_5', 'ipl_lsg', 'Ayush Badoni', 'ALL_ROUNDER', { bowlingStyle: 'OB' }),
  createEmptyPlayer('lsg_6', 'ipl_lsg', 'Abdul Samad', 'BATTER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('lsg_7', 'ipl_lsg', 'Shahbaz Ahmed', 'ALL_ROUNDER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('lsg_8', 'ipl_lsg', 'Mayank Yadav', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('lsg_9', 'ipl_lsg', 'Mohammed Shami', 'BOWLER', { bowlingStyle: 'RF' }),
  createEmptyPlayer('lsg_10', 'ipl_lsg', 'Avesh Khan', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('lsg_11', 'ipl_lsg', 'Digvesh Rathi', 'BOWLER', { bowlingStyle: 'LB' }),
  createEmptyPlayer('lsg_12', 'ipl_lsg', 'Wanindu Hasaranga', 'ALL_ROUNDER', { isOverseas: true, bowlingStyle: 'LB' }),
  createEmptyPlayer('lsg_13', 'ipl_lsg', 'Anrich Nortje', 'BOWLER', { isOverseas: true, bowlingStyle: 'RF' }),
  createEmptyPlayer('lsg_14', 'ipl_lsg', 'Josh Inglis', 'WICKETKEEPER', { isWicketkeeper: true, isOverseas: true, bowlingStyle: 'RM' }),
  createEmptyPlayer('lsg_15', 'ipl_lsg', 'Mohsin Khan', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('lsg_16', 'ipl_lsg', 'Prince Yadav', 'BOWLER', { bowlingStyle: 'RFM' }),
  createEmptyPlayer('lsg_17', 'ipl_lsg', 'Arjun Tendulkar', 'ALL_ROUNDER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('lsg_18', 'ipl_lsg', 'Arshin Kulkarni', 'ALL_ROUNDER', { bowlingStyle: 'RM' }),
  createEmptyPlayer('lsg_19', 'ipl_lsg', 'M. Siddharth', 'BOWLER', { bowlingStyle: 'SLA' }),
  createEmptyPlayer('lsg_20', 'ipl_lsg', 'Akash Singh', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('lsg_21', 'ipl_lsg', 'Naman Tiwari', 'BOWLER', { bowlingStyle: 'LFM' }),
  createEmptyPlayer('lsg_22', 'ipl_lsg', 'Himmat Singh', 'BATTER', { bowlingStyle: 'OB' }),

  ...BBL_PLAYERS,
];

let seedingPromise: Promise<void> | null = null;

export function seedInitialDataIfEmpty(): Promise<void> {
  if (seedingPromise) return seedingPromise;
  seedingPromise = runSeed().finally(() => {
    seedingPromise = null;
  });
  return seedingPromise;
}

async function runSeed(): Promise<void> {
  const deletedIds = getDeletedPlayerIds();

  await db.transaction('rw', db.teams, db.players, db.matches, async () => {
    const existingTeams = await db.teams.toArray();
    const existingTeamIds = new Set(existingTeams.map((t) => t.id));

    // 1. Additively seed any missing starter teams without overwriting existing team edits
    const missingTeams = STARTER_TEAMS.filter(
      (t) => !existingTeamIds.has(t.id)
    );
    if (missingTeams.length > 0) {
      await db.teams.bulkAdd(missingTeams);
    }

    // Backfill `isTestNation` only where undefined
    for (const t of existingTeams) {
      const isFranchise =
        t.category === 'IPL' ||
        t.category === 'BBL' ||
        t.id.startsWith('ipl_') ||
        t.id.startsWith('bbl_');
      if (!isFranchise && t.isTestNation === undefined) {
        await db.teams.update(t.id, {
          isTestNation: !ASSOCIATE_TEAM_IDS.has(t.id),
        });
      }
    }

    // 2. Load existing players & deduplicate any accidental duplicates (keeping higher progress)
    const rawPlayers = await db.players.toArray();
    const byId = new Map<string, Player>();
    const duplicateIdsToRemove: string[] = [];

    for (const p of rawPlayers) {
      const prev = byId.get(p.id);
      if (!prev) {
        byId.set(p.id, structuredClone(p));
      } else {
        if (getPlayerProgressScore(p) > getPlayerProgressScore(prev)) {
          duplicateIdsToRemove.push(prev.id);
          byId.set(p.id, structuredClone(p));
        } else {
          duplicateIdsToRemove.push(p.id);
        }
      }
    }

    // Deduplicate identical [teamId + normalizedName] rows while preserving highest progress
    const byTeamAndName = new Map<string, Player>();
    for (const p of Array.from(byId.values())) {
      const key = `${p.teamId}::${normalizePlayerName(p.name)}`;
      const existing = byTeamAndName.get(key);
      if (!existing) {
        byTeamAndName.set(key, p);
      } else {
        const keepNew =
          getPlayerProgressScore(p) > getPlayerProgressScore(existing);
        const winner = keepNew ? p : existing;
        const loser = keepNew ? existing : p;
        byTeamAndName.set(key, winner);
        byId.delete(loser.id);
        duplicateIdsToRemove.push(loser.id);
      }
    }

    if (duplicateIdsToRemove.length > 0) {
      await db.players.bulkDelete(duplicateIdsToRemove);
    }

    // 3. Additively insert missing starter players (never overwriting existing players or re-inserting deleted IDs)
    const playersToAdd: Player[] = [];
    for (const starter of STARTER_PLAYERS) {
      if (byId.has(starter.id)) continue;
      if (deletedIds.has(starter.id)) continue;
      const teamNameKey = `${starter.teamId}::${normalizePlayerName(
        starter.name
      )}`;
      if (byTeamAndName.has(teamNameKey)) continue;

      const fresh = structuredClone(starter);
      byId.set(fresh.id, fresh);
      byTeamAndName.set(teamNameKey, fresh);
      playersToAdd.push(fresh);
    }

    if (playersToAdd.length > 0) {
      await db.players.bulkAdd(playersToAdd);
    }

    // Backfill optional metadata without touching stats or user-added players
    const metaUpdates: Player[] = [];
    for (const p of byId.values()) {
      let changed = false;
      if (!p.formats) {
        const isFranchise =
          p.teamId.startsWith('ipl_') || p.teamId.startsWith('bbl_');
        const isAssociate = ASSOCIATE_TEAM_IDS.has(p.teamId);
        p.formats = isFranchise
          ? ['T20']
          : isAssociate
          ? ['T20', 'ODI']
          : ['T20', 'ODI', 'TEST'];
        changed = true;
      }
      if (!p.formatStats) {
        p.formatStats = {};
        changed = true;
      }
      if (!p.leagueStats) {
        p.leagueStats = {};
        changed = true;
      }
      if (p.totalMatches === undefined) {
        p.totalMatches = 0;
        changed = true;
      }
      if (changed) metaUpdates.push(p);
    }
    if (metaUpdates.length > 0) {
      await db.players.bulkPut(metaUpdates);
    }

    // 4. Rebuild stats from completed/tied matches if not yet populated
    const anyHasLeagueStats = Array.from(byId.values()).some(
      (p) => p.leagueStats && Object.keys(p.leagueStats).length > 0
    );
    const anyHasTotalMatches = Array.from(byId.values()).some(
      (p) => (p.totalMatches ?? 0) > 0
    );

    if (!anyHasLeagueStats && !anyHasTotalMatches) {
      const completedMatches = await db.matches
        .filter((m) => m.status === 'COMPLETED' || m.status === 'TIED')
        .toArray();

      if (completedMatches.length > 0) {
        for (const p of byId.values()) {
          p.batting = createEmptyBattingStats();
          p.bowling = createEmptyBowlingStats();
          p.formatStats = {};
          p.leagueStats = {};
          p.totalMatches = 0;
        }

        completedMatches.sort((a, b) => a.createdAt - b.createdAt);
        for (const m of completedMatches) {
          accumulateMatchIntoPlayerStats(byId, m);
        }
        await db.players.bulkPut(Array.from(byId.values()));
      }
    }
  });
}

// ================= FULL DATABASE JSON BACKUP & RESTORE =================
export interface DatabaseBackupPayload {
  version: number;
  exportedAt: string;
  teams: Team[];
  players: Player[];
  matches: Match[];
  ballEvents: BallEvent[];
  tournaments: Tournament[];
}

export async function exportDatabaseBackupJson(): Promise<string> {
  const [teams, players, matches, ballEvents, tournaments] = await Promise.all([
    db.teams.toArray(),
    db.players.toArray(),
    db.matches.toArray(),
    db.ballEvents.toArray(),
    db.tournaments.toArray(),
  ]);

  const payload: DatabaseBackupPayload = {
    version: 3,
    exportedAt: new Date().toISOString(),
    teams,
    players,
    matches,
    ballEvents,
    tournaments,
  };

  return JSON.stringify(payload, null, 2);
}

export async function importDatabaseBackupJson(
  rawJson: string
): Promise<{
  teamsCount: number;
  playersCount: number;
  matchesCount: number;
  tournamentsCount: number;
}> {
  const parsed = JSON.parse(rawJson) as Partial<DatabaseBackupPayload>;
  if (
    !Array.isArray(parsed.teams) ||
    !Array.isArray(parsed.players) ||
    !Array.isArray(parsed.matches) ||
    !Array.isArray(parsed.ballEvents) ||
    !Array.isArray(parsed.tournaments)
  ) {
    throw new Error(
      'Invalid backup file: missing teams, players, matches, ballEvents, or tournaments.'
    );
  }

  const cleanedBalls: BallEvent[] = parsed.ballEvents.map((ev) => {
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
        db.teams.bulkPut(parsed.teams!),
        db.players.bulkPut(parsed.players!),
        db.matches.bulkPut(parsed.matches!),
        db.ballEvents.bulkAdd(cleanedBalls),
        db.tournaments.bulkPut(parsed.tournaments!),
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