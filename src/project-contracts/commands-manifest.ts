import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const COMMANDS_MANIFEST_PATH = path.join(".codex-discord", "commands.json");

const commandFieldTypeSchema = z.enum(["string", "number", "boolean", "choice"]);

const commandFieldSchema = z
  .object({
    name: z.string().trim().min(1),
    label: z.string().trim().min(1).optional(),
    description: z.string().trim().min(1).optional(),
    type: commandFieldTypeSchema.default("string"),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1)).optional(),
  })
  .superRefine((field, context) => {
    if (field.type === "choice" && (!field.options || field.options.length === 0)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Field "${field.name}" must declare one or more options.`,
        path: ["options"],
      });
    }
  })
  .transform((field) => ({
    ...field,
    options: field.options
      ? Array.from(new Set(field.options.map((option) => option.trim()).filter(Boolean)))
      : undefined,
  }));

const projectCommandSchema = z
  .object({
    id: z.string().trim().min(1),
    label: z.string().trim().min(1),
    description: z.string().trim().min(1).optional(),
    fields: z.array(commandFieldSchema).default([]),
  })
  .transform((command) => ({
    ...command,
    fields: command.fields.map((field) => ({
      ...field,
      label: field.label ?? field.name,
    })),
  }));

const projectCommandsManifestSchema = z.object({
  version: z.literal(1),
  commands: z.array(projectCommandSchema).default([]),
});

export type ProjectCommandFieldType = z.infer<typeof commandFieldTypeSchema>;
export type ProjectCommandField = z.infer<typeof commandFieldSchema>;
export type ProjectCommandDefinition = z.infer<typeof projectCommandSchema>;
export type ProjectCommandsManifest = z.infer<typeof projectCommandsManifestSchema>;

export type ParseProjectCommandArgsResult =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; error: string };

function manifestPathFor(projectPath: string): string {
  return path.join(projectPath, COMMANDS_MANIFEST_PATH);
}

function readJsonFile(filePath: string): unknown | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonFile(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
}

function sortCommands(commands: ProjectCommandDefinition[]): ProjectCommandDefinition[] {
  return [...commands].sort((left, right) => left.id.localeCompare(right.id));
}

function parseLooseArgs(rawArgs: string): ParseProjectCommandArgsResult {
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { ok: true, args: {} };
  }

  if (trimmed.startsWith("{")) {
    try {
      const payload = JSON.parse(trimmed);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return { ok: false, error: "Args JSON must be an object." };
      }
      return { ok: true, args: payload as Record<string, unknown> };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Args JSON could not be parsed.",
      };
    }
  }

  const args: Record<string, unknown> = {};
  const entries = trimmed
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (const entry of entries) {
    const separatorIndex = entry.indexOf("=");
    if (separatorIndex <= 0) {
      return {
        ok: false,
        error: `Invalid arg segment "${entry}". Use key=value pairs or JSON.`,
      };
    }

    const key = entry.slice(0, separatorIndex).trim();
    const value = entry.slice(separatorIndex + 1).trim();
    if (!key) {
      return { ok: false, error: `Invalid arg segment "${entry}".` };
    }
    args[key] = value;
  }

  return { ok: true, args };
}

function coerceBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "n", "off"].includes(normalized)) return false;
  return null;
}

function coerceFieldValue(
  field: ProjectCommandField,
  rawValue: unknown,
): { ok: true; value: unknown } | { ok: false; error: string } {
  switch (field.type) {
    case "string":
      return { ok: true, value: String(rawValue ?? "") };
    case "number": {
      const numeric = typeof rawValue === "number" ? rawValue : Number(String(rawValue ?? "").trim());
      if (!Number.isFinite(numeric)) {
        return { ok: false, error: `Field "${field.name}" must be a number.` };
      }
      return { ok: true, value: numeric };
    }
    case "boolean": {
      const normalized = coerceBoolean(rawValue);
      if (normalized === null) {
        return { ok: false, error: `Field "${field.name}" must be true or false.` };
      }
      return { ok: true, value: normalized };
    }
    case "choice": {
      const value = String(rawValue ?? "").trim();
      if (!field.options?.includes(value)) {
        return {
          ok: false,
          error: `Field "${field.name}" must be one of: ${field.options?.join(", ") ?? ""}.`,
        };
      }
      return { ok: true, value };
    }
  }
}

export function loadProjectCommandsManifest(projectPath: string): ProjectCommandsManifest | null {
  const payload = readJsonFile(manifestPathFor(projectPath));
  if (!payload) {
    return null;
  }

  const parsed = projectCommandsManifestSchema.safeParse(payload);
  if (!parsed.success) {
    return null;
  }

  return {
    version: 1,
    commands: sortCommands(parsed.data.commands),
  };
}

export function hasProjectCommandsManifest(projectPath: string): boolean {
  const manifest = loadProjectCommandsManifest(projectPath);
  return Boolean(manifest && manifest.commands.length > 0);
}

export function saveProjectCommandsManifest(
  projectPath: string,
  manifest: ProjectCommandsManifest,
): ProjectCommandsManifest {
  const parsed = projectCommandsManifestSchema.parse(manifest);
  const normalized = {
    version: 1 as const,
    commands: sortCommands(parsed.commands),
  };
  writeJsonFile(manifestPathFor(projectPath), normalized);
  return normalized;
}

export function resolveProjectCommand(
  projectPath: string,
  commandId: string,
): ProjectCommandDefinition | null {
  const manifest = loadProjectCommandsManifest(projectPath);
  if (!manifest) {
    return null;
  }
  return manifest.commands.find((command) => command.id === commandId) ?? null;
}

export function upsertProjectCommand(
  projectPath: string,
  command: ProjectCommandDefinition,
): ProjectCommandsManifest {
  const manifest = loadProjectCommandsManifest(projectPath) ?? {
    version: 1 as const,
    commands: [],
  };
  const normalizedCommand = projectCommandSchema.parse(command);
  const commands = manifest.commands.filter((entry) => entry.id !== normalizedCommand.id);
  commands.push(normalizedCommand);
  return saveProjectCommandsManifest(projectPath, {
    version: 1,
    commands,
  });
}

export function deleteProjectCommand(
  projectPath: string,
  commandId: string,
): ProjectCommandsManifest {
  const manifest = loadProjectCommandsManifest(projectPath) ?? {
    version: 1 as const,
    commands: [],
  };
  return saveProjectCommandsManifest(projectPath, {
    version: 1,
    commands: manifest.commands.filter((command) => command.id !== commandId),
  });
}

export function parseProjectCommandArgs(
  command: ProjectCommandDefinition,
  rawArgs: string,
): ParseProjectCommandArgsResult {
  const parsedArgs = parseLooseArgs(rawArgs);
  if (!parsedArgs.ok) {
    return parsedArgs;
  }

  return validateProjectCommandArgs(command, parsedArgs.args);
}

export function validateProjectCommandArgs(
  command: ProjectCommandDefinition,
  args: Record<string, unknown>,
): ParseProjectCommandArgsResult {
  if (command.fields.length === 0) {
    return { ok: true, args };
  }

  const unknownKeys = Object.keys(args).filter((key) =>
    !command.fields.some((field) => field.name === key),
  );
  if (unknownKeys.length > 0) {
    return {
      ok: false,
      error: `Unknown args: ${unknownKeys.join(", ")}.`,
    };
  }

  const normalizedArgs: Record<string, unknown> = {};
  for (const field of command.fields) {
    const rawValue = args[field.name];

    if (rawValue === undefined || rawValue === null || rawValue === "") {
      if (field.required) {
        return {
          ok: false,
          error: `Missing required arg "${field.name}".`,
        };
      }
      continue;
    }

    const coerced = coerceFieldValue(field, rawValue);
    if (!coerced.ok) {
      return coerced;
    }
    normalizedArgs[field.name] = coerced.value;
  }

  return { ok: true, args: normalizedArgs };
}

export function formatProjectCommandUsage(command: ProjectCommandDefinition): string {
  if (command.fields.length === 0) {
    return `/${command.id}`;
  }

  const fieldUsage = command.fields.map((field) => {
    const typeLabel = field.type === "choice"
      ? field.options?.join("|") ?? "choice"
      : field.type;
    return field.required
      ? `${field.name}=<${typeLabel}>`
      : `[${field.name}=<${typeLabel}>]`;
  });

  return `${command.id} ${fieldUsage.join(" ")}`.trim();
}
