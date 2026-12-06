# Agent Business Hub

A game-inspired browser office for your Codex chats. Projects have rooms, chats have desks, and you can move a project and all its desks between floors.

## Run locally

Use Node.js 22.12 or newer.

```sh
npm ci --ignore-scripts
npm start
```

Open the local address printed in the terminal. The hub reads your active session folder and session index under `CODEX_HOME` or `~/.codex`. Rooms use the recorded workspace or detected Git project folder. Linked Git worktrees can share their main repository’s room.

Use the floor navigator or search to find a chat. Click its desk, or focus it and press **E**, to see the recorded activity and chat ID. Desk activity comes from saved Codex events. A running event that has gone quiet is shown as **State unknown**.

Use **Collapse sidebar** beside **Floors** to switch to a narrow rail. The numbered buttons still select floors and accept room drops. The hub remembers your sidebar preference in this browser.

### Chat from a desk

Open a desk and unlock office management to send a follow-up and see saved Codex messages. Replies use the chat’s name and render Markdown headings, links, tables, task lists, and Mermaid diagrams. The chat dot shows green for idle, blinking orange for working, and blue for done. Expand **Recent activity** to see the last recorded events.

The composer shows the project room and chat name. Saved messages display their timestamps in the browser’s local time. Use **Attach files**, drop files onto a desk chat, or paste an image into the composer. Each message supports up to four files and 16 MB total. PNG, JPEG, and WebP images can total up to 8 MB. MP3, WAV, M4A, OGG, and WebM audio go to Codex as media inputs. Other files are saved under the hub’s data directory in `attachments/` and referenced by path so Codex can read them.

While Codex works, the left side of the transcript shows its current activity. Click outside the chat to close it. Switch to **Done** to open chats with newly completed replies. The tab counts each chat once. The hub plays a short sound on completion after you interact with the page. Use **Sound off** to mute it and **Clear list** to start the count over.

Unsent text stays in the same browser tab when a chat closes, docks, or reloads. Selected files stay attached while the page remains open. Use the microphone button for dictation in browsers with speech recognition. The browser may use its speech provider to transcribe audio.

Sending queues a prompt and resumes a closed chat through the Codex App Server. The hub uses an existing shared app server when available or starts a local Codex process for background work. When another Codex app already owns the chat, it picks up its own queue. Use **Resume queued prompts** to retry an earlier queue without resending the message.

Open **Queued** to edit or withdraw prompts before Codex picks them up. Use **Edit and resend** on a saved prompt to send a revision as a follow-up. The chat shows its recorded model. Model changes and **Stop reply** are available for chats running in the hub or shared app server. Interactive approvals still require a Codex client.

Use a Codex CLI that supports `codex queue`. Media messages use the App Server’s `thread/queue/add` method. On Windows, set `AGENT_HUB_CODEX_BIN` to a compatible `codex.exe` if the hub can’t find it on your path.

### Save a workspace

Drag the edge of a desk window to resize it, or focus its resize handle and use the arrow keys. Select **Dock chat** to place it in a workspace. In **Workspaces**, create named layouts, add chats from any room, and arrange them side by side, stacked, or in a grid. The hub saves workspace names, docked chats, pane order, and split sizes across signed-in browsers. Open the hub in a browser with existing layouts to import them.

Select **Full screen** to hide the office navigation and give the grid room for more columns. Use the maximize button on an individual chat to work in it, then select **Back to layout** to see the workspace again.

### Manage the office

Enter the admin code printed in the terminal when opening the Hub. The browser session also authorizes chats and **Manage office**. Create, rename, reorder, or remove empty floors. Use the project room controls or drag a room to a floor in the sidebar. New rooms start on the main floor, and room placement and names persist when you restart the hub.

The hub listens on `127.0.0.1`. Layout changes write to `~/.agent-business-hub/layout.json`. The admin code is generated at startup and exchanged for an HTTP-only session cookie that lasts eight hours.

| Environment variable | Purpose |
| --- | --- |
| `CODEX_HOME` | Pick a different Codex data directory. |
| `CODEX_SQLITE_HOME` | Read the queue from Codex’s separate SQLite directory, if configured. |
| `AGENT_HUB_PORT` | Set the local port. The default is `4317`. |
| `AGENT_HUB_DATA_DIR` | Choose a separate office layout directory. |
| `AGENT_HUB_ADMIN_TOKEN` | Provide your own admin code for the current process. |
| `AGENT_HUB_CODEX_BIN` | Use an absolute path to a Codex executable for desk prompts. |

## Development

Run `npm test` to verify Codex discovery, admin access, layout persistence, and live desk chat updates. Start each change with a GitHub issue, implement it on a feature branch, and link the issue in the pull request.

The React frontend builds locally with `npm run build`. The app uses a fixed viewport. Floor navigation, workspace content, chat history, and office settings have their own scroll areas. The appearance button in the toolbar switches between the supplied light and dark palettes.

Use the Glasscn shadcn components under `src/components/glass` for UI changes. The hub serves the font, CSS, and JavaScript locally. Scheme tokens live in `src/styles/palettes.css`. The vendored web components and registry CSS are covered by `licenses/glasscn.txt`. [Reviewed Glasscn revision](https://github.com/TimMikeladze/glasscn/tree/1e9fd4320a944e75819dbf2b6837f667affb6353)
