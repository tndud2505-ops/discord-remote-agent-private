import { describe, expect, it, vi } from "vitest";
import { execute } from "./help.js";

describe("/help", () => {
  it("explains that generic mode is the default and specialized modes are optional", async () => {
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
    expect(description).toContain("Only use `/agent set` when the workspace clearly has its own specialized runtime contract.");

    expect(fields[0]?.value).toContain("`/agent list` - explain generic mode and the specialized options");
    expect(fields[1]?.value).toContain("Generic mode is the default for normal repos.");
    expect(fields[1]?.value).toContain("Specialized modes are opt-in only when the workspace has its own runtime contract.");
  });
});
