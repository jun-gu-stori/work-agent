import fs from "fs";
import path from "path";
import { projectRoot } from "./paths.mjs";

export function slackAuthFilePath(options = {}) {
  const override = options.authFilePath ?? process.env.SLACK_AUTH_FILE;
  if (override) {
    return path.isAbsolute(override)
      ? override
      : path.join(projectRoot, override);
  }
  return path.join(projectRoot, "auth", "slack.json");
}

export function readSlackAuthFile(options = {}) {
  const filePath = slackAuthFilePath(options);
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

export function writeSlackAuthFile(data, options = {}) {
  const filePath = slackAuthFilePath(options);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
  return filePath;
}

export function tokenPrefix(token) {
  const s = String(token ?? "");
  if (s.length <= 8) return s;
  return s.slice(0, 8) + "…";
}
