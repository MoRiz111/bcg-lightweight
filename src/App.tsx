import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  exportDatabaseBackupJson,
  importDatabaseBackupJson,
  seedInitialDataIfEmpty,
} from './db/database';
import {
  adjustBattingOrder,
  confirmPendingTransition,
  declareTestInnings,
  deleteMatch,
  dismissStumpsNotification,
  playFullOver,
  playNextBall,
  replayMatch,
  selectNextBowler,
  setManualPlayerOfTheMatch,
  simulateCurrentDay,
  simulateCurrentInnings,
  simulateFullMatch,
  startSuperOver,
  stopSimulation,
  swapActiveWicketkeeper,
} from './engine/matchEngine';
import { syncMatchToTournament } from './engine/tournamentEngine';
import type { BallEvent, MatchFormat } from './types/cricket';
import { Scorecard } from './components/Scorecard';
import { MatchSetup } from './components/MatchSetup';
import { TournamentView } from './components/TournamentView';
import { TeamLogo } from './components/TeamLogo';
import { SquadManager } from './components/SquadManager';

type UiTheme = 'DEFAULT' | 'EA_2007';

function formatBallChip(ev: BallEvent): { label: string; style: string } {
  if (ev.isWicket) {
    return {
      label: 'W',
      style: 'bg-rose-500/20 text-rose-300 border-rose-500/40 font-extrabold',
    };
  }
  if (ev.extrasType === 'WIDE') {
    return {
      label: `${ev.extraRuns}wd`,
      style: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    };
  }
  if (ev.extrasType === 'NO_BALL') {
    const total = ev.runs + ev.extraRuns;
    return {
      label: ev.runs > 0 ? `${total}nb` : 'nb',
      style: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    };
  }
  if (ev.extrasType === 'BYE') {
    return {
      label: `${ev.extraRuns}b`,
      style: 'bg-slate-800 text-slate-300 border-slate-700',
    };
  }
  if (ev.extrasType === 'LEG_BYE') {
    return {
      label: `${ev.extraRuns}lb`,
      style: 'bg-slate-800 text-slate-300 border-slate-700',
    };
  }
  if (ev.runs === 4) {
    return {
      label: '4',
      style:
        'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-extrabold',
    };
  }
  if (ev.runs === 6) {
    return {
      label: '6',
      style:
        'bg-purple-500/20 text-purple-300 border-purple-500/40 font-extrabold',
    };
  }
  if (ev.runs === 0) {
    return {
      label: '.',
      style: 'bg-slate-900 text-slate-400 border-slate-800',
    };
  }
  return {
    label: `${ev.runs}`,
    style: 'bg-slate-800 text-slate-100 border-slate-700',
  };
}

export default function App() {
  const [uiTheme, setUiTheme] = useState<UiTheme>(() => {
    const saved = localStorage.getItem('bcg_ui_theme');
    return saved === 'EA_2007' ? 'EA_2007' : 'DEFAULT';
  });

  const toggleUiTheme = () => {
    setUiTheme((prev) => {
      const next = prev === 'DEFAULT' ? 'EA_2007' : 'DEFAULT';
      localStorage.setItem('bcg_ui_theme', next);
      return next;
    });
  };

  const [homeView, setHomeView] = useState<'LANDING' | 'PLAY' | 'SQUADS'>(
    'LANDING'
  );
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [isSetupOpen, setIsSetupOpen] = useState(false);
  const [seriesHubMode, setSeriesHubMode] = useState<
    'TOURNAMENT' | 'BILATERAL' | null
  >(null);
  const [selectedFormat, setSelectedFormat] = useState<MatchFormat>('T20');
  const [activeTab, setActiveTab] = useState<'LIVE' | 'SCORECARD'>('LIVE');
  const [showLineupEditor, setShowLineupEditor] = useState(false);
  const [swapBatterSource, setSwapBatterSource] = useState<string | null>(null);
  const [simBusyLabel, setSimBusyLabel] = useState<string | null>(null);

  const [keeperPromptBowlerId, setKeeperPromptBowlerId] = useState<string | null>(
    null
  );
  const [replacementKeeperId, setReplacementKeeperId] = useState<string>('');

  const [backupBanner, setBackupBanner] = useState<{
    type: 'OK' | 'ERR';
    text: string;
  } | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    seedInitialDataIfEmpty();
  }, []);

  const teamsList = useLiveQuery(() => db.teams.toArray(), []) ?? [];
  const playersList = useLiveQuery(() => db.players.toArray(), []) ?? [];
  const recentMatches =
    useLiveQuery(
      () => db.matches.orderBy('createdAt').reverse().limit(8).toArray(),
      []
    ) ?? [];

  const match = useLiveQuery(
    () => (activeMatchId ? db.matches.get(activeMatchId) : undefined),
    [activeMatchId]
  );

  useEffect(() => {
    if (
      match &&
      match.tournamentId &&
      (match.status === 'COMPLETED' || match.status === 'TIED')
    ) {
      syncMatchToTournament(match.id);
    }
  }, [match?.id, match?.status]);

  const ballEvents =
    useLiveQuery(
      () =>
        activeMatchId
          ? db.ballEvents.where('matchId').equals(activeMatchId).toArray()
          : [],
      [activeMatchId]
    ) ?? [];

  const teamsMap = useMemo(
    () => Object.fromEntries(teamsList.map((t) => [t.id, t])),
    [teamsList]
  );
  const playersMap = useMemo(
    () => Object.fromEntries(playersList.map((p) => [p.id, p])),
    [playersList]
  );

  const handleExportBackup = async () => {
    try {
      const jsonStr = await exportDatabaseBackupJson();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const dateStamp = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bcg-cricket-backup-${dateStamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupBanner({
        type: 'OK',
        text: 'Backup exported successfully! Keep the .json file safe before major updates.',
      });
    } catch (err) {
      setBackupBanner({
        type: 'ERR',
        text: err instanceof Error ? err.message : 'Failed to export backup.',
      });
    }
  };

  const handleRestoreFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const ok = window.confirm(
      `Restore database from "${file.name}"? This will replace current teams, players, matches, and tournaments with the backup snapshot.`
    );
    if (!ok) return;

    try {
      const text = await file.text();
      const summary = await importDatabaseBackupJson(text);
      setActiveMatchId(null);
      setBackupBanner({
        type: 'OK',
        text: `Restored ${summary.teamsCount} teams, ${summary.playersCount} players, ${summary.matchesCount} matches & ${summary.tournamentsCount} tournaments.`,
      });
    } catch (err) {
      setBackupBanner({
        type: 'ERR',
        text:
          err instanceof Error ? err.message : 'Failed to restore backup file.',
      });
    }
  };

  const handleDeleteRecentMatch = async (
    matchId: string,
    label: string,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    const ok = window.confirm(`Delete match "${label}"?`);
    if (!ok) return;
    await deleteMatch(matchId);
    if (activeMatchId === matchId) {
      setActiveMatchId(null);
    }
  };

  const handleReplayActiveMatch = async (matchId: string) => {
    const ok = window.confirm(
      'Replay this match from Ball 1? Recorded stats and standings impact from this match will be rolled back and recalculated.'
    );
    if (!ok) return;
    await runWithBusyLock('Resetting Match for Replay...', async () => {
      await replayMatch(matchId);
      setActiveTab('LIVE');
    });
  };

  if (!match && seriesHubMode) {
    return (
      <TournamentView
        teams={teamsList}
        mode={seriesHubMode}
        onPlayFixtureMatch={(matchId) => {
          setSeriesHubMode(null);
          setActiveMatchId(matchId);
          setActiveTab('LIVE');
        }}
        onViewMatchScorecard={(matchId) => {
          setSeriesHubMode(null);
          setActiveMatchId(matchId);
          setActiveTab('SCORECARD');
        }}
        onBackHome={() => setSeriesHubMode(null)}
      />
    );
  }

  if (!match && isSetupOpen) {
    return (
      <MatchSetup
        teams={teamsList}
        players={playersList}
        defaultFormat={selectedFormat}
        onMatchStarted={(id) => {
          setIsSetupOpen(false);
          setActiveMatchId(id);
          setActiveTab('LIVE');
        }}
        onCancel={() => setIsSetupOpen(false)}
      />
    );
  }

  if (!match && homeView === 'SQUADS') {
    return (
      <SquadManager
        teams={teamsList}
        players={playersList}
        onBack={() => setHomeView('LANDING')}
      />
    );
  }

  const isEaTheme = uiTheme === 'EA_2007';

  if (!match && homeView === 'LANDING') {
    return (
      <div
        className={`min-h-screen flex flex-col items-center justify-center p-6 ${
          isEaTheme ? 'theme-ea-2007' : 'bg-slate-950 text-white'
        }`}
      >
        <input
          ref={restoreInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleRestoreFileChange}
          className="hidden"
        />

        <div
          className={`max-w-lg w-full rounded-2xl p-6 sm:p-8 space-y-6 shadow-2xl ${
            isEaTheme ? 'ea-card' : 'bg-slate-900 border border-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-widest font-bold text-slate-400">
              {isEaTheme ? 'EA CRICKET 07 RETRO' : 'MODERN BROADCAST'}
            </span>
            <button
              onClick={toggleUiTheme}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                isEaTheme
                  ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                  : 'bg-slate-950 text-amber-300 border border-amber-500/40 hover:bg-slate-800'
              }`}
            >
              🎨 Theme: {isEaTheme ? 'EA Cricket 07' : 'Modern Dark'}
            </button>
          </div>

          <div className="text-center space-y-1.5">
            <h1
              className={`text-3xl font-extrabold tracking-tight ${
                isEaTheme ? 'ea-header' : ''
              }`}
            >
              BCG Cricket Simulator
            </h1>
            <p className="text-sm text-slate-300">
              {teamsList.length} Teams Loaded (21 International • 10 IPL • 8 BBL)
            </p>
          </div>

          {backupBanner && (
            <div
              className={`px-4 py-2.5 rounded-xl text-xs font-semibold border flex items-center justify-between gap-2 ${
                backupBanner.type === 'OK'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              }`}
            >
              <span>{backupBanner.text}</span>
              <button
                type="button"
                onClick={() => setBackupBanner(null)}
                className="text-[11px] underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              onClick={() => setHomeView('PLAY')}
              className={`group rounded-2xl p-6 text-left transition space-y-2.5 cursor-pointer ${
                isEaTheme
                  ? 'bg-[#07193b] hover:bg-[#0b2554] border-2 border-amber-400/70'
                  : 'bg-slate-950 hover:bg-emerald-500/10 border border-slate-800 hover:border-emerald-500/60'
              }`}
            >
              <div className="text-3xl">🏏</div>
              <div
                className={`text-xl font-extrabold transition ${
                  isEaTheme
                    ? 'text-amber-300'
                    : 'text-white group-hover:text-emerald-400'
                }`}
              >
                Play
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Start custom T20, ODI &amp; 5-Day Test matches, IPL / BBL / WTC tournaments, or bilateral tours.
              </p>
            </button>

            <button
              onClick={() => setHomeView('SQUADS')}
              className={`group rounded-2xl p-6 text-left transition space-y-2.5 cursor-pointer ${
                isEaTheme
                  ? 'bg-[#07193b] hover:bg-[#0b2554] border-2 border-amber-400/70'
                  : 'bg-slate-950 hover:bg-sky-500/10 border border-slate-800 hover:border-sky-500/60'
              }`}
            >
              <div className="text-3xl">📋</div>
              <div
                className={`text-xl font-extrabold transition ${
                  isEaTheme
                    ? 'text-amber-300'
                    : 'text-white group-hover:text-sky-400'
                }`}
              >
                Manage Squads
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Customize format rosters, assign C / VC / WK leadership, add players, and inspect unified career stats.
              </p>
            </button>
          </div>

          <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 font-medium">
              Local IndexedDB Snapshot:
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleExportBackup}
                className="px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-emerald-300 cursor-pointer"
              >
                💾 Export Backup
              </button>
              <button
                type="button"
                onClick={() => restoreInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-sky-300 cursor-pointer"
              >
                📂 Restore Backup
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!match) {
    return (
      <div
        className={`min-h-screen flex flex-col items-center justify-center p-6 ${
          isEaTheme ? 'theme-ea-2007' : 'bg-slate-950 text-white'
        }`}
      >
        <input
          ref={restoreInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleRestoreFileChange}
          className="hidden"
        />

        <div
          className={`max-w-md w-full rounded-2xl p-6 space-y-6 ${
            isEaTheme ? 'ea-card' : 'bg-slate-900 border border-slate-800'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1
                className={`text-2xl font-extrabold tracking-tight ${
                  isEaTheme ? 'ea-header' : ''
                }`}
              >
                BCG Cricket Simulator
              </h1>
              <p className="text-sm text-slate-300 mt-1">
                {teamsList.length} Teams Loaded (21 Intl • 10 IPL • 8 BBL)
              </p>
            </div>
            <button
              onClick={() => setHomeView('LANDING')}
              className="px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 shrink-0 cursor-pointer"
            >
              ← Back
            </button>
          </div>

          {backupBanner && (
            <div
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border ${
                backupBanner.type === 'OK'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              }`}
            >
              {backupBanner.text}
            </div>
          )}

          <div className="space-y-2">
            <label className="text-xs uppercase tracking-wider text-slate-300 font-semibold">
              Select Format
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['T20', 'ODI', 'TEST'] as MatchFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => setSelectedFormat(fmt)}
                  className={`py-2.5 rounded-lg font-bold text-sm border transition cursor-pointer ${
                    selectedFormat === fmt
                      ? isEaTheme
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-emerald-500 text-slate-950 border-emerald-400'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              onClick={() => setIsSetupOpen(true)}
              className={`w-full py-3 rounded-xl font-bold text-base transition cursor-pointer ${
                isEaTheme
                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
              }`}
            >
              Start Custom Match (Playing XI &amp; Import)
            </button>
            <button
              onClick={() => setSeriesHubMode('TOURNAMENT')}
              className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-base transition cursor-pointer"
            >
              🏆 Start / View Tournaments
            </button>
            <button
              onClick={() => setSeriesHubMode('BILATERAL')}
              className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-base transition cursor-pointer"
            >
              ⚔️ Start / View Bilateral Series
            </button>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="flex-1 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-emerald-300 cursor-pointer"
            >
              💾 Export Backup
            </button>
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="flex-1 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-sky-300 cursor-pointer"
            >
              📂 Restore Backup
            </button>
          </div>

          {recentMatches.length > 0 && (
            <div className="pt-4 border-t border-slate-800 space-y-2">
              <div className="text-xs uppercase tracking-wider text-slate-300 font-semibold">
                Recent Matches
              </div>
              {recentMatches.map((m) => {
                const label = `${teamsMap[m.teamAId]?.shortName ?? 'A'} vs ${
                  teamsMap[m.teamBId]?.shortName ?? 'B'
                } (${m.format})`;
                return (
                  <div
                    key={m.id}
                    onClick={() => {
                      setActiveMatchId(m.id);
                      setActiveTab(m.status === 'LIVE' ? 'LIVE' : 'SCORECARD');
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-left text-xs transition cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex -space-x-1.5 shrink-0">
                        <TeamLogo
                          teamId={m.teamAId}
                          shortName={teamsMap[m.teamAId]?.shortName ?? 'A'}
                          size="sm"
                        />
                        <TeamLogo
                          teamId={m.teamBId}
                          shortName={teamsMap[m.teamBId]?.shortName ?? 'B'}
                          size="sm"
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="font-bold text-slate-200 block truncate">
                          {label}
                        </span>
                        <div className="text-slate-400 mt-0.5 truncate">
                          {m.result ??
                            `Innings ${m.state.innings}: ${m.state.totalRuns}/${m.state.wickets}`}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          m.status === 'LIVE'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {m.status}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteRecentMatch(m.id, label, e)}
                        className="p-1.5 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 cursor-pointer"
                        title="Delete Match"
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
      </div>
    );
  }

  const currentInnings = match.inningsList[match.inningsList.length - 1];
  const battingTeam = teamsMap[currentInnings.battingTeamId];
  const bowlingTeam = teamsMap[currentInnings.bowlingTeamId];
  const striker = currentInnings.battingCard[match.state.strikerId];
  const nonStriker = currentInnings.battingCard[match.state.nonStrikerId];
  const bowler = currentInnings.bowlingCard[match.state.currentBowlerId];

  const prevOverBowlerId =
    match.state.previousBowlerId ??
    (currentInnings.bowlingOrder ?? [])
      .slice()
      .reverse()
      .find((id) => id !== match.state.currentBowlerId);
  const previousOverBowler = prevOverBowlerId
    ? currentInnings.bowlingCard[prevOverBowlerId]
    : undefined;

  const getCaptainIdForTeam = (tId: string): string | undefined =>
    tId === match.teamAId ? match.captainAId : match.captainBId;

  const activeBattingCaptainId = getCaptainIdForTeam(
    currentInnings.battingTeamId
  );

  const getActiveKeeperIdForTeam = (tId: string): string => {
    if (tId === currentInnings.battingTeamId) {
      return currentInnings.activeWicketkeeperId;
    }
    return tId === match.teamAId ? match.wicketkeeperAId : match.wicketkeeperBId;
  };

  const isIplMatch =
    match.teamAId.startsWith('ipl_') && match.teamBId.startsWith('ipl_');

  const matchOuterThemeClass = isIplMatch
    ? 'theme-ipl-broadcast'
    : isEaTheme
    ? 'theme-ea-2007'
    : 'bg-slate-950 text-white';

  const matchCardClass = isIplMatch
    ? 'ipl-card'
    : isEaTheme
    ? 'ea-card'
    : 'bg-slate-900 border border-slate-800';

  const isTestMatch = match.format === 'TEST' && !match.state.isSuperOver;
  const currentDay = match.state.currentDay ?? 1;
  const dayOversBowled = match.state.dayOversBowled ?? 0;
  const dayOversTarget = match.state.dayOversTarget ?? 90;

  const defaultDrs = match.state.isSuperOver ? 1 : isTestMatch ? 3 : 2;
  const batDrsLeft = currentInnings.battingDrsRemaining ?? defaultDrs;
  const bowlDrsLeft = currentInnings.bowlingDrsRemaining ?? defaultDrs;

  const isBilateralMatch = Boolean(
    match.fixtureId && match.fixtureId.startsWith('fix_bil_')
  );

  const pendingTransition = match.state.pendingTransition;

  const isBetweenOvers =
    match.status === 'LIVE' &&
    !pendingTransition &&
    match.state.currentBall === 0;

  const isInningsNotStarted =
    match.state.currentOver === 0 && match.state.currentBall === 0;

  const maxOvers = match.state.isSuperOver
    ? 1
    : match.format === 'T20'
    ? 4
    : match.format === 'ODI'
    ? 10
    : 999;

  const activeKeeperId = currentInnings.activeWicketkeeperId;

  const selectableBowlers = Object.values(currentInnings.bowlingCard).filter(
    (b) =>
      b.playerId !== match.state.previousBowlerId &&
      Math.floor(b.ballsBowled / 6) < maxOvers
  );

  const fieldingXIIds = Object.keys(currentInnings.bowlingCard);
  const backupKeepersInXI = fieldingXIIds
    .map((id) => playersMap[id])
    .filter(
      (p) =>
        p &&
        p.id !== activeKeeperId &&
        (p.role === 'WICKETKEEPER' || p.isWicketkeeper)
    );
  const fallbackFieldersInXI = fieldingXIIds
    .map((id) => playersMap[id])
    .filter((p) => p && p.id !== activeKeeperId);

  const legalBallsBowled =
    match.state.currentOver * 6 + match.state.currentBall;
  const currentRunRate =
    legalBallsBowled > 0
      ? ((currentInnings.runs / legalBallsBowled) * 6).toFixed(2)
      : '0.00';

  const totalInningsBalls = match.totalOvers * 6;
  const ballsRemaining = Math.max(0, totalInningsBalls - legalBallsBowled);
  const runsNeeded =
    match.state.target !== undefined
      ? Math.max(0, match.state.target - currentInnings.runs)
      : 0;
  const requiredRunRate =
    match.state.target !== undefined && ballsRemaining > 0
      ? ((runsNeeded / ballsRemaining) * 6).toFixed(2)
      : '0.00';

  let testLeadTrailText: string | null = null;
  if (isTestMatch) {
    const teamARuns =
      (match.inningsList[0]?.runs ?? 0) + (match.inningsList[2]?.runs ?? 0);
    const teamBRuns =
      (match.inningsList[1]?.runs ?? 0) + (match.inningsList[3]?.runs ?? 0);
    const teamAName = teamsMap[match.teamAId]?.shortName ?? 'Team A';
    const teamBName = teamsMap[match.teamBId]?.shortName ?? 'Team B';

    if (currentInnings.inningsNumber < 4) {
      if (teamARuns > teamBRuns) {
        testLeadTrailText = `${teamAName} lead by ${teamARuns - teamBRuns} runs`;
      } else if (teamBRuns > teamARuns) {
        testLeadTrailText = `${teamBName} lead by ${teamBRuns - teamARuns} runs`;
      } else {
        testLeadTrailText = 'Scores level';
      }
    }
  }

  const inningsBalls = ballEvents.filter(
    (b) => b.inningsNumber === currentInnings.inningsNumber
  );

  const lastInningsBall = inningsBalls[inningsBalls.length - 1];
  const isOverJustCompleted =
    match.state.currentBall === 0 && match.state.currentOver > 0;
  const summaryOverNumber = isOverJustCompleted
    ? match.state.currentOver - 1
    : (match.status !== 'LIVE' || pendingTransition) && lastInningsBall
    ? lastInningsBall.over
    : match.state.currentOver;

  const overSummaryBalls = inningsBalls.filter(
    (b) => b.over === summaryOverNumber
  );
  const overSummaryRuns = overSummaryBalls.reduce(
    (sum, b) => sum + b.runs + b.extraRuns,
    0
  );
  const overSummaryWickets = overSummaryBalls.filter((b) => b.isWicket).length;
  const overSummaryBowlerName =
    overSummaryBalls[0] && playersMap[overSummaryBalls[0].bowlerId]?.name;

  const recentBalls = [...inningsBalls].slice(-12).reverse();

  const lastDrs = match.state.lastDrsEvent;
  const drsBannerStyles =
    lastDrs?.verdict === 'OVERTURNED'
      ? 'bg-emerald-950/90 border-emerald-400/70 text-emerald-200'
      : lastDrs?.verdict === 'UMPIRES_CALL'
      ? 'bg-amber-950/90 border-amber-400/70 text-amber-200'
      : 'bg-rose-950/90 border-rose-400/70 text-rose-200';

  const allMatchParticipants = Array.from(
    new Set([...(match.playingXIA ?? []), ...(match.playingXIB ?? [])])
  )
    .map((id) => playersMap[id])
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  const handleBowlerDropdownChange = async (chosenBowlerId: string) => {
    if (chosenBowlerId === activeKeeperId) {
      const defaultReplacement =
        backupKeepersInXI[0]?.id ?? fallbackFieldersInXI[0]?.id ?? '';
      setReplacementKeeperId(defaultReplacement);
      setKeeperPromptBowlerId(chosenBowlerId);
      return;
    }
    await selectNextBowler(match.id, chosenBowlerId);
  };

  const confirmKeeperSwapAndBowl = async () => {
    if (!keeperPromptBowlerId || !replacementKeeperId) return;
    await swapActiveWicketkeeper(match.id, replacementKeeperId);
    await selectNextBowler(match.id, keeperPromptBowlerId);
    setKeeperPromptBowlerId(null);
  };

  const handleLineupBatterClick = async (clickedId: string) => {
    if (!swapBatterSource) {
      setSwapBatterSource(clickedId);
      return;
    }
    if (swapBatterSource !== clickedId) {
      const order = [...currentInnings.battingOrder];
      const idx1 = order.indexOf(swapBatterSource);
      const idx2 = order.indexOf(clickedId);
      if (idx1 !== -1 && idx2 !== -1) {
        [order[idx1], order[idx2]] = [order[idx2], order[idx1]];
        await adjustBattingOrder(match.id, order);
      }
    }
    setSwapBatterSource(null);
  };

  const runWithBusyLock = async (label: string, fn: () => Promise<void>) => {
    if (simBusyLabel) return;
    setSimBusyLabel(label);
    try {
      await fn();
    } finally {
      setSimBusyLabel(null);
    }
  };

  const handleExitMatch = () => {
    const wasTournament = Boolean(match.tournamentId);
    setActiveMatchId(null);
    if (wasTournament) {
      setSeriesHubMode(isBilateralMatch ? 'BILATERAL' : 'TOURNAMENT');
    } else {
      setHomeView('PLAY');
    }
  };

  return (
    <div className={`min-h-screen p-4 sm:p-6 ${matchOuterThemeClass}`}>
      <div className="max-w-4xl mx-auto space-y-5">
        {pendingTransition && (
          <div className="bg-emerald-950/95 border-2 border-emerald-400 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl">
            <div className="space-y-0.5">
              <div className="text-xs uppercase tracking-widest text-emerald-300 font-extrabold">
                {pendingTransition.type === 'FOLLOW_ON'
                  ? '🏏 FOLLOW-ON DECISION'
                  : pendingTransition.type === 'INNINGS_BREAK'
                  ? '⏸ INNINGS BREAK'
                  : '🏁 END OF MATCH'}
              </div>
              <div className="text-base font-extrabold text-white">
                {pendingTransition.title}
              </div>
              <div className="text-xs text-emerald-200">
                {pendingTransition.subtitle}
              </div>
            </div>

            {pendingTransition.type === 'FOLLOW_ON' ? (
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  onClick={() => confirmPendingTransition(match.id, true)}
                  className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs sm:text-sm cursor-pointer"
                >
                  🏏 Enforce Follow-On (Bat Again)
                </button>
                <button
                  onClick={() => confirmPendingTransition(match.id, false)}
                  className="px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs sm:text-sm cursor-pointer"
                >
                  ↪ Decline Follow-On (Normal Order)
                </button>
              </div>
            ) : (
              <button
                onClick={() => confirmPendingTransition(match.id, false)}
                className="px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs sm:text-sm shrink-0 cursor-pointer"
              >
                {pendingTransition.type === 'INNINGS_BREAK'
                  ? `Start Innings ${pendingTransition.nextInningsNumber} →`
                  : 'View Final Match Summary →'}
              </button>
            )}
          </div>
        )}

        {match.state.stumpsNotification && !pendingTransition && (
          <div className="bg-indigo-950/90 border border-indigo-400/60 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl">
            <div className="space-y-1">
              <div className="text-xs uppercase tracking-widest text-indigo-300 font-extrabold">
                🏏 STUMPS — End of Day Play
              </div>
              <div className="text-sm font-semibold text-white">
                {match.state.stumpsNotification}
              </div>
            </div>
            <button
              onClick={() => dismissStumpsNotification(match.id)}
              className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-xs shrink-0 cursor-pointer"
            >
              Continue to Day {currentDay} →
            </button>
          </div>
        )}

        {keeperPromptBowlerId && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-purple-500/50 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
              <div className="text-sm font-bold text-purple-300">
                🧤 Active Wicketkeeper Selected to Bowl
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                <span className="font-bold text-white">
                  {playersMap[keeperPromptBowlerId]?.name}
                </span>{' '}
                is currently keeping wickets.{' '}
                {backupKeepersInXI.length > 0
                  ? 'Select another wicketkeeper in the XI to take over keeping permanently for the rest of the match:'
                  : 'No backup keeper is in the XI — select a stand-in fielder to keep for this over only (gloves return automatically after the over):'}
              </p>

              <div className="space-y-1.5">
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                  {backupKeepersInXI.length > 0
                    ? 'Select Wicketkeeper in Playing XI (Permanent)'
                    : 'Select Stand-in Keeper (1 Over Only)'}
                </label>
                <select
                  value={replacementKeeperId}
                  onChange={(e) => setReplacementKeeperId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                >
                  {(backupKeepersInXI.length > 0
                    ? backupKeepersInXI
                    : fallbackFieldersInXI
                  ).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.role})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={() => setKeeperPromptBowlerId(null)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmKeeperSwapAndBowl}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  Swap Keeper &amp; Bowl
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            onClick={handleExitMatch}
            className="text-xs px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 cursor-pointer"
          >
            {match.tournamentId
              ? isBilateralMatch
                ? '← Back to Bilateral Series'
                : '← Back to Tournament'
              : '← Play Hub'}
          </button>

          <div className="flex flex-wrap gap-2">
            {match.status !== 'LIVE' && (
              <button
                type="button"
                onClick={() => handleReplayActiveMatch(match.id)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 cursor-pointer"
              >
                🔄 Replay Match
              </button>
            )}
            {match.status === 'LIVE' &&
              !pendingTransition &&
              isTestMatch &&
              match.state.innings < 4 && (
                <button
                  onClick={() => declareTestInnings(match.id)}
                  disabled={Boolean(simBusyLabel)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 cursor-pointer"
                >
                  Declare Innings
                </button>
              )}
            {match.status === 'LIVE' && !pendingTransition && (
              <button
                onClick={() => {
                  setShowLineupEditor(!showLineupEditor);
                  setSwapBatterSource(null);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-amber-300 border border-slate-800 cursor-pointer"
              >
                {showLineupEditor ? 'Hide Lineup' : 'Batting Order'}
              </button>
            )}
            <button
              onClick={() => setActiveTab('LIVE')}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                activeTab === 'LIVE'
                  ? isIplMatch || isEaTheme
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800'
              }`}
            >
              Live Match
            </button>
            <button
              onClick={() => setActiveTab('SCORECARD')}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                activeTab === 'SCORECARD'
                  ? isIplMatch || isEaTheme
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800'
              }`}
            >
              Full Scorecard
            </button>
          </div>
        </div>

        {showLineupEditor && match.status === 'LIVE' && !pendingTransition && (
          <div className="bg-slate-900 border border-amber-500/40 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase tracking-wider text-amber-300 font-bold">
                {isInningsNotStarted
                  ? 'Adjust Batting Lineup (Openers #1 & #2 Unlocked Before First Ball)'
                  : 'Swap Upcoming Batters (Click 2 Batters)'}
              </span>
              {swapBatterSource && (
                <button
                  onClick={() => setSwapBatterSource(null)}
                  className="text-xs text-amber-300 underline cursor-pointer"
                >
                  Cancel Swap
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-800 text-xs">
              {currentInnings.battingOrder.map((id, idx) => {
                const card = currentInnings.battingCard[id];
                const isLocked =
                  !isInningsNotStarted &&
                  (card.isOut ||
                    id === match.state.strikerId ||
                    id === match.state.nonStrikerId);
                const isSelected = swapBatterSource === id;

                return (
                  <div
                    key={id}
                    onClick={() => !isLocked && handleLineupBatterClick(id)}
                    className={`py-2 px-2 flex items-center justify-between rounded ${
                      isLocked
                        ? 'text-slate-500 cursor-not-allowed'
                        : isSelected
                        ? 'bg-amber-500/20 text-amber-200 font-bold cursor-pointer'
                        : 'text-white hover:bg-slate-800 cursor-pointer'
                    }`}
                  >
                    <span>
                      {idx + 1}. {card.name}
                      {id === activeBattingCaptainId ? ' (c)' : ''}
                      {id === activeKeeperId ? ' 🧤' : ''}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isLocked
                        ? 'At Crease / Out'
                        : isSelected
                        ? 'Click another batter to swap...'
                        : 'Click to swap'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className={`rounded-2xl p-5 flex flex-col gap-4 ${matchCardClass}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <TeamLogo
                teamId={currentInnings.battingTeamId}
                shortName={battingTeam?.shortName ?? 'BAT'}
                size="lg"
              />
              <div>
                <div
                  className={`flex items-center gap-2 text-xs uppercase tracking-wider font-semibold flex-wrap ${
                    isIplMatch
                      ? 'text-amber-300'
                      : isEaTheme
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {isIplMatch && <span>🏆 IPL BROADCAST •</span>}
                  <span>
                    {match.state.isSuperOver
                      ? `Super Over #${match.state.superOverCount}`
                      : `Innings ${match.state.innings}`}
                  </span>
                  <span>•</span>
                  <span>{match.format}</span>
                  <span>•</span>
                  <span className="text-slate-300">CRR: {currentRunRate}</span>
                  {!isTestMatch && match.state.target !== undefined && (
                    <>
                      <span>•</span>
                      <span className="text-amber-300">
                        RRR: {requiredRunRate}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {isTestMatch && (
                    <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-400/30 text-xs font-bold text-indigo-200">
                      <span>Day {currentDay} of 5</span>
                      <span className="text-indigo-400">|</span>
                      <span>
                        Today&apos;s Overs: {dayOversBowled} / {dayOversTarget}
                      </span>
                    </div>
                  )}

                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-800 text-xs font-bold text-slate-200">
                    <span className="text-amber-400">DRS:</span>
                    <span>
                      {battingTeam?.shortName ?? 'BAT'}{' '}
                      <strong className="text-emerald-400">{batDrsLeft}</strong>
                    </span>
                    <span className="text-slate-600">•</span>
                    <span>
                      {bowlingTeam?.shortName ?? 'BOWL'}{' '}
                      <strong className="text-sky-400">{bowlDrsLeft}</strong>
                    </span>
                  </div>
                </div>

                <div
                  className={`text-3xl sm:text-4xl font-extrabold mt-1 ${
                    isEaTheme ? 'ea-header' : ''
                  }`}
                >
                  {battingTeam?.shortName ?? 'BAT'} {currentInnings.runs}/
                  {currentInnings.wickets}{' '}
                  <span className="text-base sm:text-lg font-normal text-slate-300">
                    {isTestMatch
                      ? `(${match.state.currentOver}.${match.state.currentBall} ov)`
                      : `(${match.state.currentOver}.${match.state.currentBall} / ${match.totalOvers} ov)`}
                  </span>
                </div>

                {match.tossSummary && (
                  <div className="text-xs text-slate-300 mt-1">
                    {match.tossSummary}
                  </div>
                )}

                {testLeadTrailText && (
                  <div className="text-xs text-sky-300 mt-1 font-semibold">
                    {testLeadTrailText}
                  </div>
                )}

                {match.state.target !== undefined && (
                  <div className="text-sm text-amber-400 mt-1.5 font-semibold">
                    Target: {match.state.target} • Need{' '}
                    <span className="text-white font-extrabold">
                      {runsNeeded}
                    </span>{' '}
                    runs
                    {!isTestMatch && (
                      <>
                        {' '}
                        from{' '}
                        <span className="text-white font-extrabold">
                          {ballsRemaining}
                        </span>{' '}
                        balls
                      </>
                    )}{' '}
                    to win
                  </div>
                )}
              </div>
            </div>

            {match.status !== 'LIVE' && (
              <div className="text-left sm:text-right space-y-2">
                <div className="text-emerald-400 font-extrabold text-lg">
                  {match.result}
                </div>
                {match.playerOfTheMatchSummary && (
                  <div className="text-xs text-amber-300 font-bold">
                    🏅 M.O.M.: {match.playerOfTheMatchSummary}
                  </div>
                )}
                <div className="flex sm:justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => handleReplayActiveMatch(match.id)}
                    className="px-3.5 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-bold text-xs cursor-pointer"
                  >
                    🔄 Replay Match
                  </button>
                  {match.status === 'TIED' && match.allowSuperOver && (
                    <button
                      onClick={() => startSuperOver(match.id)}
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      Play Super Over
                    </button>
                  )}
                  {match.tournamentId ? (
                    <button
                      onClick={handleExitMatch}
                      className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      {isBilateralMatch
                        ? 'Back to Series Scoreline →'
                        : 'Back to Points Table →'}
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setActiveMatchId(null);
                        setIsSetupOpen(true);
                      }}
                      className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      New Match
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {match.status === 'LIVE' && !pendingTransition && (
            <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => playNextBall(match.id)}
                  disabled={Boolean(simBusyLabel)}
                  className={`px-5 py-2.5 rounded-xl font-bold text-sm cursor-pointer disabled:opacity-40 ${
                    isEaTheme
                      ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  }`}
                >
                  Play Ball
                </button>
                <button
                  onClick={() => playFullOver(match.id)}
                  disabled={Boolean(simBusyLabel)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 font-semibold text-sm border border-slate-700 cursor-pointer"
                >
                  Play Over
                </button>
                {simBusyLabel && (
                  <button
                    type="button"
                    onClick={() => stopSimulation(match.id)}
                    className="px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-sm cursor-pointer"
                  >
                    ⏹ Stop Simulation
                  </button>
                )}
              </div>

              {isTestMatch ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      runWithBusyLock(`Simulating Day ${currentDay}...`, () =>
                        simulateCurrentDay(match.id)
                      )
                    }
                    disabled={Boolean(simBusyLabel)}
                    className="px-3.5 py-2.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 disabled:opacity-40 text-indigo-300 font-bold text-xs border border-indigo-400/40 cursor-pointer"
                  >
                    {simBusyLabel ?? `📅 Sim Day ${currentDay}`}
                  </button>
                  <button
                    onClick={() =>
                      runWithBusyLock('Simulating Innings...', () =>
                        simulateCurrentInnings(match.id)
                      )
                    }
                    disabled={Boolean(simBusyLabel)}
                    className="px-3.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 text-amber-300 font-bold text-xs border border-amber-500/40 cursor-pointer"
                  >
                    ⏩ Sim Current Innings
                  </button>
                  <button
                    onClick={() =>
                      runWithBusyLock('Simulating Full Match...', () =>
                        simulateFullMatch(match.id)
                      )
                    }
                    disabled={Boolean(simBusyLabel)}
                    className="px-3.5 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-40 text-sky-300 font-bold text-xs border border-sky-500/40 cursor-pointer"
                  >
                    ⚡ Sim Full Match
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      runWithBusyLock('Simulating Innings...', () =>
                        simulateCurrentInnings(match.id)
                      )
                    }
                    disabled={Boolean(simBusyLabel)}
                    className="px-3.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 text-amber-300 font-bold text-xs border border-amber-500/40 cursor-pointer"
                  >
                    {simBusyLabel ?? '⏩ Sim Current Innings'}
                  </button>
                  <button
                    onClick={() =>
                      runWithBusyLock('Simulating Full Match...', () =>
                        simulateFullMatch(match.id)
                      )
                    }
                    disabled={Boolean(simBusyLabel)}
                    className="px-3.5 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-40 text-sky-300 font-bold text-xs border border-sky-500/40 cursor-pointer"
                  >
                    ⚡ Sim Full Match
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {(match.status === 'COMPLETED' || match.status === 'TIED') &&
          match.playerOfTheMatchId && (
            <div className="bg-amber-500/15 border border-amber-400/50 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-widest text-amber-300 font-extrabold">
                  🏅 Player of the Match (M.O.M.)
                  {match.playerOfTheMatchId === match.autoPlayerOfTheMatchId
                    ? ' • Auto-Selected'
                    : ' • Manual Override'}
                </div>
                <div className="text-sm font-extrabold text-white mt-0.5">
                  {match.playerOfTheMatchSummary ??
                    playersMap[match.playerOfTheMatchId]?.name ??
                    'Player'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] uppercase tracking-wider text-amber-200 font-semibold">
                  Change M.O.M.:
                </label>
                <select
                  aria-label="Change Player of the Match"
                  value={match.playerOfTheMatchId}
                  onChange={(e) =>
                    setManualPlayerOfTheMatch(match.id, e.target.value)
                  }
                  className="bg-slate-950 border border-amber-400/40 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                >
                  {allMatchParticipants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({teamsMap[p.teamId]?.shortName ?? ''})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

        {match.state.lastMilestone && (
          <div className="bg-amber-500/20 border border-amber-400/70 rounded-2xl px-4 py-3 text-xs sm:text-sm font-extrabold text-amber-200 shadow-lg">
            {match.state.lastMilestone}
          </div>
        )}

        {lastDrs && (
          <div
            className={`rounded-2xl px-4 py-3.5 border shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${drsBannerStyles}`}
          >
            <div className="text-xs sm:text-sm font-extrabold tracking-tight">
              {lastDrs.summaryText}
            </div>
            <span className="text-[11px] font-mono uppercase px-2.5 py-1 rounded-lg bg-black/30 self-start sm:self-auto shrink-0">
              {lastDrs.reviewingSide} REVIEW •{' '}
              {lastDrs.reviewRetained ? 'RETAINED' : 'LOST'}
            </span>
          </div>
        )}

        {isBetweenOvers && (
          <div className="bg-sky-950/40 border border-sky-800/70 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
              {isInningsNotStarted
                ? `Innings ${match.state.innings} — Confirm Opening Bowler`
                : `End of Over ${match.state.currentOver} — Select Next Bowler`}
            </div>
            <select
              value={match.state.currentBowlerId}
              onChange={(e) => handleBowlerDropdownChange(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs sm:text-sm text-white"
            >
              {selectableBowlers.map((b) => {
                const p = playersMap[b.playerId];
                const isKeeper = b.playerId === activeKeeperId;
                const roleLabel =
                  p?.role === 'ALL_ROUNDER'
                    ? 'AR'
                    : p?.role === 'BOWLING_ALL_ROUNDER'
                    ? 'BOWL-AR'
                    : p?.role === 'BATTING_ALL_ROUNDER'
                    ? 'BAT-AR'
                    : p?.role === 'WICKETKEEPER'
                    ? 'WK'
                    : p?.role === 'BOWLER'
                    ? 'BOWL'
                    : 'BAT';

                return (
                  <option key={b.playerId} value={b.playerId}>
                    {b.name} [{roleLabel} • {p?.bowlingStyle ?? 'RM'}] ({b.overs}{' '}
                    ov, {b.wickets}-{b.runsConceded})
                    {isKeeper ? ' 🧤 (Current Keeper)' : ''}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        {activeTab === 'SCORECARD' ? (
          <Scorecard
            inningsList={match.inningsList}
            teams={teamsMap}
            players={playersMap}
            ballEvents={ballEvents}
            strikerId={match.state.strikerId}
            nonStrikerId={match.state.nonStrikerId}
            currentBowlerId={match.state.currentBowlerId}
            activeInningsNumber={currentInnings.inningsNumber}
            isMatchLive={match.status === 'LIVE' && !pendingTransition}
            captainId={activeBattingCaptainId}
            captainAId={match.captainAId}
            captainBId={match.captainBId}
            wicketkeeperAId={match.wicketkeeperAId}
            wicketkeeperBId={match.wicketkeeperBId}
            onReplayMatch={
              match.status !== 'LIVE'
                ? () => handleReplayActiveMatch(match.id)
                : undefined
            }
          />
        ) : (
          <>
            {overSummaryBalls.length > 0 && (
              <div
                className={`rounded-xl px-4 py-3 border flex flex-wrap items-center justify-between gap-3 ${
                  isOverJustCompleted
                    ? 'bg-emerald-950/30 border-emerald-500/40'
                    : matchCardClass
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 mr-1">
                    {isOverJustCompleted
                      ? `Over ${summaryOverNumber + 1} Summary`
                      : `Over ${summaryOverNumber + 1}`}
                    {overSummaryBowlerName ? ` (${overSummaryBowlerName})` : ''}:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {overSummaryBalls.map((ev, idx) => {
                      const chip = formatBallChip(ev);
                      return (
                        <span
                          key={ev.id ?? idx}
                          className={`px-2 py-0.5 rounded border text-xs font-mono ${chip.style}`}
                        >
                          {chip.label}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="text-xs sm:text-sm font-bold text-slate-200 border-l border-slate-700 pl-3">
                  {overSummaryRuns} {overSummaryRuns === 1 ? 'run' : 'runs'},{' '}
                  {overSummaryWickets}{' '}
                  {overSummaryWickets === 1 ? 'wicket' : 'wickets'}
                </div>
              </div>
            )}

            <div
              className={`rounded-xl px-4 py-3 text-sm text-slate-200 flex items-center gap-2 ${matchCardClass}`}
            >
              {match.state.isFreeHit && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-xs font-bold">
                  FREE HIT
                </span>
              )}
              <span>{match.state.lastBallOutcome}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className={`rounded-xl p-4 space-y-2.5 ${matchCardClass}`}>
                <div className="text-xs uppercase text-slate-400 font-semibold">
                  At the Crease
                </div>
                <div className="flex justify-between font-bold text-emerald-400">
                  <span>
                    🏏 {striker?.name}
                    {striker?.playerId === activeBattingCaptainId ? ' (c)' : ''}
                    {striker?.playerId ===
                    getActiveKeeperIdForTeam(currentInnings.battingTeamId)
                      ? ' 🧤'
                      : ''}{' '}
                    *
                  </span>
                  <span>
                    {striker?.runs} ({striker?.balls})
                  </span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>
                    {nonStriker?.name}
                    {nonStriker?.playerId === activeBattingCaptainId
                      ? ' (c)'
                      : ''}
                    {nonStriker?.playerId ===
                    getActiveKeeperIdForTeam(currentInnings.battingTeamId)
                      ? ' 🧤'
                      : ''}
                  </span>
                  <span>
                    {nonStriker?.runs} ({nonStriker?.balls})
                  </span>
                </div>
              </div>

              {/* Current Bowler & Previous Over Bowler Side-by-Side */}
              <div className={`rounded-xl p-4 space-y-2.5 ${matchCardClass}`}>
                <div className="text-xs uppercase text-slate-400 font-semibold">
                  Bowling Spell
                </div>
                <div className="flex justify-between font-bold text-sky-400">
                  <span>
                    ⚾ {bowler?.name}
                    {bowler?.playerId ===
                    getCaptainIdForTeam(currentInnings.bowlingTeamId)
                      ? ' (c)'
                      : ''}{' '}
                    <span className="text-xs font-normal text-slate-400">
                      ({playersMap[bowler?.playerId]?.bowlingStyle ?? 'RM'})
                    </span>{' '}
                    *
                  </span>
                  <span>
                    {bowler?.wickets}-{bowler?.runsConceded} ({bowler?.overs})
                  </span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>
                    {previousOverBowler ? (
                      <>
                        Prev Over: {previousOverBowler.name}
                        {previousOverBowler.playerId ===
                        getCaptainIdForTeam(currentInnings.bowlingTeamId)
                          ? ' (c)'
                          : ''}{' '}
                        <span className="text-xs text-slate-400">
                          (
                          {playersMap[previousOverBowler.playerId]
                            ?.bowlingStyle ?? 'RM'}
                          )
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-500">
                        Prev Over: None yet
                      </span>
                    )}
                  </span>
                  <span>
                    {previousOverBowler
                      ? `${previousOverBowler.wickets}-${previousOverBowler.runsConceded} (${previousOverBowler.overs})`
                      : '-'}
                  </span>
                </div>
              </div>
            </div>

            <div
              className={`rounded-xl px-4 py-2.5 flex flex-wrap justify-between gap-2 text-xs text-slate-400 ${matchCardClass}`}
            >
              <span>Extras: {currentInnings.extras.total}</span>
              <span>
                DRS Left: {battingTeam?.shortName ?? 'BAT'} {batDrsLeft} •{' '}
                {bowlingTeam?.shortName ?? 'BOWL'} {bowlDrsLeft}
              </span>
            </div>

            {recentBalls.length > 0 && (
              <div className={`rounded-xl p-4 space-y-2 ${matchCardClass}`}>
                <div className="text-xs uppercase text-slate-400 font-semibold">
                  Recent Deliveries
                </div>
                <div className="text-xs">
                  {recentBalls.map((ev, idx) => {
                    const prevEv = idx > 0 ? recentBalls[idx - 1] : null;
                    const isNewOverBoundary =
                      prevEv !== null && prevEv.over !== ev.over;

                    const drsVerdict =
                      ev.drsReview?.verdict ??
                      (ev.drsOverturned ? 'OVERTURNED' : undefined);

                    return (
                      <div key={ev.id ?? idx}>
                        {isNewOverBoundary && (
                          <div className="my-2 flex items-center gap-2.5">
                            <div className="flex-1 border-t border-dashed border-slate-700" />
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
                              End of Over {ev.over + 1}
                            </span>
                            <div className="flex-1 border-t border-dashed border-slate-700" />
                          </div>
                        )}
                        <div
                          className={`py-2 flex items-center justify-between gap-2 ${
                            idx > 0 && !isNewOverBoundary
                              ? 'border-t border-slate-800/70'
                              : ''
                          } ${
                            ev.isWicket
                              ? 'text-rose-400 font-semibold'
                              : ev.runs === 4 || ev.runs === 6
                              ? 'text-emerald-400 font-semibold'
                              : 'text-slate-300'
                          }`}
                        >
                          <span>{ev.commentary}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {ev.milestoneText && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">
                                MILESTONE
                              </span>
                            )}
                            {drsVerdict && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  drsVerdict === 'OVERTURNED'
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : drsVerdict === 'UMPIRES_CALL'
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                }`}
                              >
                                {drsVerdict === 'OVERTURNED'
                                  ? 'DRS OVERTURNED'
                                  : drsVerdict === 'UMPIRES_CALL'
                                  ? "UMPIRE'S CALL"
                                  : 'DRS LOST'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}