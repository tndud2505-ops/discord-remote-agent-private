# Project Runtime Commands

This controller supports two parallel paths in the same Discord channel:

1. Free chat
   - Normal Discord messages go to the standard Codex session flow.
2. Structured commands
   - Project-defined commands go through a fixed `command` / `result` JSON contract.

## Project Files

Place these files in the target project:

```text
.codex-discord/
  discord-transport.json
  commands.json
  inbox/
    pending/
  outbox/
    pending/
```

`discord-transport.json` enables the inbox/outbox transport.

Example:

```json
{
  "version": 1,
  "syncCommand": ["node", "dist/index.js", "discord-runtime", "run-once"]
}
```

`commands.json` defines which structured commands the project accepts.

Example:

```json
{
  "version": 1,
  "commands": [
    {
      "id": "watch.add",
      "label": "Add Watch",
      "description": "Add a market watch rule",
      "fields": [
        {
          "name": "category",
          "type": "choice",
          "required": true,
          "options": ["gpu", "cpu", "ssd"]
        },
        {
          "name": "price",
          "type": "number",
          "required": true
        }
      ]
    }
  ]
}
```

Supported field types:

- `string`
- `number`
- `boolean`
- `choice`

## How Users Run Commands

Three entrypoints are supported:

1. Discord slash command

```text
/command list
/command run name:watch.add args:category=gpu, price=500000
```

2. Normal Discord chat message

```text
!watch.add category=gpu, price=500000
```

3. Desktop tray UI
   - `Commands` tab
   - add, edit, delete, and run project commands

## Inbox Command Payload

When a structured command is triggered, the controller writes a JSON file to:

```text
.codex-discord/inbox/pending
```

Example payload:

```json
{
  "version": 1,
  "id": "c7c84b8f-3d14-4f66-8ef2-0fd4cbb8a1fb",
  "kind": "command",
  "commandId": "watch.add",
  "channelId": "1234567890",
  "guildId": "0987654321",
  "userId": "1111111111",
  "args": {
    "category": "gpu",
    "price": 500000
  },
  "attachments": [],
  "createdAt": "2026-05-28T00:00:00.000Z"
}
```

## Outbox Result Payload

The project should write its response JSON to:

```text
.codex-discord/outbox/pending
```

Minimal result example:

```json
{
  "version": 1,
  "id": "result-1",
  "kind": "result",
  "channelId": "1234567890",
  "commandId": "watch.add",
  "ok": true,
  "text": "watch added",
  "createdAt": "2026-05-28T00:00:03.000Z"
}
```

Optional richer result:

```json
{
  "version": 1,
  "id": "result-2",
  "kind": "result",
  "channelId": "1234567890",
  "commandId": "runtime.status",
  "ok": true,
  "text": "runtime healthy",
  "data": {
    "jobs": 2,
    "lastRun": "2026-05-28T00:00:01.000Z"
  },
  "createdAt": "2026-05-28T00:00:03.000Z"
}
```

## Questions

If the project needs user input, it can still use outbox `question` items and wait for inbox `question-response` items.

## Recommended Usage

- Use free chat for open-ended work, code edits, exploration, and general Codex help.
- Use structured commands for stable project actions that should validate inputs and produce deterministic results.
