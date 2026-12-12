import { useMemo, useState } from 'react';
import {
  createEmptyBattingStats,
  createEmptyBowlingStats,
  createEmptyPlayer,
  db,
} from '../db/database';
import type {
  BowlingStyle,
  MatchFormat,
  Player,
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

export function SquadManager({ teams, players, onBack }: SquadManagerProps) {
  const [categoryFilter, setCategoryFilter] = useState<
    'ALL' | 'INTERNATIONAL' | 'IPL'
  >('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<MatchFormat>('T20');

  // Add / Cross-Format Import Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [addModalTab, setAddModalTab] = useState<'IMPORT' | 'CREATE'>('IMPORT');
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([]);

  // Create New Player Form State
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<Player['role']>('BATTER');
  const [newBowlingStyle, setNewBowlingStyle] = useState<BowlingStyle>('RM');
  const [newIsOverseas, setNewIsOverseas] = useState(false);
  const [newFormats, setNewFormats] = useState<MatchFormat[]>(['T20']);

  // Career Stats Modal State
  const [statsModalPlayerId, setStatsModalPlayerId] = useState<string | null>(
    null
  );
  const [statsModalTab, setStatsModalTab] = useState<MatchFormat | 'ALL'>(
    'ALL'
  );

  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const flashMessage = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

  const filteredTeams = useMemo(() => {
    return teams.filter((t) => {
      const isIpl = t.category === 'IPL' || t.id.startsWith('ipl_');
      if (categoryFilter === 'INTERNATIONAL' && isIpl) return false;
      if (categoryFilter === 'IPL' && !isIpl) return false;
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

  const teamAllPlayers = useMemo(
    () =>
      activeTeam
        ? players.filter((p) => p.teamId === activeTeam.id)
        : [],
    [players, activeTeam]
  );

  const activeFormatSquad = useMemo(() => {
    if (!activeTeam) return [];
    if (isIplTeam) return teamAllPlayers;
    return teamAllPlayers.filter(
      (p) => !p.formats || p.formats.includes(selectedFormat)
    );
  }, [activeTeam, isIplTeam, teamAllPlayers, selectedFormat]);

  // Same-team players NOT in the current format (for cross-format import)
  const crossFormatImportCandidates = useMemo(() => {
    if (!activeTeam || isIplTeam) return [];
    return teamAllPlayers.filter(
      (p) => p.formats && !p.formats.includes(selectedFormat)
    );
  }, [activeTeam, isIplTeam, teamAllPlayers, selectedFormat]);

  // Active leadership resolution
  const activeLeadership = useMemo(() => {
    if (!activeTeam) {
      return { captainId: '', viceCaptainId: '', wicketkeeperId: '' };
    }
    if (isIplTeam) {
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
  }, [activeTeam, isIplTeam, selectedFormat]);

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

    // Enforce captainId !== viceCaptainId
    if (
      roleKey === 'captainId' &&
      updatedLead.viceCaptainId === playerId
    ) {
      updatedLead.viceCaptainId = '';
    } else if (
      roleKey === 'viceCaptainId' &&
      updatedLead.captainId === playerId
    ) {
      updatedLead.captainId = '';
    }

    const patch: Partial<Team> = {};
    if (isIplTeam) {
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

    // Sync player flags when editing IPL or T20
    if (isIplTeam || selectedFormat === 'T20') {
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

    flashMessage('Leadership updated!');
  };

  const handleOpenAddModal = () => {
    setSelectedImportIds([]);
    setNewName('');
    setNewRole('BATTER');
    setNewBowlingStyle('RM');
    setNewIsOverseas(false);
    setNewFormats(isIplTeam ? ['T20'] : [selectedFormat]);
    setAddModalTab(
      !isIplTeam && crossFormatImportCandidates.length > 0 ? 'IMPORT' : 'CREATE'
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
        `Added ${toUpdate.length} player(s) to ${activeTeam.shortName} ${selectedFormat} squad!`
      );
    }
    setShowAddModal(false);
  };

  const handleCreateNewPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTeam || !newName.trim()) return;

    const formatsToAssign: MatchFormat[] = isIplTeam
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
    flashMessage(`Created ${created.name} and added to squad!`);
    setShowAddModal(false);
  };

  const handleRemoveFromSquad = async (player: Player) => {
    if (!activeTeam) return;
    if (activeFormatSquad.length <= 11) {
      flashMessage(
        `Cannot remove ${player.name}: minimum 11 players required in squad.`
      );
      return;
    }

    if (isIplTeam) {
      await db.players.delete(player.id);
      flashMessage(`Removed ${player.name} from ${activeTeam.shortName}.`);
      return;
    }

    const currentFormats = player.formats ?? ['T20', 'ODI', 'TEST'];
    const remainingFormats = currentFormats.filter((f) => f !== selectedFormat);

    if (remainingFormats.length === 0) {
      await db.players.delete(player.id);
      flashMessage(`Deleted ${player.name} (no remaining format squads).`);
    } else {
      await db.players.update(player.id, { formats: remainingFormats });
      flashMessage(
        `Removed ${player.name} from ${activeTeam.shortName} ${selectedFormat} squad.`
      );
    }
  };

  const toggleNewPlayerFormat = (fmt: MatchFormat) => {
    if (newFormats.includes(fmt)) {
      if (newFormats.length === 1) return; // keep at least one format selected
      setNewFormats(newFormats.filter((f) => f !== fmt));
    } else {
      setNewFormats([...newFormats, fmt]);
    }
  };

  const inspectedPlayer = useMemo(
    () => players.find((p) => p.id === statsModalPlayerId),
    [players, statsModalPlayerId]
  );

  // ================= TEAM SQUAD DETAIL VIEW =================
  if (activeTeam) {
    const keeperCandidates = activeFormatSquad.filter(
      (p) => p.role === 'WICKETKEEPER' || p.isWicketkeeper
    );
    const keeperDropdownPool =
      keeperCandidates.length > 0 ? keeperCandidates : activeFormatSquad;

    // Resolve stats for the Career Stats Modal
    const modalStatsBlock = (() => {
      if (!inspectedPlayer) return null;
      if (statsModalTab === 'ALL') {
        const totalMatches = (['T20', 'ODI', 'TEST'] as MatchFormat[]).reduce(
          (sum, f) => sum + (inspectedPlayer.formatStats?.[f]?.matches ?? 0),
          0
        );
        return {
          matches: totalMatches,
          batting: inspectedPlayer.batting,
          bowling: inspectedPlayer.bowling,
        };
      }
      const fs = inspectedPlayer.formatStats?.[statsModalTab];
      return {
        matches: fs?.matches ?? 0,
        batting: fs?.batting ?? createEmptyBattingStats(),
        bowling: fs?.bowling ?? createEmptyBowlingStats(),
      };
    })();

    return (
      <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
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
                      {!isIplTeam && inspectedPlayer.formats && (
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

              {/* Format Tabs: T20 | ODI | TEST | All Formats */}
              <div className="grid grid-cols-4 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                {(['T20', 'ODI', 'TEST', 'ALL'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setStatsModalTab(tab)}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      statsModalTab === tab
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab === 'ALL' ? 'All Formats' : tab}
                  </button>
                ))}
              </div>

              {/* Batting Career Stats */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs uppercase tracking-wider font-bold text-emerald-400">
                    {statsModalTab === 'ALL' ? 'All-Format' : statsModalTab}{' '}
                    Batting Career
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

              {/* Bowling Career Stats */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2">
                <div className="text-xs uppercase tracking-wider font-bold text-sky-400">
                  {statsModalTab === 'ALL' ? 'All-Format' : statsModalTab}{' '}
                  Bowling Career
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
                    {!isIplTeam ? ` (${selectedFormat})` : ''}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {isIplTeam
                      ? 'Create a new squad member for this franchise'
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

              {!isIplTeam && (
                <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setAddModalTab('IMPORT')}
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
                    onClick={() => setAddModalTab('CREATE')}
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

              {addModalTab === 'IMPORT' && !isIplTeam ? (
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
                                    {cand.role} • {cand.bowlingStyle ?? 'RM'}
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
                      onChange={(e) => setNewName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">
                        Primary Role
                      </label>
                      <select
                        value={newRole}
                        onChange={(e) =>
                          setNewRole(e.target.value as Player['role'])
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                      >
                        <option value="BATTER">Batter</option>
                        <option value="ALL_ROUNDER">All-Rounder</option>
                        <option value="WICKETKEEPER">Wicketkeeper</option>
                        <option value="BOWLER">Bowler</option>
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

                  {isIplTeam ? (
                    <label className="flex items-center gap-2 text-xs text-sky-300 font-semibold cursor-pointer bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={newIsOverseas}
                        onChange={(e) => setNewIsOverseas(e.target.checked)}
                        className="accent-sky-500 w-4 h-4"
                      />
                      <span>✈ Overseas Player (Counts toward IPL 4-OS limit)</span>
                    </label>
                  ) : (
                    <div>
                      <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block mb-1.5">
                        Include in Format Squads
                      </label>
                      <div className="flex gap-2">
                        {(['T20', 'ODI', 'TEST'] as MatchFormat[]).map((fmt) => {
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
                    Create & Add Player →
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <TeamLogo
              teamId={activeTeam.id}
              shortName={activeTeam.shortName}
              size="lg"
            />
            <div>
              <div className="text-xs uppercase tracking-wider text-emerald-400 font-bold">
                {isIplTeam ? 'IPL Franchise Squad' : 'International Team Squad'}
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

        {/* Format Tabs for International Teams */}
        {!isIplTeam && (
          <div className="grid grid-cols-3 gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800">
            {(['T20', 'ODI', 'TEST'] as MatchFormat[]).map((fmt) => {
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
        )}

        {/* Leadership Assignment Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] uppercase tracking-wider text-amber-400 font-bold block mb-1">
              {isIplTeam ? 'Captain (C)' : `${selectedFormat} Captain (C)`}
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
                  {p.name} ({p.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-amber-200 font-bold block mb-1">
              {isIplTeam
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
                  {p.name} ({p.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-purple-300 font-bold block mb-1">
              {isIplTeam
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
                  {p.name} ({p.role})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Squad Roster Table with Quick Format Stats */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm text-slate-100">
              {isIplTeam
                ? `Full Roster (${activeFormatSquad.length} Players)`
                : `${selectedFormat} Roster (${activeFormatSquad.length} Players)`}
            </span>
            <span className="text-[11px] text-slate-400">
              Click any player to view T20 / ODI / Test career stats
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

                  const fmtKey: MatchFormat = isIplTeam ? 'T20' : selectedFormat;
                  const fs = p.formatStats?.[fmtKey];
                  const bat = fs?.batting ?? createEmptyBattingStats();
                  const bowl = fs?.bowling ?? createEmptyBowlingStats();
                  const matCount = fs?.matches ?? 0;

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
                        setStatsModalTab(isIplTeam ? 'ALL' : selectedFormat);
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
                            {p.role === 'ALL_ROUNDER'
                              ? 'AR'
                              : p.role === 'WICKETKEEPER'
                              ? 'WK'
                              : p.role === 'BOWLER'
                              ? 'BOWL'
                              : 'BAT'}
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
                        className="py-2.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleRemoveFromSquad(p)}
                          disabled={activeFormatSquad.length <= 11}
                          className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 disabled:opacity-30 text-rose-300 text-[11px] font-semibold cursor-pointer"
                          title={
                            activeFormatSquad.length <= 11
                              ? 'Minimum 11 players required'
                              : isIplTeam
                              ? 'Remove from squad'
                              : `Remove from ${selectedFormat} squad`
                          }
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

  // ================= TEAM BROWSER VIEW =================
  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-6 max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Manage Squads</h1>
          <p className="text-xs text-slate-400">
            Edit International (T20 / ODI / Test) & IPL squads, leadership, and view format-wise career stats
          </p>
        </div>

        <button
          onClick={onBack}
          className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 cursor-pointer"
        >
          ← Back
        </button>
      </div>

      {/* Category Filter Tabs & Search */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex gap-1.5">
          {(
            [
              { key: 'ALL', label: 'All Teams' },
              { key: 'INTERNATIONAL', label: 'International' },
              { key: 'IPL', label: 'IPL Franchises' },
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

      {/* Team Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        {filteredTeams.map((team) => {
          const isIpl = team.category === 'IPL' || team.id.startsWith('ipl_');
          const count = players.filter((p) => p.teamId === team.id).length;

          return (
            <button
              key={team.id}
              onClick={() => {
                setSelectedTeamId(team.id);
                setSelectedFormat('T20');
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
                  {isIpl ? 'IPL Franchise' : 'International'} • {count} Players
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}