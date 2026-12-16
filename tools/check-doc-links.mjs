#!/usr/bin/env node
/**
 * Lightweight governance & coordination Markdown relative-link checker.
 * Checks active Sketch governance files for broken local relative links.
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SAGE_ROOT = path.resolve(REPO_ROOT, "..", "..", "..");

const COORDINATION = path.join(SAGE_ROOT, "Workspace", "Coordination", "Sketch");
const TARGET_FILES = [
  { path: path.join(COORDINATION, "TEAM.md"), maxLines: null },
  { path: path.join(REPO_ROOT, "AGENTS.md"), maxLines: null },
  { path: path.join(COORDINATION, "TASKS.md"), maxLines: null },
  { path: path.join(SAGE_ROOT, "AGENT_PROTOCOL.md"), stopAtHeading: null },
  {
    path: path.join(SAGE_ROOT, ".agents", "skills", "sketch-lead-orchestration", "SKILL.md"),
    stopAtHeading: null,
  },
  {
    path: path.join(SAGE_ROOT, "Workspace", "Coordination", "Sketch", "原始需求记录.md"),
    stopAtHeading: null,
  },
  {
    path: path.join(SAGE_ROOT, "Workspace", "Coordination", "Sketch", "Leader-接手提示词.md"),
    stopAtHeading: null,
  },
  {
    path: path.join(SAGE_ROOT, "Workspace", "Coordination", "Sketch", "EQA-岗位配置与启动指令.md"),
    stopAtHeading: null,
  },
  {
    path: path.join(SAGE_ROOT, "Workspace", "Coordination", "Sketch", "PQA-岗位配置与启动指令.md"),
    stopAtHeading: null,
  },
  {
    path: path.join(SAGE_ROOT, "Workspace", "Coordination", "Sketch", "团队动态.md"),
    stopAtHeading: "## 团队记录",
  },
];

const LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function isExternalOrAnchor(target) {
  return (
    target.startsWith("#") ||
    target.startsWith("http://") ||
    target.startsWith("https://") ||
    target.startsWith("mailto:") ||
    target.startsWith("conversation://")
  );
}

function resolveTarget(filePath, rawTarget) {
  const cleanTarget = rawTarget.split("#")[0].split("?")[0];
  if (!cleanTarget) return null;

  if (cleanTarget.startsWith("file:///")) {
    const decoded = decodeURIComponent(cleanTarget.slice("file:///".length));
    return path.normalize(decoded);
  }
  if (/^[A-Za-z]:[\\/]/.test(cleanTarget)) {
    return path.normalize(cleanTarget);
  }
  return path.resolve(path.dirname(filePath), decodeURIComponent(cleanTarget));
}

let totalChecked = 0;
const broken = [];

for (const entry of TARGET_FILES) {
  if (!fs.existsSync(entry.path)) {
    broken.push({
      file: entry.path,
      line: 0,
      target: "(file missing)",
      resolved: entry.path,
    });
    continue;
  }

  const rawText = fs.readFileSync(entry.path, "utf8");
  const lines = rawText.split(/\r?\n/);
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (entry.stopAtHeading && line.trim() === entry.stopAtHeading) {
      break;
    }
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    // Strip inline code spans so example links in backticks don't false-positive.
    const stripped = line.replace(/`[^`]*`/g, "");
    let match;
    LINK_RE.lastIndex = 0;
    while ((match = LINK_RE.exec(stripped)) !== null) {
      const target = match[1].trim();
      if (!target || isExternalOrAnchor(target)) continue;
      const resolved = resolveTarget(entry.path, target);
      if (!resolved) continue;
      totalChecked++;
      if (!fs.existsSync(resolved)) {
        broken.push({
          file: entry.path,
          line: i + 1,
          target,
          resolved,
        });
      }
    }
  }
}

console.log(`Checked ${totalChecked} local links across ${TARGET_FILES.length} governance files.`);
if (broken.length === 0) {
  console.log("PASS: 0 broken links.");
  process.exit(0);
}

console.error(`FAIL: ${broken.length} broken link(s) found:`);
for (const item of broken) {
  console.error(`  - ${item.file}:${item.line} -> ${item.target} (resolved: ${item.resolved})`);
}
process.exit(1);
