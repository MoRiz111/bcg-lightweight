# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

- **v1.8:** Added expanded roles (`BATTING_ALL_ROUNDER`, `BOWLING_ALL_ROUNDER`) with batting-order placement and bowling-priority weighting; zero-sum outcome modifiers for roles, match phases, and set batters; 8-step WTC `PCT%` tie-breaker cascade (alphabetical last); linking existing bilateral Test series into WTC & syncing WTC series into Bilateral Series; `"{TeamA} tour of {TeamB}"` default series naming; Man of the Series auto-selection & override; 40-match BBL league + 4-match Finals schedule; venue/weather/bad-light/rare-delay Test daily over logic; at-least-1-WK & C/WK/B1/B2 XI selection controls; and Squad Manager player editing + duplicate-name format prompts.

- **v1.9:** Refined bowling workload and anti-starvation balancing in `getNextSpellBowler` and `getDefaultOpeningPair` so specialist `BOWLER` and `BOWLING_ALL_ROUNDER` options receive full/fair spells, `ALL_ROUNDER` bowlers sit in a secondary tier, and `BATTING_ALL_ROUNDER` players remain primarily middle-order batters with low bowling frequency, paired with full 6-role alignment across batting order and squad management.

- **v2.0:** Added per-series/tournament squad customization (`squadByTeamId`, minimum 11 players) enforced in `MatchSetup` and `buildBalancedPlayingXI`; linked matching-name players across International, BBL, and IPL rosters with connection badges; added Test match **Follow-On** prompt and decision support (`200`-run lead for 5-day Tests, `150`-run lead otherwise) with clean simulation handling; and added editable, randomizable, and resettable multi-group assignments (`initialGroupAssignments`) with fixture and points-table regeneration.
