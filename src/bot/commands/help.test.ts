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
    expect(description).toContain("Use the desktop UI to save a workspace default mode only when that project really has its own runtime contract.");
    expect(description).toContain("Use `/agent set` only when this one channel should temporarily override the workspace default.");

    expect(fields[0]?.value).toContain("`/agent list` - show the modes this workspace allows");
    expect(fields[0]?.value).toContain("`/agent set type:<autocomplete>` - override this channel mode only");
    expect(fields[0]?.value).toContain("`/clear-chat` - clear recent messages in this channel");
    expect(fields[1]?.value).toContain("Generic mode is the default for normal repos.");
    expect(fields[1]?.value).toContain("`/agent set` is a channel override, not the global workspace setting.");
    expect(fields[1]?.value).toContain("Use specialized modes only when this workspace really needs them.");
  });
});
