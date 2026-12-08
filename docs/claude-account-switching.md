# Claude account switching

Claude Code sign-in accepts authenticated Claude Pro, Max, Team and Enterprise subscriptions. Arise verifies the official CLI's `auth status --json` result before saving a profile. Logged-out, API-key, free and malformed subscription results are rejected.

With provider auto-switch enabled, `claude-agent` can choose another authenticated, isolated account when the current account is exhausted. Profiles backed by a shared Claude Code login are not eligible.

For an in-progress run:

1. A quota event marks the failing account exhausted and selects an eligible account.
2. Once the session has failed, arise exports its complete transferable transcript from the original isolated runtime.
3. The destination runtime imports the transcript with the same session ID and model.
4. Arise persists the new session routing and submits a continuation prompt to that account.

Credentials and Claude login directories are not copied between accounts. Other sessions keep their existing routing. Manually activating a profile still affects new sessions, not existing session pins.

## Failure boundaries

No continuation is submitted when no different account is available, auto-switch is disabled, the original session recovered, or export/import/routing persistence fails. A run permits at most eight account transfers.

The runtime import API rejects a session ID already present in the destination. Returning to an account that retains an older copy therefore fails closed; arise does not delete or overwrite that history. Transfers with unsupported parent/session relationships may also fail. The original session remains routed to its original account when import fails.

## Verification

Regression tests cover Enterprise CLI fixtures, account selection, transcript transfer, persisted routing, failed transfers and retry exhaustion. An isolated OpenCode 2.4.2 contract check confirmed session ID, model and transcript preservation without a paid provider request.

Live Enterprise SSO and real paid-account quota exhaustion have not been exercised. These checks do not modify the user's running daemon or saved accounts.
