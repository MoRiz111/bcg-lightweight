# BCG Cricket Simulator — Project Context (`CONTEXT.md`)

## 1. Tech Stack & Architecture
- **Frontend:** React + TypeScript + Vite + Tailwind CSS.
- **Database / Persistence:** Dexie.js (`BCGCricketDB` in `src/db/database.ts`) backed by IndexedDB, with `dexie-react-hooks` (`useLiveQuery`) for reactive UI updates.
- **Core Modules:**
  - `src/types/cricket.ts`: Domain models (`Team`, `Player`, `Match`, `Innings`, `BallEvent`, `Tournament`, `TournamentFixture`, `PointsTableEntry`, etc.).
  - `src/db/database.ts`: Schema versions/migrations, non-destructive starter seeding, deleted-ID tracking, career/format/league stat helpers, and JSON backup/restore export/import.
  - `src/engine/probabilities.ts`: Format outcome tables (`T20`, `ODI`, `TEST`), zero-sum probability adjustments, DRS logic, and Test daily over / weather / delay roll helpers.
  - `src/engine/matchEngine.ts`: Ball-by-ball simulation, innings & 5-day Test progression, follow-on logic, bowler selection & workload rules, batting order sorting, wicketkeeper swap/stand-in rules, captain/keeper tracking, and Player of the Match (M.O.M.) calculation/override.
  - `src/engine/tournamentEngine.ts`: Tournament creation & fixture generation (`BILATERAL`, `IPL`, `BBL`, `WTC`, `T20_WC_2026`, `ODI_WC_2023`), WTC tie-breaker cascade, fixture reordering, schedule import, Man of the Series calculation/override, and match-to-tournament syncing.
  - `src/components/MatchSetup.tsx`: Custom match and fixture lineup setup, Playing XI selection, captain/wicketkeeper assignment, and opening bowlers.
  - `src/components/Scorecard.tsx`: Innings selector, batting card, fall of wickets, and bowling card.
  - `src/components/SquadManager.tsx`: Team & format squad management, role-grouped roster display, leadership (`C`, `VC`, `WK`), player creation/editing/removal, and career stat modal.
  - `src/components/TournamentView.tsx`: Tournaments & Bilateral Series hub, group management, fixture list/actions, and standings.
  - `src/components/TournamentStats.tsx`: Tournament & series leaderboards and player stats explorer.
  - `src/components/TeamLogo.tsx`: Team badge/logo rendering.
  - `src/App.tsx`: Top-level navigation (`LANDING`, `PLAY`, `SQUADS`, setup, tournaments/bilateral view, active match live & scorecard views), UI themes (`DEFAULT` / `EA_2007` / IPL broadcast styling), and JSON backup/restore triggers.

## 2. Data Safety & Persistence Rules
- **Never wipe user data on startup or code updates:** Already-played matches, ball events, tournaments, custom/edited players, and accumulated stats must be preserved across reloads and migrations.
- **Additive seeding & deletion tracking:** Starter data seeding must be idempotent/guarded against duplicate runs, never overwrite user-added players or clobber accumulated stats, respect explicitly deleted default player/entity IDs, and deduplicate accidental duplicates safely.
- **Manual JSON Backup & Restore:** Users can export a full JSON snapshot of the database and restore from a `.json` backup file.

## 3. Formats, Teams & Tournaments
- **Match Formats:** `T20`, `ODI`, and `TEST` (5-day Tests, declarations, stumps/day progression, dynamic daily overs with weather/bad light/rare stoppages, and Test follow-on support when the first-innings lead meets the threshold).
- **Teams & Leagues:** 21 International nations, 10 IPL teams, and 8 BBL teams, plus support for connecting/linking matching-name players across International and franchise leagues (`BBL` / `IPL`).
- **Tournaments & Series:**
  - **Bilateral Series:** 2, 3, 4, 5, or 7-match series across `T20`, `ODI`, or `TEST` (defaulting International bilateral series names to `"<Team 1> tour of <Team 2>"` when left blank).
  - **IPL:** Round-robin + Qualifier 1, Eliminator, Qualifier 2, and Final.
  - **BBL:** 8-team schedule with 40 league fixtures (10 matches per team) + 4 Finals fixtures (`QUALIFIER`, `KNOCKOUT`, `CHALLENGER`, `FINAL`) = 44 total matches, with reliable fixture switching/launching.
  - **WTC:** Bilateral Test series ranked by `PCT%` (`points / pointsContested * 100`), with tie-breakers prioritizing cricketing criteria (head-to-head, total points, wins, fewest losses, series wins, runs-per-wicket quotient) and using alphabetical team name only as the final fallback. Supports linking existing bilateral Test series into WTC and surfacing WTC bilateral Test series in the Bilateral Series view with series winner and Man of the Series (with manual override).
  - **2026 T20 World Cup & 2023 ODI World Cup:** Group/Super 8/knockout progression, with editable, randomizable, and resettable groups in group tournaments prior to group match play.

## 4. Roles, Bowling Workload & Probability Multipliers
- **Player Roles:** `'BATTER' | 'WICKETKEEPER' | 'BATTING_ALL_ROUNDER' | 'ALL_ROUNDER' | 'BOWLING_ALL_ROUNDER' | 'BOWLER'`.
- **Squad Organization & Separation:** In `SquadManager`, roster players are ordered and visually separated into distinct role sections: Batters, Wicketkeepers, Batting All-Rounders, All-Rounders, Bowling All-Rounders, and Bowlers, with edit support and name-based duplicate/cross-format guardrails when adding players. Leadership notifications distinguish Wicketkeeper updates from Captain/Vice-Captain updates.
- **Per-Series / Per-Tournament Squads:** Tournaments/series can restrict selectable and rotatable players for each team to that series/tournament's chosen squad.
- **Bowling Workload Hierarchy:** Specialist `BOWLER` (compulsory overs/spells and catch-up balancing so individual bowlers aren't starved) & `BOWLING_ALL_ROUNDER` > `ALL_ROUNDER` > `BATTING_ALL_ROUNDER` (very few overs or rarely bowling).
- **Zero-Sum Probability Multipliers:** Dynamic probability adjustments in `probabilities.ts` keep total outcome weight zero-sum (any positive weight gain `+Δ` on targeted outcomes is balanced by an equal `-Δ` offset across offset outcomes).

## 5. Match UI, Captaincy, Wicketkeeping & Awards
- **Captain & Wicketkeeper Consistency:** Persist and display the match's selected captain (`(c)` / `C`) and single active wicketkeeper (`🧤`) consistently across Playing XI selection, live match view, and `Scorecard.tsx` (never randomly swapping or omitting the selected captain, and enforcing at least 1 keeper in Playing XI selection).
- **M.O.M. & Man of the Series:** Display Player of the Match (M.O.M.) in both the match view and short match summaries with manual override support, and support Man of the Series (with manual override) for tournaments and bilateral/WTC series.

## 6. Working Guidelines for VS Code Edits
- Preserve all existing features unless explicitly asked to change or remove them.
- Keep TypeScript types strict and clean across `src/types/cricket.ts`, engine files, and React components.
- Prefer targeted, safe edits that maintain backward compatibility with existing Dexie records.