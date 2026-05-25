import { z } from "zod";

const envSchema = z
  .object({
    DISCORD_BOT_TOKEN: z.string().min(1, "DISCORD_BOT_TOKEN is required"),
    DISCORD_GUILD_ID: z.string().trim().optional(),
    DISCORD_GUILD_IDS: z.string().trim().optional(),
    ALLOWED_USER_IDS: z
      .string()
      .min(1, "ALLOWED_USER_IDS is required")
      .transform((v) => v.split(",").map((id) => id.trim()).filter(Boolean)),
    BASE_PROJECT_DIR: z.string().min(1, "BASE_PROJECT_DIR is required"),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
    SHOW_COST: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    GITHUB_AI_REVIEW_PROJECT_PATH: z
      .string()
      .trim()
      .optional()
      .transform((v) => v || undefined),
    GITHUB_AI_REVIEW_LIMIT: z.coerce.number().int().positive().default(5),
    GITHUB_AI_REVIEW_REPEAT_DAYS: z.coerce.number().int().positive().default(30),
  })
  .superRefine((value, ctx) => {
    if (!value.DISCORD_GUILD_ID && !value.DISCORD_GUILD_IDS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DISCORD_GUILD_ID"],
        message: "DISCORD_GUILD_ID or DISCORD_GUILD_IDS is required",
      });
    }
  });

export type Config = Omit<z.infer<typeof envSchema>, "DISCORD_GUILD_IDS" | "DISCORD_GUILD_ID"> & {
  DISCORD_GUILD_ID: string;
  DISCORD_GUILD_IDS: string[];
};

let _config: Config | null = null;

export function loadConfig(): Config {
  if (_config) return _config;

  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const errors = result.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    console.error(`Configuration error:\n${errors}`);
    process.exit(1);
  }

  const guildIds = (result.data.DISCORD_GUILD_IDS ?? result.data.DISCORD_GUILD_ID ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  _config = {
    ...result.data,
    DISCORD_GUILD_ID: guildIds[0],
    DISCORD_GUILD_IDS: guildIds,
  };
  return _config;
}

export function getConfig(): Config {
  if (!_config) return loadConfig();
  return _config;
}
