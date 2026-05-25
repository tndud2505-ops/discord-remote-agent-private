import { describe, expect, it, vi } from "vitest";
import { execute } from "./purge.js";

function createInteraction(commandName: string) {
  return {
    commandName,
    options: {
      getInteger: vi.fn().mockReturnValue(null),
      getString: vi.fn().mockReturnValue(null),
    },
    channel: null,
    editReply: vi.fn(),
  } as any;
}

describe("/purge aliases", () => {
  it("uses the invoked clear-chat command name in validation copy", async () => {
    const interaction = createInteraction("clear-chat");

    await execute(interaction);

    expect(interaction.editReply).toHaveBeenCalledWith({
      content: "`/clear-chat` works only in server text channels.",
    });
  });

  it("keeps the original purge command copy intact", async () => {
    const interaction = createInteraction("purge");

    await execute(interaction);

    expect(interaction.editReply).toHaveBeenCalledWith({
      content: "`/purge` works only in server text channels.",
    });
  });
});
