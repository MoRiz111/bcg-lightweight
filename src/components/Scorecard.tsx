import { useState } from 'react';
import type {
  BallEvent,
  Innings,
  Player,
  Team,
} from '../types/cricket';
import { TeamLogo } from './TeamLogo';

interface ScorecardProps {
  inningsList: Innings[];
  teams: Record<string, Team>;
  players: Record<string, Player>;
  ballEvents: BallEvent[];
  strikerId: string;
  nonStrikerId: string;
  currentBowlerId: string;
  activeInningsNumber: number;
  isMatchLive: boolean;
  captainId?: string;
  captainAId?: string;
  captainBId?: string;
  wicketkeeperAId?: string;
  wicketkeeperBId?: string;
  onReplayMatch?: () => void;
}

export function Scorecard({
  inningsList,
  teams,
  players,
  ballEvents,
  strikerId,
  nonStrikerId,
  currentBowlerId,
  activeInningsNumber,
  isMatchLive,
  captainId,
  captainAId,
  captainBId,
  wicketkeeperAId,
  wicketkeeperBId,
  onReplayMatch,
}: ScorecardProps) {
  const [selectedInningsIdx, setSelectedInningsIdx] = useState<number>(
    Math.max(0, inningsList.length - 1)
  );

  const safeIdx = Math.min(
    Math.max(0, selectedInningsIdx),
    Math.max(0, inningsList.length - 1)
  );
  const innings = inningsList[safeIdx];
  if (!innings) return null;

  const battingTeam = teams[innings.battingTeamId];
  const bowlingTeam = teams[innings.bowlingTeamId];

  const isBattingTeamA = battingTeam?.id?.includes('teamA') || false;
  const resolvedCaptainId =
    captainId ?? (isBattingTeamA ? captainAId : captainBId);
  const resolvedKeeperId =
    innings.activeWicketkeeperId ??
    (isBattingTeamA ? wicketkeeperAId : wicketkeeperBId);

  const inningsBalls = ballEvents.filter(
    (ev) => ev.inningsNumber === innings.inningsNumber
  );

  const fowList: {
    wicketNumber: number;
    score: number;
    oversText: string;
    batterName: string;
  }[] = [];

  let runningRuns = 0;
  let runningWickets = 0;
  let legalBalls = 0;

  for (const ev of inningsBalls) {
    runningRuns += ev.runs + ev.extraRuns;
    const isLegal = ev.extrasType !== 'WIDE' && ev.extrasType !== 'NO_BALL';
    if (isLegal) legalBalls += 1;

    if (ev.isWicket) {
      runningWickets += 1;
      const ov = Math.floor(legalBalls / 6);
      const bl = legalBalls % 6;
      fowList.push({
        wicketNumber: runningWickets,
        score: runningRuns,
        oversText: `${ov}.${bl}`,
        batterName: players[ev.batsmanId]?.name ?? 'Batter',
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {inningsList.map((inn, idx) => {
            const t = teams[inn.battingTeamId];
            return (
              <button
                key={`${inn.inningsNumber}_${idx}`}
                type="button"
                onClick={() => setSelectedInningsIdx(idx)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  idx === safeIdx
                    ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800'
                }`}
              >
                Innings {inn.inningsNumber}: {t?.shortName ?? 'BAT'} (
                {inn.runs}/{inn.wickets})
              </button>
            );
          })}
        </div>

        {!isMatchLive && onReplayMatch && (
          <button
            type="button"
            onClick={onReplayMatch}
            className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-extrabold cursor-pointer"
          >
            🔄 Replay Match
          </button>
        )}
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <TeamLogo
            teamId={innings.battingTeamId}
            shortName={battingTeam?.shortName ?? 'BAT'}
            size="md"
          />
          <div>
            <div className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
              {battingTeam?.name ?? 'Batting Side'} • Innings{' '}
              {innings.inningsNumber}
              {innings.isDeclared ? ' (Declared)' : ''}
            </div>
            <div className="text-xl font-extrabold text-white">
              {innings.runs}/{innings.wickets}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({innings.overs} ov)
              </span>
            </div>
          </div>
        </div>
        <div className="text-xs text-slate-400 text-right">
          <div>
            Extras: {innings.extras.total} (wd {innings.extras.wides}, nb{' '}
            {innings.extras.noBalls}, b {innings.extras.byes}, lb{' '}
            {innings.extras.legByes})
          </div>
          <div>vs {bowlingTeam?.name ?? 'Bowling Side'}</div>
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 font-bold text-sm text-slate-100">
          Batting
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="text-[11px] uppercase bg-slate-950/60 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Batter</th>
                <th className="py-2.5 px-3">Dismissal</th>
                <th className="py-2.5 px-2 text-right">R</th>
                <th className="py-2.5 px-2 text-right">B</th>
                <th className="py-2.5 px-2 text-right">4s</th>
                <th className="py-2.5 px-2 text-right">6s</th>
                <th className="py-2.5 px-4 text-right">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {innings.battingOrder.map((pid) => {
                const b = innings.battingCard[pid];
                if (!b) return null;
                const isAtCrease =
                  isMatchLive &&
                  innings.inningsNumber === activeInningsNumber &&
                  (pid === strikerId || pid === nonStrikerId) &&
                  !b.isOut;
                const isCap =
                  pid === resolvedCaptainId || Boolean(players[pid]?.isCaptain);
                const isWk = pid === resolvedKeeperId;
                const sr =
                  b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0';

                return (
                  <tr key={pid}>
                    <td className="py-2.5 px-4 font-bold text-slate-100">
                      {b.name}
                      {isCap ? ' (c)' : ''}
                      {isWk ? ' 🧤' : ''}
                      {isAtCrease ? ' *' : ''}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 text-xs">
                      {b.isOut
                        ? b.dismissalText ?? 'out'
                        : isAtCrease
                        ? 'not out'
                        : b.balls > 0
                        ? 'not out'
                        : 'dnb'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-extrabold text-emerald-400">
                      {b.runs}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300">
                      {b.balls}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300">
                      {b.fours}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-300">
                      {b.sixes}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-400">
                      {sr}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {fowList.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-1.5">
          <div className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
            Fall of Wickets
          </div>
          <div className="text-xs text-slate-300 flex flex-wrap gap-2">
            {fowList.map((f, i) => (
              <span key={f.wicketNumber}>
                {f.wicketNumber}-{f.score} ({f.batterName}, {f.oversText} ov)
                {i < fowList.length - 1 ? ' •' : ''}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 font-bold text-sm text-slate-100">
          Bowling
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="text-[11px] uppercase bg-slate-950/60 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Bowler</th>
                <th className="py-2.5 px-2 text-right">O</th>
                <th className="py-2.5 px-2 text-right">M</th>
                <th className="py-2.5 px-2 text-right">R</th>
                <th className="py-2.5 px-2 text-right">W</th>
                <th className="py-2.5 px-4 text-right">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {Object.values(innings.bowlingCard)
                .filter((bw) => bw.ballsBowled > 0 || bw.runsConceded > 0)
                .map((bw) => {
                  const trueOv = bw.ballsBowled / 6;
                  const econ =
                    trueOv > 0
                      ? (bw.runsConceded / trueOv).toFixed(2)
                      : '0.00';
                  const isCurrBowler =
                    isMatchLive &&
                    innings.inningsNumber === activeInningsNumber &&
                    bw.playerId === currentBowlerId;

                  return (
                    <tr key={bw.playerId}>
                      <td className="py-2.5 px-4 font-bold text-slate-100">
                        {bw.name}
                        {isCurrBowler ? ' *' : ''}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300">
                        {bw.overs}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300">
                        {bw.maidens}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-300">
                        {bw.runsConceded}
                      </td>
                      <td className="py-2.5 px-2 text-right font-extrabold text-sky-400">
                        {bw.wickets}
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-400">
                        {econ}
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