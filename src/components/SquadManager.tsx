import { useMemo, useRef, useState } from 'react';
import {
  createEmptyBattingStats,
  createEmptyBowlingStats,
  createEmptyPlayer,
  db,
  exportDatabaseBackupJson,
  importDatabaseBackupJson,
  recordDeletedPlayerId,
} from '../db/database';
import type {
  BowlingStyle,
  FranchiseLeague,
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

interface RoleSectionMeta {
  role: Player['role'];
  title: string;
  badge: string;
  headerClass: string;
  pillClass: string;
}

const ROLE_SECTIONS: RoleSectionMeta[] = [
  {
    role: 'BATTER',
    title: 'Batters',
    badge: 'BAT',
    headerClass: 'bg-emerald-950/45 border-emerald-500/30 text-emerald-300',
    pillClass: 'bg-emerald-500/20 text-emerald-300',
  },
  {
    role: 'WICKETKEEPER',
    title: 'Wicketkeepers',
    badge: 'WK',
    headerClass: 'bg-purple-950/45 border-purple-500/30 text-purple-300',
    pillClass: 'bg-purple-500/20 text-purple-300',
  },
  {
    role: 'BATTING_ALL_ROUNDER',
    title: 'Batting All-Rounders',
    badge: 'BAT-AR',
    headerClass: 'bg-amber-950/40 border-amber-500/30 text-amber-300',
    pillClass: 'bg-amber-500/20 text-amber-300',
  },
  {
    role: 'ALL_ROUNDER',
    title: 'All-Rounders',
    badge: 'AR',
    headerClass: 'bg-teal-950/40 border-teal-500/30 text-teal-300',
    pillClass: 'bg-teal-500/20 text-teal-300',
  },
  {
    role: 'BOWLING_ALL_ROUNDER',
    title: 'Bowling All-Rounders',
    badge: 'BOWL-AR',
    headerClass: 'bg-sky-950/40 border-sky-500/30 text-sky-300',
    pillClass: 'bg-sky-500/20 text-sky-300',
  },
  {
    role: 'BOWLER',
    title: 'Bowlers',
    badge: 'BOWL',
    headerClass: 'bg-indigo-950/45 border-indigo-500/30 text-indigo-300',
    pillClass: 'bg-indigo-500/20 text-indigo-300',
  },
];

const ROLE_SORT_PRIORITY: Record<string, number> = Object.fromEntries(
  ROLE_SECTIONS.map((s, idx) => [s.role, idx])
);

function getRolePriority(role?: string): number {
  if (!role) return 99;
  return ROLE_SORT_PRIORITY[role] ?? 99;
}

function getShortRoleBadge(role?: string): string {
  return ROLE_SECTIONS.find((s) => s.role === role)?.badge ?? 'BAT';
}

function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

const VALID_ROLES = new Set<Player['role']>([
  'BATTER',
  'WICKETKEEPER',
  'BATTING_ALL_ROUNDER',
  'ALL_ROUNDER',
  'BOWLING_ALL_ROUNDER',
  'BOWLER',
]);

const ALL_ROUNDER_ROLES = new Set<Player['role']>([
  'BATTING_ALL_ROUNDER',
  'ALL_ROUNDER',
  'BOWLING_ALL_ROUNDER',
]);

interface ImportedSquadPlayerEntry {
  name: string;
  role?: string;
  bowlingStyle?: string;
}

interface ImportedSquadTeamEntry {
  teamId?: string;
  teamName?: string;
  shortName?: string;
  format?: MatchFormat;
  captain?: string;
  viceCaptain?: string;
  wicketkeeper?: string;
  players: ImportedSquadPlayerEntry[];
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
  const [newRole, setNewRole] = useState<Player['role']>('BATTER');
  const [newBowlingStyle, setNewBowlingStyle] = useState<BowlingStyle>('RM');
  const [newIsOverseas, setNewIsOverseas] = useState(false);
  const [newFormats, setNewFormats] = useState<MatchFormat[]>(['T20']);

  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<Player['role']>('BATTER');
  const [editBowlingStyle, setEditBowlingStyle] = useState<BowlingStyle>('RM');
  const [editIsOverseas, setEditIsOverseas] = useState(false);

  const [showSquadJsonModal, setShowSquadJsonModal] = useState(false);
  const [squadJsonFormat, setSquadJsonFormat] = useState<MatchFormat>('T20');
  const [squadJsonText, setSquadJsonText] = useState('');
  const [squadJsonError, setSquadJsonError] = useState<string | null>(null);
  const squadJsonFileRef = useRef<HTMLInputElement | null>(null);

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

  const handleSquadJsonFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setSquadJsonText(text);
      setSquadJsonError(null);
    } catch (err) {
      setSquadJsonError(
        err instanceof Error ? err.message : 'Failed to read squad JSON file.'
      );
    }
  };

  const handleMergeSquadJson = async (e: React.FormEvent) => {
    e.preventDefault();
    setSquadJsonError(null);

    let parsed: unknown;
    try {
      parsed = JSON.parse(squadJsonText);
    } catch {
      setSquadJsonError('Invalid JSON syntax.');
      return;
    }

    const entries: ImportedSquadTeamEntry[] = Array.isArray(parsed)
      ? parsed
      : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { teams?: unknown }).teams)
      ? (parsed as { teams: ImportedSquadTeamEntry[] }).teams
      : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { players?: unknown }).players)
      ? [parsed as ImportedSquadTeamEntry]
      : [];

    if (
      entries.length === 0 ||
      !entries.every((ent) => ent && Array.isArray(ent.players))
    ) {
      setSquadJsonError(
        'Invalid squad JSON: expected a squad object or array with a "players" array.'
      );
      return;
    }

    const allDbPlayers = await db.players.toArray();
    const allDbTeams = await db.teams.toArray();

    const resolveTargetTeam = (entry: ImportedSquadTeamEntry): Team | undefined => {
      if (entry.teamId) {
        const byId = allDbTeams.find((t) => t.id === entry.teamId);
        if (byId) return byId;
      }
      if (entry.shortName) {
        const byShort = allDbTeams.find(
          (t) =>
            t.shortName.trim().toLowerCase() ===
            entry.shortName!.trim().toLowerCase()
        );
        if (byShort) return byShort;
      }
      if (entry.teamName) {
        const byName = allDbTeams.find(
          (t) =>
            t.name.trim().toLowerCase() === entry.teamName!.trim().toLowerCase()
        );
        if (byName) return byName;
      }
      return undefined;
    };

    const playersToPut: Player[] = [];
    let addedCount = 0;
    let updatedRoleOrFormatCount = 0;

    for (const entry of entries) {
      const targetTeam = resolveTargetTeam(entry);
      if (!targetTeam) continue;

      const isFranchise =
        targetTeam.category === 'IPL' ||
        targetTeam.category === 'BBL' ||
        targetTeam.id.startsWith('ipl_') ||
        targetTeam.id.startsWith('bbl_');

      const targetFmt: MatchFormat = entry.format ?? squadJsonFormat;
      const teamExistingPlayers = [
        ...allDbPlayers.filter((p) => p.teamId === targetTeam.id),
        ...playersToPut.filter((p) => p.teamId === targetTeam.id),
      ];

      for (const pEntry of entry.players) {
        if (!pEntry || !pEntry.name || !pEntry.name.trim()) continue;
        const normName = normalizePlayerName(pEntry.name);
        const existing = teamExistingPlayers.find(
          (p) => normalizePlayerName(p.name) === normName
        );

        const incomingRole =
          pEntry.role && VALID_ROLES.has(pEntry.role as Player['role'])
            ? (pEntry.role as Player['role'])
            : undefined;
        const incomingStyle =
          (pEntry.bowlingStyle as BowlingStyle | undefined) ?? 'RM';

        if (existing) {
          let changed = false;
          let nextRole = existing.role;
          if (incomingRole && ALL_ROUNDER_ROLES.has(incomingRole)) {
            if (existing.role !== incomingRole) {
              nextRole = incomingRole;
              changed = true;
            }
          }

          let nextFormats = existing.formats;
          if (!isFranchise) {
            const baseFormats = existing.formats ?? ['T20', 'ODI'];
            if (!baseFormats.includes(targetFmt)) {
              nextFormats = [...baseFormats, targetFmt];
              changed = true;
            }
          }

          if (changed) {
            const updated: Player = {
              ...existing,
              role: nextRole,
              ...(nextFormats ? { formats: nextFormats } : {}),
            };
            const idxInPut = playersToPut.findIndex(
              (x) => x.id === existing.id
            );
            if (idxInPut >= 0) {
              playersToPut[idxInPut] = updated;
            } else {
              playersToPut.push(updated);
            }
            updatedRoleOrFormatCount++;
          }
        } else {
          const created = createEmptyPlayer(
            `${targetTeam.id}_imp_${Date.now()}_${Math.random()
              .toString(36)
              .slice(2, 7)}`,
            targetTeam.id,
            pEntry.name.trim(),
            incomingRole ?? 'BATTER',
            {
              bowlingStyle: incomingStyle,
              isWicketkeeper: incomingRole === 'WICKETKEEPER',
              ...(isFranchise ? {} : { formats: [targetFmt] }),
            }
          );
          playersToPut.push(created);
          addedCount++;
        }
      }
    }

    if (playersToPut.length > 0) {
      await db.players.bulkPut(playersToPut);
    }

    setShowSquadJsonModal(false);
    setSquadJsonText('');
    flashMessage(
      `Squad JSON merged: ${addedCount} added, ${updatedRoleOrFormatCount} updated (existing stats preserved).`
    );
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
    const baseList = isFranchiseTeam
      ? teamAllPlayers
      : teamAllPlayers.filter(
          (p) => !p.formats || p.formats.includes(selectedFormat)
        );

    return [...baseList].sort((a, b) => {
      const roleDiff = getRolePriority(a.role) - getRolePriority(b.role);
      if (roleDiff !== 0) return roleDiff;
      return a.name.localeCompare(b.name);
    });
  }, [activeTeam, isFranchiseTeam, teamAllPlayers, selectedFormat]);

  const groupedSquadSections = useMemo(() => {
    const sections = ROLE_SECTIONS.map((meta) => ({
      ...meta,
      members: activeFormatSquad.filter((p) => p.role === meta.role),
    })).filter((sec) => sec.members.length > 0);

    const knownRoles = new Set(ROLE_SECTIONS.map((s) => s.role));
    const others = activeFormatSquad.filter((p) => !knownRoles.has(p.role));
    if (others.length > 0) {
      sections.push({
        role: 'BATTER',
        title: 'Other Roles',
        badge: 'OTHER',
        headerClass: 'bg-slate-800/70 border-slate-700 text-slate-300',
        pillClass: 'bg-slate-800 text-slate-300',
        members: others,
      });
    }
    return sections;
  }, [activeFormatSquad]);

  const crossFormatImportCandidates = useMemo(() => {
    if (!activeTeam || isFranchiseTeam) return [];
    return teamAllPlayers
      .filter((p) => p.formats && !p.formats.includes(selectedFormat))
      .sort((a, b) => {
        const roleDiff = getRolePriority(a.role) - getRolePriority(b.role);
        if (roleDiff !== 0) return roleDiff;
        return a.name.localeCompare(b.name);
      });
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
        ? 'Wicketkeeper updated!'
        : 'Leadership updated!'
    );
  };

  const handleOpenEditPlayer = (player: Player) => {
    setEditingPlayerId(player.id);
    setEditName(player.name);
    setEditRole(player.role);
    setEditBowlingStyle((player.bowlingStyle as BowlingStyle) ?? 'RM');
    setEditIsOverseas(Boolean(player.isOverseas));
  };

  const handleSaveEditPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlayerId || !editName.trim()) return;

    const target = players.find((p) => p.id === editingPlayerId);
    if (!target) return;

    const trimmedName = editName.trim();
    const isWkRole = editRole === 'WICKETKEEPER';

    await db.players.update(editingPlayerId, {
      name: trimmedName,
      role: editRole,
      bowlingStyle: editBowlingStyle,
      isOverseas: editIsOverseas,
      isWicketkeeper: isWkRole ? true : Boolean(target.isWicketkeeper),
    });

    setEditingPlayerId(null);
    flashMessage(`Updated ${trimmedName}!`);
  };

  const handleOpenAddModal = () => {
    setSelectedImportIds([]);
    setNewName('');
    setNewRole('BATTER');
    setNewBowlingStyle('RM');
    setNewIsOverseas(false);
    setNewFormats(isFranchiseTeam ? ['T20'] : [selectedFormat]);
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
        `Added ${toUpdate.length} player(s) to ${activeTeam.shortName} ${selectedFormat} squad!`
      );
    }
    setShowAddModal(false);
  };

  const handleCreateNewPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTeam || !newName.trim()) return;

    const trimmedName = newName.trim();
    const existingSameName = teamAllPlayers.find(
      (p) => normalizePlayerName(p.name) === normalizePlayerName(trimmedName)
    );

    if (existingSameName) {
      if (isFranchiseTeam) {
        flashMessage(
          `${existingSameName.name} is already present in ${activeTeam.name}.`
        );
        return;
      }

      const inCurrentFormat =
        !existingSameName.formats ||
        existingSameName.formats.includes(selectedFormat);

      if (inCurrentFormat) {
        flashMessage(
          `${existingSameName.name} is already present in the ${selectedFormat} squad.`
        );
        return;
      }

      const otherFmts =
        (existingSameName.formats ?? []).join(', ') || 'another format';
      const shouldAdd = window.confirm(
        `${existingSameName.name} is already present in ${otherFmts}. Do you want to add the player into the ${selectedFormat} squad?`
      );
      if (!shouldAdd) return;

      await db.players.update(existingSameName.id, {
        formats: [...(existingSameName.formats ?? []), selectedFormat],
      });
      setShowAddModal(false);
      flashMessage(
        `Added ${existingSameName.name} into the ${selectedFormat} squad!`
      );
      return;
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
      trimmedName,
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

    if (isFranchiseTeam) {
      recordDeletedPlayerId(player.id);
      await db.players.delete(player.id);
      flashMessage(`Removed ${player.name} from ${activeTeam.shortName}.`);
      return;
    }

    const currentFormats = player.formats ?? availableIntlFormats;
    const remainingFormats = currentFormats.filter((f) => f !== selectedFormat);

    if (remainingFormats.length === 0) {
      recordDeletedPlayerId(player.id);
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

  const renderSquadJsonModal = () =>
    showSquadJsonModal && (
      <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
          <input
            ref={squadJsonFileRef}
            type="file"
            accept=".json,application/json"
            onChange={handleSquadJsonFileChange}
            className="hidden"
          />
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-extrabold text-white">
                📥 Import Squad JSON (Non-Destructive Merge)
              </h3>
              <p className="text-xs text-slate-400">
                Adds missing players, preserves existing stats, and updates all-rounder sub-roles
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSquadJsonModal(false)}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleMergeSquadJson} className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-300">
                Default Format:
                <select
                  value={squadJsonFormat}
                  onChange={(e) =>
                    setSquadJsonFormat(e.target.value as MatchFormat)
                  }
                  className="ml-2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white"
                >
                  <option value="T20">T20</option>
                  <option value="ODI">ODI</option>
                  <option value="TEST">TEST</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => squadJsonFileRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-sky-300 cursor-pointer"
              >
                📂 Choose .json File
              </button>
            </div>

            <textarea
              rows={8}
              value={squadJsonText}
              onChange={(e) => {
                setSquadJsonText(e.target.value);
                setSquadJsonError(null);
              }}
              placeholder='[{"teamId":"team_ind","players":[{"name":"Hardik Pandya","role":"ALL_ROUNDER","bowlingStyle":"RFM"}]}]'
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 font-mono text-xs text-white"
            />

            {squadJsonError && (
              <div className="text-xs text-rose-400 font-semibold">
                {squadJsonError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSquadJsonModal(false)}
                className="px-3.5 py-2 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!squadJsonText.trim()}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                Merge Squads →
              </button>
            </div>
          </form>
        </div>
      </div>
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
        {renderSquadJsonModal()}

        {editingPlayerId && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    ✏️ Edit Player Details
                  </h3>
                  <p className="text-xs text-slate-400">
                    Update name, role, bowling style, or overseas status
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingPlayerId(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveEditPlayer} className="space-y-3.5">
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
                      Primary Role
                    </label>
                    <select
                      value={editRole}
                      onChange={(e) =>
                        setEditRole(e.target.value as Player['role'])
                      }
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                    >
                      <option value="BATTER">Batter</option>
                      <option value="WICKETKEEPER">Wicketkeeper</option>
                      <option value="BATTING_ALL_ROUNDER">
                        Batting All-Rounder
                      </option>
                      <option value="ALL_ROUNDER">All-Rounder</option>
                      <option value="BOWLING_ALL_ROUNDER">
                        Bowling All-Rounder
                      </option>
                      <option value="BOWLER">Bowler</option>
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

                {isFranchiseTeam && (
                  <label className="flex items-center gap-2 text-xs text-sky-300 font-semibold cursor-pointer bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={editIsOverseas}
                      onChange={(e) => setEditIsOverseas(e.target.checked)}
                      className="accent-sky-500 w-4 h-4"
                    />
                    <span>✈ Overseas Player</span>
                  </label>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingPlayerId(null)}
                    className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!editName.trim()}
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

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
                        <option value="WICKETKEEPER">Wicketkeeper</option>
                        <option value="BATTING_ALL_ROUNDER">
                          Batting All-Rounder
                        </option>
                        <option value="ALL_ROUNDER">All-Rounder</option>
                        <option value="BOWLING_ALL_ROUNDER">
                          Bowling All-Rounder
                        </option>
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
              Total Players: <strong className="text-white">{activeFormatSquad.length}</strong> • Roster Stat Columns:{' '}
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
                  {p.name} ({getShortRoleBadge(p.role)})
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
                  {p.name} ({getShortRoleBadge(p.role)})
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
                  {p.name} ({getShortRoleBadge(p.role)})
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
              Separated by role • Click any player for stats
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
                {groupedSquadSections.map((section) => (
                  <>
                    <tr
                      key={`sec_${section.role}`}
                      className={`border-y ${section.headerClass}`}
                    >
                      <td
                        colSpan={8}
                        className="py-2 px-4 text-[11px] uppercase tracking-wider font-extrabold"
                      >
                        <div className="flex items-center justify-between">
                          <span>{section.title}</span>
                          <span className="font-mono text-[10px] opacity-90">
                            {section.members.length}{' '}
                            {section.members.length === 1
                              ? 'player'
                              : 'players'}
                          </span>
                        </div>
                      </td>
                    </tr>

                    {section.members.map((p) => {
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
                              const wantFull =
                                franchiseStatScope === 'ALL_TIME';
                              setShowFullIntlInFranchiseModal(wantFull);
                              setStatsModalTab(
                                wantFull
                                  ? 'ALL'
                                  : isIplTeam
                                  ? 'IPL_ONLY'
                                  : 'BBL_ONLY'
                              );
                            } else {
                              const mapFmt: Record<MatchFormat, StatsModalTab> =
                                {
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
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-semibold ${section.pillClass}`}
                              >
                                {section.badge}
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
                  </>
                ))}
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
      {renderSquadJsonModal()}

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
            onClick={() => {
              setSquadJsonError(null);
              setShowSquadJsonModal(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-500/40 text-xs font-bold text-amber-300 cursor-pointer"
          >
            📥 Import Squad JSON
          </button>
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