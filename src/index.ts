import "dotenv/config";
import path from "node:path";
import { loadConfig } from "./utils/config.js";
import { initDatabase } from "./db/database.js";
import { startBot } from "./bot/client.js";
import { acquireProcessLock, releaseProcessLock } from "./runtime/process-lock.js";

const LOCK_FILE = path.join(process.cwd(), ".bot.lock");

async function main() {
  if (!acquireProcessLock(LOCK_FILE)) {
    console.error("Another bot instance is already running. Exiting.");
    process.exit(1);
  }

  process.on("exit", () => releaseProcessLock(LOCK_FILE));
  process.on("SIGINT", () => {
    releaseProcessLock(LOCK_FILE);
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    releaseProcessLock(LOCK_FILE);
    process.exit(0);
  });

  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection:", reason);
  });
  process.on("uncaughtException", (error) => {
    console.error("Uncaught exception:", error);
  });

  console.log("Starting Codex Discord Controller...");

  loadConfig();
  console.log("Config loaded");

  initDatabase();
  console.log("Database initialized");

  await startBot();
  console.log("Bot is running!");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  releaseProcessLock(LOCK_FILE);
  process.exit(1);
});
