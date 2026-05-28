import { describe, expect, it, vi } from "vitest";
import { execute } from "./help.js";

describe("/help", () => {
  it("explains the generic-first flow plus optional structured project commands", async () => {
    const interaction = {
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    const description = embed.data.description as string;
    const fields = embed.data.fields as Array<{ name: string; value: string }>;

    expect(description).toContain("Use `/register` once to connect this channel to a project.");
    expect(description).toContain("For normal repos, send a normal message right away.");
    expect(description).toContain("Use `/command list` or `/command run` when the project defines structured commands");
    expect(description).toContain("You can also run a project command in chat with `!command.id key=value`.");
    expect(description).toContain("Use the desktop UI to add or edit project commands without touching controller code.");
    expect(description).toContain("Use `/reset-session` when you want the next Discord message to start fresh.");

    expect(fields[0]?.value).toContain("`/command list` - show project-defined structured commands");
    expect(fields[0]?.value).toContain("`/command run` - send a fixed command payload to the project runtime");
    expect(fields[0]?.value).toContain("`/reset-session` - clear only the stored Codex thread for the next message");
    expect(fields[0]?.value).toContain("`/clear-chat` - clear recent messages in this channel");
    expect(fields[1]?.value).toContain("Generic mode is the default for normal repos.");
    expect(fields[1]?.value).toContain("Structured project actions belong in `/command`.");
    expect(fields[1]?.value).toContain("run a structured project command with `!command.id key=value`");
    expect(fields[1]?.value).toContain("The desktop UI is where you define or edit project commands.");
    expect(fields[1]?.value).toContain("Keep free chat Generic-first.");
  });
});
