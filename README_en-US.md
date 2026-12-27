# dsh-question-timeout-protection

Question timeout protection for DeepSeek Harness

[中文](./README.md) | English

[![Version](https://img.shields.io/badge/Version-0.3.2-green)](https://github.com/JularDepick/dsh-question-timeout-protection/releases) ![License](https://img.shields.io/badge/license-Apache%202.0-blue) ![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-green)

## Overview

`dsh-question-timeout-protection` adds timeout protection to model questions in DeepSeek Harness (dsh). When a dsh question wait expires, options already selected or text already typed but not submitted are not passed to the model context; the UI also gives no clear sense of the remaining time and offers no way to pause the wait. The plugin leaves user presets and the `ask_user_question` tool name unchanged. It adds a countdown and near-expiry warning, indefinite waiting, timed-out draft handoff and read-only UI review, and makes timed questions inside `run_code` settle before the outer execution budget expires.

Current version: `0.3.2`.

## Features

- **Countdown and near-expiry warning**: Timed questions taken over by the plugin show the remaining seconds at the top right of the card; during the last `warningSeconds` seconds (5 by default), the countdown flashes in red.
- **Indefinite waiting**: The 'Wait indefinitely' button to the right of the countdown pauses this question's countdown until the user submits an answer. The plugin first registers the pause with the server and pauses the host wait after acknowledgement; the model then stays blocked instead of settling at the original timeout.
- **Automatic indefinite waiting**: The composer toolbar provides an 'Auto wait indefinitely' toggle to the left of the model selector. When enabled, the question currently waiting is frozen immediately and every later question also enters indefinite waiting. The setting is stored in browser `localStorage` and survives refreshes. Turning it off restores timing for new questions; questions already frozen stay frozen.
- **Draft injection on timeout**: While a question waits, the client continuously collects selected options and custom input per question. On timeout, the draft returns to the model in the same `pending` tool result, with `selected` and `custom` kept per question and the timeout note in that result. Only questions with a selection or typed text are included. Injection is on by default; when only 'Inject into context' is turned off, the UI keeps the draft but the model does not receive it.
- **Answering after timeout**: By default, after timeout the card is collapsed while the host's original 'Answer' entry and waiting note remain. Clicking 'Answer' on the question row reopens the card; a later reply reaches the model as a user message through the host's late-reply path. A collapsed card stays collapsed across session switches and refreshes and only reopens when the user clicks 'Answer'. With 'Answer after timeout' cleared, the card is collapsed, the entry is hidden, and the round no longer accepts answers.
- **Card enhancements and draft review**: The square marker of a selected single-choice option gets a background fill. Single-choice custom answers get their own radio button; typed custom content is kept after switching back to a preset option, with an entry to restore it. After timeout, when the host's 'Answer' entry is unavailable, the question tool row shows a 'Question · timed-out draft' bubble that opens a read-only, per-question panel showing the draft as it stood at timeout.
- **PTC outer-budget protection**: For questions inside `run_code`, the plugin reads the outer program's execution budget and makes timed questions and indefinite waits settle with `pending` before that budget expires; when a draft exists and injection is on, the draft comes back with the result. Explicit `timeoutMs` values and the default budget are clamped to the host's `maxMs`. If too little budget remains, no card opens; the tool returns an error telling the model to raise the outer budget. Indefinite waiting cannot exceed the outer budget.

Draft injection has length limits: 1,200 characters per question and 6,000 characters in total. Excess text is truncated and noted in the same `pending` result. The state channel accepts request bodies up to 256 KiB; above that, the UI reports that the draft is too large to deliver. With draft fallback and injection on, if no snapshot ever arrives, the `pending` result includes `draftMissing: true` so the model does not mistake a missing snapshot for no user input.

## Installation and prerequisites

### Prerequisites

- dsh: `>=0.4.0-rc.1 <0.4.1-0 || >=0.3.0-rc.1 <0.4.0-0`. This covers the 0.3.0 line from `0.3.0-rc.1` and the 0.4.0 line from `0.4.0-rc.1`; versions below `0.3.0-rc.1` are no longer supported. Installation and profile startup validate this range.
- Node.js `>=20`. This is the plugin's own requirement; dsh's Node.js requirement is defined by the release notes for the corresponding dsh version.
- Countdown, indefinite waiting, and draft handoff require a dsh Web deployment with a web client and the host HTTP service. Without a web client, the server still settles at timeout, but indefinite waiting and draft reporting are unavailable.
- Building from source also requires pnpm.

The examples below use a profile named `web`; replace it with the profile you use. Restart that profile after installation.

### Install from npm

```sh
dsh plugin --profile web add dsh-question-timeout-protection@0.3.2
```

### Install from source

```sh
git clone https://github.com/JularDepick/dsh-question-timeout-protection.git
cd dsh-question-timeout-protection
pnpm install
pnpm build
dsh plugin --profile web add "<absolute-repo-path>"
```

Use absolute paths for source checkouts and tarballs.

### Install from a tarball

```sh
dsh plugin --profile web add "<absolute-path-to-tarball>"
```

Use a tarball attached to a Release, or run `pnpm install` and `pnpm run pack:release` in this repository, then use `release/dsh-question-timeout-protection-0.3.2.tgz`.

## Usage

After installation, the model still calls `ask_user_question`. The plugin registers a tool of the same name in each agent scope, so user presets need no changes.

### UI controls

| Control | Location | Behavior |
|:---:|:---:|:---:|
| Countdown | Top right of an in-progress question card taken over by the plugin | Shows seconds remaining; flashes in red during the last `warningSeconds` seconds. |
| Wait indefinitely | Right of the countdown | Freezes this question's countdown and keeps blocking until the user submits; requires the state channel. |
| Auto wait indefinitely | Composer toolbar, left of the model selector | Freezes the current waiting question immediately when enabled, and makes later questions wait indefinitely as well; stored in `localStorage` and survives refreshes. Turning it off affects new questions only. |
| Question · timed-out draft | Question tool row with a recorded timed-out draft | Shown only when the host's 'Answer' entry is unavailable; opens a read-only draft panel with the selected options and custom input per question at timeout. |

The 'Auto wait indefinitely' toggle is shown only when both card enhancements and indefinite waiting are enabled.

### Timeout behavior

- Submitted in time: the submitted answers are used; timeout draft fallback is not triggered.
- Expired without a submission: the tool returns `pending: true`, the original foreground wait ends, and the model can continue. When injection is on and the draft is non-empty, the same result carries the per-question `draft` and timeout note; the model receives a draft, not user confirmation.
- Late answers are allowed by default: the card is collapsed while the host's original 'Answer' entry and waiting note remain. A collapsed card stays collapsed across session switches and refreshes and only reopens when the user clicks 'Answer'. A later reply reaches the model as a new user message and does not rewrite the `pending` result already returned.
- UI review: the plugin keeps the timed-out draft in memory. When the host's answer entry is unavailable, open the read-only bubble on the question tool row to view it.

### `timeout` parameter

The top-level `timeout` parameter of `ask_user_question` applies to the whole question batch and accepts `-1` or an integer from 1 to 2147483. If the model omits it, `timeoutSeconds` is used. `-1` means a required answer: it uses the host's blocking wait and does not use this plugin's timeout draft fallback or PTC outer-budget convergence.

## Configuration

Open the 'Question timeout protection' section at the top of the plugin details page in dsh Web. There are only two editable checkboxes; changes are written to host configuration immediately, with no save button.

| Page option | Default | Writes and behavior |
|:---:|:---:|:---:|
| Inject into context | Checked | Checked writes `fallback: both`; cleared writes `fallback: ui`. When checked, the timed-out draft enters the model context with the tool result; when cleared, it remains in the UI only. |
| Answer after timeout | Checked | Checked writes `lateAnswer: allow`; cleared writes `block`. `allow` keeps the host answer entry and waiting note, and a later reply arrives as a user message; `block` collapses the card and hides the entry, and the round no longer accepts answers. |

The page lists UI draft retention, card enhancements, indefinite waiting, and timeout draft fallback as fixed rows. The last three map to the schema fields `cardEnhancements`, `infiniteWait`, and `draftFallback`; all default to `true` and can still be set through plugin configuration. Fields not exposed on the page (`timeoutSeconds`, `warningSeconds`, and the three switches above) can be written under `config` on this plugin's row in the profile's `cordis.patch.yml`, for example `config: { timeoutSeconds: 300 }`. The patch replaces that row's `config` as a whole, so omitted keys fall back to schema defaults and any existing custom values must be restated.

### Configuration fields

| Field | Default | Description |
|:---:|:---:|:---:|
| `fallback` | `both` | Fallback scope for timed-out drafts. `ui`: keep in the UI only; `context`: inject into context; `both`: both. UI retention is always on, so `context` and `both` behave the same. The page's 'Inject into context' checkbox writes `both` when checked and `ui` when cleared. |
| `lateAnswer` | `allow` | Whether late answers are allowed after timeout. `allow`: keep the host's 'Answer' entry and waiting note; `block`: collapse the card, hide the entry, and stop accepting answers for this round. The page checkbox writes `allow` when checked and `block` when cleared. |
| `timeoutSeconds` | `120` | Default wait in seconds for the whole question batch when the model omits `timeout`. Range: 1 to 2147483. Not exposed on the settings page. |
| `warningSeconds` | `5` | Number of seconds remaining when the countdown starts flashing red. Range: 1 to 60. Not exposed on the settings page. |
| `cardEnhancements` | `true` | Master switch for card UI enhancements. When off, decorations such as the countdown, Wait indefinitely button, auto toggle, and draft bubble are not shown; timeout settlement and draft reporting still run, but the host answer entry and waiting copy are no longer hidden. The settings page offers no switch. |
| `infiniteWait` | `true` | Whether to provide the 'Wait indefinitely' button and the continued blocking behavior after clicking it. When off, the Auto wait indefinitely toggle is hidden as well. The settings page offers no switch. |
| `draftFallback` | `true` | Whether timeout draft fallback is enabled. When off, timeout returns a `pending` timeout note only: the card is not collapsed, and no draft is reported or shown as a bubble. The settings page offers no switch. |

## Compatibility

`engines.dsh` declares the compatible range `>=0.4.0-rc.1 <0.4.1-0 || >=0.3.0-rc.1 <0.4.0-0`. Versions below `0.3.0-rc.1` are no longer supported.

| dsh version | Verification |
|:---:|:---:|
| `0.4.0-rc.1` | Passed live testing in dsh web under WSL |
| `0.3.0-rc.1`, `0.3.0-rc.2` | Previously verified on real hosts |

Other versions in the range are declared compatible by `engines.dsh`; they have not each been verified on a real host.

### Known limitations

- **PTC required answers**: `timeout=-1` does not take part in outer-budget convergence and may still be hard-stopped by the host when the `run_code` budget expires.
- **UI languages**: UI enhancements work with Chinese and English copy. Under other UI languages supported by the host, the countdown, Wait indefinitely button, and toolbar auto toggle do not appear; plugin-drawn draft bubbles and settings text fall back to English. Timeout settlement still runs, and the host's Answer entry and waiting copy generally remain visible.
- **Host coupling**: Card enhancements depend on the host DOM structure, hashed class names, UI copy, the session projection, and configuration services. Host changes can break the corresponding enhancement; some paths only log `console.warn`. If the host's `sessions` service or `userQuestions` projection is missing or renamed, the card may not collapse on timeout and the bubble may not appear; a question that is still waiting continues to report its draft, which can return with the tool result.
- **Drafts live only in memory**: The plugin does not persist timed-out draft snapshots. Refreshing loses read-only bubbles and timed-out draft records; a question still waiting is re-evaluated from the host's draft and taken over again. When multiple tabs open the same session, the server keeps one snapshot per call and a later report overwrites an earlier one.
- **Web state channel required**: The state channel is mounted on the host's own HTTP service. Without a web client, Wait indefinitely and draft reporting are unavailable; the server still settles at timeout, but the model receives no draft. If the channel is unreachable, the countdown position shows 'Cannot wait indefinitely' and the round is handed back to the host's original path; the plugin does not collapse the card.
- **Subscription limits**: At most 8 session projections are subscribed at once. Beyond that, the least recently seen sessions fall back to one-second polling and their timeout takeover is delayed. A session that has been away from the UI for more than 10 minutes also releases its subscription and falls back to polling. The polling fallback is also capped; beyond that, timeout fallback may stop working for the affected sessions.
- **Deployment security**: The state channel uses a page token, Host validation, and same-origin checks, but these checks are not a network boundary under non-loopback bindings. Loopback-only deployment is recommended.
- **macOS desktop overlay**: The plugin-drawn draft overlay is attached to `body`. In the macOS desktop app, when it is close to the top of the window it may fall into the window's top clearance band or be treated as a drag region. The web client is unaffected.

## Updating and uninstalling

To update from npm, run `add` again with the target version:

```sh
dsh plugin --profile web add dsh-question-timeout-protection@0.3.2
```

Replace `0.3.2` with the version to install. For a tarball install, run `add` again with the new tarball's absolute path. For a linked source install, update the checkout, run `pnpm install` and `pnpm build` again. After an update or hot reload, refresh any open dsh Web pages so the new client takes effect; then restart the profile.

Uninstall:

```sh
dsh plugin --profile web remove dsh-question-timeout-protection
```

To disable without uninstalling, disable the plugin row by id in that profile's `cordis.patch.yml`:

```yaml
- id: question-timeout-protection
  disabled: true
```

Restart the profile after uninstalling or disabling as well.

## Development

Requires Node.js `>=20` and pnpm. Run these commands from the repository root:

| Command | Purpose |
|:---:|:---:|
| `pnpm install` | Install dependencies from the lockfile |
| `pnpm build` | Build server and client artifacts |
| `pnpm typecheck` | Run the type checker |
| `pnpm test` | Run blocker regression tests |
| `pnpm run check:translation` | Check translation key sets and placeholders for consistency |
| `pnpm run check:host-copy` | Check host recognition copy against the installed host packages |
| `pnpm run pack:release` | Run the release gates and produce the versioned tarball and `latest` alias under `release/` |

## License

Licensed under the Apache License 2.0. See [LICENSE](./LICENSE).
