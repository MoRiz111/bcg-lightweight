import { useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyPlayer, db } from '../db/database';
import {
  buildBalancedPlayingXI,
  playFirstInnings,
  simulateCurrentDay,
  simulateFullMatch,
  startQuickMatch,
} from '../engine/matchEngine';
import type { FixtureLineupOverrides } from '../engine/tournamentEngine';
import type {
  Match,
  MatchFormat,
  Player,
  PlayerRole,
  Team,
  Tournament,
} from '../types/cricket';
import { TeamLogo } from './TeamLogo';
import {
  buildPlayerTournamentHistory,
  type PlayerMatchPerformance,
} from './TournamentStats';

export interface FixtureSetupContext {
  title: string;
  teamAId: string;
  teamBId: string;
  format: MatchFormat;
  tournament: Tournament & { squadByTeamId?: Record<string, string[]> };
  tournamentMatches: Match[];
  isKnockout?: boolean;
  allowGroupTie?: boolean;
  onSimFirstInningsWithXI: (overrides: FixtureLineupOverrides) => Promise<void>;
  onQuickSimWithXI: (overrides: FixtureLineupOverrides) => Promise<void>;
  onStartLiveWithXI: (overrides: FixtureLineupOverrides) => Promise<void>;
}

interface MatchSetupProps {
  teams: Team[];
  players: Player[];
  defaultFormat: MatchFormat;
  fixtureContext?: FixtureSetupContext;
  onMatchStarted: (matchId: string) => void;
  onCancel: () => void;
}

interface XiImportResult {
  selectedIds: string[];
  matchedCount: number;
  missingNames: string[];
}

function normalizeXiName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolvePlayingXiFromJson(
  rawJson: string,
  team: Team | undefined,
  teamSquad: Player[],
  side: 'A' | 'B'
): XiImportResult {
  const parsed: unknown = JSON.parse(rawJson);
  const byId = new Map(teamSquad.map((p) => [p.id, p]));
  const byName = new Map(teamSquad.map((p) => [normalizeXiName(p.name), p]));

  let tokens: string[] = [];
  const backupIdToName = new Map<string, string>();

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as {
      teamA?: string[];
      teamB?: string[];
      players?: Array<{ id?: string; name?: string }>;
      matches?: Array<{ playingXIA?: string[]; playingXIB?: string[] }>;
    };

    if (Array.isArray(obj.players)) {
      for (const p of obj.players) {
        if (p?.id && p?.name) backupIdToName.set(p.id, p.name);
      }
    }

    if (side === 'A' && Array.isArray(obj.teamA)) tokens = obj.teamA;
    else if (side === 'B' && Array.isArray(obj.teamB)) tokens = obj.teamB;
    else if (Array.isArray(obj.matches) && obj.matches[0]) {
      tokens =
        (side === 'A' ? obj.matches[0].playingXIA : obj.matches[0].playingXIB) ??
        [];
    } else if (Array.isArray(obj.players)) {
      tokens = obj.players.map((p) => p.id ?? p.name ?? '').filter(Boolean);
    }
  } else if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (typeof first === 'string') {
      tokens = parsed as string[];
    } else if (first && typeof first === 'object' && team) {
      const entries = parsed as Array<{
        teamId?: string;
        shortName?: string;
        teamName?: string;
        players?: Array<{ id?: string; name?: string }>;
      }>;
      const matchEntry =
        entries.find((e) => e.teamId && e.teamId === team.id) ??
        entries.find(
          (e) =>
            e.shortName &&
            e.shortName.toLowerCase() === team.shortName.toLowerCase()
        ) ??
        entries.find(
          (e) =>
            e.teamName &&
            e.teamName.toLowerCase() === team.name.toLowerCase()
        );
      tokens = (matchEntry?.players ?? [])
        .map((p) => p.id ?? p.name ?? '')
        .filter(Boolean);
    }
  }

  const selectedIds: string[] = [];
  const seen = new Set<string>();
  const missingNames: string[] = [];

  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    const translatedName = backupIdToName.get(trimmed);
    const player =
      byId.get(trimmed) ??
      (translatedName ? byName.get(normalizeXiName(translatedName)) : undefined) ??
      byName.get(normalizeXiName(trimmed));

    if (!player) {
      missingNames.push(translatedName ?? trimmed);
      continue;
    }
    if (seen.has(player.id)) continue;

    seen.add(player.id);
    selectedIds.push(player.id);
    if (selectedIds.length === 11) break;
  }

  return {
    selectedIds,
    matchedCount: selectedIds.length,
    missingNames,
  };
}

const SAMPLE_JSON_TEMPLATE = `{
  "name": "Netherlands",
  "shortName": "NED",
  "players": [
    { "name": "Scott Edwards", "role": "WICKETKEEPER", "isCaptain": true, "isWicketkeeper": true, "bowlingStyle": "RM" },
    { "name": "Max O'Dowd", "role": "BATTER", "bowlingStyle": "OB" },
    { "name": "Vikramjit Singh", "role": "BATTING_ALL_ROUNDER", "bowlingStyle": "RM" },
    { "name": "Bas de Leede", "role": "ALL_ROUNDER", "bowlingStyle": "RFM" },
    { "name": "Sybrand Engelbrecht", "role": "BATTER", "bowlingStyle": "OB" },
    { "name": "Teja Nidamanuru", "role": "BATTER", "bowlingStyle": "OB" },
    { "name": "Logan van Beek", "role": "BOWLING_ALL_ROUNDER", "bowlingStyle": "RFM" },
    { "name": "Tim Pringle", "role": "BOWLER", "bowlingStyle": "SLA" },
    { "name": "Roelof van der Merwe", "role": "ALL_ROUNDER", "bowlingStyle": "SLA" },
    { "name": "Paul van Meekeren", "role": "BOWLER", "bowlingStyle": "RFM" },
    { "name": "Vivian Kingma", "role": "BOWLER", "bowlingStyle": "RFM" }
  ]
}`;

function shortRoleLabel(role: PlayerRole): string {
  switch (role) {
    case 'BATTING_ALL_ROUNDER':
      return 'BAT-AR';
    case 'BOWLING_ALL_ROUNDER':
      return 'BOWL-AR';
    case 'ALL_ROUNDER':
      return 'AR';
    case 'WICKETKEEPER':
      return 'WK';
    case 'BOWLER':
      return 'BOWL';
    default:
      return 'BAT';
  }
}

export function MatchSetup({
  teams,
  players,
  defaultFormat,
  fixtureContext,
  onMatchStarted,
  onCancel,
}: MatchSetupProps) {
  const isFixtureMode = Boolean(fixtureContext);

  const [format, setFormat] = useState<MatchFormat>(
    fixtureContext?.format ?? defaultFormat
  );
  const [teamAId, setTeamAId] = useState<string>(
    fixtureContext?.teamAId ?? teams[0]?.id ?? ''
  );
  const [teamBId, setTeamBId] = useState<string>(
    fixtureContext?.teamBId ?? teams[1]?.id ?? teams[0]?.id ?? ''
  );

  const [showAllMatchForm, setShowAllMatchForm] = useState<boolean>(false);
  const [inspectedBenchPlayerId, setInspectedBenchPlayerId] = useState<
    string | null
  >(null);

  const [tossSummary, setTossSummary] = useState<string | null>(null);
  const [isFlippingToss, setIsFlippingToss] = useState(false);
  const [simActionLabel, setSimActionLabel] = useState<string | null>(null);
  const [xiImportNotice, setXiImportNotice] = useState<string | null>(null);

  const [xiA, setXiA] = useState<string[]>([]);
  const [xiB, setXiB] = useState<string[]>([]);

  const [captainA, setCaptainA] = useState<string>('');
  const [captainB, setCaptainB] = useState<string>('');

  const [openBowlersA, setOpenBowlersA] = useState<[string, string]>(['', '']);
  const [openBowlersB, setOpenBowlersB] = useState<[string, string]>(['', '']);
  const [keeperA, setKeeperA] = useState<string>('');
  const [keeperB, setKeeperB] = useState<string>('');

  const skipNextResetRef = useRef(false);
  const xiFileRefA = useRef<HTMLInputElement | null>(null);
  const xiFileRefB = useRef<HTMLInputElement | null>(null);

  const [selectedActionPlayerA, setSelectedActionPlayerA] = useState<
    string | null
  >(null);
  const [swapSourceA, setSwapSourceA] = useState<string | null>(null);

  const [selectedActionPlayerB, setSelectedActionPlayerB] = useState<
    string | null
  >(null);
  const [swapSourceB, setSwapSourceB] = useState<string | null>(null);

  const [superOverMode, setSuperOverMode] = useState<
    'NONE' | 'SINGLE' | 'INFINITE'
  >(
    (fixtureContext?.format ?? defaultFormat) === 'TEST'
      ? 'NONE'
      : fixtureContext?.isKnockout
      ? 'INFINITE'
      : fixtureContext?.allowGroupTie
      ? 'NONE'
      : 'SINGLE'
  );

  const [showImport, setShowImport] = useState(false);
  const [jsonInput, setJsonInput] = useState(SAMPLE_JSON_TEMPLATE);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);

  const teamsMap = useMemo(
    () => Object.fromEntries(teams.map((t) => [t.id, t])),
    [teams]
  );

  const teamAObj = teamsMap[teamAId];
  const teamBObj = teamsMap[teamBId];

  const isTeamAIpl =
    teamAObj?.category === 'IPL' || teamAId.startsWith('ipl_');
  const isTeamBIpl =
    teamBObj?.category === 'IPL' || teamBId.startsWith('ipl_');
  const isTeamABbl =
    teamAObj?.category === 'BBL' || teamAId.startsWith('bbl_');
  const isTeamBBbl =
    teamBObj?.category === 'BBL' || teamBId.startsWith('bbl_');

  const maxOverseasA = isTeamAIpl ? 4 : isTeamABbl ? 3 : undefined;
  const maxOverseasB = isTeamBIpl ? 4 : isTeamBBbl ? 3 : undefined;

  const resolveRestrictedSquad = (tid: string, allTeamPlayers: Player[]) => {
    const restrictedIds = fixtureContext?.tournament.squadByTeamId?.[tid];
    if (!Array.isArray(restrictedIds) || restrictedIds.length === 0) {
      return null;
    }
    const idSet = new Set(restrictedIds);
    const restricted = allTeamPlayers.filter((p) => idSet.has(p.id));
    return restricted.length > 0 ? restricted : null;
  };

  const squadA = useMemo(() => {
    const all = players.filter((p) => p.teamId === teamAId);
    const restricted = resolveRestrictedSquad(teamAId, all);
    if (restricted) return restricted;
    if (isTeamAIpl || isTeamABbl) return all;
    const fmtFiltered = all.filter(
      (p) => !p.formats || p.formats.includes(format)
    );
    return fmtFiltered.length >= 11 ? fmtFiltered : all;
  }, [players, teamAId, fixtureContext, isTeamAIpl, isTeamABbl, format]);

  const squadB = useMemo(() => {
    const all = players.filter((p) => p.teamId === teamBId);
    const restricted = resolveRestrictedSquad(teamBId, all);
    if (restricted) return restricted;
    if (isTeamBIpl || isTeamBBbl) return all;
    const fmtFiltered = all.filter(
      (p) => !p.formats || p.formats.includes(format)
    );
    return fmtFiltered.length >= 11 ? fmtFiltered : all;
  }, [players, teamBId, fixtureContext, isTeamBIpl, isTeamBBbl, format]);

  const playerFormMap = useMemo(() => {
    const map = new Map<string, PlayerMatchPerformance[]>();
    if (!fixtureContext) return map;

    for (const p of [...squadA, ...squadB]) {
      map.set(
        p.id,
        buildPlayerTournamentHistory(
          p.id,
          p.teamId,
          fixtureContext.tournament,
          fixtureContext.tournamentMatches,
          teamsMap
        )
      );
    }
    return map;
  }, [fixtureContext, squadA, squadB, teamsMap]);

  const getLeadershipForFormat = (
    team: Team | undefined,
    squad: Player[],
    isFranchise: boolean
  ) => {
    const fmtLeader = isFranchise
      ? undefined
      : team?.formatLeadership?.[format];
    const capId =
      fmtLeader?.captainId ??
      team?.captainId ??
      squad.find((p) => p.isCaptain)?.id;
    const vcId =
      fmtLeader?.viceCaptainId ??
      team?.viceCaptainId ??
      squad.find((p) => p.isViceCaptain)?.id;
    const wkId =
      fmtLeader?.wicketkeeperId ??
      team?.wicketkeeperId ??
      squad.find((p) => p.isWicketkeeper || p.role === 'WICKETKEEPER')?.id;
    return { capId, vcId, wkId };
  };

  const leaderA = getLeadershipForFormat(
    teamAObj,
    squadA,
    isTeamAIpl || isTeamABbl
  );
  const leaderB = getLeadershipForFormat(
    teamBObj,
    squadB,
    isTeamBIpl || isTeamBBbl
  );

  useEffect(() => {
    if (isFixtureMode || format !== 'TEST') return;
    const validTestTeams = teams.filter(
      (t) =>
        t.category !== 'IPL' &&
        t.category !== 'BBL' &&
        !t.id.startsWith('ipl_') &&
        !t.id.startsWith('bbl_') &&
        t.isTestNation !== false
    );
    if (validTestTeams.length < 2) return;

    const isValidTestTeam = (id: string) =>
      validTestTeams.some((t) => t.id === id);

    if (!isValidTestTeam(teamAId)) {
      setTeamAId(validTestTeams[0].id);
    }
    if (!isValidTestTeam(teamBId) || teamBId === teamAId) {
      const fallbackB =
        validTestTeams.find((t) => t.id !== teamAId) ?? validTestTeams[1];
      setTeamBId(fallbackB.id);
    }
  }, [format, isFixtureMode, teams.length]);

  const findCarriedOverLineup = (
    targetTeamId: string,
    squad: Player[],
    defaultCapId?: string
  ): {
    xiIds: string[];
    cap: string;
    b1: string;
    b2: string;
    wk: string;
  } | null => {
    if (!fixtureContext || fixtureContext.tournamentMatches.length === 0) {
      return null;
    }
    const pastMatchesForTeam = fixtureContext.tournamentMatches
      .filter(
        (m) =>
          (m.status === 'COMPLETED' || m.status === 'TIED') &&
          (m.teamAId === targetTeamId || m.teamBId === targetTeamId)
      )
      .sort((a, b) => b.createdAt - a.createdAt);

    const lastMatch = pastMatchesForTeam[0];
    if (!lastMatch) return null;

    const wasTeamA = lastMatch.teamAId === targetTeamId;
    const prevXI = wasTeamA ? lastMatch.playingXIA : lastMatch.playingXIB;
    const validPrevXI = prevXI.filter((id) =>
      squad.some((p) => p.id === id)
    );
    if (validPrevXI.length !== 11) return null;

    const prevBowlers = wasTeamA
      ? lastMatch.openingBowlersA
      : lastMatch.openingBowlersB;
    const prevKeeper = wasTeamA
      ? lastMatch.wicketkeeperAId
      : lastMatch.wicketkeeperBId;
    const prevCap = wasTeamA ? lastMatch.captainAId : lastMatch.captainBId;

    const resolvedKeeper =
      (prevKeeper && validPrevXI.includes(prevKeeper) ? prevKeeper : undefined) ??
      validPrevXI.find((pid) => {
        const pl = squad.find((x) => x.id === pid);
        return Boolean(pl && (pl.role === 'WICKETKEEPER' || pl.isWicketkeeper));
      }) ??
      validPrevXI[2];

    return {
      xiIds: [...validPrevXI],
      cap:
        (prevCap && validPrevXI.includes(prevCap) ? prevCap : undefined) ??
        (defaultCapId && validPrevXI.includes(defaultCapId)
          ? defaultCapId
          : validPrevXI[0]),
      b1: validPrevXI.includes(prevBowlers[0])
        ? prevBowlers[0]
        : validPrevXI[10],
      b2: validPrevXI.includes(prevBowlers[1])
        ? prevBowlers[1]
        : validPrevXI[9],
      wk: resolvedKeeper,
    };
  };

  const initDefaultsForSquad = (
    targetTeamId: string,
    squad: Player[],
    maxOverseas: number | undefined,
    leadership: { capId?: string; vcId?: string; wkId?: string }
  ) => {
    const carried = findCarriedOverLineup(targetTeamId, squad, leadership.capId);
    if (carried) return carried;

    const defaultXI = buildBalancedPlayingXI(squad, {
      maxOverseas,
      captainId: leadership.capId,
      viceCaptainId: leadership.vcId,
      wicketkeeperId: leadership.wkId,
    });
    const bowlers = defaultXI.filter(
      (p) => p.role === 'BOWLER' || p.role === 'BOWLING_ALL_ROUNDER'
    );
    const fallbackBowlers =
      bowlers.length >= 2
        ? bowlers
        : [...bowlers, ...defaultXI.filter((p) => p.role === 'ALL_ROUNDER')];
    const b1 =
      fallbackBowlers[0]?.id ?? defaultXI[defaultXI.length - 1]?.id ?? '';
    const b2 =
      fallbackBowlers[1]?.id ?? defaultXI[defaultXI.length - 2]?.id ?? '';
    const wk =
      (leadership.wkId && defaultXI.some((p) => p.id === leadership.wkId)
        ? leadership.wkId
        : defaultXI.find((p) => p.isWicketkeeper || p.role === 'WICKETKEEPER')
            ?.id) ?? '';
    const cap =
      (leadership.capId && defaultXI.some((p) => p.id === leadership.capId)
        ? leadership.capId
        : defaultXI.find((p) => p.isCaptain)?.id) ??
      defaultXI[0]?.id ??
      '';
    return { xiIds: defaultXI.map((p) => p.id), cap, b1, b2, wk };
  };

  useEffect(() => {
    if (skipNextResetRef.current) return;
    if (squadA.length === 0) return;
    const { xiIds, cap, b1, b2, wk } = initDefaultsForSquad(
      teamAId,
      squadA,
      maxOverseasA,
      leaderA
    );
    setXiA(xiIds);
    setCaptainA(cap);
    setOpenBowlersA([b1, b2]);
    setKeeperA(wk);
    setSelectedActionPlayerA(null);
    setSwapSourceA(null);
  }, [teamAId, format, players.length, squadA]);

  useEffect(() => {
    if (skipNextResetRef.current) {
      skipNextResetRef.current = false;
      return;
    }
    if (squadB.length === 0) return;
    const { xiIds, cap, b1, b2, wk } = initDefaultsForSquad(
      teamBId,
      squadB,
      maxOverseasB,
      leaderB
    );
    setXiB(xiIds);
    setCaptainB(cap);
    setOpenBowlersB([b1, b2]);
    setKeeperB(wk);
    setSelectedActionPlayerB(null);
    setSwapSourceB(null);
  }, [teamBId, format, players.length, squadB]);

  const applyImportedXi = (
    side: 'A' | 'B',
    selectedIds: string[],
    squad: Player[],
    leadership: { capId?: string; vcId?: string; wkId?: string }
  ) => {
    const bowlers = selectedIds
      .map((id) => squad.find((p) => p.id === id))
      .filter(
        (p): p is Player =>
          Boolean(p) &&
          (p!.role === 'BOWLER' || p!.role === 'BOWLING_ALL_ROUNDER')
      );
    const b1 = bowlers[0]?.id ?? selectedIds[selectedIds.length - 1] ?? '';
    const b2 = bowlers[1]?.id ?? selectedIds[selectedIds.length - 2] ?? '';
    const wk =
      (leadership.wkId && selectedIds.includes(leadership.wkId)
        ? leadership.wkId
        : selectedIds.find((id) => {
            const p = squad.find((pl) => pl.id === id);
            return Boolean(p && (p.role === 'WICKETKEEPER' || p.isWicketkeeper));
          })) ?? '';
    const cap =
      (leadership.capId && selectedIds.includes(leadership.capId)
        ? leadership.capId
        : selectedIds[0]) ?? '';

    if (side === 'A') {
      setXiA(selectedIds);
      setCaptainA(cap);
      setOpenBowlersA([b1, b2]);
      setKeeperA(wk);
      setSelectedActionPlayerA(null);
      setSwapSourceA(null);
    } else {
      setXiB(selectedIds);
      setCaptainB(cap);
      setOpenBowlersB([b1, b2]);
      setKeeperB(wk);
      setSelectedActionPlayerB(null);
      setSwapSourceB(null);
    }
  };

  const handleImportXiFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    side: 'A' | 'B',
    team: Team | undefined,
    squad: Player[],
    leadership: { capId?: string; vcId?: string; wkId?: string }
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const res = resolvePlayingXiFromJson(text, team, squad, side);
      applyImportedXi(side, res.selectedIds, squad, leadership);
      setXiImportNotice(
        res.missingNames.length > 0
          ? `${team?.shortName ?? `Team ${side}`}: selected ${res.matchedCount}/11 (missing: ${res.missingNames.join(', ')})`
          : `${team?.shortName ?? `Team ${side}`}: selected ${res.matchedCount}/11 from ${file.name}`
      );
    } catch (err) {
      setXiImportNotice(
        err instanceof Error ? err.message : 'Invalid XI JSON file.'
      );
    }
  };

  const swapBothSidesPreservingXIs = () => {
    skipNextResetRef.current = true;
    const prevTeamA = teamAId;
    const prevTeamB = teamBId;
    const prevXiA = [...xiA];
    const prevXiB = [...xiB];
    const prevCapA = captainA;
    const prevCapB = captainB;
    const prevBowlersA: [string, string] = [...openBowlersA];
    const prevBowlersB: [string, string] = [...openBowlersB];
    const prevKeeperA = keeperA;
    const prevKeeperB = keeperB;

    setTeamAId(prevTeamB);
    setTeamBId(prevTeamA);
    setXiA(prevXiB);
    setXiB(prevXiA);
    setCaptainA(prevCapB);
    setCaptainB(prevCapA);
    setOpenBowlersA(prevBowlersB);
    setOpenBowlersB(prevBowlersA);
    setKeeperA(prevKeeperB);
    setKeeperB(prevKeeperA);
    setSelectedActionPlayerA(null);
    setSelectedActionPlayerB(null);
    setSwapSourceA(null);
    setSwapSourceB(null);
  };

  const handleSimulateToss = () => {
    if (!teamAObj || !teamBObj || teamAId === teamBId) return;
    setIsFlippingToss(true);
    setTimeout(() => {
      const winnerIsA = Math.random() < 0.5;
      const winner = winnerIsA ? teamAObj : teamBObj;
      const decision: 'BAT' | 'BOWL' = Math.random() < 0.5 ? 'BAT' : 'BOWL';

      const shouldSwapSides =
        (winnerIsA && decision === 'BOWL') ||
        (!winnerIsA && decision === 'BAT');

      if (shouldSwapSides) {
        swapBothSidesPreservingXIs();
      }

      setTossSummary(
        `🪙 ${winner.name} won the toss and elected to ${decision.toLowerCase()} first!`
      );
      setIsFlippingToss(false);
    }, 200);
  };

  const handleSwapBatBowlOrder = () => {
    if (teamAId === teamBId) return;
    const nextBatFirst = teamBObj?.name ?? 'Team B';
    const nextBowlFirst = teamAObj?.name ?? 'Team A';
    swapBothSidesPreservingXIs();
    setTossSummary(
      `🪙 ${nextBatFirst} to bat first against ${nextBowlFirst}`
    );
  };

  const countOverseasInXI = (squad: Player[], xiIds: string[]) =>
    xiIds.filter((id) => squad.find((p) => p.id === id)?.isOverseas).length;

  const hasSingleActiveKeeperInXI = (xiIds: string[], activeWkId: string) =>
    Boolean(activeWkId && xiIds.includes(activeWkId));

  const togglePlayerInXI = (
    playerId: string,
    squad: Player[],
    currentXI: string[],
    setter: (ids: string[]) => void,
    currentKeeperId: string,
    setCurrentKeeperId: (id: string) => void,
    maxOverseas?: number
  ) => {
    if (currentXI.includes(playerId)) {
      const nextXI = currentXI.filter((id) => id !== playerId);
      setter(nextXI);
      if (currentKeeperId === playerId) {
        const fallbackWk =
          nextXI.find((id) => {
            const pl = squad.find((x) => x.id === id);
            return Boolean(
              pl && (pl.role === 'WICKETKEEPER' || pl.isWicketkeeper)
            );
          }) ?? '';
        setCurrentKeeperId(fallbackWk);
      }
      return;
    }
    if (currentXI.length >= 11) return;

    const targetPlayer = squad.find((p) => p.id === playerId);
    if (
      maxOverseas !== undefined &&
      targetPlayer?.isOverseas &&
      countOverseasInXI(squad, currentXI) >= maxOverseas
    ) {
      return;
    }
    const nextXI = [...currentXI, playerId];
    setter(nextXI);
    if (
      !currentKeeperId &&
      targetPlayer &&
      (targetPlayer.role === 'WICKETKEEPER' || targetPlayer.isWicketkeeper)
    ) {
      setCurrentKeeperId(targetPlayer.id);
    }
  };

  const handleImportTeam = async () => {
    setImportError(null);
    setImportSuccess(null);
    try {
      const parsed = JSON.parse(jsonInput);
      if (
        !parsed.name ||
        !parsed.shortName ||
        !Array.isArray(parsed.players) ||
        parsed.players.length < 11
      ) {
        throw new Error(
          'JSON must include "name", "shortName", and at least 11 "players".'
        );
      }

      const teamId = `team_${parsed.shortName.toLowerCase()}_${Date.now()}`;
      const newPlayers: Player[] = parsed.players.map(
        (
          p: {
            name: string;
            role?: PlayerRole;
            bowlingStyle?: Player['bowlingStyle'];
            isCaptain?: boolean;
            isViceCaptain?: boolean;
            isWicketkeeper?: boolean;
            isOverseas?: boolean;
          },
          idx: number
        ) =>
          createEmptyPlayer(
            `${teamId}_p${idx + 1}`,
            teamId,
            p.name,
            p.role ?? 'ALL_ROUNDER',
            {
              bowlingStyle: p.bowlingStyle ?? 'RM',
              isCaptain: Boolean(p.isCaptain),
              isViceCaptain: Boolean(p.isViceCaptain),
              isWicketkeeper: Boolean(p.isWicketkeeper),
              isOverseas: Boolean(p.isOverseas),
            }
          )
      );

      const captain = newPlayers.find((p) => p.isCaptain) ?? newPlayers[0];
      const viceCaptain =
        newPlayers.find((p) => p.isViceCaptain) ?? newPlayers[1];
      const keeper =
        newPlayers.find((p) => p.isWicketkeeper) ??
        newPlayers.find((p) => p.role === 'WICKETKEEPER') ??
        newPlayers[1];

      const newTeam: Team = {
        id: teamId,
        name: parsed.name,
        shortName: parsed.shortName.toUpperCase(),
        category:
          parsed.category === 'IPL'
            ? 'IPL'
            : parsed.category === 'BBL'
            ? 'BBL'
            : 'INTERNATIONAL',
        isTestNation: parsed.isTestNation !== false,
        captainId: captain.id,
        viceCaptainId: viceCaptain.id,
        wicketkeeperId: keeper.id,
      };

      await db.transaction('rw', db.teams, db.players, async () => {
        await db.teams.add(newTeam);
        await db.players.bulkAdd(newPlayers);
      });

      if (!isFixtureMode) {
        setTeamBId(teamId);
      }
      setImportSuccess(`Imported ${newTeam.name} (${newPlayers.length} players)!`);
      setShowImport(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid JSON format');
    }
  };

  const overseasCountA = countOverseasInXI(squadA, xiA);
  const overseasCountB = countOverseasInXI(squadB, xiB);
  const validOverseasA =
    maxOverseasA === undefined || overseasCountA <= maxOverseasA;
  const validOverseasB =
    maxOverseasB === undefined || overseasCountB <= maxOverseasB;

  const hasKeeperA = hasSingleActiveKeeperInXI(xiA, keeperA);
  const hasKeeperB = hasSingleActiveKeeperInXI(xiB, keeperB);

  const buildOverridesPayload = (): FixtureLineupOverrides => {
    const validB1A = xiA.includes(openBowlersA[0]) ? openBowlersA[0] : xiA[10];
    const validB2A = xiA.includes(openBowlersA[1]) ? openBowlersA[1] : xiA[9];
    const validB1B = xiB.includes(openBowlersB[0]) ? openBowlersB[0] : xiB[10];
    const validB2B = xiB.includes(openBowlersB[1]) ? openBowlersB[1] : xiB[9];

    return {
      batFirstTeamId: teamAId,
      bowlFirstTeamId: teamBId,
      captainAId: xiA.includes(captainA)
        ? captainA
        : leaderA.capId && xiA.includes(leaderA.capId)
        ? leaderA.capId
        : xiA[0],
      captainBId: xiB.includes(captainB)
        ? captainB
        : leaderB.capId && xiB.includes(leaderB.capId)
        ? leaderB.capId
        : xiB[0],
      playingXIA: [...xiA],
      playingXIB: [...xiB],
      openingBowlersA: [validB1A, validB2A],
      openingBowlersB: [validB1B, validB2B],
      wicketkeeperAId: xiA.includes(keeperA) ? keeperA : xiA[2],
      wicketkeeperBId: xiB.includes(keeperB) ? keeperB : xiB[2],
      tossSummary: tossSummary ?? undefined,
    };
  };

  const createConfiguredCustomMatch = async (): Promise<string> => {
    const overrides = buildOverridesPayload();
    const matchId = await startQuickMatch(teamAId, teamBId, format, {
      playingXIA: overrides.playingXIA,
      playingXIB: overrides.playingXIB,
      captainAId: overrides.captainAId,
      captainBId: overrides.captainBId,
      openingBowlersA: overrides.openingBowlersA,
      openingBowlersB: overrides.openingBowlersB,
      wicketkeeperAId: overrides.wicketkeeperAId,
      wicketkeeperBId: overrides.wicketkeeperBId,
      allowSuperOver: superOverMode !== 'NONE',
      infiniteSuperOvers: superOverMode === 'INFINITE',
    });

    if (tossSummary) {
      await db.matches.update(matchId, { tossSummary });
    }
    return matchId;
  };

  const handleLaunchLiveMatch = async () => {
    if (!valid || simActionLabel) return;
    if (fixtureContext) {
      await fixtureContext.onStartLiveWithXI(buildOverridesPayload());
      return;
    }
    const matchId = await createConfiguredCustomMatch();
    onMatchStarted(matchId);
  };

  const handleSimDay1 = async () => {
    if (!valid || simActionLabel) return;
    setSimActionLabel('Simulating Day 1...');
    try {
      const matchId = await createConfiguredCustomMatch();
      await simulateCurrentDay(matchId);
      onMatchStarted(matchId);
    } finally {
      setSimActionLabel(null);
    }
  };

  const handleSimFirstInnings = async () => {
    if (!valid || simActionLabel) return;
    setSimActionLabel('Simulating 1st Innings...');
    try {
      if (fixtureContext) {
        await fixtureContext.onSimFirstInningsWithXI(buildOverridesPayload());
        return;
      }
      const matchId = await createConfiguredCustomMatch();
      await playFirstInnings(matchId);
      onMatchStarted(matchId);
    } finally {
      setSimActionLabel(null);
    }
  };

  const handleSimEntireMatch = async () => {
    if (!valid || simActionLabel) return;
    setSimActionLabel('Simulating Full Match...');
    try {
      if (fixtureContext) {
        await fixtureContext.onQuickSimWithXI(buildOverridesPayload());
        return;
      }
      const matchId = await createConfiguredCustomMatch();
      await simulateFullMatch(matchId);
      onMatchStarted(matchId);
    } finally {
      setSimActionLabel(null);
    }
  };

  const renderPlayerFormBadges = (playerId: string, indent = true) => {
    const history = playerFormMap.get(playerId);
    if (!history || history.length === 0) return null;

    return (
      <div className={`flex flex-wrap gap-1 mt-1.5 ${indent ? 'pl-6' : ''}`}>
        {history.map((h) => (
          <span
            key={h.matchNumber}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
              !h.didPlay
                ? 'bg-slate-900 text-slate-500 border border-slate-800'
                : 'bg-slate-950 text-slate-200 border border-slate-700/80'
            }`}
          >
            {h.compactLine}
          </span>
        ))}
      </div>
    );
  };

  const hasAnyPreviousMatches = useMemo(() => {
    for (const arr of playerFormMap.values()) {
      if (arr.length > 0) return true;
    }
    return false;
  }, [playerFormMap]);

  const renderSquadColumn = (
    side: 'A' | 'B',
    fileInputRef: React.RefObject<HTMLInputElement | null>,
    label: string,
    teamId: string,
    teamObj: Team | undefined,
    onChangeTeam: (id: string) => void,
    squad: Player[],
    selectedXI: string[],
    setSelectedXI: (ids: string[]) => void,
    leadership: { capId?: string; vcId?: string; wkId?: string },
    selectedCaptainId: string,
    setSelectedCaptainId: (id: string) => void,
    maxOverseas: number | undefined,
    overseasCount: number,
    openBowlers: [string, string],
    setOpenBowlers: (pair: [string, string]) => void,
    activeKeeperId: string,
    setActiveKeeperId: (id: string) => void,
    actionPlayerId: string | null,
    setActionPlayerId: (id: string | null) => void,
    swapSourceId: string | null,
    setSwapSourceId: (id: string | null) => void
  ) => {
    const handlePlayerRowClick = (clickedId: string) => {
      if (swapSourceId) {
        if (swapSourceId !== clickedId) {
          const idx1 = selectedXI.indexOf(swapSourceId);
          const idx2 = selectedXI.indexOf(clickedId);
          if (idx1 !== -1 && idx2 !== -1) {
            const updated = [...selectedXI];
            [updated[idx1], updated[idx2]] = [updated[idx2], updated[idx1]];
            setSelectedXI(updated);
          }
        }
        setSwapSourceId(null);
        setActionPlayerId(null);
        return;
      }

      setActionPlayerId(actionPlayerId === clickedId ? null : clickedId);
    };

    const internationalTeams = teams.filter(
      (t) =>
        t.category !== 'IPL' &&
        t.category !== 'BBL' &&
        !t.id.startsWith('ipl_') &&
        !t.id.startsWith('bbl_') &&
        (format !== 'TEST' || t.isTestNation !== false)
    );
    const iplTeams = teams.filter(
      (t) => t.category === 'IPL' || t.id.startsWith('ipl_')
    );
    const bblTeams = teams.filter(
      (t) => t.category === 'BBL' || t.id.startsWith('bbl_')
    );

    const effectiveCaptainId =
      selectedCaptainId ||
      (leadership.capId && selectedXI.includes(leadership.capId)
        ? leadership.capId
        : selectedXI[0] ?? '');

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) =>
            void handleImportXiFile(e, side, teamObj, squad, leadership)
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <TeamLogo
              teamId={teamId}
              shortName={teamObj?.shortName ?? 'TM'}
              size="md"
            />
            <div>
              <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                {label}
              </span>
              {isFixtureMode ? (
                <div className="mt-0.5 text-sm font-extrabold text-white">
                  {teamObj?.name} ({teamObj?.shortName})
                </div>
              ) : (
                <select
                  value={teamId}
                  onChange={(e) => {
                    onChangeTeam(e.target.value);
                    setTossSummary(null);
                  }}
                  className="mt-0.5 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm font-bold text-white max-w-[200px]"
                >
                  {iplTeams.length > 0 && format !== 'TEST' && (
                    <optgroup label="IPL Teams (Max 4 OS)">
                      {iplTeams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.shortName})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {bblTeams.length > 0 && format !== 'TEST' && (
                    <optgroup label="BBL Teams (Max 3 OS)">
                      {bblTeams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.shortName})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup
                    label={
                      format === 'TEST'
                        ? 'ICC Test Nations'
                        : 'International Teams'
                    }
                  >
                    {internationalTeams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.shortName})
                      </option>
                    ))}
                  </optgroup>
                </select>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[11px] font-bold text-indigo-300 cursor-pointer"
            >
              📥 Import XI JSON
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedXI([]);
                setActiveKeeperId('');
                setActionPlayerId(null);
                setSwapSourceId(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-300 cursor-pointer"
            >
              Clear
            </button>
            {maxOverseas !== undefined && (
              <span
                className={`px-2 py-1 rounded-lg text-[11px] font-bold ${
                  overseasCount <= maxOverseas
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                }`}
              >
                ✈ {overseasCount}/{maxOverseas} OS
              </span>
            )}
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                selectedXI.length === 11
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {selectedXI.length}/11
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 bg-slate-950/60 px-3 py-2 rounded-lg border border-slate-800/80">
          {swapSourceId ? (
            <div className="flex items-center justify-between w-full text-amber-300 font-semibold">
              <span>
                Click any second batter to swap with{' '}
                {squad.find((p) => p.id === swapSourceId)?.name}
              </span>
              <button
                type="button"
                onClick={() => setSwapSourceId(null)}
                className="underline text-xs ml-2 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <span>Click player to Swap, Set C, WK, or Bowlers</span>
              <span>C • VC • 🧤 • ⚾1/2</span>
            </>
          )}
        </div>

        <div className="divide-y divide-slate-800/70 bg-slate-950/60 border border-slate-800 rounded-xl overflow-hidden">
          {selectedXI.map((id, idx) => {
            const p = squad.find((pl) => pl.id === id);
            if (!p) return null;

            const isB1 = openBowlers[0] === id;
            const isB2 = openBowlers[1] === id;
            const isActiveKeeper = activeKeeperId === id;
            const isSelectedCap = effectiveCaptainId === id;
            const isFormatVC =
              leadership.vcId === id && effectiveCaptainId !== id;
            const isActionOpen = actionPlayerId === id;
            const isSwapSource = swapSourceId === id;
            const playerHistory = playerFormMap.get(id) ?? [];

            return (
              <div key={id} className="transition">
                <div
                  onClick={() => handlePlayerRowClick(id)}
                  className={`px-3 py-2.5 cursor-pointer ${
                    isSwapSource
                      ? 'bg-amber-500/20 border-l-2 border-amber-400'
                      : swapSourceId
                      ? 'hover:bg-emerald-500/10'
                      : isActionOpen
                      ? 'bg-slate-800/80'
                      : p.isOverseas
                      ? 'bg-sky-950/20 hover:bg-slate-900'
                      : 'hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="w-5 text-slate-500 font-mono font-bold">
                        {idx + 1}.
                      </span>
                      <span
                        className={`font-semibold ${
                          p.isOverseas ? 'text-sky-200' : 'text-slate-100'
                        }`}
                      >
                        {p.name}
                      </span>

                      {p.isOverseas && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/25 text-sky-300 border border-sky-500/40 text-[10px] font-bold">
                          ✈ OS
                        </span>
                      )}

                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                        {shortRoleLabel(p.role)}
                        {p.bowlingStyle ? ` • ${p.bowlingStyle}` : ''}
                      </span>

                      {isSelectedCap && (
                        <span
                          className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-300 text-[10px] font-bold"
                          title="Match Captain"
                        >
                          C
                        </span>
                      )}
                      {isFormatVC && (
                        <span
                          className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-200 border border-amber-500/30 text-[10px] font-bold"
                          title="Vice-Captain"
                        >
                          VC
                        </span>
                      )}
                      {isActiveKeeper && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-bold">
                          🧤 WK
                        </span>
                      )}
                      {isB1 && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold">
                          ⚾1
                        </span>
                      )}
                      {isB2 && (
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[10px] font-bold">
                          ⚾2
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePlayerInXI(
                          id,
                          squad,
                          selectedXI,
                          setSelectedXI,
                          activeKeeperId,
                          setActiveKeeperId,
                          maxOverseas
                        );
                      }}
                      className="ml-2 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 cursor-pointer"
                      title="Drop to bench"
                    >
                      ✕
                    </button>
                  </div>

                  {showAllMatchForm && renderPlayerFormBadges(id, true)}
                </div>

                {isActionOpen && !swapSourceId && (
                  <div className="px-3 py-2.5 bg-slate-900 border-t border-slate-800 space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSwapSourceId(id);
                          setActionPlayerId(null);
                        }}
                        className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[11px] font-semibold cursor-pointer"
                      >
                        ⇄ Swap Position
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCaptainId(id);
                          setActionPlayerId(null);
                        }}
                        className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[11px] font-semibold cursor-pointer"
                      >
                        © Set Captain
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveKeeperId(id);
                          setActionPlayerId(null);
                        }}
                        className="px-2.5 py-1 rounded bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 text-[11px] font-semibold cursor-pointer"
                      >
                        🧤 Set Wicketkeeper
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const nextB2 =
                            openBowlers[1] === id
                              ? openBowlers[0]
                              : openBowlers[1];
                          setOpenBowlers([id, nextB2]);
                          setActionPlayerId(null);
                        }}
                        className="px-2.5 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-[11px] font-semibold cursor-pointer"
                      >
                        ⚾1 Set Bowler 1
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const nextB1 =
                            openBowlers[0] === id
                              ? openBowlers[1]
                              : openBowlers[0];
                          setOpenBowlers([nextB1, id]);
                          setActionPlayerId(null);
                        }}
                        className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 text-[11px] font-semibold cursor-pointer"
                      >
                        ⚾2 Set Bowler 2
                      </button>
                    </div>

                    {isFixtureMode && (
                      <div className="pt-2 border-t border-slate-800/80 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-purple-300 font-bold">
                          Previous Match Performances
                        </div>
                        {playerHistory.length === 0 ? (
                          <div className="text-[11px] text-slate-500">
                            No completed matches yet in this series/tournament.
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {playerHistory.map((h) => (
                              <span
                                key={h.matchNumber}
                                className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                                  !h.didPlay
                                    ? 'bg-slate-950 text-slate-500 border border-slate-800'
                                    : 'bg-slate-950 text-slate-200 border border-slate-700'
                                }`}
                              >
                                {h.compactLine}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {squad.length > selectedXI.length && (
          <div className="space-y-1.5">
            <div className="text-xs uppercase tracking-wider text-slate-400 font-semibold flex items-center justify-between">
              <span>Squad Bench ({squad.length - selectedXI.length} players)</span>
              {maxOverseas !== undefined && overseasCount >= maxOverseas && (
                <span className="text-[10px] text-sky-400">
                  {maxOverseas}/{maxOverseas} Overseas slots full
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {squad
                .filter((p) => !selectedXI.includes(p.id))
                .map((p) => {
                  const overseasBlocked =
                    maxOverseas !== undefined &&
                    p.isOverseas &&
                    overseasCount >= maxOverseas;
                  const isDisabled = selectedXI.length >= 11 || overseasBlocked;
                  const history = playerFormMap.get(p.id) ?? [];
                  const isBenchFormShown =
                    showAllMatchForm || inspectedBenchPlayerId === p.id;

                  return (
                    <div
                      key={p.id}
                      className={`rounded-lg border text-xs ${
                        p.isOverseas
                          ? 'bg-sky-950/40 border-sky-800/70 text-sky-200'
                          : 'bg-slate-950 border-slate-800 text-slate-300'
                      } ${
                        isBenchFormShown && history.length > 0
                          ? 'w-full p-2'
                          : ''
                      }`}
                    >
                      <div className="flex items-center">
                        <button
                          type="button"
                          onClick={() =>
                            togglePlayerInXI(
                              p.id,
                              squad,
                              selectedXI,
                              setSelectedXI,
                              activeKeeperId,
                              setActiveKeeperId,
                              maxOverseas
                            )
                          }
                          disabled={isDisabled}
                          className={`text-left disabled:opacity-40 cursor-pointer ${
                            isBenchFormShown && history.length > 0
                              ? 'flex-1'
                              : 'px-2.5 py-1.5'
                          }`}
                        >
                          + {p.name}{' '}
                          {p.isOverseas && (
                            <span className="text-[10px] font-bold text-sky-400">
                              [✈ OS]
                            </span>
                          )}{' '}
                          <span className="text-slate-500">
                            ({shortRoleLabel(p.role)}
                            {p.bowlingStyle ? `/${p.bowlingStyle}` : ''})
                          </span>
                        </button>

                        {isFixtureMode &&
                          history.length > 0 &&
                          !showAllMatchForm && (
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedBenchPlayerId(
                                  inspectedBenchPlayerId === p.id ? null : p.id
                                )
                              }
                              className="px-2 py-1 mr-1 rounded bg-slate-800/90 hover:bg-slate-700 text-[10px] text-purple-300 font-semibold cursor-pointer"
                              title="View previous match performances"
                            >
                              {inspectedBenchPlayerId === p.id
                                ? 'Hide'
                                : 'Form'}
                            </button>
                          )}
                      </div>

                      {isBenchFormShown && history.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {history.map((h) => (
                            <span
                              key={h.matchNumber}
                              className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800 text-[10px] font-mono"
                            >
                              {h.compactLine}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>
    );
  };

  const valid =
    xiA.length === 11 &&
    xiB.length === 11 &&
    teamAId !== teamBId &&
    validOverseasA &&
    validOverseasB &&
    hasKeeperA &&
    hasKeeperB;

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">
            {fixtureContext ? fixtureContext.title : 'Pre-Match Setup'}
          </h1>
          <p className="text-xs text-slate-400">
            Select Playing XI (1 active WK each; max 4 OS for IPL, max 3 OS for BBL), assign C / WK / Bowlers &amp; flip coin
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFixtureMode && hasAnyPreviousMatches && (
            <button
              type="button"
              onClick={() => {
                setShowAllMatchForm((prev) => !prev);
                setInspectedBenchPlayerId(null);
              }}
              className={`px-3.5 py-2 rounded-lg border text-xs font-bold transition cursor-pointer ${
                showAllMatchForm
                  ? 'bg-purple-500 text-slate-950 border-purple-400'
                  : 'bg-slate-900 hover:bg-slate-800 text-purple-300 border-purple-500/40'
              }`}
            >
              {showAllMatchForm
                ? '📊 Previous Match Performances: ON'
                : '📊 Show Previous Match Performances'}
            </button>
          )}

          {!isFixtureMode && (
            <button
              type="button"
              onClick={() => setShowImport(!showImport)}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-sky-400 cursor-pointer"
            >
              {showImport ? 'Close Importer' : '+ Import Team JSON'}
            </button>
          )}
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>

      {xiImportNotice && (
        <div className="bg-indigo-500/15 border border-indigo-400/40 text-indigo-200 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2">
          <span>{xiImportNotice}</span>
          <button
            type="button"
            onClick={() => setXiImportNotice(null)}
            className="text-[11px] underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {importSuccess && (
        <div className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 px-4 py-2.5 rounded-xl text-xs font-semibold">
          {importSuccess}
        </div>
      )}

      {showImport && !isFixtureMode && (
        <div className="bg-slate-900 border border-sky-800/60 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider font-bold text-sky-400">
              Import Custom Squad (JSON)
            </span>
            <span className="text-[11px] text-slate-400">
              Roles: BATTER, BATTING_ALL_ROUNDER, ALL_ROUNDER, BOWLING_ALL_ROUNDER, WICKETKEEPER, BOWLER
            </span>
          </div>
          <textarea
            rows={8}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 font-mono text-xs text-slate-200"
          />
          {importError && (
            <div className="text-xs text-rose-400 font-semibold">
              {importError}
            </div>
          )}
          <button
            type="button"
            onClick={handleImportTeam}
            className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
          >
            Save Team to Database
          </button>
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
        <div>
          <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1.5">
            Match Format
          </label>
          {isFixtureMode ? (
            <div className="py-2 px-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-extrabold text-emerald-400">
              {format} (Series / Tournament Rules)
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {(['T20', 'ODI', 'TEST'] as MatchFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setFormat(fmt);
                    if (fmt === 'TEST') setSuperOverMode('NONE');
                  }}
                  className={`py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                    format === fmt
                      ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1.5">
            Coin Toss (Who Bats First)
          </label>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={teamAId === teamBId || isFlippingToss}
              onClick={handleSimulateToss}
              className="flex-1 py-2 px-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-bold text-xs cursor-pointer disabled:opacity-40"
            >
              {isFlippingToss ? 'Flipping...' : '🪙 Flip Coin'}
            </button>
            <button
              type="button"
              onClick={handleSwapBatBowlOrder}
              className="py-2 px-2.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 font-semibold text-xs cursor-pointer"
              title="Manually swap which team bats first"
            >
              ⇄ Swap
            </button>
          </div>
        </div>

        <div>
          <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1.5">
            Tie-Breaker (Super Over)
          </label>
          {isFixtureMode ? (
            <div className="py-2 px-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-300">
              {superOverMode === 'INFINITE'
                ? 'Knockout (Infinite Super Overs)'
                : superOverMode === 'SINGLE'
                ? 'Super Over Enabled'
                : 'No Super Over (Points Split)'}
            </div>
          ) : (
            <select
              value={superOverMode}
              disabled={format === 'TEST'}
              onChange={(e) =>
                setSuperOverMode(e.target.value as 'NONE' | 'SINGLE' | 'INFINITE')
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              <option value="SINGLE">Configurable Super Over</option>
              <option value="INFINITE">Knockout (Infinite Super Overs)</option>
              <option value="NONE">No Super Over (Allow Tie)</option>
            </select>
          )}
        </div>
      </div>

      {tossSummary && (
        <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-4 py-3 text-xs sm:text-sm font-bold text-amber-200 flex items-center justify-between">
          <span>{tossSummary}</span>
          <span className="text-[11px] font-normal text-amber-300/80">
            {teamAObj?.shortName} bats first
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {renderSquadColumn(
          'A',
          xiFileRefA,
          'Batting First (Team A)',
          teamAId,
          teamAObj,
          setTeamAId,
          squadA,
          xiA,
          setXiA,
          leaderA,
          captainA,
          setCaptainA,
          maxOverseasA,
          overseasCountA,
          openBowlersA,
          setOpenBowlersA,
          keeperA,
          setKeeperA,
          selectedActionPlayerA,
          setSelectedActionPlayerA,
          swapSourceA,
          setSwapSourceA
        )}
        {renderSquadColumn(
          'B',
          xiFileRefB,
          'Bowling First (Team B)',
          teamBId,
          teamBObj,
          setTeamBId,
          squadB,
          xiB,
          setXiB,
          leaderB,
          captainB,
          setCaptainB,
          maxOverseasB,
          overseasCountB,
          openBowlersB,
          setOpenBowlersB,
          keeperB,
          setKeeperB,
          selectedActionPlayerB,
          setSelectedActionPlayerB,
          swapSourceB,
          setSwapSourceB
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <div className="text-xs text-slate-400">
          {simActionLabel
            ? simActionLabel
            : teamAId === teamBId
            ? 'Please select two different teams.'
            : !hasKeeperA || !hasKeeperB
            ? 'Each Playing XI must have 1 active Wicketkeeper (🧤) selected.'
            : !validOverseasA || !validOverseasB
            ? 'Overseas Limit Exceeded (IPL Max 4 OS • BBL Max 3 OS).'
            : xiA.length !== 11 || xiB.length !== 11
            ? 'Both teams must have exactly 11 players selected.'
            : 'Custom XIs, captains (C), keepers (🧤), and opening bowlers (⚾1/⚾2) locked.'}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {format === 'TEST' && !isFixtureMode && (
            <button
              type="button"
              disabled={!valid || Boolean(simActionLabel)}
              onClick={handleSimDay1}
              className="px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 text-white font-bold text-xs sm:text-sm cursor-pointer"
            >
              📅 Sim Day 1
            </button>
          )}
          <button
            type="button"
            disabled={!valid || Boolean(simActionLabel)}
            onClick={handleSimFirstInnings}
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold text-xs sm:text-sm cursor-pointer"
          >
            ⏩ Sim 1st Innings
          </button>
          <button
            type="button"
            disabled={!valid || Boolean(simActionLabel)}
            onClick={handleSimEntireMatch}
            className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-bold text-xs sm:text-sm cursor-pointer"
          >
            ⚡ Sim Full Match
          </button>
          <button
            type="button"
            disabled={!valid || Boolean(simActionLabel)}
            onClick={handleLaunchLiveMatch}
            className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs sm:text-sm cursor-pointer"
          >
            Start Live Match →
          </button>
        </div>
      </div>
    </div>
  );
}