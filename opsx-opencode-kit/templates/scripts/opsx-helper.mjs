#!/usr/bin/env node
/**
 * opsx-helper.mjs — Zero-dependency helper for Claude Code <-> OpenCode Go orchestration.
 *
 * Why this exists:
 * 1. Keeps all temporary worker/reviewer outputs outside the git working tree in `/tmp/opsx-<repo-slug>-<hash>/`
 *    so `git status` stays clean for the read-only Reviewer and multiple repos never collide.
 * 2. Parses `opencode run --format json` NDJSON streams (or plain text fallbacks) and emits a strict <45-line
 *    digest (`sessionID`, `status` = DONE|QUESTION|BLOCKED|PASS|FAIL, allowance metadata, and final assistant summary)
 *    so Claude Code NEVER floods its own context window with raw tool call events.
 * 3. Writes and tails clean real-time timestamps in `progress.log`.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const cwd = process.cwd();
const repoName = path.basename(cwd).replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase() || "repo";
const repoHash = crypto.createHash("sha1").update(cwd).digest("hex").slice(0, 8);
const tmpDir = path.join(os.tmpdir(), `opsx-${repoName}-${repoHash}`);
const progressLog = path.join(tmpDir, "progress.log");

function ensureTmpDir() {
  fs.mkdirSync(tmpDir, { recursive: true });
}

function formatTime(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function findSessionId(obj) {
  if (!obj || typeof obj !== "object") return null;
  for (const key of ["sessionID", "sessionId", "session_id"]) {
    if (typeof obj[key] === "string" && obj[key].trim()) return obj[key].trim();
  }
  if (obj.part && typeof obj.part === "object") {
    const sub = findSessionId(obj.part);
    if (sub) return sub;
  }
  if (obj.info && typeof obj.info === "object") {
    const sub = findSessionId(obj.info);
    if (sub) return sub;
  }
  if (obj.properties && typeof obj.properties === "object") {
    const sub = findSessionId(obj.properties);
    if (sub) return sub;
  }
  return null;
}

function extractTextFromEvent(obj) {
  if (!obj || typeof obj !== "object") return null;

  // OpenCode v2 / v1 JSON stream event formats
  if (obj.type === "text" && obj.part && typeof obj.part.text === "string") {
    return obj.part.text;
  }
  if (obj.part && obj.part.type === "text" && typeof obj.part.text === "string") {
    return obj.part.text;
  }
  if (obj.type === "assistant" && obj.message && Array.isArray(obj.message.content)) {
    return obj.message.content
      .filter((c) => c && c.type === "text" && typeof c.text === "string")
      .map((c) => c.text)
      .join("\n");
  }
  if (typeof obj.text === "string" && (obj.role === "assistant" || obj.type === "message")) {
    return obj.text;
  }
  if (typeof obj.content === "string" && obj.role === "assistant") {
    return obj.content;
  }
  return null;
}

function extractUsageInfo(obj, acc) {
  if (!obj || typeof obj !== "object") return;
  const part = obj.part || obj;
  if (part.cost !== undefined && typeof part.cost === "number") {
    acc.cost = (acc.cost || 0) + part.cost;
  }
  if (part.tokens && typeof part.tokens === "object") {
    acc.inputTokens = (acc.inputTokens || 0) + (Number(part.tokens.input) || 0);
    acc.outputTokens = (acc.outputTokens || 0) + (Number(part.tokens.output) || 0);
    const cacheRead = part.tokens.cache?.read ?? part.tokens.cacheRead ?? 0;
    acc.cachedTokens = (acc.cachedTokens || 0) + (Number(cacheRead) || 0);
  }
  const allowance =
    obj?.opencode?.allowance ??
    part?.metadata?.opencode?.allowance ??
    obj?.metadata?.opencode?.allowance;
  if (allowance !== undefined) {
    acc.allowance = allowance;
  }
}

function detectSignal(text) {
  if (/VERDICT:\s*PASS\b/i.test(text)) return "PASS";
  if (/VERDICT:\s*FAIL\b/i.test(text)) return "FAIL";
  if (/STATUS:\s*QUESTION\b/i.test(text)) return "QUESTION";
  if (/STATUS:\s*BLOCKED\b/i.test(text)) return "BLOCKED";
  if (/STATUS:\s*DONE\b/i.test(text)) return "DONE";
  return "UNKNOWN";
}

function parseOutputFile(filePath, maxLines = 42) {
  if (!fs.existsSync(filePath)) {
    console.error(`ERROR: Output file not found: ${filePath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) {
    console.log("SESSION_ID: NONE");
    console.log("SIGNAL: EMPTY_OUTPUT");
    const errFile = filePath.replace(/\.json$/, ".err").replace(/\.txt$/, ".err");
    if (errFile !== filePath && fs.existsSync(errFile)) {
      const errContent = fs.readFileSync(errFile, "utf8").trim();
      if (errContent) {
        console.log("STDERR_TAIL:");
        console.log(errContent.split("\n").slice(-20).join("\n"));
      }
    }
    return;
  }

  let sessionId = null;
  const textBlocks = [];
  const errors = [];
  const usage = {};
  let parsedJsonLines = 0;

  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      parsedJsonLines++;
      if (!sessionId) sessionId = findSessionId(evt);
      extractUsageInfo(evt, usage);

      if (evt.type === "error" || evt.error) {
        const errMsg =
          typeof evt.error === "string"
            ? evt.error
            : JSON.stringify(evt.error || evt.part || evt);
        errors.push(errMsg);
      }

      const txt = extractTextFromEvent(evt);
      if (txt && txt.trim()) {
        textBlocks.push(txt.trim());
      }
    } catch {
      // Ignore non-JSON lines
    }
  }

  // Fallback if output was plain text rather than JSON stream
  let finalMessage = "";
  if (parsedJsonLines === 0) {
    finalMessage = raw;
  } else if (textBlocks.length > 0) {
    // Take the last substantial assistant block (the summary / verdict / question)
    // If the last block is tiny, combine the last two blocks.
    const last = textBlocks[textBlocks.length - 1];
    const prev = textBlocks.length > 1 ? textBlocks[textBlocks.length - 2] : "";
    finalMessage = last.length < 120 && prev ? `${prev}\n\n${last}` : last;
  }

  const signal = detectSignal(finalMessage || raw);

  console.log(`SESSION_ID: ${sessionId || "NONE"}`);
  console.log(`SIGNAL: ${signal}`);
  if (Object.keys(usage).length > 0) {
    const parts = [];
    if (usage.inputTokens !== undefined) parts.push(`in=${usage.inputTokens}`);
    if (usage.cachedTokens !== undefined) parts.push(`cached=${usage.cachedTokens}`);
    if (usage.outputTokens !== undefined) parts.push(`out=${usage.outputTokens}`);
    if (usage.allowance !== undefined) parts.push(`allowance=${JSON.stringify(usage.allowance)}`);
    if (parts.length > 0) console.log(`USAGE: ${parts.join(", ")}`);
  }
  if (errors.length > 0) {
    console.log(`ERRORS: ${errors.slice(-3).join(" | ")}`);
  }
  console.log("--- SUMMARY ---");
  const outLines = (finalMessage || "(No assistant text emitted)").split(/\r?\n/);
  if (outLines.length > maxLines) {
    console.log(`...(truncated ${outLines.length - maxLines} earlier lines)...`);
    console.log(outLines.slice(-maxLines).join("\n"));
  } else {
    console.log(outLines.join("\n"));
  }
}

const [, , cmd, ...args] = process.argv;

switch (cmd) {
  case "init":
  case "paths": {
    ensureTmpDir();
    console.log(`TMP_DIR=${tmpDir}`);
    console.log(`PROGRESS_LOG=${progressLog}`);
    console.log(`WORKER_OUT=${path.join(tmpDir, "worker.json")}`);
    console.log(`REVIEW_OUT=${path.join(tmpDir, "review.json")}`);
    break;
  }

  case "log": {
    ensureTmpDir();
    const [changeId = "global", phase = "INFO", ...detailParts] = args;
    const detail = detailParts.join(" ").replace(/\s+/g, " ").trim();
    const line = `[${formatTime()}] ${changeId.padEnd(24)} | ${phase.padEnd(14)} | ${detail}\n`;
    fs.appendFileSync(progressLog, line, "utf8");
    process.stdout.write(line);
    break;
  }

  case "parse": {
    const targetFile = args[0] || path.join(tmpDir, "worker.json");
    const maxLines = Number(args[1]) || 42;
    parseOutputFile(targetFile, maxLines);
    break;
  }

  case "status": {
    ensureTmpDir();
    console.log(`Log file: ${progressLog}`);
    if (!fs.existsSync(progressLog)) {
      console.log("(No progress entries recorded yet)");
    } else {
      const lines = fs.readFileSync(progressLog, "utf8").trim().split(/\r?\n/);
      console.log(lines.slice(-20).join("\n"));
    }
    break;
  }

  case "watch": {
    ensureTmpDir();
    if (!fs.existsSync(progressLog)) {
      fs.writeFileSync(progressLog, `[${formatTime()}] ${"system".padEnd(24)} | ${"WATCH_START".padEnd(14)} | Waiting for /opsx-autopilot events...\n`);
    }
    console.log(`Watching live progress at: ${progressLog} (Ctrl+C to exit)\n`);
    const tail = spawn("tail", ["-n", "25", "-f", progressLog], { stdio: "inherit" });
    tail.on("exit", (code) => process.exit(code ?? 0));
    break;
  }

  default: {
    console.log("Usage:");
    console.log("  node scripts/opsx-helper.mjs init|paths");
    console.log("  node scripts/opsx-helper.mjs log <change-id> <phase> <detail>");
    console.log("  node scripts/opsx-helper.mjs parse <json-output-file> [maxLines]");
    console.log("  node scripts/opsx-helper.mjs status");
    console.log("  node scripts/opsx-helper.mjs watch");
    break;
  }
}
