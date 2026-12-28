# LatchScribe review desk

On a Mac, double-click **Open LatchScribe.command**. Keep the folder together. The launcher uses Python 3.10+ with Tk and SQLite. It installs nothing. If the policy executable is missing, follow the [build instructions](README.md) first.

## Review a draft

1. Choose **Compose**, enter a subject and body, then choose **Save draft**. Each saved draft costs one unit. If a save result is uncertain, refresh and retry the same text in the same open editor. The desk reuses its request key. Closing the app loses unsaved text and its key.
2. Select a saved draft. **Copy subject** and **Copy body** place the chosen text on your system clipboard. Review it before pasting anywhere. The desk cannot connect to mail or send messages.
3. Choose **Request deletion** to queue a request. Under **Approvals**, verify the draft ID and contents. **Approve deletion** asks for confirmation before removing that draft. Canceling leaves the request pending. Deletion is permanent and does not refund a unit.
4. **Decision log** shows up to 100 recent decisions. Select a row for its reason and request key. **Before** shows units spent before the decision. Use **Refresh** after another process changes the database.

## Storage and control

New desk databases start with 25 units. Existing databases keep their original limit. The default file on macOS is `~/Library/Application Support/LatchScribe/desk.db`. Other systems use `~/.local/share/latchscribe/desk.db`. Draft text is stored locally in plaintext. Keep this folder private.

To review drafts created through [MCP](MCP.md) or the CLI, open their exact database from the LatchScribe directory. Use an absolute path.

## Unit budgets: desk (25) vs. stdio (3)

A desk database starts with 25 creation units; a CLI or stdio database starts with 3. The limit is set once at init and never changes for an existing database.

**Worked example** (same temporary database, both tools):

1. Create a private temporary directory, then let Desk create a fresh file there:

```sh
mkdir -m 700 /tmp/latchscribe-demo
python3 -I -B desk.py --db /tmp/latchscribe-demo/desk.db
```

Desk creates the file with its default limit. The counter shows **0 / 25 units used**.

2. Point a writer MCP client at the same absolute path (`/tmp/latchscribe-demo/desk.db`, `--agent writer`). Use the [Try a retry](MCP.md#try-a-retry) exercise: call `draft_create` twice with the same key, subject and body. Expect `allow`, then `deduplicate`, with the same draft ID. Refresh Desk; the counter shows **1 / 25 units used**.

3. Request deletion with `draft_delete`, then approve it in Desk under **Approvals**. Refresh Desk: the draft is gone and the counter still shows **1 / 25 units used**. Reopening the same file keeps that count.

4. Start the bridge with a different, new file. Opening that file in Desk shows **0 / 3 units used**, because a stdio database starts with 3 units.

An identical retry never spends a second unit, so a lost acknowledgement does not cost extra. See [MCP.md](MCP.md) for the bridge setup.

```sh
python3 -I -B desk.py --db "/private/directory/drafts.sqlite3"
```

The desk is a trusted operator interface. Anyone with access to it can confirm a deletion. Keep it and the database outside an agent's control.
