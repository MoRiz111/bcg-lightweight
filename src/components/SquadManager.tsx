import { useMemo, useRef, useState } from 'react';
import {
  createEmptyBattingStats,
  createEmptyBowlingStats,
  createEmptyPlayer,
  db,
  exportDatabaseBackupJson,
  importDatabaseBackupJson,
  normalizePlayerName,
  recordDeletedPlayerId,
} from '../db/database';
import type {
  BowlingStyle,
  FranchiseLeague,
  MatchFormat,
  Player,
  PlayerRole,
  Team,
} from '../types/cricket';
import { TeamLogo } from './TeamLogo';

interface SquadManagerProps {
  teams: Team[];
  players: Player[];
  onBack: () => void;
}

const BOWLING_STYLES: { value: BowlingStyle; label: string }[] = [
  { value: 'RF', label: 'Right-Arm Fast (RF)' },
  { value: 'RFM', label: 'Right-Arm Fast-Medium (RFM)' },
  { value: 'RM', label: 'Right-Arm Medium (RM)' },
  { value: 'LF', label: 'Left-Arm Fast (LF)' },
  { value: 'LFM', label: 'Left-Arm Fast-Medium (LFM)' },
  { value: 'LM', label: 'Left-Arm Medium (LM)' },
  { value: 'OB', label: 'Off-Break (OB)' },
  { value: 'LB', label: 'Leg-Break (LB)' },
  { value: 'SLA', label: 'Slow Left-Arm Orthodox (SLA)' },
  { value: 'LWS', label: 'Left-Arm Wrist Spin (LWS)' },
];

const PLAYER_ROLES: { value: PlayerRole; label: string; short: string }[] = [
  { value: 'BATTER', label: 'Batter', short: 'BAT' },
  { value: 'BATTING_ALL_ROUNDER', label: 'Batting All-Rounder', short: 'BAT-AR' },
  { value: 'ALL_ROUNDER', label: 'All-Rounder', short: 'AR' },
  { value: 'BOWLING_ALL_ROUNDER', label: 'Bowling All-Rounder', short: 'BOWL-AR' },
  { value: 'WICKETKEEPER', label: 'Wicketkeeper', short: 'WK' },
  { value: 'BOWLER', label: 'Bowler', short: 'BOWL' },
];

function shortRoleBadge(role: PlayerRole): string {
  return PLAYER_ROLES.find((r) => r.value === role)?.short ?? 'BAT';
}

type StatsModalTab =
  | 'T20I'
  | 'ODI'
  | 'TEST'
  | 'LEAGUES'
  | 'IPL_ONLY'
  | 'BBL_ONLY'
  | 'ALL';

function combineTwoBuckets(
  a?: {
    matches: number;
    batting: ReturnType<typeof createEmptyBattingStats>;
    bowling: ReturnType<typeof createEmptyBowlingStats>;
  },
  b?: {
    matches: number;
    batting: ReturnType<typeof createEmptyBattingStats>;
    bowling: ReturnType<typeof createEmptyBowlingStats>;
  }
) {
  const batA = a?.batting ?? createEmptyBattingStats();
  const batB = b?.batting ?? createEmptyBattingStats();
  const bowlA = a?.bowling ?? createEmptyBowlingStats();
  const bowlB = b?.bowling ?? createEmptyBowlingStats();

  const totalBallsBowled = bowlA.ballsBowled + bowlB.ballsBowled;
  return {
    matches: (a?.matches ?? 0) + (b?.matches ?? 0),
    batting: {
      runs: batA.runs + batB.runs,
      balls: batA.balls + batB.balls,
      fours: batA.fours + batB.fours,
      sixes: batA.sixes + batB.sixes,
      notOuts: batA.notOuts + batB.notOuts,
      highest: Math.max(batA.highest, batB.highest),
      thirties: batA.thirties + batB.thirties,
      fifties: batA.fifties + batB.fifties,
      hundreds: batA.hundreds + batB.hundreds,
      twoHundreds: batA.twoHundreds + batB.twoHundreds,
    },
    bowling: {
      runsConceded: bowlA.runsConceded + bowlB.runsConceded,
      ballsBowled: totalBallsBowled,
      overs: Math.floor(totalBallsBowled / 6) + (totalBallsBowled % 6) / 10,
      maidens: bowlA.maidens + bowlB.maidens,
      wickets: bowlA.wickets + bowlB.wickets,
    },
  };
}

export function SquadManager({ teams, players, onBack }: SquadManagerProps) {
  const [categoryFilter, setCategoryFilter] = useState<
    'ALL' | 'INTERNATIONAL' | 'IPL' | 'BBL'
  >('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<MatchFormat>('T20');

  const [franchiseStatScope, setFranchiseStatScope] = useState<
    'LEAGUE_ONLY' | 'ALL_TIME'
  >('LEAGUE_ONLY');

  const [showAddModal, setShowAddModal] = useState(false);
  const [addModalTab, setAddModalTab] = useState<'IMPORT' | 'CREATE'>('IMPORT');
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([]);

  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<PlayerRole>('BATTER');
  const [newBowlingStyle, setNewBowlingStyle] = useState<BowlingStyle>('RM');
  const [newIsOverseas, setNewIsOverseas] = useState(false);
  const [newFormats, setNewFormats] = useState<MatchFormat[]>(['T20']);
  const [duplicateNamePrompt, setDuplicateNamePrompt] = useState<{
    existingInOtherFormat?: Player;
    otherFormatsText?: string;
    alreadyInCurrent?: boolean;
  } | null>(null);

  // Edit Player Modal State
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<PlayerRole>('BATTER');
  const [editBowlingStyle, setEditBowlingStyle] = useState<BowlingStyle>('RM');
  const [editIsOverseas, setEditIsOverseas] = useState(false);

  const [statsModalPlayerId, setStatsModalPlayerId] = useState<string | null>(
    null
  );
  const [statsModalTab, setStatsModalTab] = useState<StatsModalTab>('ALL');
  const [showFullIntlInFranchiseModal, setShowFullIntlInFranchiseModal] =
    useState(false);

  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  const flashMessage = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const handleExportBackup = async () => {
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
    flashMessage('Database backup JSON downloaded!');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ok = window.confirm(
      `Restore database from "${file.name}"? This replaces current data with the backup snapshot.`
    );
    if (!ok) return;
    try {
      const text = await file.text();
      const summary = await importDatabaseBackupJson(text);
      flashMessage(
        `Restored ${summary.teamsCount} teams & ${summary.playersCount} players!`
      );
    } catch (err) {
      flashMessage(
        err instanceof Error ? err.message : 'Failed to restore backup.'
      );
    }
  };

  const filteredTeams = useMemo(() => {
    return teams.filter((t) => {
      const isIpl = t.category === 'IPL' || t.id.startsWith('ipl_');
      const isBbl = t.category === 'BBL' || t.id.startsWith('bbl_');
      const isIntl = !isIpl && !isBbl;

      if (categoryFilter === 'INTERNATIONAL' && !isIntl) return false;
      if (categoryFilter === 'IPL' && !isIpl) return false;
      if (categoryFilter === 'BBL' && !isBbl) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          t.name.toLowerCase().includes(q) ||
          t.shortName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [teams, categoryFilter, searchQuery]);

  const activeTeam = useMemo(
    () => teams.find((t) => t.id === selectedTeamId),
    [teams, selectedTeamId]
  );

  const isIplTeam = Boolean(
    activeTeam &&
      (activeTeam.category === 'IPL' || activeTeam.id.startsWith('ipl_'))
  );
  const isBblTeam = Boolean(
    activeTeam &&
      (activeTeam.category === 'BBL' || activeTeam.id.startsWith('bbl_'))
  );
  const isFranchiseTeam = isIplTeam || isBblTeam;
  const isTestCapableTeam = Boolean(
    activeTeam && !isFranchiseTeam && activeTeam.isTestNation !== false
  );
  const activeLeague: FranchiseLeague | null = isIplTeam
    ? 'IPL'
    : isBblTeam
    ? 'BBL'
    : null;

  const availableIntlFormats: MatchFormat[] = isTestCapableTeam
    ? ['T20', 'ODI', 'TEST']
    : ['T20', 'ODI'];

  const teamAllPlayers = useMemo(
    () =>
      activeTeam ? players.filter((p) => p.teamId === activeTeam.id) : [],
    [players, activeTeam]
  );

  const activeFormatSquad = useMemo(() => {
    if (!activeTeam) return [];
    if (isFranchiseTeam) return teamAllPlayers;
    return teamAllPlayers.filter(
      (p) => !p.formats || p.formats.includes(selectedFormat)
    );
  }, [activeTeam, isFranchiseTeam, teamAllPlayers, selectedFormat]);

  const crossFormatImportCandidates = useMemo(() => {
    if (!activeTeam || isFranchiseTeam) return [];
    return teamAllPlayers.filter(
      (p) => p.formats && !p.formats.includes(selectedFormat)
    );
  }, [activeTeam, isFranchiseTeam, teamAllPlayers, selectedFormat]);

  const activeLeadership = useMemo(() => {
    if (!activeTeam) {
      return { captainId: '', viceCaptainId: '', wicketkeeperId: '' };
    }
    if (isFranchiseTeam) {
      return {
        captainId: activeTeam.captainId ?? '',
        viceCaptainId: activeTeam.viceCaptainId ?? '',
        wicketkeeperId: activeTeam.wicketkeeperId ?? '',
      };
    }
    const fmtLead = activeTeam.formatLeadership?.[selectedFormat];
    return {
      captainId: fmtLead?.captainId ?? activeTeam.captainId ?? '',
      viceCaptainId: fmtLead?.viceCaptainId ?? activeTeam.viceCaptainId ?? '',
      wicketkeeperId:
        fmtLead?.wicketkeeperId ?? activeTeam.wicketkeeperId ?? '',
    };
  }, [activeTeam, isFranchiseTeam, selectedFormat]);

  const handleUpdateLeadership = async (
    roleKey: 'captainId' | 'viceCaptainId' | 'wicketkeeperId',
    playerId: string
  ) => {
    if (!activeTeam) return;

    const updatedLead = {
      captainId: activeLeadership.captainId,
      viceCaptainId: activeLeadership.viceCaptainId,
      wicketkeeperId: activeLeadership.wicketkeeperId,
      [roleKey]: playerId,
    };

    if (roleKey === 'captainId' && updatedLead.viceCaptainId === playerId) {
      updatedLead.viceCaptainId = '';
    } else if (
      roleKey === 'viceCaptainId' &&
      updatedLead.captainId === playerId
    ) {
      updatedLead.captainId = '';
    }

    const patch: Partial<Team> = {};
    if (isFranchiseTeam) {
      patch.captainId = updatedLead.captainId;
      patch.viceCaptainId = updatedLead.viceCaptainId;
      patch.wicketkeeperId = updatedLead.wicketkeeperId;
    } else {
      patch.formatLeadership = {
        ...(activeTeam.formatLeadership ?? {}),
        [selectedFormat]: updatedLead,
      };
      if (selectedFormat === 'T20') {
        patch.captainId = updatedLead.captainId;
        patch.viceCaptainId = updatedLead.viceCaptainId;
        patch.wicketkeeperId = updatedLead.wicketkeeperId;
      }
    }

    await db.teams.update(activeTeam.id, patch);

    if (isFranchiseTeam || selectedFormat === 'T20') {
      const updates: Player[] = [];
      for (const p of teamAllPlayers) {
        const shouldBeCap = p.id === updatedLead.captainId;
        const shouldBeVc = p.id === updatedLead.viceCaptainId;
        const shouldBeWk =
          p.role === 'WICKETKEEPER' || p.id === updatedLead.wicketkeeperId;
        if (
          Boolean(p.isCaptain) !== shouldBeCap ||
          Boolean(p.isViceCaptain) !== shouldBeVc ||
          Boolean(p.isWicketkeeper) !== shouldBeWk
        ) {
          updates.push({
            ...p,
            isCaptain: shouldBeCap,
            isViceCaptain: shouldBeVc,
            isWicketkeeper: shouldBeWk,
          });
        }
      }
      if (updates.length > 0) {
        await db.players.bulkPut(updates);
      }
    }

    flashMessage(
      roleKey === 'wicketkeeperId'
        ? 'Wicketkeeper updated'
        : 'Leadership updated'
    );
  };

  const handleOpenAddModal = () => {
    setSelectedImportIds([]);
    setNewName('');
    setNewRole('BATTER');
    setNewBowlingStyle('RM');
    setNewIsOverseas(false);
    setNewFormats(isFranchiseTeam ? ['T20'] : [selectedFormat]);
    setDuplicateNamePrompt(null);
    setAddModalTab(
      !isFranchiseTeam && crossFormatImportCandidates.length > 0
        ? 'IMPORT'
        : 'CREATE'
    );
    setShowAddModal(true);
  };

  const handleImportExistingPlayers = async () => {
    if (!activeTeam || selectedImportIds.length === 0) return;

    const toUpdate: Player[] = [];
    for (const pid of selectedImportIds) {
      const p = teamAllPlayers.find((pl) => pl.id === pid);
      if (!p) continue;
      const currentFormats = p.formats ?? [];
      if (!currentFormats.includes(selectedFormat)) {
        toUpdate.push({
          ...p,
          formats: [...currentFormats, selectedFormat],
        });
      }
    }

    if (toUpdate.length > 0) {
      await db.players.bulkPut(toUpdate);
      flashMessage(
        `Added ${toUpdate.length} player(s) to ${activeTeam.shortName} ${selectedFormat} squad`
      );
    }
    setShowAddModal(false);
  };

  const handleCreateNewPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTeam || !newName.trim()) return;

    const normTarget = normalizePlayerName(newName);
    const matchingSameTeam = teamAllPlayers.filter(
      (p) => normalizePlayerName(p.name) === normTarget
    );

    if (isFranchiseTeam) {
      if (matchingSameTeam.length > 0) {
        setDuplicateNamePrompt({ alreadyInCurrent: true });
        return;
      }
    } else {
      const inCurrentFmt = matchingSameTeam.find(
        (p) => !p.formats || p.formats.includes(selectedFormat)
      );
      if (inCurrentFmt) {
        setDuplicateNamePrompt({ alreadyInCurrent: true });
        return;
      }

      const inOtherFmt = matchingSameTeam.find(
        (p) => p.formats && !p.formats.includes(selectedFormat)
      );
      if (inOtherFmt) {
        setDuplicateNamePrompt({
          existingInOtherFormat: inOtherFmt,
          otherFormatsText: (inOtherFmt.formats ?? []).join(', ') || 'other formats',
        });
        return;
      }
    }

    const formatsToAssign: MatchFormat[] = isFranchiseTeam
      ? ['T20']
      : newFormats.length > 0
      ? newFormats
      : [selectedFormat];

    const newId = `${activeTeam.id}_custom_${Date.now()}`;
    const created = createEmptyPlayer(
      newId,
      activeTeam.id,
      newName.trim(),
      newRole,
      {
        bowlingStyle: newBowlingStyle,
        isOverseas: newIsOverseas,
        isWicketkeeper: newRole === 'WICKETKEEPER',
        formats: formatsToAssign,
      }
    );

    await db.players.add(created);
    flashMessage(`Created ${created.name} and added to squad`);
    setShowAddModal(false);
  };

  const handleConfirmAddExistingToCurrentFormat = async () => {
    const target = duplicateNamePrompt?.existingInOtherFormat;
    if (!target) return;
    const nextFormats = Array.from(
      new Set([...(target.formats ?? []), selectedFormat])
    );
    await db.players.update(target.id, { formats: nextFormats });
    setDuplicateNamePrompt(null);
    setShowAddModal(false);
    flashMessage(`Added ${target.name} to ${selectedFormat} squad`);
  };

  const handleOpenEditPlayer = (p: Player) => {
    setEditingPlayer(p);
    setEditName(p.name);
    setEditRole(p.role);
    setEditBowlingStyle(p.bowlingStyle ?? 'RM');
    setEditIsOverseas(Boolean(p.isOverseas));
  };

  const handleSaveEditedPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlayer || !editName.trim()) return;

    await db.players.update(editingPlayer.id, {
      name: editName.trim(),
      role: editRole,
      bowlingStyle: editBowlingStyle,
      isOverseas: editIsOverseas,
      isWicketkeeper:
        editRole === 'WICKETKEEPER' || Boolean(editingPlayer.isWicketkeeper),
    });

    setEditingPlayer(null);
    flashMessage(`Updated ${editName.trim()}`);
  };

  const handleRemoveFromSquad = async (player: Player) => {
    if (!activeTeam) return;
    if (activeFormatSquad.length <= 11) {
      flashMessage(
        `Cannot remove ${player.name}: minimum 11 players required in squad.`
      );
      return;
    }

    if (isFranchiseTeam) {
      recordDeletedPlayerId(player.id);
      await db.players.delete(player.id);
      flashMessage(`Removed ${player.name} from ${activeTeam.shortName}`);
      return;
    }

    const currentFormats = player.formats ?? availableIntlFormats;
    const remainingFormats = currentFormats.filter((f) => f !== selectedFormat);

    if (remainingFormats.length === 0) {
      recordDeletedPlayerId(player.id);
      await db.players.delete(player.id);
      flashMessage(`Deleted ${player.name} (no remaining format squads)`);
    } else {
      await db.players.update(player.id, { formats: remainingFormats });
      flashMessage(
        `Removed ${player.name} from ${activeTeam.shortName} ${selectedFormat} squad`
      );
    }
  };

  const toggleNewPlayerFormat = (fmt: MatchFormat) => {
    if (newFormats.includes(fmt)) {
      if (newFormats.length === 1) return;
      setNewFormats(newFormats.filter((f) => f !== fmt));
    } else {
      setNewFormats([...newFormats, fmt]);
    }
  };

  const inspectedPlayer = useMemo(
    () => players.find((p) => p.id === statsModalPlayerId),
    [players, statsModalPlayerId]
  );

  if (activeTeam) {
    const keeperCandidates = activeFormatSquad.filter(
      (p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper
    );
    const keeperDropdownPool =
      keeperCandidates.length > 0 ? keeperCandidates : activeFormatSquad;

    const modalTabs: { key: StatsModalTab; label: string }[] = isFranchiseTeam
      ? showFullIntlInFranchiseModal
        ? [
            {
              key: isIplTeam ? 'IPL_ONLY' : 'BBL_ONLY',
              label: isIplTeam ? 'IPL Only' : 'BBL Only',
            },
            { key: 'T20I', label: 'T20I' },
            { key: 'ODI', label: 'ODI' },
            { key: 'TEST', label: 'TEST' },
            { key: 'ALL', label: 'All-Time' },
          ]
        : [
            {
              key: isIplTeam ? 'IPL_ONLY' : 'BBL_ONLY',
              label: isIplTeam ? 'IPL Stats Only' : 'BBL Stats Only',
            },
          ]
      : isTestCapableTeam
      ? [
          { key: 'T20I', label: 'T20I' },
          { key: 'ODI', label: 'ODI' },
          { key: 'TEST', label: 'TEST' },
          { key: 'LEAGUES', label: 'T20 Leagues' },
          { key: 'ALL', label: 'All-Time' },
        ]
      : [
          { key: 'T20I', label: 'T20I' },
          { key: 'ODI', label: 'ODI' },
          { key: 'LEAGUES', label: 'T20 Leagues' },
          { key: 'ALL', label: 'All-Time' },
        ];

    const modalStatsBlock = (() => {
      if (!inspectedPlayer) return null;
      if (statsModalTab === 'ALL') {
        return {
          title: 'All-Time Overall Career',
          matches: inspectedPlayer.totalMatches ?? 0,
          batting: inspectedPlayer.batting,
          bowling: inspectedPlayer.bowling,
        };
      }
      if (statsModalTab === 'IPL_ONLY') {
        const ls = inspectedPlayer.leagueStats?.IPL;
        return {
          title: 'IPL Career Stats',
          matches: ls?.matches ?? 0,
          batting: ls?.batting ?? createEmptyBattingStats(),
          bowling: ls?.bowling ?? createEmptyBowlingStats(),
        };
      }
      if (statsModalTab === 'BBL_ONLY') {
        const ls = inspectedPlayer.leagueStats?.BBL;
        return {
          title: 'BBL Career Stats',
          matches: ls?.matches ?? 0,
          batting: ls?.batting ?? createEmptyBattingStats(),
          bowling: ls?.bowling ?? createEmptyBowlingStats(),
        };
      }
      if (statsModalTab === 'LEAGUES') {
        const combined = combineTwoBuckets(
          inspectedPlayer.leagueStats?.IPL,
          inspectedPlayer.leagueStats?.BBL
        );
        return {
          title: 'T20 Leagues (IPL + BBL Combined)',
          matches: combined.matches,
          batting: combined.batting,
          bowling: combined.bowling,
        };
      }
      const fmtMap: Record<'T20I' | 'ODI' | 'TEST', MatchFormat> = {
        T20I: 'T20',
        ODI: 'ODI',
        TEST: 'TEST',
      };
      const fmt = fmtMap[statsModalTab];
      const fs = inspectedPlayer.formatStats?.[fmt];
      return {
        title: `${statsModalTab} Career Stats`,
        matches: fs?.matches ?? 0,
        batting: fs?.batting ?? createEmptyBattingStats(),
        bowling: fs?.bowling ?? createEmptyBowlingStats(),
      };
    })();

    return (
      <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
        {/* Edit Player Modal */}
        {editingPlayer && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveEditedPlayer}
              className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-white">
                  Edit Player — {editingPlayer.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingPlayer(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div>
                <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                  Player Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Role
                  </label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as PlayerRole)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    {PLAYER_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                    Bowling Style
                  </label>
                  <select
                    value={editBowlingStyle}
                    onChange={(e) =>
                      setEditBowlingStyle(e.target.value as BowlingStyle)
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    {BOWLING_STYLES.map((bs) => (
                      <option key={bs.value} value={bs.value}>
                        {bs.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-sky-300 font-semibold cursor-pointer bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={editIsOverseas}
                  onChange={(e) => setEditIsOverseas(e.target.checked)}
                  className="accent-sky-500 w-4 h-4"
                />
                <span>✈ Overseas Player</span>
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingPlayer(null)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  Save Changes →
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Career Stats Modal */}
        {inspectedPlayer && modalStatsBlock && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <TeamLogo
                    teamId={activeTeam.id}
                    shortName={activeTeam.shortName}
                    size="lg"
                  />
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg font-extrabold text-white">
                        {inspectedPlayer.name}
                      </h3>
                      {inspectedPlayer.isOverseas && (
                        <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-xs font-bold">
                          ✈ OS
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {inspectedPlayer.role} •{' '}
                      {inspectedPlayer.bowlingStyle ?? 'RM'}
                      {!isFranchiseTeam && inspectedPlayer.formats && (
                        <> • Squads: {inspectedPlayer.formats.join(', ')}</>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setStatsModalPlayerId(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  ✕ Close
                </button>
              </div>

              {isFranchiseTeam && (
                <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs">
                  <span className="text-slate-400">
                    {showFullIntlInFranchiseModal
                      ? 'Viewing Full All-Time / International Profile'
                      : `Showing ${activeLeague} Stats Only`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showFullIntlInFranchiseModal;
                      setShowFullIntlInFranchiseModal(next);
                      setStatsModalTab(
                        next
                          ? 'ALL'
                          : isIplTeam
                          ? 'IPL_ONLY'
                          : 'BBL_ONLY'
                      );
                    }}
                    className="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 font-bold cursor-pointer"
                  >
                    {showFullIntlInFranchiseModal
                      ? `Back to ${activeLeague} Only`
                      : 'Show Full All-Time / Intl Profile'}
                  </button>
                </div>
              )}

              {modalTabs.length > 1 && (
                <div
                  className={`grid gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 ${
                    modalTabs.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
                  }`}
                >
                  {modalTabs.map((tab) => (
                    <button
                      key={tab.key}
                      onClick={() => setStatsModalTab(tab.key)}
                      className={`py-1.5 px-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        statsModalTab === tab.key
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs uppercase tracking-wider font-bold text-emerald-400">
                    {modalStatsBlock.title} — Batting
                  </span>
                  <span className="text-xs text-slate-400 font-semibold">
                    {modalStatsBlock.matches} Matches
                  </span>
                </div>
                {(() => {
                  const b = modalStatsBlock.batting;
                  const estimatedInnings =
                    b.balls > 0 || b.runs > 0 || b.notOuts > 0
                      ? Math.max(b.notOuts, modalStatsBlock.matches)
                      : 0;
                  const dismissals = Math.max(0, estimatedInnings - b.notOuts);
                  const avg =
                    dismissals > 0
                      ? (b.runs / dismissals).toFixed(2)
                      : b.runs > 0
                      ? b.runs.toFixed(2)
                      : '0.00';
                  const sr =
                    b.balls > 0
                      ? ((b.runs / b.balls) * 100).toFixed(2)
                      : '0.00';

                  return (
                    <div className="grid grid-cols-4 gap-2.5 text-xs pt-1">
                      <div>
                        <span className="text-slate-500 block">Runs</span>
                        <span className="font-bold text-emerald-400 text-sm">
                          {b.runs}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Balls</span>
                        <span className="font-bold text-white">{b.balls}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Highest</span>
                        <span className="font-bold text-white">
                          {b.highest}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Average</span>
                        <span className="font-bold text-white">{avg}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Strike Rate</span>
                        <span className="font-bold text-white">{sr}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">4s / 6s</span>
                        <span className="font-bold text-white">
                          {b.fours} / {b.sixes}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">30s / 50s</span>
                        <span className="font-bold text-white">
                          {b.thirties} / {b.fifties}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">100s / 200s</span>
                        <span className="font-bold text-white">
                          {b.hundreds} / {b.twoHundreds}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2">
                <div className="text-xs uppercase tracking-wider font-bold text-sky-400">
                  {modalStatsBlock.title} — Bowling
                </div>
                {(() => {
                  const bw = modalStatsBlock.bowling;
                  const oversStr = `${Math.floor(bw.ballsBowled / 6)}.${
                    bw.ballsBowled % 6
                  }`;
                  const trueOvers = bw.ballsBowled / 6;
                  const econ =
                    trueOvers > 0
                      ? (bw.runsConceded / trueOvers).toFixed(2)
                      : '0.00';
                  const bAvg =
                    bw.wickets > 0
                      ? (bw.runsConceded / bw.wickets).toFixed(2)
                      : '-';
                  const bSr =
                    bw.wickets > 0
                      ? (bw.ballsBowled / bw.wickets).toFixed(1)
                      : '-';

                  return (
                    <div className="grid grid-cols-4 gap-2.5 text-xs pt-1">
                      <div>
                        <span className="text-slate-500 block">Wickets</span>
                        <span className="font-bold text-sky-400 text-sm">
                          {bw.wickets}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Overs</span>
                        <span className="font-bold text-white">{oversStr}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Runs</span>
                        <span className="font-bold text-white">
                          {bw.runsConceded}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Economy</span>
                        <span className="font-bold text-white">{econ}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Average</span>
                        <span className="font-bold text-white">{bAvg}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Strike Rate</span>
                        <span className="font-bold text-white">{bSr}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Maidens</span>
                        <span className="font-bold text-white">
                          {bw.maidens}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}

        {/* Add / Cross-Format Import Player Modal */}
        {showAddModal && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Add Player to {activeTeam.name}
                    {!isFranchiseTeam ? ` (${selectedFormat})` : ''}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {isFranchiseTeam
                      ? 'Create a new squad member for this team'
                      : `Import an existing ${activeTeam.shortName} player from another format or create a new player`}
                  </p>
                </div>
                <button
                  onClick={() => setShowAddModal(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {!isFranchiseTeam && (
                <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setAddModalTab('IMPORT');
                      setDuplicateNamePrompt(null);
                    }}
                    className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                      addModalTab === 'IMPORT'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Import from Other Formats ({crossFormatImportCandidates.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddModalTab('CREATE');
                      setDuplicateNamePrompt(null);
                    }}
                    className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                      addModalTab === 'CREATE'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    + Create New Player
                  </button>
                </div>
              )}

              {addModalTab === 'IMPORT' && !isFranchiseTeam ? (
                <div className="space-y-3">
                  {crossFormatImportCandidates.length === 0 ? (
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 text-center text-xs text-slate-400">
                      All {activeTeam.name} players are already included in the{' '}
                      <strong>{selectedFormat}</strong> squad! Switch to{' '}
                      <strong>Create New Player</strong> to add someone new.
                    </div>
                  ) : (
                    <>
                      <div className="divide-y divide-slate-800 bg-slate-950 border border-slate-800 rounded-xl max-h-64 overflow-y-auto">
                        {crossFormatImportCandidates.map((cand) => {
                          const checked = selectedImportIds.includes(cand.id);
                          return (
                            <label
                              key={cand.id}
                              className="flex items-center justify-between px-3.5 py-2.5 text-xs hover:bg-slate-900 cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedImportIds((prev) =>
                                      prev.includes(cand.id)
                                        ? prev.filter((id) => id !== cand.id)
                                        : [...prev, cand.id]
                                    )
                                  }
                                  className="accent-sky-500 w-4 h-4"
                                />
                                <div>
                                  <div className="font-bold text-white">
                                    {cand.name}
                                  </div>
                                  <div className="text-[11px] text-slate-400">
                                    {shortRoleBadge(cand.role)} •{' '}
                                    {cand.bowlingStyle ?? 'RM'}
                                  </div>
                                </div>
                              </div>
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 text-[10px] font-semibold">
                                Currently in:{' '}
                                {(cand.formats ?? []).join(', ') || 'None'}
                              </span>
                            </label>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        disabled={selectedImportIds.length === 0}
                        onClick={handleImportExistingPlayers}
                        className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
                      >
                        Add {selectedImportIds.length || ''} Selected Player(s)
                        to {selectedFormat} →
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <form onSubmit={handleCreateNewPlayer} className="space-y-3.5">
                  <div>
                    <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                      Player Name
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g., Yashasvi Jaiswal"
                      value={newName}
                      onChange={(e) => {
                        setNewName(e.target.value);
                        setDuplicateNamePrompt(null);
                      }}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                    />
                  </div>

                  {duplicateNamePrompt?.alreadyInCurrent && (
                    <div className="bg-amber-500/15 border border-amber-400/50 text-amber-200 rounded-xl p-3 text-xs font-semibold">
                      <strong>{newName.trim()}</strong> is already in the{' '}
                      {isFranchiseTeam
                        ? `${activeTeam.name} squad`
                        : `${selectedFormat} squad`}
                      .
                    </div>
                  )}

                  {duplicateNamePrompt?.existingInOtherFormat && (
                    <div className="bg-sky-500/15 border border-sky-400/50 text-sky-200 rounded-xl p-3 space-y-2.5 text-xs">
                      <div>
                        <strong>
                          {duplicateNamePrompt.existingInOtherFormat.name}
                        </strong>{' '}
                        is already in{' '}
                        <strong>{duplicateNamePrompt.otherFormatsText}</strong>,
                        not in <strong>{selectedFormat}</strong>. Add them into{' '}
                        <strong>{selectedFormat}</strong> now?
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleConfirmAddExistingToCurrentFormat}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                        >
                          Yes, Add to {selectedFormat}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDuplicateNamePrompt(null)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 font-semibold text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                        Role
                      </label>
                      <select
                        value={newRole}
                        onChange={(e) =>
                          setNewRole(e.target.value as PlayerRole)
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                      >
                        {PLAYER_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                        Bowling Style
                      </label>
                      <select
                        value={newBowlingStyle}
                        onChange={(e) =>
                          setNewBowlingStyle(e.target.value as BowlingStyle)
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                      >
                        {BOWLING_STYLES.map((bs) => (
                          <option key={bs.value} value={bs.value}>
                            {bs.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {isFranchiseTeam ? (
                    <label className="flex items-center gap-2 text-xs text-sky-300 font-semibold cursor-pointer bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={newIsOverseas}
                        onChange={(e) => setNewIsOverseas(e.target.checked)}
                        className="accent-sky-500 w-4 h-4"
                      />
                      <span>
                        ✈ Overseas Player (Counts toward{' '}
                        {isIplTeam ? 'IPL 4-OS' : 'BBL 3-OS'} limit)
                      </span>
                    </label>
                  ) : (
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1.5">
                        Include in Format Squads
                      </label>
                      <div className="flex gap-2">
                        {availableIntlFormats.map((fmt) => {
                          const active = newFormats.includes(fmt);
                          return (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => toggleNewPlayerFormat(fmt)}
                              className={`flex-1 py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                                active
                                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                                  : 'bg-slate-950 border-slate-800 text-slate-400'
                              }`}
                            >
                              {active ? '✓ ' : ''}
                              {fmt}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={!newName.trim()}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    Create &amp; Add Player →
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <TeamLogo
              teamId={activeTeam.id}
              shortName={activeTeam.shortName}
              size="lg"
            />
            <div>
              <div className="text-xs uppercase tracking-wider text-emerald-400 font-bold">
                {isIplTeam
                  ? 'IPL'
                  : isBblTeam
                  ? 'BBL'
                  : isTestCapableTeam
                  ? 'ICC Full Member'
                  : 'ICC Associate Nation'}
              </div>
              <h1 className="text-2xl font-extrabold">{activeTeam.name}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleOpenAddModal}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
            >
              + Add Player
            </button>
            <button
              onClick={() => setSelectedTeamId(null)}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 cursor-pointer"
            >
              ← All Teams
            </button>
          </div>
        </div>

        {feedbackMsg && (
          <div className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 px-4 py-2.5 rounded-xl text-xs font-semibold">
            {feedbackMsg}
          </div>
        )}

        {!isFranchiseTeam ? (
          <div
            className={`grid gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800 ${
              availableIntlFormats.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            {availableIntlFormats.map((fmt) => {
              const count = teamAllPlayers.filter(
                (p) => !p.formats || p.formats.includes(fmt)
              ).length;
              return (
                <button
                  key={fmt}
                  onClick={() => setSelectedFormat(fmt)}
                  className={`py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                    selectedFormat === fmt
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {fmt} Squad ({count})
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-2xl p-3">
            <span className="text-xs font-bold text-slate-300">
              Roster Stat Columns:{' '}
              <strong className="text-emerald-400">
                {franchiseStatScope === 'LEAGUE_ONLY'
                  ? `${activeLeague} Stats Only`
                  : 'Full All-Time Career'}
              </strong>
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setFranchiseStatScope('LEAGUE_ONLY')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  franchiseStatScope === 'LEAGUE_ONLY'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-950 text-slate-300 border border-slate-800'
                }`}
              >
                {activeLeague} Only
              </button>
              <button
                type="button"
                onClick={() => setFranchiseStatScope('ALL_TIME')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  franchiseStatScope === 'ALL_TIME'
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-950 text-slate-300 border border-slate-800'
                }`}
              >
                All-Time / Intl
              </button>
            </div>
          </div>
        )}

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] uppercase tracking-wider text-amber-400 font-bold block mb-1">
              {isFranchiseTeam ? 'Captain (C)' : `${selectedFormat} Captain (C)`}
            </label>
            <select
              value={activeLeadership.captainId}
              onChange={(e) =>
                handleUpdateLeadership('captainId', e.target.value)
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-bold text-white"
            >
              <option value="">-- Select Captain --</option>
              {activeFormatSquad.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({shortRoleBadge(p.role)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-amber-200 font-bold block mb-1">
              {isFranchiseTeam
                ? 'Vice-Captain (VC)'
                : `${selectedFormat} Vice-Captain (VC)`}
            </label>
            <select
              value={activeLeadership.viceCaptainId}
              onChange={(e) =>
                handleUpdateLeadership('viceCaptainId', e.target.value)
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-bold text-white"
            >
              <option value="">-- Select Vice-Captain --</option>
              {activeFormatSquad.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({shortRoleBadge(p.role)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-purple-300 font-bold block mb-1">
              {isFranchiseTeam
                ? 'Primary Wicketkeeper (🧤)'
                : `${selectedFormat} Wicketkeeper (🧤)`}
            </label>
            <select
              value={activeLeadership.wicketkeeperId}
              onChange={(e) =>
                handleUpdateLeadership('wicketkeeperId', e.target.value)
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-bold text-white"
            >
              <option value="">-- Select Wicketkeeper --</option>
              {keeperDropdownPool.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({shortRoleBadge(p.role)})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm text-slate-100">
              {isFranchiseTeam
                ? `Full Roster (${activeFormatSquad.length} Players)`
                : `${selectedFormat} Roster (${activeFormatSquad.length} Players)`}
            </span>
            <span className="text-[11px] text-slate-400">
              Click any player for detailed career stats
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-left">
              <thead className="text-[11px] uppercase bg-slate-950/60 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-4">Player</th>
                  <th className="py-2.5 px-2 text-right">Mat</th>
                  <th className="py-2.5 px-2 text-right">Runs</th>
                  <th className="py-2.5 px-2 text-right">Avg</th>
                  <th className="py-2.5 px-2 text-right">SR</th>
                  <th className="py-2.5 px-2 text-right">Wkts</th>
                  <th className="py-2.5 px-2 text-right">Econ</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {activeFormatSquad.map((p) => {
                  const isCap = p.id === activeLeadership.captainId;
                  const isVc = p.id === activeLeadership.viceCaptainId;
                  const isWk = p.id === activeLeadership.wicketkeeperId;

                  const bucket = isFranchiseTeam
                    ? franchiseStatScope === 'LEAGUE_ONLY' && activeLeague
                      ? p.leagueStats?.[activeLeague]
                      : {
                          matches: p.totalMatches ?? 0,
                          batting: p.batting,
                          bowling: p.bowling,
                        }
                    : p.formatStats?.[selectedFormat];

                  const bat = bucket?.batting ?? createEmptyBattingStats();
                  const bowl = bucket?.bowling ?? createEmptyBowlingStats();
                  const matCount = bucket?.matches ?? 0;

                  const estInn =
                    bat.balls > 0 || bat.runs > 0 || bat.notOuts > 0
                      ? Math.max(bat.notOuts, matCount)
                      : 0;
                  const dism = Math.max(0, estInn - bat.notOuts);
                  const avg =
                    dism > 0
                      ? (bat.runs / dism).toFixed(1)
                      : bat.runs > 0
                      ? bat.runs.toFixed(1)
                      : '-';
                  const sr =
                    bat.balls > 0
                      ? ((bat.runs / bat.balls) * 100).toFixed(1)
                      : '-';
                  const trueOv = bowl.ballsBowled / 6;
                  const econ =
                    trueOv > 0
                      ? (bowl.runsConceded / trueOv).toFixed(2)
                      : '-';

                  return (
                    <tr
                      key={p.id}
                      onClick={() => {
                        setStatsModalPlayerId(p.id);
                        if (isFranchiseTeam) {
                          const wantFull = franchiseStatScope === 'ALL_TIME';
                          setShowFullIntlInFranchiseModal(wantFull);
                          setStatsModalTab(
                            wantFull
                              ? 'ALL'
                              : isIplTeam
                              ? 'IPL_ONLY'
                              : 'BBL_ONLY'
                          );
                        } else {
                          const mapFmt: Record<MatchFormat, StatsModalTab> = {
                            T20: 'T20I',
                            ODI: 'ODI',
                            TEST: 'TEST',
                          };
                          setStatsModalTab(mapFmt[selectedFormat]);
                        }
                      }}
                      className="hover:bg-slate-800/60 cursor-pointer transition"
                    >
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-100">
                            {p.name}
                          </span>
                          {p.isOverseas && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold">
                              ✈ OS
                            </span>
                          )}
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                            {shortRoleBadge(p.role)}
                            {p.bowlingStyle ? ` • ${p.bowlingStyle}` : ''}
                          </span>
                          {isCap && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-300 text-[10px] font-bold">
                              C
                            </span>
                          )}
                          {isVc && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-200 border border-amber-500/30 text-[10px] font-bold">
                              VC
                            </span>
                          )}
                          {isWk && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-bold">
                              🧤
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-400">
                        {matCount}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-emerald-400">
                        {bat.runs}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300">
                        {avg}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300">
                        {sr}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-sky-400">
                        {bowl.wickets}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300">
                        {econ}
                      </td>
                      <td
                        className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenEditPlayer(p)}
                          className="px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 text-[11px] font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFromSquad(p)}
                          disabled={activeFormatSquad.length <= 11}
                          className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 disabled:opacity-30 text-rose-300 text-[11px] font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-4xl mx-auto space-y-6">
      <input
        ref={restoreFileRef}
        type="file"
        accept=".json,application/json"
        onChange={handleRestoreFile}
        className="hidden"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Manage Squads</h1>
          <p className="text-xs text-slate-400">
            Edit International (21 Nations), IPL &amp; BBL squads, leadership, and career stats
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportBackup}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-emerald-300 cursor-pointer"
          >
            💾 Export Backup
          </button>
          <button
            type="button"
            onClick={() => restoreFileRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-sky-300 cursor-pointer"
          >
            📂 Restore Backup
          </button>
          <button
            onClick={onBack}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 cursor-pointer"
          >
            ← Back
          </button>
        </div>
      </div>

      {feedbackMsg && (
        <div className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 px-4 py-2.5 rounded-xl text-xs font-semibold">
          {feedbackMsg}
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'ALL', label: 'All Teams' },
              { key: 'INTERNATIONAL', label: 'International' },
              { key: 'IPL', label: 'IPL' },
              { key: 'BBL', label: 'BBL' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              onClick={() => setCategoryFilter(tab.key)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                categoryFilter === tab.key
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search team name or code..."
          className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white sm:w-64"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        {filteredTeams.map((team) => {
          const isIpl = team.category === 'IPL' || team.id.startsWith('ipl_');
          const isBbl = team.category === 'BBL' || team.id.startsWith('bbl_');
          const count = players.filter((p) => p.teamId === team.id).length;

          return (
            <button
              key={team.id}
              onClick={() => {
                setSelectedTeamId(team.id);
                setSelectedFormat('T20');
                setFranchiseStatScope('LEAGUE_ONLY');
              }}
              className="bg-slate-900 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-4 flex items-center gap-3.5 text-left transition cursor-pointer"
            >
              <TeamLogo
                teamId={team.id}
                shortName={team.shortName}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <div className="font-extrabold text-sm text-white truncate">
                  {team.name}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  {isIpl
                    ? 'IPL'
                    : isBbl
                    ? 'BBL'
                    : team.isTestNation === false
                    ? 'Associate'
                    : 'International'}{' '}
                  • {count} Players
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}