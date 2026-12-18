import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  playFirstInnings,
  replayMatch,
  stopSimulation,
} from '../engine/matchEngine';
import {
  addWtcBilateralSeries,
  createTournament,
  deleteTournament,
  getAllBilateralSeriesItems,
  importRealLifeFixtures,
  launchTournamentFixture,
  linkExistingBilateralSeriesToWtc,
  moveTournamentFixture,
  ODI_WC_2023_TEAM_IDS,
  parseRealLifeFixturesInput,
  removeWtcBilateralSeries,
  scheduleWtcFinal,
  setManualManOfTheSeries,
  simulateTournamentFixture,
  T20_WC_2026_TEAM_IDS,
  TOURNAMENT_PRESETS,
  updateTournamentGroups,
  updateTournamentTeamSquad,
  type UnifiedBilateralSeriesView,
  WTC_TEAM_IDS,
} from '../engine/tournamentEngine';
import type {
  MatchFormat,
  Player,
  PointsTableEntry,
  Team,
  Tournament,
} from '../types/cricket';
import { TournamentStats } from './TournamentStats';
import { TeamLogo } from './TeamLogo';
import { MatchSetup } from './MatchSetup';

const GROUP_OPTIONS = ['Group A', 'Group B', 'Group C', 'Group D'];

function normalizeSquadName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolveSquadIdsFromJson(
  rawJson: string,
  team: Team,
  teamPlayers: Player[],
  side: 'A' | 'B'
): { selectedIds: string[]; missingNames: string[] } {
  const parsed: unknown = JSON.parse(rawJson);
  const byId = new Map(teamPlayers.map((p) => [p.id, p]));
  const byName = new Map(
    teamPlayers.map((p) => [normalizeSquadName(p.name), p])
  );
  const backupIdToName = new Map<string, string>();

  let tokens: string[] = [];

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
    else if (Array.isArray(obj.players)) {
      tokens = obj.players.map((p) => p.id ?? p.name ?? '').filter(Boolean);
    } else if (Array.isArray(obj.matches) && obj.matches[0]) {
      tokens =
        (side === 'A' ? obj.matches[0].playingXIA : obj.matches[0].playingXIB) ??
        [];
    }
  } else if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (typeof first === 'string') {
      tokens = parsed as string[];
    } else if (first && typeof first === 'object') {
      const entries = parsed as Array<{
        teamId?: string;
        shortName?: string;
        teamName?: string;
        players?: Array<{ id?: string; name?: string }>;
      }>;
      const entry =
        entries.find((e) => e.teamId && e.teamId === team.id) ??
        entries.find(
          (e) =>
            e.shortName &&
            e.shortName.trim().toLowerCase() ===
              team.shortName.trim().toLowerCase()
        ) ??
        entries.find(
          (e) =>
            e.teamName &&
            e.teamName.trim().toLowerCase() === team.name.trim().toLowerCase()
        );
      tokens = (entry?.players ?? [])
        .map((p) => p.id ?? p.name ?? '')
        .filter(Boolean);
    }
  }

  const selectedIds: string[] = [];
  const seen = new Set<string>();
  const missingNames: string[] = [];

  for (const raw of tokens) {
    const token = raw.trim();
    if (!token) continue;
    const mappedName = backupIdToName.get(token);
    const player =
      byId.get(token) ??
      (mappedName ? byName.get(normalizeSquadName(mappedName)) : undefined) ??
      byName.get(normalizeSquadName(token));

    if (!player) {
      missingNames.push(mappedName ?? token);
      continue;
    }
    if (seen.has(player.id)) continue;
    seen.add(player.id);
    selectedIds.push(player.id);
  }

  return { selectedIds, missingNames };
}

interface TournamentViewProps {
  teams: Team[];
  mode: 'TOURNAMENT' | 'BILATERAL';
  onPlayFixtureMatch: (matchId: string, tournamentId: string) => void;
  onViewMatchScorecard: (matchId: string, tournamentId: string) => void;
  onBackHome: () => void;
}

export function TournamentView({
  teams,
  mode,
  onPlayFixtureMatch,
  onViewMatchScorecard,
  onBackHome,
}: TournamentViewProps) {
  const isBilateralMode = mode === 'BILATERAL';

  const [selectedTournamentId, setSelectedTournamentId] = useState<string | null>(
    null
  );
  const [selectedUnifiedSeriesId, setSelectedUnifiedSeriesId] = useState<
    string | null
  >(null);
  const [activeSubTab, setActiveSubTab] = useState<'STANDINGS' | 'STATS'>(
    'STANDINGS'
  );
  const [isCreating, setIsCreating] = useState(false);
  const [setupFixtureId, setSetupFixtureId] = useState<string | null>(null);

  const tournamentOnlyPresets = useMemo(
    () => TOURNAMENT_PRESETS.filter((p) => p.formatType !== 'BILATERAL'),
    []
  );

  const [presetIdx, setPresetIdx] = useState(0);
  const [customName, setCustomName] = useState(
    tournamentOnlyPresets[0]?.label ?? 'Indian Premier League (IPL)'
  );
  const [matchFormat, setMatchFormat] = useState<MatchFormat>('T20');
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);

  const [showCreationSquadEditor, setShowCreationSquadEditor] = useState(false);
  const [draftSquadTeamId, setDraftSquadTeamId] = useState<string>('');
  const [draftSquadByTeamId, setDraftSquadByTeamId] = useState<
    Record<string, string[]>
  >({});
  const [draftSquadNotice, setDraftSquadNotice] = useState<string | null>(null);
  const draftSquadFileRef = useRef<HTMLInputElement | null>(null);

  const [editingActiveSquadTeamId, setEditingActiveSquadTeamId] = useState<
    string | null
  >(null);
  const [editingActiveSquadPlayerIds, setEditingActiveSquadPlayerIds] =
    useState<string[]>([]);
  const [showGroupEditor, setShowGroupEditor] = useState(true);

  const [bilateralPool, setBilateralPool] = useState<
    'INTERNATIONAL' | 'IPL' | 'BBL'
  >('INTERNATIONAL');
  const [bilateralTeamA, setBilateralTeamA] = useState<string>('team_ind');
  const [bilateralTeamB, setBilateralTeamB] = useState<string>('team_aus');
  const [bilateralLength, setBilateralLength] = useState<number>(3);

  const [showWtcAddSeries, setShowWtcAddSeries] = useState(false);
  const [wtcTeamA, setWtcTeamA] = useState<string>('team_ind');
  const [wtcTeamB, setWtcTeamB] = useState<string>('team_aus');
  const [wtcNumTests, setWtcNumTests] = useState<number>(3);
  const [wtcSeriesLabel, setWtcSeriesLabel] = useState<string>('');

  const [selectedLinkSeriesId, setSelectedLinkSeriesId] = useState<string>('');

  const [showImportFixtures, setShowImportFixtures] = useState(false);
  const [importFixturesText, setImportFixturesText] = useState('');
  const [importOverrideConsecutive, setImportOverrideConsecutive] =
    useState(false);

  const [reorderAlert, setReorderAlert] = useState<string | null>(null);
  const [simulatingFixtureId, setSimulatingFixtureId] = useState<string | null>(
    null
  );

  const [unifiedSeriesList, setUnifiedSeriesList] = useState<
    UnifiedBilateralSeriesView[]
  >([]);

  const flashReorderAlert = (msg: string) => {
    setReorderAlert(msg);
    setTimeout(() => {
      setReorderAlert((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const allEvents =
    useLiveQuery(
      () => db.tournaments.orderBy('createdAt').reverse().toArray(),
      []
    ) ?? [];

  const allMatches = useLiveQuery(() => db.matches.toArray(), []) ?? [];

  const filteredEvents = useMemo(
    () =>
      allEvents.filter((t) =>
        isBilateralMode
          ? t.formatType === 'BILATERAL'
          : t.formatType !== 'BILATERAL'
      ),
    [allEvents, isBilateralMode]
  );

  useEffect(() => {
    let cancelled = false;
    getAllBilateralSeriesItems()
      .then((items) => {
        if (!cancelled) setUnifiedSeriesList(Array.isArray(items) ? items : []);
      })
      .catch(() => {
        if (!cancelled) setUnifiedSeriesList([]);
      });
    return () => {
      cancelled = true;
    };
  }, [allEvents, allMatches]);

  const players = useLiveQuery(() => db.players.toArray(), []) ?? [];

  const activeTournament = useLiveQuery(
    () =>
      selectedTournamentId
        ? db.tournaments.get(selectedTournamentId)
        : undefined,
    [selectedTournamentId]
  );

  const tournamentMatches =
    useLiveQuery(
      () =>
        selectedTournamentId
          ? db.matches
              .where('tournamentId')
              .equals(selectedTournamentId)
              .toArray()
          : [],
      [selectedTournamentId]
    ) ?? [];

  const teamsMap = useMemo(
    () => Object.fromEntries(teams.map((t) => [t.id, t])),
    [teams]
  );

  const activePreset =
    tournamentOnlyPresets[presetIdx] ?? tournamentOnlyPresets[0];

  const internationalTeams = useMemo(
    () =>
      teams.filter(
        (t) =>
          t.category !== 'IPL' &&
          t.category !== 'BBL' &&
          !t.id.startsWith('ipl_') &&
          !t.id.startsWith('bbl_')
      ),
    [teams]
  );

  const testNationTeams = useMemo(
    () =>
      internationalTeams.filter(
        (t) => t.isTestNation !== false && WTC_TEAM_IDS.includes(t.id)
      ),
    [internationalTeams]
  );

  const iplTeams = useMemo(
    () => teams.filter((t) => t.category === 'IPL' || t.id.startsWith('ipl_')),
    [teams]
  );

  const bblTeams = useMemo(
    () => teams.filter((t) => t.category === 'BBL' || t.id.startsWith('bbl_')),
    [teams]
  );

  const eligibleTeams = useMemo(() => {
    if (isBilateralMode) {
      if (bilateralPool === 'IPL') return iplTeams;
      if (bilateralPool === 'BBL') return bblTeams;
      return internationalTeams;
    }
    if (activePreset?.formatType === 'IPL') return iplTeams;
    if (activePreset?.formatType === 'BBL') return bblTeams;
    if (activePreset?.formatType === 'WTC') return testNationTeams;
    return internationalTeams;
  }, [
    isBilateralMode,
    bilateralPool,
    activePreset?.formatType,
    iplTeams,
    bblTeams,
    testNationTeams,
    internationalTeams,
  ]);

  const linkableTestSeries = useMemo(() => {
    if (!activeTournament || activeTournament.formatType !== 'WTC') return [];
    const linkedIds = new Set(activeTournament.linkedSeriesIds ?? []);
    return allEvents.filter(
      (ev) =>
        ev.formatType === 'BILATERAL' &&
        ev.matchFormat === 'TEST' &&
        !linkedIds.has(ev.id) &&
        (ev.teamIds ?? []).every((tid) =>
          (activeTournament.teamIds ?? []).includes(tid)
        )
    );
  }, [allEvents, activeTournament]);

  useEffect(() => {
    if (linkableTestSeries.length > 0 && !selectedLinkSeriesId) {
      setSelectedLinkSeriesId(linkableTestSeries[0].id);
    }
  }, [linkableTestSeries, selectedLinkSeriesId]);

  useEffect(() => {
    if (!isBilateralMode || eligibleTeams.length < 2) return;
    if (!eligibleTeams.some((t) => t.id === bilateralTeamA)) {
      setBilateralTeamA(eligibleTeams[0].id);
    }
    if (
      !eligibleTeams.some((t) => t.id === bilateralTeamB) ||
      bilateralTeamB === bilateralTeamA
    ) {
      const second =
        eligibleTeams.find((t) => t.id !== bilateralTeamA) ?? eligibleTeams[1];
      setBilateralTeamB(second.id);
    }
  }, [isBilateralMode, bilateralPool, eligibleTeams.length]);

  useEffect(() => {
    if (isBilateralMode || !activePreset) return;
    if (
      activePreset.formatType === 'IPL' ||
      activePreset.formatType === 'BBL' ||
      activePreset.formatType === 'WTC'
    ) {
      setSelectedTeamIds(eligibleTeams.map((t) => t.id));
    } else if (activePreset.formatType === 'ODI_WC_2023') {
      const validIds = ODI_WC_2023_TEAM_IDS.filter((id) =>
        eligibleTeams.some((t) => t.id === id)
      );
      setSelectedTeamIds(
        validIds.length === 10
          ? validIds
          : eligibleTeams.slice(0, 10).map((t) => t.id)
      );
    } else if (activePreset.formatType === 'T20_WC_2026') {
      const validIds = T20_WC_2026_TEAM_IDS.filter((id) =>
        eligibleTeams.some((t) => t.id === id)
      );
      setSelectedTeamIds(
        validIds.length === 20
          ? validIds
          : eligibleTeams.slice(0, 20).map((t) => t.id)
      );
    } else {
      setSelectedTeamIds(eligibleTeams.slice(0, 8).map((t) => t.id));
    }
  }, [isBilateralMode, activePreset?.formatType, eligibleTeams.length]);

  const getFullRosterForTeam = (tid: string, fmt: MatchFormat) => {
    const tObj = teamsMap[tid];
    const all = players.filter((p) => p.teamId === tid);
    const isFranchise =
      tObj?.category === 'IPL' ||
      tObj?.category === 'BBL' ||
      tid.startsWith('ipl_') ||
      tid.startsWith('bbl_');
    if (isFranchise) return all;
    const fmtFiltered = all.filter((p) => !p.formats || p.formats.includes(fmt));
    return fmtFiltered.length >= 11 ? fmtFiltered : all;
  };

  const toggleDraftSquadPlayer = (tid: string, playerId: string) => {
    const base =
      draftSquadByTeamId[tid] ??
      getFullRosterForTeam(tid, matchFormat).map((p) => p.id);
    const next = base.includes(playerId)
      ? base.filter((id) => id !== playerId)
      : [...base, playerId];
    setDraftSquadByTeamId((prev) => ({ ...prev, [tid]: next }));
  };

  const handleDraftSquadJsonFile = async (
    e: ChangeEvent<HTMLInputElement>,
    targetTeamId: string,
    side: 'A' | 'B'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const teamObj = teamsMap[targetTeamId];
    if (!teamObj) return;

    try {
      const text = await file.text();
      const roster = getFullRosterForTeam(targetTeamId, matchFormat);
      const res = resolveSquadIdsFromJson(text, teamObj, roster, side);

      setDraftSquadByTeamId((prev) => ({
        ...prev,
        [targetTeamId]: res.selectedIds,
      }));
      setDraftSquadNotice(
        res.missingNames.length > 0
          ? `${teamObj.shortName}: selected ${res.selectedIds.length} players from ${file.name} (not found: ${res.missingNames.join(', ')})`
          : `${teamObj.shortName}: selected ${res.selectedIds.length} players from ${file.name}`
      );
    } catch (err) {
      setDraftSquadNotice(
        err instanceof Error ? err.message : 'Invalid squad JSON file.'
      );
    }
  };

  const handleOpenCreate = () => {
    setCustomName(
      isBilateralMode
        ? ''
        : activePreset?.label ?? 'Indian Premier League (IPL)'
    );
    setMatchFormat(isBilateralMode ? 'T20' : activePreset?.matchFormat ?? 'T20');
    setDraftSquadByTeamId({});
    setDraftSquadNotice(null);
    setShowCreationSquadEditor(false);
    setIsCreating(true);
  };

  const handleSelectPreset = (idx: number) => {
    setPresetIdx(idx);
    const preset = tournamentOnlyPresets[idx];
    setCustomName(preset.label);
    setMatchFormat(preset.matchFormat);
  };

  const toggleTeam = (teamId: string) => {
    if (selectedTeamIds.includes(teamId)) {
      setSelectedTeamIds(selectedTeamIds.filter((id) => id !== teamId));
    } else {
      setSelectedTeamIds([...selectedTeamIds, teamId]);
    }
  };

  const handleCreate = async () => {
    if (isBilateralMode) {
      if (
        !bilateralTeamA ||
        !bilateralTeamB ||
        bilateralTeamA === bilateralTeamB
      ) {
        return;
      }
      const tA = teamsMap[bilateralTeamA];
      const tB = teamsMap[bilateralTeamB];
      const autoTitle =
        bilateralPool === 'INTERNATIONAL'
          ? `${tA?.name ?? 'Team A'} tour of ${tB?.name ?? 'Team B'}`
          : `${tA?.name ?? 'Team A'} vs ${
              tB?.name ?? 'Team B'
            } ${bilateralLength}-Match ${matchFormat} Series`;

      const squadMap: Record<string, string[]> = {};
      for (const tid of [bilateralTeamA, bilateralTeamB]) {
        const drafted = draftSquadByTeamId[tid];
        if (Array.isArray(drafted) && drafted.length >= 11) {
          squadMap[tid] = Array.from(new Set(drafted));
        }
      }

      const id = await createTournament(
        customName.trim() || autoTitle,
        'BILATERAL',
        matchFormat,
        [bilateralTeamA, bilateralTeamB],
        bilateralLength,
        Object.keys(squadMap).length > 0 ? squadMap : undefined
      );
      setIsCreating(false);
      setSelectedTournamentId(id);
      setActiveSubTab('STANDINGS');
      return;
    }

    if (selectedTeamIds.length < 2 || !activePreset) return;
    const squadMap: Record<string, string[]> = {};
    for (const tid of selectedTeamIds) {
      const drafted = draftSquadByTeamId[tid];
      if (Array.isArray(drafted) && drafted.length >= 11) {
        squadMap[tid] = Array.from(new Set(drafted));
      }
    }

    const id = await createTournament(
      customName.trim() || activePreset.label,
      activePreset.formatType,
      matchFormat,
      selectedTeamIds,
      3,
      Object.keys(squadMap).length > 0 ? squadMap : undefined
    );
    setIsCreating(false);
    setSelectedTournamentId(id);
    setActiveSubTab('STANDINGS');
  };

  const handlePlayOrSetupFixture = async (fixtureId: string) => {
    if (!activeTournament) return;
    const fix = (activeTournament.fixtures ?? []).find(
      (f) => f.id === fixtureId
    );
    if (!fix) return;

    if (fix.matchId) {
      onPlayFixtureMatch(fix.matchId, activeTournament.id);
      return;
    }
    setSetupFixtureId(fixtureId);
  };

  const handleReplayFixtureMatch = async (matchId: string) => {
    const ok = window.confirm(
      'Replay this completed match? Stats and standings impact from this match will be rolled back and recalculated.'
    );
    if (!ok) return;
    await replayMatch(matchId);
  };

  // TEMPORARY: Remove stale WTC match entries without touching standings/stats
  const handleRemoveStaleWtcMatch = async (
    fixtureId: string,
    matchId?: string
  ) => {
    if (!activeTournament) return;
    const ok = window.confirm(
      'Remove this stale match entry from the WTC tournament? (Points table and stats are left untouched.)'
    );
    if (!ok) return;

    await db.transaction(
      'rw',
      db.tournaments,
      db.matches,
      db.ballEvents,
      async () => {
        const latest = await db.tournaments.get(activeTournament.id);
        if (!latest) return;

        const targetFix = (latest.fixtures ?? []).find(
          (f) => f.id === fixtureId
        );
        const resolvedMatchId = matchId ?? targetFix?.matchId;

        if (resolvedMatchId) {
          await db.ballEvents.where('matchId').equals(resolvedMatchId).delete();
          await db.matches.delete(resolvedMatchId);
        }

        latest.fixtures = (latest.fixtures ?? [])
          .filter((f) => f.id !== fixtureId)
          .map((f, idx) => ({ ...f, matchNumber: idx + 1 }));

        await db.tournaments.put(latest);
      }
    );
  };

  const handleInstantSim = async (fixtureId: string) => {
    if (!activeTournament || simulatingFixtureId) return;
    setSimulatingFixtureId(fixtureId);
    try {
      await simulateTournamentFixture(activeTournament.id, fixtureId);
    } finally {
      setSimulatingFixtureId(null);
    }
  };

  const handleStopFixtureSim = (fixtureId: string) => {
    stopSimulation(`fix:${fixtureId}`);
    if (activeTournament) {
      stopSimulation(activeTournament.id);
      const fix = (activeTournament.fixtures ?? []).find(
        (f) => f.id === fixtureId
      );
      if (fix?.matchId) stopSimulation(fix.matchId);
    }
  };

  const handleMoveFixture = async (fixtureId: string, targetIdx: number) => {
    if (!activeTournament) return;
    const res = await moveTournamentFixture(
      activeTournament.id,
      fixtureId,
      targetIdx
    );
    if (!res.ok && res.error) {
      flashReorderAlert(res.error);
    } else {
      setReorderAlert(null);
    }
  };

  const handleAddWtcSeriesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTournament || wtcTeamA === wtcTeamB) return;
    await addWtcBilateralSeries(
      activeTournament.id,
      wtcTeamA,
      wtcTeamB,
      wtcNumTests,
      wtcSeriesLabel
    );
    setWtcSeriesLabel('');
    setShowWtcAddSeries(false);
  };

  const handleRemoveWtcSeries = async (
    wtcTournamentId: string,
    seriesKey: string,
    seriesName: string
  ) => {
    const ok = window.confirm(
      `Remove "${seriesName}" from this WTC cycle? Any matches and stats from that series will be rolled back.`
    );
    if (!ok) return;

    const res = await removeWtcBilateralSeries(wtcTournamentId, seriesKey);
    if (!res.ok && res.error) {
      flashReorderAlert(res.error);
    } else if (selectedUnifiedSeriesId === `${wtcTournamentId}::${seriesKey}`) {
      setSelectedUnifiedSeriesId(null);
    }
  };

  const handleDeleteEvent = async (
    eventId: string,
    eventName: string,
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    const ok = window.confirm(
      `Delete "${eventName}" and all its recorded matches? This cannot be undone.`
    );
    if (!ok) return;
    await deleteTournament(eventId);
    if (selectedTournamentId === eventId) {
      setSelectedTournamentId(null);
    }
    if (selectedUnifiedSeriesId === eventId) {
      setSelectedUnifiedSeriesId(null);
    }
  };

  const isIplTournamentView =
    activeTournament?.formatType === 'IPL' ||
    (isBilateralMode && bilateralPool === 'IPL');

  const containerThemeClass = isIplTournamentView
    ? 'theme-ipl-broadcast text-white'
    : 'bg-slate-950 text-white';

  const cardThemeClass = isIplTournamentView
    ? 'ipl-card'
    : 'bg-slate-900 border-slate-800';

  if (activeTournament && setupFixtureId) {
    const fix = (activeTournament.fixtures ?? []).find(
      (f) => f.id === setupFixtureId
    );
    if (fix) {
      const tA = teamsMap[fix.teamAId];
      const tB = teamsMap[fix.teamBId];
      const isKnockout =
        fix.stage !== 'GROUP' &&
        fix.stage !== 'WTC_SERIES' &&
        fix.stage !== 'BILATERAL';

      return (
        <MatchSetup
          teams={teams}
          players={players}
          defaultFormat={activeTournament.matchFormat}
          fixtureContext={{
            title: `${activeTournament.name} — Match ${fix.matchNumber}: ${
              tA?.shortName ?? 'A'
            } vs ${tB?.shortName ?? 'B'}`,
            teamAId: fix.teamAId,
            teamBId: fix.teamBId,
            format: activeTournament.matchFormat,
            tournament: activeTournament,
            tournamentMatches,
            isKnockout,
            allowGroupTie:
              !isKnockout &&
              (activeTournament.formatType === 'IPL' ||
                activeTournament.formatType === 'BBL' ||
                activeTournament.formatType === 'WTC'),
            onStartLiveWithXI: async (overrides) => {
              const matchId = await launchTournamentFixture(
                activeTournament.id,
                fix.id,
                overrides
              );
              setSetupFixtureId(null);
              onPlayFixtureMatch(matchId, activeTournament.id);
            },
            onSimFirstInningsWithXI: async (overrides) => {
              const matchId = await launchTournamentFixture(
                activeTournament.id,
                fix.id,
                overrides
              );
              await playFirstInnings(matchId);
              setSetupFixtureId(null);
              onPlayFixtureMatch(matchId, activeTournament.id);
            },
            onQuickSimWithXI: async (overrides) => {
              await simulateTournamentFixture(
                activeTournament.id,
                fix.id,
                overrides
              );
              setSetupFixtureId(null);
            },
          }}
          onMatchStarted={(matchId) => {
            setSetupFixtureId(null);
            onPlayFixtureMatch(matchId, activeTournament.id);
          }}
          onCancel={() => setSetupFixtureId(null)}
        />
      );
    }
  }

  if (isBilateralMode && selectedUnifiedSeriesId) {
    const seriesItem = unifiedSeriesList.find(
      (s) => s.id === selectedUnifiedSeriesId
    );
    if (seriesItem) {
      const tA = teamsMap[seriesItem.teamAId];
      const tB = teamsMap[seriesItem.teamBId];
      const sMatches = Array.isArray(seriesItem.matches)
        ? seriesItem.matches
        : [];
      const sFixtures = Array.isArray(seriesItem.fixtures)
        ? seriesItem.fixtures
        : [];
      const parentTourn = seriesItem.parentTournamentId
        ? allEvents.find((e) => e.id === seriesItem.parentTournamentId)
        : undefined;

      const seriesPlayers = Array.from(
        new Set(
          sMatches.flatMap((m) => [
            ...(m?.playingXIA ?? []),
            ...(m?.playingXIB ?? []),
          ])
        )
      )
        .map((id) => players.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));

      const handleSeriesFixtureSim = async (fixId: string) => {
        if (!seriesItem.parentTournamentId || simulatingFixtureId) return;
        setSimulatingFixtureId(fixId);
        try {
          await simulateTournamentFixture(
            seriesItem.parentTournamentId,
            fixId
          );
        } finally {
          setSimulatingFixtureId(null);
        }
      };

      const handleSeriesFixtureSetup = async (fixId: string) => {
        if (!seriesItem.parentTournamentId || !parentTourn) return;
        const fixObj = sFixtures.find((f) => f.id === fixId);
        if (!fixObj) return;
        if (fixObj.matchId) {
          onPlayFixtureMatch(fixObj.matchId, parentTourn.id);
          return;
        }
        setSelectedUnifiedSeriesId(null);
        setSelectedTournamentId(parentTourn.id);
        setSetupFixtureId(fixId);
      };

      return (
        <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-wider text-sky-400 font-bold">
                {seriesItem.sourceLabel} • {seriesItem.matchFormat} •{' '}
                {sFixtures.length} Matches
              </div>
              <h1 className="text-2xl font-extrabold mt-0.5">
                {seriesItem.name}
              </h1>
            </div>
            <div className="flex gap-2">
              {seriesItem.sourceType === 'WTC_SERIES' &&
                seriesItem.parentTournamentId && (
                  <button
                    type="button"
                    onClick={() =>
                      handleRemoveWtcSeries(
                        seriesItem.parentTournamentId!,
                        seriesItem.seriesLabel ?? seriesItem.name,
                        seriesItem.name
                      )
                    }
                    className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer"
                  >
                    🗑️ Remove Series
                  </button>
                )}
              {seriesItem.deletableTournamentId && (
                <button
                  onClick={() =>
                    handleDeleteEvent(
                      seriesItem.deletableTournamentId!,
                      seriesItem.name
                    )
                  }
                  className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer"
                >
                  🗑️ Delete
                </button>
              )}
              <button
                onClick={() => setSelectedUnifiedSeriesId(null)}
                className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 cursor-pointer"
              >
                ← All Bilateral Series
              </button>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <TeamLogo
                  teamId={seriesItem.teamAId}
                  shortName={tA?.shortName ?? 'A'}
                  size="lg"
                />
                <span className="font-extrabold text-base text-white">
                  {tA?.name}
                </span>
              </div>

              <div className="px-5 py-2 rounded-2xl bg-slate-950 border border-slate-800 text-center">
                <div className="text-2xl font-black text-emerald-400">
                  {seriesItem.teamAWins} — {seriesItem.teamBWins}
                </div>
                <div className="text-xs text-amber-300 font-semibold mt-0.5">
                  {seriesItem.seriesWinnerText}
                </div>
              </div>

              <div className="flex items-center gap-3 sm:flex-row-reverse sm:text-right">
                <TeamLogo
                  teamId={seriesItem.teamBId}
                  shortName={tB?.shortName ?? 'B'}
                  size="lg"
                />
                <span className="font-extrabold text-base text-white">
                  {tB?.name}
                </span>
              </div>
            </div>
          </div>

          {seriesItem.manOfTheSeriesId && seriesPlayers.length > 0 && (
            <div className="bg-amber-500/15 border border-amber-400/50 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-widest text-amber-300 font-extrabold">
                  🌟 Man of the Series
                </div>
                <div className="text-sm font-extrabold text-white mt-0.5">
                  {seriesItem.manOfTheSeriesSummary ??
                    players.find((p) => p.id === seriesItem.manOfTheSeriesId)
                      ?.name}
                </div>
              </div>
              {seriesItem.parentTournamentId && (
                <div className="flex items-center gap-2">
                  <label className="text-[11px] uppercase text-amber-200 font-semibold">
                    Change M.O.S.:
                  </label>
                  <select
                    value={seriesItem.manOfTheSeriesId}
                    onChange={(e) =>
                      setManualManOfTheSeries(
                        seriesItem.parentTournamentId!,
                        e.target.value,
                        seriesItem.seriesLabel
                      )
                    }
                    className="bg-slate-950 border border-amber-400/40 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                  >
                    {seriesPlayers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({teamsMap[p.teamId]?.shortName ?? ''})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 font-bold text-sm text-slate-100">
              Scheduled Matches ({sFixtures.length})
            </div>

            <div className="divide-y divide-slate-800/70">
              {sFixtures.map((fix, i) => {
                const fA = teamsMap[fix.teamAId];
                const fB = teamsMap[fix.teamBId];
                const isSimming = simulatingFixtureId === fix.id;
                const linkedMatch = sMatches.find((m) => m.id === fix.matchId);

                return (
                  <div
                    key={fix.id}
                    onClick={() => {
                      if (fix.status === 'COMPLETED' && fix.matchId) {
                        onViewMatchScorecard(
                          fix.matchId,
                          seriesItem.parentTournamentId ?? seriesItem.id
                        );
                      }
                    }}
                    className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      fix.status === 'COMPLETED' && fix.matchId
                        ? 'hover:bg-slate-800/50 cursor-pointer transition'
                        : ''
                    }`}
                  >
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                        {seriesItem.matchFormat} #{i + 1} • {fix.status}
                      </div>
                      <div className="text-sm font-bold text-white mt-1 flex items-center gap-2 flex-wrap">
                        <TeamLogo
                          teamId={fix.teamAId}
                          shortName={fA?.shortName ?? 'A'}
                          size="sm"
                        />
                        <span>{fA?.name ?? 'Team A'}</span>
                        <span className="text-slate-500 text-xs">vs</span>
                        <TeamLogo
                          teamId={fix.teamBId}
                          shortName={fB?.shortName ?? 'B'}
                          size="sm"
                        />
                        <span>{fB?.name ?? 'Team B'}</span>
                      </div>
                      {linkedMatch &&
                        (linkedMatch.inningsList ?? []).length >= 2 && (
                          <div className="text-xs text-slate-400 mt-1 font-mono">
                            {linkedMatch.inningsList
                              .map(
                                (inn) =>
                                  `${
                                    teamsMap[inn.battingTeamId]?.shortName
                                  } ${inn.runs}/${inn.wickets} (${inn.overs} ov)`
                              )
                              .join(' • ')}
                          </div>
                        )}
                      {fix.result && (
                        <div className="text-xs text-emerald-400 font-semibold mt-0.5">
                          {fix.result}
                        </div>
                      )}
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {fix.status === 'COMPLETED' ? (
                        <>
                          {fix.matchId && (
                            <button
                              type="button"
                              onClick={() =>
                                handleReplayFixtureMatch(fix.matchId!)
                              }
                              className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-bold cursor-pointer"
                            >
                              🔄 Replay Match
                            </button>
                          )}
                          {fix.matchId ? (
                            <button
                              onClick={() =>
                                onViewMatchScorecard(
                                  fix.matchId!,
                                  seriesItem.parentTournamentId ??
                                    seriesItem.id
                                )
                              }
                              className="px-3.5 py-2 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-300 text-xs font-bold cursor-pointer"
                            >
                              View Scorecard →
                            </button>
                          ) : (
                            <span className="px-3 py-1 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold">
                              Completed
                            </span>
                          )}
                        </>
                      ) : seriesItem.parentTournamentId ? (
                        <>
                          <button
                            onClick={() => handleSeriesFixtureSetup(fix.id)}
                            className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                          >
                            {fix.status === 'LIVE'
                              ? 'Resume Live'
                              : 'Select XI & Play / Sim'}
                          </button>
                          {isSimming ? (
                            <button
                              type="button"
                              onClick={() => handleStopFixtureSim(fix.id)}
                              className="px-3 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-xs cursor-pointer"
                            >
                              ⏹ Stop Sim
                            </button>
                          ) : (
                            <button
                              disabled={Boolean(simulatingFixtureId)}
                              onClick={() => handleSeriesFixtureSim(fix.id)}
                              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-semibold text-xs border border-slate-700 cursor-pointer"
                            >
                              ⚡ Instant Sim
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="px-3 py-1 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold">
                          {fix.status}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    }
  }

  if (isCreating) {
    const tAObj = teamsMap[bilateralTeamA];
    const tBObj = teamsMap[bilateralTeamB];
    const defaultBilateralPlaceholder =
      bilateralPool === 'INTERNATIONAL'
        ? `${tAObj?.name ?? 'India'} tour of ${tBObj?.name ?? 'Australia'}`
        : `${tAObj?.name ?? 'India'} vs ${
            tBObj?.name ?? 'Australia'
          } ${bilateralLength}-Match ${matchFormat} Series`;

    const creationSquadTeams = isBilateralMode
      ? [bilateralTeamA, bilateralTeamB]
          .filter(Boolean)
          .map((id) => teamsMap[id])
          .filter((t): t is Team => Boolean(t))
      : selectedTeamIds
          .map((id) => teamsMap[id])
          .filter((t): t is Team => Boolean(t));

    const activeDraftTeamId =
      creationSquadTeams.find((t) => t.id === draftSquadTeamId)?.id ??
      creationSquadTeams[0]?.id ??
      '';
    const activeDraftSide: 'A' | 'B' =
      activeDraftTeamId === bilateralTeamB ? 'B' : 'A';
    const activeDraftRoster = activeDraftTeamId
      ? getFullRosterForTeam(activeDraftTeamId, matchFormat)
      : [];
    const activeDraftSelectedIds = activeDraftTeamId
      ? draftSquadByTeamId[activeDraftTeamId] ??
        activeDraftRoster.map((p) => p.id)
      : [];

    const allDraftSquadsValid = creationSquadTeams.every((t) => {
      const arr = draftSquadByTeamId[t.id];
      return !arr || arr.length >= 11;
    });

    return (
      <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-3xl mx-auto space-y-6">
        <input
          ref={draftSquadFileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            if (!activeDraftTeamId) return;
            void handleDraftSquadJsonFile(e, activeDraftTeamId, activeDraftSide);
          }}
        />

        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-extrabold">
              {isBilateralMode
                ? 'Start Bilateral Series'
                : 'Create Tournament'}
            </h1>
            <p className="text-xs text-slate-400">
              {isBilateralMode
                ? 'Head-to-Head Multi-Match Tour • Top Run-Scorer & Wicket-Taker Leaderboards'
                : activePreset?.formatType === 'IPL'
                ? 'Round-Robin + IPL Qualifier 1 / Eliminator / Qualifier 2 / Final'
                : activePreset?.formatType === 'BBL'
                ? 'BBL 40 League Matches + Qualifier / Knockout / Challenger / Final'
                : activePreset?.formatType === 'WTC'
                ? 'User-Curated Bilateral Test Series • Ranked by PCT% • WTC Final'
                : activePreset?.formatType === 'T20_WC_2026'
                ? '20 Teams • 4 Groups of 5 → Super 8s → Semi-Finals → Final'
                : activePreset?.formatType === 'ODI_WC_2023'
                ? '10-Team Round-Robin (45 Matches) → Semi-Finals → Final'
                : 'Round-Robin Group Stage + Semi-Finals + Final'}
            </p>
          </div>
          <button
            onClick={() => setIsCreating(false)}
            className="px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
          {isBilateralMode ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Team Category
                  </label>
                  <select
                    value={bilateralPool}
                    onChange={(e) => {
                      const pool = e.target.value as
                        | 'INTERNATIONAL'
                        | 'IPL'
                        | 'BBL';
                      setBilateralPool(pool);
                      if (pool !== 'INTERNATIONAL' && matchFormat === 'TEST') {
                        setMatchFormat('T20');
                      }
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  >
                    <option value="INTERNATIONAL">International Teams</option>
                    <option value="IPL">IPL</option>
                    <option value="BBL">BBL</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Match Format
                  </label>
                  <select
                    value={matchFormat}
                    onChange={(e) =>
                      setMatchFormat(e.target.value as MatchFormat)
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  >
                    <option value="T20">T20 (20 Overs)</option>
                    <option value="ODI">ODI (50 Overs)</option>
                    <option value="TEST">Test Match (5 Days)</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Number of Matches
                  </label>
                  <select
                    value={bilateralLength}
                    onChange={(e) => setBilateralLength(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  >
                    {[2, 3, 4, 5, 7].map((count) => (
                      <option key={count} value={count}>
                        {count}-Match Series
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-1.5">
                  <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                    Home / Team 1
                  </label>
                  <div className="flex items-center gap-2.5">
                    <TeamLogo
                      teamId={bilateralTeamA}
                      shortName={tAObj?.shortName ?? 'T1'}
                      size="md"
                    />
                    <select
                      value={bilateralTeamA}
                      onChange={(e) => setBilateralTeamA(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm font-bold text-white"
                    >
                      {eligibleTeams
                        .filter(
                          (t) =>
                            matchFormat !== 'TEST' || t.isTestNation !== false
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.shortName})
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-1.5">
                  <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                    Touring / Team 2
                  </label>
                  <div className="flex items-center gap-2.5">
                    <TeamLogo
                      teamId={bilateralTeamB}
                      shortName={tBObj?.shortName ?? 'T2'}
                      size="md"
                    />
                    <select
                      value={bilateralTeamB}
                      onChange={(e) => setBilateralTeamB(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm font-bold text-white"
                    >
                      {eligibleTeams
                        .filter(
                          (t) =>
                            matchFormat !== 'TEST' || t.isTestNation !== false
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.shortName})
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                  Series Title (Optional)
                </label>
                <input
                  type="text"
                  value={customName}
                  placeholder={defaultBilateralPlaceholder}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </div>

              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-sky-300">
                    Squad (Min 11 Players Each)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftSquadTeamId(bilateralTeamA);
                      setShowCreationSquadEditor((prev) => !prev);
                    }}
                    className="text-xs text-emerald-400 hover:underline font-semibold cursor-pointer"
                  >
                    {showCreationSquadEditor
                      ? 'Hide Squad Picker'
                      : 'Customize Squad'}
                  </button>
                </div>

                {showCreationSquadEditor && activeDraftTeamId && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={activeDraftTeamId}
                        onChange={(e) => setDraftSquadTeamId(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                      >
                        {creationSquadTeams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} (
                            {
                              (
                                draftSquadByTeamId[t.id] ??
                                getFullRosterForTeam(t.id, matchFormat).map(
                                  (p) => p.id
                                )
                              ).length
                            }{' '}
                            selected)
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => draftSquadFileRef.current?.click()}
                          className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[11px] font-bold text-indigo-300 cursor-pointer"
                        >
                          📥 Pick Squad from JSON
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDraftSquadByTeamId((prev) => ({
                              ...prev,
                              [activeDraftTeamId]: [],
                            }));
                            setDraftSquadNotice(null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-300 cursor-pointer"
                        >
                          Clear
                        </button>
                        <span
                          className={`text-xs font-bold ${
                            activeDraftSelectedIds.length >= 11
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {activeDraftSelectedIds.length} /{' '}
                          {activeDraftRoster.length} (Min 11)
                        </span>
                      </div>
                    </div>

                    {draftSquadNotice && (
                      <div className="bg-indigo-500/15 border border-indigo-400/40 rounded-lg px-3 py-1.5 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                        <span>{draftSquadNotice}</span>
                        <button
                          type="button"
                          onClick={() => setDraftSquadNotice(null)}
                          className="underline cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-48 overflow-y-auto">
                      {activeDraftRoster.map((pl) => {
                        const checked = activeDraftSelectedIds.includes(pl.id);
                        return (
                          <label
                            key={pl.id}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                              checked
                                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                                : 'bg-slate-900 border-slate-800 text-slate-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                toggleDraftSquadPlayer(activeDraftTeamId, pl.id)
                              }
                              className="accent-emerald-500"
                            />
                            <span className="truncate">{pl.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={bilateralTeamA === bilateralTeamB || !allDraftSquadsValid}
                onClick={handleCreate}
                className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm cursor-pointer"
              >
                {bilateralTeamA === bilateralTeamB
                  ? 'Select Two Different Teams'
                  : !allDraftSquadsValid
                  ? 'Each Squad Must Have At Least 11 Players'
                  : `Start ${bilateralLength}-Match ${matchFormat} Bilateral Series →`}
              </button>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
                  Pre-Built Tournament Format
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {tournamentOnlyPresets.map((p, idx) => (
                    <button
                      key={p.formatType}
                      type="button"
                      onClick={() => handleSelectPreset(idx)}
                      className={`p-3 rounded-xl border text-left text-xs font-bold transition cursor-pointer ${
                        presetIdx === idx
                          ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                          : 'bg-slate-950 text-slate-200 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div>{p.label}</div>
                      <div
                        className={`text-[11px] font-normal mt-0.5 ${
                          presetIdx === idx ? 'text-slate-900' : 'text-slate-400'
                        }`}
                      >
                        {p.formatType === 'IPL'
                          ? '10 IPL Teams • Q1/Elim/Q2'
                          : p.formatType === 'BBL'
                          ? '8 BBL Teams • 40 League + 4 Finals'
                          : p.formatType === 'WTC'
                          ? '9 Test Nations • Custom Series'
                          : p.formatType === 'T20_WC_2026'
                          ? '20 Teams • 4 Groups → Super 8'
                          : '10 Teams • 45 League Matches'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Tournament Title
                  </label>
                  <input
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Match Format
                  </label>
                  <select
                    value={matchFormat}
                    onChange={(e) =>
                      setMatchFormat(e.target.value as MatchFormat)
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  >
                    <option value="T20">T20 (20 Overs)</option>
                    <option value="ODI">ODI (50 Overs)</option>
                    <option value="TEST">Test Match (5 Days)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
                    {activePreset?.formatType === 'IPL'
                      ? `IPL Teams (${selectedTeamIds.length}/${eligibleTeams.length} Selected)`
                      : activePreset?.formatType === 'BBL'
                      ? `BBL Teams (${selectedTeamIds.length}/${eligibleTeams.length} Selected)`
                      : activePreset?.formatType === 'WTC'
                      ? `Test-Playing Nations (${selectedTeamIds.length}/${eligibleTeams.length} Selected)`
                      : `International Teams (${selectedTeamIds.length}/${eligibleTeams.length} Selected)`}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedTeamIds(
                        selectedTeamIds.length === eligibleTeams.length
                          ? []
                          : eligibleTeams.map((t) => t.id)
                      )
                    }
                    className="text-xs text-sky-400 hover:underline cursor-pointer"
                  >
                    {selectedTeamIds.length === eligibleTeams.length
                      ? 'Clear All'
                      : `Select All ${eligibleTeams.length}`}
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {eligibleTeams.map((t) => {
                    const active = selectedTeamIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleTeam(t.id)}
                        className={`px-3 py-2.5 rounded-xl border text-left text-xs font-semibold transition flex items-center gap-2 cursor-pointer ${
                          active
                            ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <TeamLogo
                          teamId={t.id}
                          shortName={t.shortName}
                          size="sm"
                        />
                        <span className="truncate">{t.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {creationSquadTeams.length > 0 && (
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-300">
                      Squad Per Team (Min 11 Players Each)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!activeDraftTeamId) {
                          setDraftSquadTeamId(creationSquadTeams[0].id);
                        }
                        setShowCreationSquadEditor((prev) => !prev);
                      }}
                      className="text-xs text-emerald-400 hover:underline font-semibold cursor-pointer"
                    >
                      {showCreationSquadEditor
                        ? 'Hide Squad Picker'
                        : 'Customize Squad'}
                    </button>
                  </div>

                  {showCreationSquadEditor && activeDraftTeamId && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <select
                          value={activeDraftTeamId}
                          onChange={(e) => setDraftSquadTeamId(e.target.value)}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                        >
                          {creationSquadTeams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} (
                              {
                                (
                                  draftSquadByTeamId[t.id] ??
                                  getFullRosterForTeam(t.id, matchFormat).map(
                                    (p) => p.id
                                  )
                                ).length
                              }{' '}
                              players)
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => draftSquadFileRef.current?.click()}
                            className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[11px] font-bold text-indigo-300 cursor-pointer"
                          >
                            📥 Pick Squad from JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDraftSquadByTeamId((prev) => ({
                                ...prev,
                                [activeDraftTeamId]: [],
                              }));
                              setDraftSquadNotice(null);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-300 cursor-pointer"
                          >
                            Clear
                          </button>
                          <span
                            className={`text-xs font-bold ${
                              activeDraftSelectedIds.length >= 11
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {activeDraftSelectedIds.length} /{' '}
                            {activeDraftRoster.length} (Min 11)
                          </span>
                        </div>
                      </div>

                      {draftSquadNotice && (
                        <div className="bg-indigo-500/15 border border-indigo-400/40 rounded-lg px-3 py-1.5 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                          <span>{draftSquadNotice}</span>
                          <button
                            type="button"
                            onClick={() => setDraftSquadNotice(null)}
                            className="underline cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-48 overflow-y-auto">
                        {activeDraftRoster.map((pl) => {
                          const checked = activeDraftSelectedIds.includes(
                            pl.id
                          );
                          return (
                            <label
                              key={pl.id}
                              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                                checked
                                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                                  : 'bg-slate-900 border-slate-800 text-slate-400'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  toggleDraftSquadPlayer(
                                    activeDraftTeamId,
                                    pl.id
                                  )
                                }
                                className="accent-emerald-500"
                              />
                              <span className="truncate">{pl.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={selectedTeamIds.length < 2 || !allDraftSquadsValid}
                onClick={handleCreate}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm cursor-pointer"
              >
                {!allDraftSquadsValid
                  ? 'Each Selected Team Squad Must Have At Least 11 Players'
                  : activePreset?.formatType === 'WTC'
                  ? 'Initialize WTC Standings & Add Series →'
                  : 'Generate Fixtures & Start Tournament →'}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (activeTournament) {
    const isBilateral = activeTournament.formatType === 'BILATERAL';
    const isWtc = activeTournament.formatType === 'WTC';
    const isMultiGroupT20Wc =
      activeTournament.formatType === 'T20_WC_2026' &&
      (activeTournament.pointsTable ?? []).some((e) => Boolean(e.group));

    const canEditGroupsNow =
      isMultiGroupT20Wc &&
      !(activeTournament.fixtures ?? []).some(
        (f) =>
          f.stage === 'GROUP' &&
          !f.group?.startsWith('Super 8') &&
          f.status !== 'UPCOMING'
      );

    const champion = activeTournament.championTeamId
      ? teamsMap[activeTournament.championTeamId]
      : undefined;

    const wtcEligibleTeams = (activeTournament.teamIds ?? [])
      .map((id) => teamsMap[id])
      .filter((t): t is Team => Boolean(t) && t.isTestNation !== false);

    const hasWtcFinal = (activeTournament.fixtures ?? []).some(
      (f) => f.stage === 'FINAL'
    );

    const parsedImport = showImportFixtures
      ? parseRealLifeFixturesInput(
          importFixturesText,
          (activeTournament.teamIds ?? [])
            .map((id) => teamsMap[id])
            .filter((t): t is Team => Boolean(t))
        )
      : null;

    const handleConfirmImportFixtures = async () => {
      if (!parsedImport || parsedImport.error || parsedImport.pairs.length === 0)
        return;
      if (
        parsedImport.consecutiveWarnings.length > 0 &&
        !importOverrideConsecutive
      ) {
        return;
      }
      await importRealLifeFixtures(activeTournament.id, parsedImport.pairs);
      setShowImportFixtures(false);
      setImportFixturesText('');
      setImportOverrideConsecutive(false);
    };

    const openActiveTeamSquadEditor = (tid: string) => {
      const roster = getFullRosterForTeam(tid, activeTournament.matchFormat);
      const currentAssigned =
        activeTournament.squadByTeamId?.[tid] ?? roster.map((p) => p.id);
      setEditingActiveSquadTeamId(tid);
      setEditingActiveSquadPlayerIds(currentAssigned);
    };

    const handleSaveActiveTeamSquad = async () => {
      if (!editingActiveSquadTeamId) return;
      const res = await updateTournamentTeamSquad(
        activeTournament.id,
        editingActiveSquadTeamId,
        editingActiveSquadPlayerIds
      );
      if (!res.ok && res.error) {
        flashReorderAlert(res.error);
      } else {
        setEditingActiveSquadTeamId(null);
      }
    };

    const handleGroupAction = async (
      action:
        | { mode: 'ASSIGN'; teamId: string; targetGroup: string }
        | { mode: 'RANDOMIZE' }
        | { mode: 'RESET' }
    ) => {
      const res = await updateTournamentGroups(activeTournament.id, action);
      if (!res.ok && res.error) {
        flashReorderAlert(res.error);
      }
    };

    const renderStandingsTable = (
      title: string,
      subtitle: string,
      rows: PointsTableEntry[],
      qualifyCount: number
    ) => (
      <div
        key={title}
        className={`border rounded-2xl overflow-hidden ${cardThemeClass}`}
      >
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-sm text-slate-100">{title}</span>
          <span className="text-[11px] text-slate-400">{subtitle}</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs uppercase bg-slate-950/60 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">#</th>
                <th className="py-2.5 px-3">Team</th>
                <th className="py-2.5 px-3 text-right">P</th>
                <th className="py-2.5 px-3 text-right">W</th>
                <th className="py-2.5 px-3 text-right">L</th>
                <th className="py-2.5 px-3 text-right">
                  {isWtc ? 'D' : 'T'}
                </th>
                {isWtc ? (
                  <>
                    <th className="py-2.5 px-3 text-right">PTS</th>
                    <th className="py-2.5 px-4 text-right">PCT%</th>
                  </>
                ) : (
                  <>
                    <th className="py-2.5 px-3 text-right">NRR</th>
                    <th className="py-2.5 px-4 text-right">PTS</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.map((row, idx) => {
                const team = teamsMap[row.teamId];
                const qualifies = idx < qualifyCount;
                return (
                  <tr
                    key={`${row.group ?? 'all'}_${row.teamId}`}
                    className={qualifies ? 'bg-emerald-500/5' : ''}
                  >
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-400">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-100">
                      <div className="flex items-center gap-2.5">
                        <TeamLogo
                          teamId={row.teamId}
                          shortName={team?.shortName ?? 'TM'}
                          size="sm"
                        />
                        <span>{team?.name ?? row.teamId}</span>
                        {qualifies && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                            {isWtc
                              ? 'FINAL'
                              : activeTournament.formatType === 'IPL' && idx < 2
                              ? 'Q1'
                              : 'Q'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-300">
                      {row.matchesPlayed}
                    </td>
                    <td className="py-2.5 px-3 text-right text-emerald-400 font-semibold">
                      {row.wins}
                    </td>
                    <td className="py-2.5 px-3 text-right text-rose-400">
                      {row.losses}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-400">
                      {isWtc ? row.draws ?? 0 : row.ties}
                    </td>
                    {isWtc ? (
                      <>
                        <td className="py-2.5 px-3 text-right text-slate-200 font-semibold">
                          {row.points}
                        </td>
                        <td className="py-2.5 px-4 text-right font-extrabold text-amber-300">
                          {(row.pct ?? 0).toFixed(2)}%
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-200">
                          {row.netRunRate >= 0
                            ? `+${row.netRunRate.toFixed(3)}`
                            : row.netRunRate.toFixed(3)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-extrabold text-white">
                          {row.points}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );

    const ptsRows = activeTournament.pointsTable ?? [];
    const fixRows = activeTournament.fixtures ?? [];
    const row1 = ptsRows[0];
    const row2 = ptsRows[1];
    const t1 = row1 ? teamsMap[row1.teamId] : undefined;
    const t2 = row2 ? teamsMap[row2.teamId] : undefined;

    let liveBilateralStanding = '';
    if (isBilateral && row1 && row2) {
      const completedCount = fixRows.filter(
        (f) => f.status === 'COMPLETED'
      ).length;
      if (activeTournament.status === 'COMPLETED') {
        liveBilateralStanding =
          activeTournament.seriesResultText ??
          (row1.wins > row2.wins
            ? `${t1?.name} won series ${row1.wins}–${row2.wins}`
            : `Series drawn ${row1.wins}–${row2.wins}`);
      } else if (completedCount === 0) {
        liveBilateralStanding = `${fixRows.length}-Match ${activeTournament.matchFormat} Series • Yet to start`;
      } else if (row1.wins > row2.wins) {
        liveBilateralStanding = `${t1?.name} leads the ${fixRows.length}-match series ${row1.wins}–${row2.wins}`;
      } else {
        liveBilateralStanding = `Series level ${row1.wins}–${row2.wins} (${
          fixRows.length - completedCount
        } remaining)`;
      }
    }

    const super8Groups = ['Super 8 Group 1', 'Super 8 Group 2'].filter((g) =>
      ptsRows.some((e) => e.group === g)
    );
    const stage1Groups = GROUP_OPTIONS.filter((g) =>
      ptsRows.some((e) => e.group === g)
    );

    const tournamentPlayerPool = Array.from(
      new Set(
        (tournamentMatches ?? []).flatMap((m) => [
          ...(m?.playingXIA ?? []),
          ...(m?.playingXIB ?? []),
        ])
      )
    )
      .map((id) => players.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    const activeEditRoster = editingActiveSquadTeamId
      ? getFullRosterForTeam(
          editingActiveSquadTeamId,
          activeTournament.matchFormat
        )
      : [];

    return (
      <div className={`min-h-screen p-4 sm:p-6 ${containerThemeClass}`}>
        {editingActiveSquadTeamId && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    {teamsMap[editingActiveSquadTeamId]?.name} — Squad
                  </h3>
                  <p className="text-xs text-slate-400">
                    Select at least 11 players available for this squad
                  </p>
                </div>
                <button
                  onClick={() => setEditingActiveSquadTeamId(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="text-xs font-bold text-emerald-400">
                Selected: {editingActiveSquadPlayerIds.length} /{' '}
                {activeEditRoster.length} (Min 11)
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-64 overflow-y-auto">
                {activeEditRoster.map((pl) => {
                  const checked = editingActiveSquadPlayerIds.includes(pl.id);
                  return (
                    <label
                      key={pl.id}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                        checked
                          ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setEditingActiveSquadPlayerIds((prev) =>
                            prev.includes(pl.id)
                              ? prev.filter((id) => id !== pl.id)
                              : [...prev, pl.id]
                          )
                        }
                        className="accent-emerald-500"
                      />
                      <span className="truncate">{pl.name}</span>
                    </label>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setEditingActiveSquadTeamId(null)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  disabled={editingActiveSquadPlayerIds.length < 11}
                  onClick={handleSaveActiveTeamSquad}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  Save Squad →
                </button>
              </div>
            </div>
          </div>
        )}

        {showImportFixtures && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    📥 Import Real-Life Fixtures
                  </h3>
                  <p className="text-xs text-slate-400">
                    Paste matchups line-by-line (e.g., <code>IND vs PAK</code>) or JSON array to replace upcoming schedule
                  </p>
                </div>
                <button
                  onClick={() => setShowImportFixtures(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <textarea
                rows={8}
                value={importFixturesText}
                onChange={(e) => {
                  setImportFixturesText(e.target.value);
                  setImportOverrideConsecutive(false);
                }}
                placeholder={`IND vs AUS\nENG vs SA\nNZ vs PAK`}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 font-mono text-xs text-white"
              />

              {parsedImport?.error && (
                <div className="text-xs text-rose-400 font-semibold">
                  {parsedImport.error}
                </div>
              )}

              {parsedImport &&
                !parsedImport.error &&
                parsedImport.consecutiveWarnings.length > 0 && (
                  <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl p-3 space-y-2 text-xs text-amber-200">
                    <div className="font-bold">
                      ⚠️ Consecutive League Match Warning:
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                      {parsedImport.consecutiveWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                    <label className="flex items-center gap-2 pt-1 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={importOverrideConsecutive}
                        onChange={(e) =>
                          setImportOverrideConsecutive(e.target.checked)
                        }
                        className="accent-amber-400"
                      />
                      <span>Override consecutive-match rule and import anyway</span>
                    </label>
                  </div>
                )}

              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowImportFixtures(false)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  disabled={
                    !parsedImport ||
                    Boolean(parsedImport.error) ||
                    parsedImport.pairs.length === 0 ||
                    (parsedImport.consecutiveWarnings.length > 0 &&
                      !importOverrideConsecutive)
                  }
                  onClick={handleConfirmImportFixtures}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  Import {parsedImport?.pairs.length ?? 0} Fixtures →
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="max-w-5xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div
                className={`text-xs uppercase tracking-wider font-bold ${
                  isIplTournamentView ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                {isIplTournamentView && '🏆 IPL OFFICIAL BROADCAST • '}
                {isBilateral
                  ? `${fixRows.length}-Match ${activeTournament.matchFormat} Bilateral Series`
                  : `${activeTournament.matchFormat} Tournament • ${
                      (activeTournament.teamIds ?? []).length
                    } Teams`}
              </div>
              <h1 className="text-2xl font-extrabold mt-0.5">
                {activeTournament.name}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canEditGroupsNow && (
                <button
                  onClick={() => setShowGroupEditor((prev) => !prev)}
                  className="px-3.5 py-2 rounded-lg text-xs font-bold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-400/40 cursor-pointer"
                >
                  {showGroupEditor ? 'Hide Group Editor' : '🗂️ Edit Groups'}
                </button>
              )}
              <button
                onClick={() => setActiveSubTab('STANDINGS')}
                className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  activeSubTab === 'STANDINGS'
                    ? isIplTournamentView
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-900 text-slate-300 border border-slate-800'
                }`}
              >
                {isBilateral
                  ? 'Series Scoreline & Matches'
                  : 'Points Table & Fixtures'}
              </button>
              <button
                onClick={() => setActiveSubTab('STATS')}
                className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  activeSubTab === 'STATS'
                    ? isIplTournamentView
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-900 text-slate-300 border border-slate-800'
                }`}
              >
                📊{' '}
                {isBilateral
                  ? 'Series Stats & Players'
                  : 'Stats & Player Explorer'}
              </button>
              <button
                onClick={() =>
                  handleDeleteEvent(activeTournament.id, activeTournament.name)
                }
                className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer"
              >
                🗑️ Delete
              </button>
              <button
                onClick={() => setSelectedTournamentId(null)}
                className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 cursor-pointer"
              >
                {isBilateral
                  ? '← All Bilateral Series'
                  : '← All Tournaments'}
              </button>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-300">Squad:</span>
            <div className="flex flex-wrap gap-1.5">
              {(activeTournament.teamIds ?? []).map((tid) => {
                const tObj = teamsMap[tid];
                const customCount = activeTournament.squadByTeamId?.[tid]?.length;
                return (
                  <button
                    key={tid}
                    type="button"
                    onClick={() => openActiveTeamSquadEditor(tid)}
                    className="px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    {tObj?.shortName ?? tid}
                    {customCount ? ` (${customCount})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {showGroupEditor && canEditGroupsNow && (
            <div className="bg-slate-900 border border-indigo-500/50 rounded-2xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs uppercase tracking-wider text-indigo-300 font-bold">
                    Group Assignments Editor (Edit Teams in Groups)
                  </div>
                  <p className="text-xs text-slate-400">
                    Change any team&apos;s group below, randomize groups, or reset to initial seeding (regenerates unplayed group fixtures).
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleGroupAction({ mode: 'RANDOMIZE' })}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    🔀 Randomize Groups
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGroupAction({ mode: 'RESET' })}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 font-bold text-xs cursor-pointer"
                  >
                    ↺ Reset to Initial
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                {(activeTournament.teamIds ?? []).map((tid) => {
                  const tObj = teamsMap[tid];
                  const currGroup =
                    ptsRows.find((e) => e.teamId === tid)?.group ?? 'Group A';
                  return (
                    <div
                      key={tid}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-bold text-white truncate">
                        {tObj?.name ?? tid}
                      </span>
                      <select
                        aria-label={`Group for ${tObj?.name ?? tid}`}
                        value={currGroup}
                        onChange={(e) =>
                          handleGroupAction({
                            mode: 'ASSIGN',
                            teamId: tid,
                            targetGroup: e.target.value,
                          })
                        }
                        className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] font-bold text-emerald-300"
                      >
                        {GROUP_OPTIONS.map((gOpt) => (
                          <option key={gOpt} value={gOpt}>
                            {gOpt}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {reorderAlert && (
            <div className="bg-rose-500/20 border border-rose-400/60 text-rose-200 px-4 py-3 rounded-xl text-xs font-bold">
              ⚠️ {reorderAlert}
            </div>
          )}

          {activeTournament.manOfTheSeriesId &&
            tournamentPlayerPool.length > 0 && (
              <div className="bg-amber-500/15 border border-amber-400/50 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-widest text-amber-300 font-extrabold">
                    🌟 Man of the Series
                    {activeTournament.manOfTheSeriesId ===
                    activeTournament.autoManOfTheSeriesId
                      ? ' • Auto-Selected'
                      : ' • Manual Override'}
                  </div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {activeTournament.manOfTheSeriesSummary ??
                      players.find(
                        (p) => p.id === activeTournament.manOfTheSeriesId
                      )?.name ??
                      'Player'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] uppercase tracking-wider text-amber-200 font-semibold">
                    Change M.O.S.:
                  </label>
                  <select
                    aria-label="Change Man of the Series"
                    value={activeTournament.manOfTheSeriesId}
                    onChange={(e) =>
                      setManualManOfTheSeries(
                        activeTournament.id,
                        e.target.value
                      )
                    }
                    className="bg-slate-950 border border-amber-400/40 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                  >
                    {tournamentPlayerPool.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({teamsMap[p.teamId]?.shortName ?? ''})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

          {activeTournament.status === 'COMPLETED' && (
            <div className="bg-amber-500/15 border border-amber-500/50 rounded-2xl p-5 flex flex-col items-center justify-center gap-2 text-center">
              <div className="text-xs uppercase tracking-widest text-amber-300 font-bold">
                {isBilateral
                  ? champion
                    ? '🏆 Series Winners'
                    : '🤝 Series Tied'
                  : isWtc
                  ? '🏆 ICC World Test Championship Mace Winners'
                  : '🏆 Tournament Champions'}
              </div>
              {champion ? (
                <div className="flex items-center gap-3">
                  <TeamLogo
                    teamId={champion.id}
                    shortName={champion.shortName}
                    size="lg"
                  />
                  <span className="text-2xl font-extrabold text-white">
                    {champion.name}
                  </span>
                </div>
              ) : (
                <div className="text-xl font-extrabold text-white">
                  {activeTournament.seriesResultText}
                </div>
              )}
              {activeTournament.seriesResultText && (
                <div className="text-xs text-amber-200 font-semibold">
                  {activeTournament.seriesResultText}
                </div>
              )}
            </div>
          )}

          {activeSubTab === 'STATS' ? (
            <TournamentStats
              tournament={activeTournament}
              matches={tournamentMatches}
              teams={teamsMap}
              players={players}
            />
          ) : (
            <>
              {isWtc && activeTournament.status === 'ACTIVE' && (
                <div className="bg-slate-900 border border-indigo-500/40 rounded-2xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs uppercase tracking-wider text-indigo-300 font-bold">
                        WTC Cycle Schedule Builder
                      </div>
                      <p className="text-xs text-slate-400">
                        Add bilateral Test series or link an existing Test series, then schedule the WTC Final (#1 vs #2 on PCT%).
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setShowWtcAddSeries((prev) => !prev)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                      >
                        {showWtcAddSeries
                          ? 'Close Series Form'
                          : '+ Add WTC Test Series'}
                      </button>
                      {!hasWtcFinal &&
                        fixRows.some((f) => f.status === 'COMPLETED') && (
                          <button
                            type="button"
                            onClick={() =>
                              scheduleWtcFinal(activeTournament.id)
                            }
                            className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs cursor-pointer"
                          >
                            🏆 Schedule WTC Final (#1 vs #2)
                          </button>
                        )}
                    </div>
                  </div>

                  {linkableTestSeries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                      <span className="text-xs text-slate-300 font-semibold">
                        Link Existing Bilateral Test Series:
                      </span>
                      <select
                        value={selectedLinkSeriesId}
                        onChange={(e) => setSelectedLinkSeriesId(e.target.value)}
                        className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                      >
                        {linkableTestSeries.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedLinkSeriesId) {
                            linkExistingBilateralSeriesToWtc(
                              activeTournament.id,
                              selectedLinkSeriesId
                            );
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                      >
                        + Link to WTC
                      </button>
                    </div>
                  )}

                  {showWtcAddSeries && (
                    <form
                      onSubmit={handleAddWtcSeriesSubmit}
                      className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800 items-end"
                    >
                      <div>
                        <label className="text-[11px] uppercase text-slate-400 font-semibold block mb-1">
                          Home Nation
                        </label>
                        <select
                          value={wtcTeamA}
                          onChange={(e) => setWtcTeamA(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-bold text-white"
                        >
                          {wtcEligibleTeams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] uppercase text-slate-400 font-semibold block mb-1">
                          Touring Nation
                        </label>
                        <select
                          value={wtcTeamB}
                          onChange={(e) => setWtcTeamB(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-bold text-white"
                        >
                          {wtcEligibleTeams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] uppercase text-slate-400 font-semibold block mb-1">
                          Number of Tests
                        </label>
                        <select
                          value={wtcNumTests}
                          onChange={(e) =>
                            setWtcNumTests(Number(e.target.value))
                          }
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-bold text-white"
                        >
                          {[2, 3, 4, 5].map((n) => (
                            <option key={n} value={n}>
                              {n}-Test Series
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] uppercase text-slate-400 font-semibold block mb-1">
                          Series Name (Optional)
                        </label>
                        <input
                          type="text"
                          value={wtcSeriesLabel}
                          onChange={(e) => setWtcSeriesLabel(e.target.value)}
                          placeholder="e.g., Border-Gavaskar Trophy"
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
                        />
                      </div>

                      <div className="sm:col-span-4 flex justify-end">
                        <button
                          type="submit"
                          disabled={wtcTeamA === wtcTeamB}
                          className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
                        >
                          Add {wtcNumTests}-Test Series →
                        </button>
                      </div>
                    </form>
                  )}

                  {(() => {
                    const wtcSeriesGroups = Array.from(
                      fixRows
                        .filter((f) => f.stage === 'WTC_SERIES')
                        .reduce((acc, f) => {
                          const key =
                            f.seriesLabel ??
                            [f.teamAId, f.teamBId].sort().join('__');
                          const list = acc.get(key) ?? [];
                          list.push(f);
                          acc.set(key, list);
                          return acc;
                        }, new Map<string, typeof fixRows>())
                        .entries()
                    );

                    if (wtcSeriesGroups.length === 0) return null;

                    return (
                      <div className="pt-3 border-t border-slate-800/80 space-y-2">
                        <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                          Added WTC Bilateral Series ({wtcSeriesGroups.length})
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {wtcSeriesGroups.map(([key, list]) => {
                            const done = list.filter(
                              (x) => x.status === 'COMPLETED'
                            ).length;
                            return (
                              <div
                                key={key}
                                className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs"
                              >
                                <span className="font-bold text-slate-200">
                                  {key}
                                </span>
                                <span className="text-slate-400">
                                  ({done}/{list.length} Tests)
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRemoveWtcSeries(
                                      activeTournament.id,
                                      key,
                                      key
                                    )
                                  }
                                  className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 font-bold cursor-pointer"
                                  title="Remove WTC Series"
                                >
                                  🗑️ Remove
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {isBilateral && row1 && row2 ? (
                <div className={`border rounded-2xl p-5 space-y-4 ${cardThemeClass}`}>
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <TeamLogo
                        teamId={row1.teamId}
                        shortName={t1?.shortName ?? 'T1'}
                        size="lg"
                      />
                      <div>
                        <div className="font-extrabold text-base sm:text-lg text-white">
                          {t1?.name}
                        </div>
                        <div className="text-xs text-slate-400">
                          {row1.wins}W • {row1.losses}L
                          {activeTournament.matchFormat === 'TEST'
                            ? ` • ${row1.draws ?? 0}D`
                            : ` • ${row1.ties}T`}
                        </div>
                      </div>
                    </div>

                    <div className="px-5 py-2.5 rounded-2xl bg-slate-950 border border-slate-800 text-center">
                      <div className="text-2xl sm:text-3xl font-black tracking-wider text-emerald-400">
                        {row1.wins} — {row2.wins}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {liveBilateralStanding}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 sm:flex-row-reverse sm:text-right">
                      <TeamLogo
                        teamId={row2.teamId}
                        shortName={t2?.shortName ?? 'T2'}
                        size="lg"
                      />
                      <div>
                        <div className="font-extrabold text-base sm:text-lg text-white">
                          {t2?.name}
                        </div>
                        <div className="text-xs text-slate-400">
                          {row2.wins}W • {row2.losses}L
                          {activeTournament.matchFormat === 'TEST'
                            ? ` • ${row2.draws ?? 0}D`
                            : ` • ${row2.ties}T`}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : isMultiGroupT20Wc ? (
                <div className="space-y-4">
                  {super8Groups.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {super8Groups.map((gName) =>
                        renderStandingsTable(
                          gName,
                          'Top 2 advance to Semi-Finals',
                          ptsRows.filter((e) => e.group === gName),
                          2
                        )
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {stage1Groups.map((gName) =>
                      renderStandingsTable(
                        `Stage 1 — ${gName}`,
                        'Top 2 advance to Super 8s',
                        ptsRows.filter((e) => e.group === gName),
                        2
                      )
                    )}
                  </div>
                </div>
              ) : (
                renderStandingsTable(
                  isWtc
                    ? 'WTC Standings (Ranked by PCT%)'
                    : 'Points Table & Net Run Rate (NRR)',
                  isWtc
                    ? 'Top 2 advance to WTC Final (12W / 6T / 4D / 0L)'
                    : activeTournament.formatType === 'IPL'
                    ? 'Top 2 → Qualifier 1 • #3 & #4 → Eliminator'
                    : activeTournament.formatType === 'BBL'
                    ? '40 League Matches • Top 4 to Finals (Qual / KO / Chal / Final)'
                    : `Top ${ptsRows.length >= 4 ? '4' : '2'} qualify for Knockouts`,
                  ptsRows,
                  isWtc ? 2 : ptsRows.length >= 4 ? 4 : 2
                )
              )}

              <div className={`border rounded-2xl overflow-hidden ${cardThemeClass}`}>
                <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-sm text-slate-100">
                    {isBilateral
                      ? `Series Schedule & Results (${fixRows.length} Matches)`
                      : `Fixtures & Results (${fixRows.length} Matches)`}
                  </span>
                  {!isBilateral && activeTournament.status === 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={() => setShowImportFixtures(true)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-sky-300 cursor-pointer"
                    >
                      📥 Import Real-Life Fixtures
                    </button>
                  )}
                </div>

                {fixRows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No Test series added yet. Click{' '}
                    <strong className="text-emerald-400">
                      + Add WTC Test Series
                    </strong>{' '}
                    above to schedule bilateral Test matches.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/70">
                    {fixRows.map((fix, idx) => {
                      const tA = teamsMap[fix.teamAId];
                      const tB = teamsMap[fix.teamBId];
                      const isSimming = simulatingFixtureId === fix.id;
                      const linkedMatch = tournamentMatches.find(
                        (m) => m.id === fix.matchId
                      );

                      const canMoveUp =
                        fix.status === 'UPCOMING' &&
                        idx > 0 &&
                        fixRows[idx - 1]?.status === 'UPCOMING';
                      const canMoveDown =
                        fix.status === 'UPCOMING' && idx < fixRows.length - 1;

                      return (
                        <div
                          key={fix.id}
                          onClick={() => {
                            if (fix.status === 'COMPLETED' && fix.matchId) {
                              onViewMatchScorecard(
                                fix.matchId,
                                activeTournament.id
                              );
                            }
                          }}
                          className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            fix.status === 'COMPLETED' && fix.matchId
                              ? 'hover:bg-slate-800/50 cursor-pointer transition'
                              : ''
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex-wrap">
                              <span>
                                {isBilateral
                                  ? `${activeTournament.matchFormat} #${fix.matchNumber}`
                                  : `Match ${fix.matchNumber}`}
                              </span>
                              <span>•</span>
                              <span
                                className={
                                  fix.stage !== 'GROUP' &&
                                  fix.stage !== 'WTC_SERIES' &&
                                  fix.stage !== 'BILATERAL'
                                    ? 'text-amber-400 font-bold'
                                    : ''
                                }
                              >
                                {fix.seriesLabel
                                  ? fix.seriesLabel
                                  : fix.group
                                  ? fix.group
                                  : fix.stage === 'BILATERAL'
                                  ? 'BILATERAL SERIES'
                                  : fix.stage.replace('_', ' ')}
                              </span>
                            </div>
                            <div className="text-sm font-bold text-white mt-1 flex items-center gap-2 flex-wrap">
                              <TeamLogo
                                teamId={fix.teamAId}
                                shortName={tA?.shortName ?? 'A'}
                                size="sm"
                              />
                              <span>{tA?.name ?? 'Team A'}</span>
                              <span className="text-slate-500 text-xs">vs</span>
                              <TeamLogo
                                teamId={fix.teamBId}
                                shortName={tB?.shortName ?? 'B'}
                                size="sm"
                              />
                              <span>{tB?.name ?? 'Team B'}</span>
                            </div>
                            {linkedMatch &&
                              (linkedMatch.inningsList ?? []).length >= 2 && (
                                <div className="text-xs text-slate-400 mt-1 font-mono">
                                  {linkedMatch.inningsList
                                    .map(
                                      (inn) =>
                                        `${
                                          teamsMap[inn.battingTeamId]?.shortName
                                        } ${inn.runs}/${inn.wickets} (${
                                          inn.overs
                                        } ov)`
                                    )
                                    .join(' • ')}
                                </div>
                              )}
                            {fix.result && (
                              <div className="text-xs text-emerald-400 font-semibold mt-0.5">
                                {fix.result}
                              </div>
                            )}
                          </div>

                          <div
                            className="flex flex-wrap items-center gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {fix.status === 'UPCOMING' && !isBilateral && (
                              <div className="flex items-center gap-1 mr-1">
                                <button
                                  type="button"
                                  disabled={!canMoveUp}
                                  onClick={() =>
                                    handleMoveFixture(fix.id, idx - 1)
                                  }
                                  className="px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-xs text-slate-200 cursor-pointer"
                                  title="Move Up"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  disabled={!canMoveDown}
                                  onClick={() =>
                                    handleMoveFixture(fix.id, idx + 1)
                                  }
                                  className="px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-xs text-slate-200 cursor-pointer"
                                  title="Move Down"
                                >
                                  ↓
                                </button>
                                <select
                                  aria-label="Move to match position"
                                  value={idx}
                                  onChange={(e) =>
                                    handleMoveFixture(
                                      fix.id,
                                      Number(e.target.value)
                                    )
                                  }
                                  className="bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-slate-300"
                                  title="Move to Match #X"
                                >
                                  {fixRows.map((fOpt, i) => (
                                    <option
                                      key={fOpt.id}
                                      value={i}
                                      disabled={fOpt.status !== 'UPCOMING'}
                                    >
                                      #{i + 1}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {fix.status === 'COMPLETED' ? (
                              <>
                                {fix.matchId && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleReplayFixtureMatch(fix.matchId!)
                                    }
                                    className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-bold cursor-pointer"
                                  >
                                    🔄 Replay Match
                                  </button>
                                )}
                                {fix.matchId ? (
                                  <button
                                    onClick={() =>
                                      onViewMatchScorecard(
                                        fix.matchId!,
                                        activeTournament.id
                                      )
                                    }
                                    className="px-3.5 py-2 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-300 text-xs font-bold cursor-pointer"
                                  >
                                    View Scorecard →
                                  </button>
                                ) : (
                                  <span className="px-3 py-1 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold">
                                    Completed
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                <button
                                  onClick={() =>
                                    handlePlayOrSetupFixture(fix.id)
                                  }
                                  className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                                >
                                  {fix.status === 'LIVE'
                                    ? 'Resume Live'
                                    : 'Select XI & Play / Sim'}
                                </button>
                                {isSimming ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStopFixtureSim(fix.id)
                                    }
                                    className="px-3 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-xs cursor-pointer"
                                  >
                                    ⏹ Stop Sim
                                  </button>
                                ) : (
                                  <button
                                    disabled={Boolean(simulatingFixtureId)}
                                    onClick={() => handleInstantSim(fix.id)}
                                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-semibold text-xs border border-slate-700 cursor-pointer"
                                  >
                                    ⚡ Instant Sim
                                  </button>
                                )}
                              </>
                            )}

                            {/* TEMPORARY: Remove stale WTC match button */}
                            {isWtc && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveStaleWtcMatch(
                                    fix.id,
                                    fix.matchId
                                  )
                                }
                                className="px-2.5 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-bold cursor-pointer"
                                title="Temporarily remove stale WTC match"
                              >
                                🗑️ Remove Match
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold">
            {isBilateralMode ? 'Bilateral Series' : 'Tournaments'}
          </h1>
          <p className="text-xs text-slate-400">
            {isBilateralMode
              ? 'Head-to-Head Tours & WTC Test Series • Series Winner & Man of the Series'
              : 'IPL • BBL • ICC WTC (2025–27) • 2026 T20 WC (20 Teams) • 2023 ODI WC'}
          </p>
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleOpenCreate}
            className={`px-4 py-2 rounded-xl font-bold text-xs text-slate-950 cursor-pointer ${
              isBilateralMode
                ? 'bg-sky-500 hover:bg-sky-400'
                : 'bg-emerald-500 hover:bg-emerald-400'
            }`}
          >
            {isBilateralMode ? '+ New Bilateral Series' : '+ New Tournament'}
          </button>
          <button
            onClick={onBackHome}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 cursor-pointer"
          >
            ← Home
          </button>
        </div>
      </div>

      {isBilateralMode ? (
        unifiedSeriesList.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-3">
            <div className="text-sm font-bold text-slate-200">
              No bilateral series created yet
            </div>
            <p className="text-xs text-slate-400">
              Start a 2, 3, 4, 5, or 7-match series between two teams or add a series inside WTC.
            </p>
            <button
              onClick={handleOpenCreate}
              className="px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 font-bold text-xs text-slate-950 cursor-pointer"
            >
              Create Your First Bilateral Series
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {unifiedSeriesList.map((s) => {
              const sFix = Array.isArray(s.fixtures) ? s.fixtures : [];
              const doneCount = sFix.filter(
                (f) => f.status === 'COMPLETED'
              ).length;
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    if (s.sourceType === 'STANDALONE') {
                      setSelectedTournamentId(s.id);
                      setActiveSubTab('STANDINGS');
                    } else {
                      setSelectedUnifiedSeriesId(s.id);
                    }
                  }}
                  className="w-full bg-slate-900 hover:bg-slate-800/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between text-left transition cursor-pointer"
                >
                  <div>
                    <div className="font-bold text-base text-white">{s.name}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {s.matchFormat} • {s.sourceLabel} • {doneCount}/
                      {sFix.length} Matches • {s.seriesWinnerText}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                        s.status === 'COMPLETED'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {s.status}
                    </span>
                    {s.sourceType === 'WTC_SERIES' && s.parentTournamentId && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveWtcSeries(
                            s.parentTournamentId!,
                            s.seriesLabel ?? s.name,
                            s.name
                          );
                        }}
                        className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-xs cursor-pointer"
                        title="Remove WTC Series"
                      >
                        🗑️
                      </button>
                    )}
                    {s.deletableTournamentId && (
                      <button
                        type="button"
                        onClick={(e) =>
                          handleDeleteEvent(s.deletableTournamentId!, s.name, e)
                        }
                        className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-xs cursor-pointer"
                        title="Delete"
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredEvents.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <div className="text-sm font-bold text-slate-200">
            No tournaments created yet
          </div>
          <p className="text-xs text-slate-400">
            Start an IPL season, BBL (40 league + 4 finals), ICC World Test Championship (2025–27), 20-Team T20 WC, or 10-Team ODI WC.
          </p>
          <button
            onClick={handleOpenCreate}
            className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 font-bold text-xs text-slate-950 cursor-pointer"
          >
            Create Your First Tournament
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEvents.map((t: Tournament) => {
            const tFix = Array.isArray(t.fixtures) ? t.fixtures : [];
            const doneCount = tFix.filter(
              (f) => f.status === 'COMPLETED'
            ).length;
            return (
              <div
                key={t.id}
                onClick={() => {
                  setSelectedTournamentId(t.id);
                  setActiveSubTab('STANDINGS');
                }}
                className="w-full bg-slate-900 hover:bg-slate-800/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between text-left transition cursor-pointer"
              >
                <div>
                  <div className="font-bold text-base text-white">{t.name}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {t.matchFormat} • {(t.teamIds ?? []).length} Teams •{' '}
                    {doneCount}/{tFix.length} Matches Played
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                      t.status === 'COMPLETED'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {t.status}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteEvent(t.id, t.name, e)}
                    className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-xs cursor-pointer"
                    title="Delete"
                  >
                    🗑️
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}