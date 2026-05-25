# Discord Remote Agent User Scenario Review

Date: 2026-05-25

Scope:
- Discord slash commands
- message routing
- Codex session lifecycle
- queueing and long-running turns
- desktop tray UX
- workspace/mode mapping

Legend:
- Pass: code path already looks safe enough
- Watch: usable, but user-facing risk or confusion remains
- Fixed: issue found and addressed in this round

## Scenario Checklist

1. New user opens tray UI for the first time and tries to link one channel.
   - Status: Pass
   - Notes: minimal `연결` panel now exposes only saved link, channel id, folder, default mode, optional modes.

2. User sees many saved items and wants to understand whether the dropdown is Discord channel list or saved mappings.
   - Status: Watch
   - Notes: improved to `저장된 연결` and `새 연결`, but a future inline hint could still help.

3. User wants a simple command name to clear accumulated channel chatter.
   - Status: Fixed
   - Notes: added `/clear-chat` alias while keeping `/purge` for backward compatibility.

4. User runs `/clear-chat` in a DM or unsupported channel.
   - Status: Pass
   - Notes: command rejects non-server text channels.

5. User runs `/clear-chat` without `Manage Messages`.
   - Status: Pass
   - Notes: explicit permission check exists for the user and the bot.

6. User asks the bot to clear only bot replies, not human chat.
   - Status: Pass
   - Notes: purge scope already defaults to `bot`.

7. User wants to clear all recent messages, not only bot output.
   - Status: Pass
   - Notes: `scope=all` already supported.

8. User tries to clear very old history.
   - Status: Pass
   - Notes: command explains Discord bulk-delete age limitation.

9. User sends a normal coding request right after `/register`.
   - Status: Pass
   - Notes: default flow supports immediate ordinary text messages.

10. User sends a second message while a long Codex task is still running.
    - Status: Pass
    - Notes: queue prompt and queue limit handling already exist.

11. User keeps sending messages until the queue is full.
    - Status: Pass
    - Notes: queue cap exists and channel receives a clear “queue full” reply.

12. User wants to stop a long-running turn immediately.
    - Status: Pass
    - Notes: `/stop` and stop buttons already route to `stopSession`.

13. User gets a very long answer from Codex.
    - Status: Pass
    - Notes: Discord chunk splitting is implemented in `splitMessage()` and covered by tests.

14. User gets a long failure message after a complex tool chain.
    - Status: Pass
    - Notes: failed turn output also uses chunk-safe handling in session manager tests.

15. User gets stuck on approval or user-input waiting for too long.
    - Status: Pass
    - Notes: waiting state is surfaced and timeout handling exists for approval/input requests.

16. User saves a workspace with a default mode and later overrides only one channel.
    - Status: Pass
    - Notes: workspace default + channel override flow is now explicit in code and help copy.

17. User wants to know which modes are actually allowed in the current workspace.
    - Status: Pass
    - Notes: `/agent list` is workspace-filtered rather than global.

18. User deletes a custom mode that is still in use.
    - Status: Watch
    - Notes: delete flow exists, but user education around impact remains important.

19. User hides built-in modes and expects the UI not to look broken afterward.
    - Status: Pass
    - Notes: minimal mode panel still renders correctly with reduced catalog.

20. User adds a custom mode without meaningful instructions.
    - Status: Watch
    - Notes: technically supported, but low-quality prompt text still leads to weak mode behavior.

21. User adds a custom mode without a name.
    - Status: Fixed
    - Notes: minimal mode form now checks both type and name before save.

22. User wants the UI to stay understandable without knowing the word `generic`.
    - Status: Watch
    - Notes: tray UI mostly hides it now, but some Discord-side copy still uses `Generic`.

23. User wants to know whether a specialized mode is really necessary.
    - Status: Pass
    - Notes: help text and workspace-fit logic both lean toward default mode first.

24. User registers a nearly empty project folder and asks the bot to bootstrap it.
    - Status: Pass
    - Notes: registry guidance already recognizes empty/generic bootstrap flows.

25. User uses a specialized bridge mode like `github-ai-review`.
    - Status: Pass
    - Notes: message handler diverts into project-specific runtime before normal Codex routing.

26. User asks for a very long GitHub review or long repo summary.
    - Status: Pass
    - Notes: final Discord output still goes through the same chunk-safe message pipeline.

27. User unregisters a channel and expects the current session to stop too.
    - Status: Pass
    - Notes: unregister path stops the active session and removes mapping.

28. User restarts the tray while the bot is already running.
    - Status: Pass
    - Notes: startup script explicitly supports opening UI without killing the running bot.

29. User opens a narrow tray window and expects minimal clipping.
    - Status: Pass
    - Notes: current captured connect and modes layouts are usable in the tested narrow state.

30. User wants mode prompts to be editable per mode.
    - Status: Pass
    - Notes: built-in/custom mode prompt editing now exists through the tray editor flow and DB overrides.

## Findings Summary

High-priority items fixed in this round:
- Added `/clear-chat` as a clearer cleanup command
- Kept `/purge` for compatibility
- Minimal mode panel cleanup continued
- Mode usage count includes workspace defaults as well as explicit channel overrides

Remaining user-facing watch items:
- Some Discord text still says `Generic`, while the tray now leans toward `기본 작업`
- Saved-link dropdown meaning is much better, but still benefits from user onboarding
- Custom modes can still be low-signal if users save vague prompts

## Recommended Next Steps

1. Normalize remaining Discord copy from `Generic` to `Default work mode` / `기본 작업`.
2. Add a short tooltip or helper copy for `저장된 연결` if users still confuse it with live Discord channel lists.
3. Consider a small prompt template picker for custom modes so users do not save empty or weak instructions.
