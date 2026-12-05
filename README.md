# Agent Business Hub

A game-inspired browser office for your Codex chats. Projects have rooms, chats have desks, and you can move a project and all its desks between floors.

## Run locally

Use Node.js 22 or newer. From this repository run:

```sh
npm start
```

Open the local address printed in the terminal. The hub reads your active session folder and session index under `CODEX_HOME` or `~/.codex`. Rooms use the recorded workspace or detected Git project folder. Linked Git worktrees can share their main repository’s room.

Use the floor navigator or search to find a chat. Click its desk, or focus it and press **E**, to see the recorded activity and chat ID. Desk activity comes from saved Codex events. A running event that has gone quiet is shown as **State unknown**.

### Chat from a desk

Open a desk and unlock office management to read recent text messages and send a follow-up. The hub uses the Codex CLI’s `queue` command to submit the prompt to that chat ID. When Codex saves new messages, they appear in the desk panel. Open the original chat in Codex if it needs to resume before picking up the prompt.

Use a Codex CLI that supports `codex queue`. On Windows, set `AGENT_HUB_CODEX_BIN` to a compatible `codex.exe` if the hub can’t find it on your path.

### Manage the office

Open **Manage office** and enter the admin code printed in the terminal. Create, rename, reorder, or remove empty floors. Use the project room controls or drag a room to a floor in the sidebar. New rooms start on the main floor, and room placement and names persist when you restart the hub.

The hub listens on `127.0.0.1`. Layout changes write to `~/.agent-business-hub/layout.json`. The admin code is generated at startup and kept in memory by the browser tab once unlocked.

| Environment variable | Purpose |
| --- | --- |
| `CODEX_HOME` | Pick a different Codex data directory. |
| `AGENT_HUB_PORT` | Set the local port. The default is `4317`. |
| `AGENT_HUB_DATA_DIR` | Choose a separate office layout directory. |
| `AGENT_HUB_ADMIN_TOKEN` | Provide your own admin code for the current process. |
| `AGENT_HUB_CODEX_BIN` | Use an absolute path to a Codex executable for desk prompts. |

## Development

Run `npm test` to verify Codex discovery, admin access, and layout persistence. Start each change with a GitHub issue, implement it on a feature branch, and link the issue in the pull request.
