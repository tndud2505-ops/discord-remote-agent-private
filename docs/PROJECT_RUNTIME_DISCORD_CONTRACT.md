# Project Runtime Discord Contract

Projects that want Discord-native control without controller-specific hardcoding can expose a filesystem transport contract in their registered workspace.

## Contract File

Create:

```text
.codex-discord/discord-transport.json
```

Minimal example:

```json
{
  "version": 1
}
```

Optional example with a sync command:

```json
{
  "version": 1,
  "syncCommand": ["node", "dist/index.js", "discord-runtime", "run-once"]
}
```

`syncCommand` is optional. If present, the controller runs it before draining the outbox so the project can materialize fresh pending items.

## Folder Layout

```text
.codex-discord/
  discord-transport.json
  inbox/
    pending/
  outbox/
    pending/
    processing/
    sent/
```

## Inbox Payloads

### `user-message`

Written by the controller when a Discord message should be handled by the project runtime instead of Codex chat.

```json
{
  "version": 1,
  "id": "uuid",
  "kind": "user-message",
  "channelId": "discord-channel-id",
  "guildId": "discord-guild-id",
  "userId": "discord-user-id",
  "content": "raw user message",
  "renderedPrompt": "message with attachment paths appended",
  "attachments": [
    {
      "filePath": "C:/path/to/file.png",
      "kind": "image"
    }
  ],
  "createdAt": "2026-05-26T00:00:00.000Z"
}
```

### `question-response`

Written by the controller after the user answers a project-origin question.

```json
{
  "version": 1,
  "id": "uuid",
  "kind": "question-response",
  "questionId": "watch-action",
  "outboxItemId": "question-1",
  "answer": "Buy",
  "answers": ["Buy"],
  "createdAt": "2026-05-26T00:00:00.000Z"
}
```

## Outbox Payloads

### `message`

Written by the project when it wants the controller to send a Discord message.

```json
{
  "version": 1,
  "id": "msg-1",
  "kind": "message",
  "channelId": "discord-channel-id",
  "createdAt": "2026-05-26T00:00:00.000Z",
  "discordPayload": {
    "content": "Price alert matched.",
    "embeds": [],
    "files": []
  }
}
```

### `question`

Written by the project when it needs the controller to ask the user a structured question.

```json
{
  "version": 1,
  "id": "question-1",
  "kind": "question",
  "channelId": "discord-channel-id",
  "createdAt": "2026-05-26T00:00:00.000Z",
  "discordPayload": {
    "content": "Need one more detail before I continue."
  },
  "question": {
    "id": "watch-action",
    "header": "Watch setup",
    "question": "Which action should trigger the alert?",
    "options": [
      {
        "label": "Buy",
        "description": "Alert when the price is low enough to buy."
      },
      {
        "label": "Sell",
        "description": "Alert when the price is high enough to sell."
      }
    ],
    "multiSelect": false
  }
}
```

## Delivery Rules

- The controller drains `outbox/pending` for every registered project that has a contract file.
- Each file is moved through `processing` and then into `sent` after successful Discord delivery.
- On delivery failure, the controller rewrites retry metadata and puts the file back into `pending`.
- The controller treats the JSON file as the contract boundary. It does not need to know the project type.

## Migration Notes

- New specialized runtimes should prefer this contract over controller-side hardcoded bridges.
- Existing runtimes can adopt the contract incrementally by writing outbox items and reading inbox items while their legacy path still exists.
