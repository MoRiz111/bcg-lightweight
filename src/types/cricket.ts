export type MatchFormat = 'T20' | 'ODI' | 'TEST';
export type FranchiseLeague = 'IPL' | 'BBL';

export type PlayerRole =
  | 'BATTER'
  | 'BATTING_ALL_ROUNDER'
  | 'BOWLING_ALL_ROUNDER'
  | 'ALL_ROUNDER'
  | 'WICKETKEEPER'
  | 'BOWLER';

export type DismissalType =
  | 'BOWLED'
  | 'CAUGHT'
  | 'LBW'
  | 'RUN_OUT'
  | 'STUMPED'
  | 'HIT_WICKET';

export type ExtrasType = 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE' | null;

export type BowlingStyle =
  | 'RF'
  | 'RFM'
  | 'RM'
  | 'LF'
  | 'LFM'
  | 'LM'
  | 'OB'
  | 'LB'
  | 'SLA'
  | 'LWS';

export type DrsReason =
  | 'LBW'
  | 'CAUGHT_BEHIND'
  | 'LEG_BYE_LBW'
  | 'WIDE_EDGE';

export type DrsVerdict = 'OVERTURNED' | 'UMPIRES_CALL' | 'STRUCK_DOWN';

export interface DrsReviewEvent {
  reviewingTeamId: string;
  reviewingTeamShortName?: string;
  reviewingSide: 'BATTING' | 'BOWLING';
  reason: DrsReason;
  verdict: DrsVerdict;
  reviewRetained: boolean;
  reviewsRemainingAfter: number;
  summaryText: string;
}

export interface PlayerBattingStats {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  notOuts: number;
  highest: number;
  thirties: number;
  fifties: number;
  hundreds: number;
  twoHundreds: number;
}

export interface PlayerBowlingStats {
  runsConceded: number;
  overs: number;
  ballsBowled: number;
  maidens: number;
  wickets: number;
}

export interface FormatCareerStats {
  matches: number;
  batting: PlayerBattingStats;
  bowling: PlayerBowlingStats;
}

export interface Player {
  id: string;
  teamId: string;
  name: string;
  role: PlayerRole;
  bowlingStyle?: BowlingStyle;
  isCaptain?: boolean;
  isViceCaptain?: boolean;
  isWicketkeeper?: boolean;
  isOverseas?: boolean;
  formats?: MatchFormat[];
  formatStats?: Partial<Record<MatchFormat, FormatCareerStats>>;
  leagueStats?: Partial<Record<FranchiseLeague, FormatCareerStats>>;
  totalMatches?: number;
  batting: PlayerBattingStats;
  bowling: PlayerBowlingStats;
}

export interface FormatLeadership {
  captainId: string;
  viceCaptainId: string;
  wicketkeeperId?: string;
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  category?: 'INTERNATIONAL' | 'IPL' | 'BBL';
  isTestNation?: boolean;
  captainId?: string;
  viceCaptainId?: string;
  wicketkeeperId?: string;
  formatLeadership?: Partial<Record<MatchFormat, FormatLeadership>>;
}

export interface Extras {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  total: number;
}

export interface BatterInningsCard {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText?: string;
}

export interface BowlerInningsCard {
  playerId: string;
  name: string;
  overs: number;
  ballsBowled: number;
  maidens: number;
  runsConceded: number;
  wickets: number;
  currentOverRuns: number;
}

export interface Innings {
  inningsNumber: 1 | 2 | 3 | 4;
  battingTeamId: string;
  bowlingTeamId: string;
  runs: number;
  wickets: number;
  overs: number;
  ballsInCurrentOver: number;
  wicketsTakenInBowling?: number;
  target?: number;
  extras: Extras;
  battingDrsRemaining: number;
  bowlingDrsRemaining: number;
  battingCard: Record<string, BatterInningsCard>;
  bowlingCard: Record<string, BowlerInningsCard>;
  battingOrder: string[];
  bowlingOrder: string[];
  activeWicketkeeperId: string;
  standInReturnKeeperId?: string;
  isDeclared?: boolean;
}

export interface BallEvent {
  id?: number;
  matchId: string;
  inningsNumber: number;
  over: number;
  ball: number;
  batsmanId: string;
  bowlerId: string;
  runs: number;
  extrasType: ExtrasType;
  extraRuns: number;
  isWicket: boolean;
  dismissalType?: DismissalType;
  fielderId?: string;
  isFreeHit: boolean;
  drsReview?: DrsReviewEvent;
  drsOverturned?: boolean;
  milestoneText?: string;
  commentary: string;
  timestamp: number;
}

export interface PendingMatchTransition {
  type: 'INNINGS_BREAK' | 'MATCH_END';
  title: string;
  subtitle: string;
  nextInningsNumber?: 2 | 3 | 4;
  nextTarget?: number;
  finalStatus?: 'COMPLETED' | 'TIED';
  finalResult?: string;
}

export interface MatchState {
  strikerId: string;
  nonStrikerId: string;
  currentBowlerId: string;
  previousBowlerId?: string;
  currentOver: number;
  currentBall: number;
  totalRuns: number;
  wickets: number;
  target?: number;
  innings: 1 | 2 | 3 | 4;
  isFreeHit: boolean;
  isSuperOver: boolean;
  superOverCount: number;
  lastBallOutcome: string;
  lastDrsEvent?: DrsReviewEvent | null;
  lastMilestone?: string | null;
  pendingTransition?: PendingMatchTransition | null;

  // Test Match 5-Day & Dynamic Over-Rate Tracking
  currentDay?: number;
  dayOversBowled?: number;
  dayOversTarget?: number;
  dayBaseOversTarget?: number;
  totalMatchOvers?: number;
  dayPaceBalls?: number;
  daySpinBalls?: number;
  dayDelayOvers?: number;
  dayAppliedPaceAdjust?: number;
  stumpsNotification?: string | null;
}

export interface Match {
  id: string;
  tournamentId?: string;
  fixtureId?: string;
  format: MatchFormat;
  teamAId: string;
  teamBId: string;
  captainAId?: string;
  captainBId?: string;
  playingXIA: string[];
  playingXIB: string[];
  openingBowlersA: [string, string];
  openingBowlersB: [string, string];
  wicketkeeperAId: string;
  wicketkeeperBId: string;
  tossSummary?: string;
  totalOvers: number;
  allowSuperOver: boolean;
  infiniteSuperOvers: boolean;
  status: 'SETUP' | 'LIVE' | 'COMPLETED' | 'TIED';
  result?: string;
  autoPlayerOfTheMatchId?: string;
  playerOfTheMatchId?: string;
  playerOfTheMatchSummary?: string;
  state: MatchState;
  inningsList: Innings[];
  createdAt: number;
}

export interface PointsTableEntry {
  teamId: string;
  group?: string;
  matchesPlayed: number;
  wins: number;
  losses: number;
  ties: number;
  draws?: number;
  points: number;
  pointsContested?: number;
  pct?: number;
  runsScored: number;
  oversFaced: number;
  wicketsLost?: number;
  runsConceded: number;
  oversBowled: number;
  wicketsTaken?: number;
  netRunRate: number;
}

export type TournamentStage =
  | 'GROUP'
  | 'WTC_SERIES'
  | 'BILATERAL'
  | 'SEMI_FINAL'
  | 'QUALIFIER_1'
  | 'ELIMINATOR'
  | 'QUALIFIER_2'
  | 'QUALIFIER'
  | 'KNOCKOUT'
  | 'CHALLENGER'
  | 'FINAL';

export interface TournamentFixture {
  id: string;
  matchNumber: number;
  stage: TournamentStage;
  group?: string;
  seriesId?: string;
  seriesLabel?: string;
  teamAId: string;
  teamBId: string;
  matchId?: string;
  status: 'UPCOMING' | 'LIVE' | 'COMPLETED';
  winnerTeamId?: string;
  loserTeamId?: string;
  result?: string;
}

export interface WtcSeriesRecord {
  id: string;
  name: string;
  teamAId: string;
  teamBId: string;
  numTests: number;
  linkedBilateralTournamentId?: string;
  autoManOfTheSeriesId?: string;
  manOfTheSeriesId?: string;
  manOfTheSeriesSummary?: string;
}

export interface Tournament {
  id: string;
  name: string;
  formatType:
    | 'IPL'
    | 'BBL'
    | 'WTC'
    | 'ODI_WC_2023'
    | 'T20_WC_2026'
    | 'BILATERAL'
    | 'CUSTOM';
  matchFormat: MatchFormat;
  teamIds: string[];
  fixtures: TournamentFixture[];
  wtcSeriesList?: WtcSeriesRecord[];
  pointsTable: PointsTableEntry[];
  championTeamId?: string;
  seriesResultText?: string;
  autoManOfTheSeriesId?: string;
  manOfTheSeriesId?: string;
  manOfTheSeriesSummary?: string;
  status: 'ACTIVE' | 'COMPLETED';
  createdAt: number;
}