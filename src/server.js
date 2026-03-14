import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { URL } from "node:url";
import { fileURLToPath } from "node:url";
import {
  attachPackageToReportedSkill,
  createSkill,
  createSession,
  createUser,
  deleteSessionByToken,
  getConfigUpdatedAtForUser,
  getSessionByToken,
  getSkillById,
  getOrCreateApiKeyForUser,
  getUserByApiKey,
  getUserByEmailOrUsername,
  getUserById,
  listLinkedSkillsForUser,
  listReportedSkillsForUser,
  listSharedSkills,
  listSkillVersions,
  listSkills,
  listSyncSkillsForUser,
  reportSkillsForUser,
  rotateApiKeyForUser,
  seedSkills,
  setReportedSkillDesiredState,
  shareReportedSkill,
  unshareReportedSkill,
  updateSkillById,
  updateUserById
} from "./store.js";
import { hashPassword, readApiKey, readBearerToken, verifyPassword } from "./auth.js";

const PORT = Number(process.env.PORT || 3000);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, "../public");

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendBinary(res, statusCode, contentType, buffer, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    ...extraHeaders
  });
  res.end(buffer);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sanitizeUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

function requireString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isAllowedState(value) {
  return value === "enabled" || value === "disabled";
}

function isReasonableVersion(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,32}$/.test(value.trim());
}

function sanitizeShortText(value, maxLength) {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, maxLength);
}

function parseZipForSkillMarkdown(buffer) {
  const eocdSignature = 0x06054b50;
  const centralSignature = 0x02014b50;
  const localSignature = 0x04034b50;
  let eocdOffset = -1;

  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === eocdSignature) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    return { error: "invalid zip file" };
  }

  const centralDirectorySize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  let offset = centralDirectoryOffset;
  let skillEntry = null;

  while (offset < centralDirectoryOffset + centralDirectorySize) {
    if (buffer.readUInt32LE(offset) !== centralSignature) {
      return { error: "invalid zip central directory" };
    }
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const filenameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const filename = buffer
      .subarray(offset + 46, offset + 46 + filenameLength)
      .toString("utf-8");

    if (/(^|\/)SKILL\.md$/i.test(filename)) {
      skillEntry = { compressionMethod, compressedSize, localHeaderOffset, filename };
      break;
    }

    offset += 46 + filenameLength + extraLength + commentLength;
  }

  if (!skillEntry) {
    return { error: "zip package must include SKILL.md" };
  }

  if (buffer.readUInt32LE(skillEntry.localHeaderOffset) !== localSignature) {
    return { error: "invalid zip local header" };
  }

  const localFilenameLength = buffer.readUInt16LE(skillEntry.localHeaderOffset + 26);
  const localExtraLength = buffer.readUInt16LE(skillEntry.localHeaderOffset + 28);
  const dataStart = skillEntry.localHeaderOffset + 30 + localFilenameLength + localExtraLength;
  const compressed = buffer.subarray(dataStart, dataStart + skillEntry.compressedSize);

  let contentBuffer;
  if (skillEntry.compressionMethod === 0) {
    contentBuffer = compressed;
  } else if (skillEntry.compressionMethod === 8) {
    contentBuffer = zlib.inflateRawSync(compressed);
  } else {
    return { error: "unsupported zip compression method" };
  }

  return {
    skillMarkdown: contentBuffer.toString("utf-8"),
    skillPath: skillEntry.filename
  };
}

function validateReportedSkillInput(input, index) {
  if (input == null || typeof input !== "object" || Array.isArray(input)) {
    return `skills[${index}] must be an object`;
  }

  const skillKey = sanitizeShortText(input.skillKey || input.slug || input.name || "", 80);
  const name = sanitizeShortText(input.name || input.title || skillKey, 80);
  const actualState = input.actualState || input.state;
  const desiredState = input.desiredState;
  const version = sanitizeShortText(input.version || "0.1.0", 32);
  const summary = sanitizeShortText(input.summary || "", 240);
  const readmeMarkdown = typeof input.readmeMarkdown === "string" ? input.readmeMarkdown.trim() : "";
  const rawTags = Array.isArray(input.tags) ? input.tags : [];
  const tags = rawTags.map((tag) => sanitizeShortText(String(tag), 24)).filter(Boolean).slice(0, 10);

  if (!skillKey) {
    return `skills[${index}].skillKey is required`;
  }
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(skillKey)) {
    return `skills[${index}].skillKey must match [A-Za-z0-9._:-] and be at most 80 chars`;
  }
  if (!name) {
    return `skills[${index}].name is required`;
  }
  if (!isAllowedState(actualState)) {
    return `skills[${index}].actualState must be enabled or disabled`;
  }
  if (desiredState != null && !isAllowedState(desiredState)) {
    return `skills[${index}].desiredState must be enabled or disabled`;
  }
  if (!isReasonableVersion(version)) {
    return `skills[${index}].version must be 1-32 chars and only contain letters, numbers, dot, dash, underscore`;
  }
  if (typeof input.summary === "string" && summary.length !== input.summary.trim().length) {
    return `skills[${index}].summary must be at most 240 chars`;
  }
  if (typeof input.readmeMarkdown === "string" && readmeMarkdown.length > 20000) {
    return `skills[${index}].readmeMarkdown must be at most 20000 chars`;
  }
  if (Array.isArray(input.tags) && input.tags.length > 10) {
    return `skills[${index}].tags must contain at most 10 items`;
  }

  return {
    skillKey,
    name,
    version,
    actualState,
    desiredState: desiredState != null ? desiredState : undefined,
    summary,
    readmeMarkdown,
    tags
  };
}

function validateReportPayload(body) {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { error: "request body must be an object" };
  }
  if (!Array.isArray(body.skills)) {
    return { error: "skills must be an array" };
  }
  if (body.skills.length === 0) {
    return { error: "skills must not be empty" };
  }
  if (body.skills.length > 100) {
    return { error: "skills must contain at most 100 items" };
  }

  const sanitized = [];
  const seenKeys = new Set();
  for (let i = 0; i < body.skills.length; i += 1) {
    const result = validateReportedSkillInput(body.skills[i], i);
    if (typeof result === "string") {
      return { error: result };
    }
    if (seenKeys.has(result.skillKey)) {
      return { error: `skills[${i}].skillKey is duplicated in this report` };
    }
    seenKeys.add(result.skillKey);
    sanitized.push(result);
  }
  return { skills: sanitized };
}

function getAuthenticatedUser(req) {
  const token = readBearerToken(req);
  if (!token) {
    return { error: "missing bearer token", statusCode: 401 };
  }
  const session = getSessionByToken(token);
  if (!session) {
    return { error: "invalid or expired session", statusCode: 401 };
  }
  const user = getUserById(session.userId);
  if (!user) {
    return { error: "user not found", statusCode: 401 };
  }
  return { user, token };
}

function getOpenClawUser(req) {
  const apiKey = readApiKey(req);
  if (!apiKey) {
    return { error: "missing api key", statusCode: 401 };
  }
  const user = getUserByApiKey(apiKey);
  if (!user) {
    return { error: "invalid api key", statusCode: 401 };
  }
  return { user, apiKey };
}

function sendFile(res, filePath) {
  if (!fs.existsSync(filePath)) {
    return sendJson(res, 404, { error: "file not found" });
  }
  const ext = path.extname(filePath);
  const contentType =
    ext === ".html"
      ? "text/html; charset=utf-8"
      : ext === ".css"
        ? "text/css; charset=utf-8"
        : ext === ".js"
          ? "text/javascript; charset=utf-8"
          : ext === ".md"
            ? "text/markdown; charset=utf-8"
            : "application/octet-stream";
  res.writeHead(200, { "Content-Type": contentType });
  res.end(fs.readFileSync(filePath));
}

seedSkills();

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  try {
    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname === "/") {
      return sendFile(res, path.join(publicDir, "index.html"));
    }
    if (req.method === "GET" && url.pathname === "/me") {
      return sendFile(res, path.join(publicDir, "profile.html"));
    }
    if (req.method === "GET" && /^\/skills\/[^/]+$/.test(url.pathname)) {
      return sendFile(res, path.join(publicDir, "skill-detail.html"));
    }
    if (req.method === "GET" && ["/styles.css", "/app.js", "/skill.md", "/heartbeat.md", "/skill-detail.js", "/profile.js"].includes(url.pathname)) {
      return sendFile(res, path.join(publicDir, url.pathname.slice(1)));
    }

    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      const body = await readJsonBody(req);
      const { username, email, password } = body;
      if (!requireString(username) || !requireString(email) || !requireString(password)) {
        return sendJson(res, 400, { error: "username, email, password are required" });
      }
      if (password.length < 8) {
        return sendJson(res, 400, { error: "password must be at least 8 characters" });
      }
      const { hash, salt } = hashPassword(password);
      const user = createUser({
        username: username.trim(),
        email: email.trim(),
        passwordHash: hash,
        passwordSalt: salt
      });
      if (!user) {
        return sendJson(res, 409, { error: "email or username already exists" });
      }
      const session = createSession(user.id);
      return sendJson(res, 201, { user: sanitizeUser(user), token: session.token });
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      const { login, password } = body;
      if (!requireString(login) || !requireString(password)) {
        return sendJson(res, 400, { error: "login and password are required" });
      }
      const user = getUserByEmailOrUsername(login.trim());
      if (!user || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
        return sendJson(res, 401, { error: "invalid credentials" });
      }
      const session = createSession(user.id);
      return sendJson(res, 200, { user: sanitizeUser(user), token: session.token });
    }

    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      deleteSessionByToken(auth.token);
      return sendJson(res, 200, { success: true });
    }

    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      return sendJson(res, 200, { user: sanitizeUser(auth.user) });
    }

    if (req.method === "GET" && url.pathname === "/api/users/me") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      return sendJson(res, 200, { user: sanitizeUser(auth.user) });
    }

    if (req.method === "PATCH" && url.pathname === "/api/users/me") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const body = await readJsonBody(req);
      const result = updateUserById(auth.user.id, {
        username: requireString(body.username) ? body.username.trim() : undefined,
        avatarUrl: typeof body.avatarUrl === "string" ? body.avatarUrl : undefined
      });
      if (result.error) {
        return sendJson(res, 409, { error: result.error });
      }
      return sendJson(res, 200, { user: sanitizeUser(result.user) });
    }

    if (req.method === "GET" && url.pathname === "/api/users/me/api-key") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const result = getOrCreateApiKeyForUser(auth.user.id);
      if (result.error) {
        return sendJson(res, 404, { error: result.error });
      }
      return sendJson(res, 200, { apiKey: result.apiKey });
    }

    if (req.method === "POST" && url.pathname === "/api/users/me/api-key/rotate") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const result = rotateApiKeyForUser(auth.user.id);
      if (result.error) {
        return sendJson(res, 404, { error: result.error });
      }
      return sendJson(res, 200, { apiKey: result.apiKey });
    }

    if (req.method === "GET" && (url.pathname === "/api/users/me/purchases" || url.pathname === "/api/users/me/linked-skills")) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      return sendJson(res, 200, { items: listLinkedSkillsForUser(auth.user.id) });
    }

    if (req.method === "GET" && (url.pathname === "/api/users/me/reported-skills" || url.pathname === "/api/users/me/installed-skills")) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const q = (url.searchParams.get("q") || "").trim();
      const page = Number(url.searchParams.get("page") || "1");
      const pageSize = Number(url.searchParams.get("pageSize") || "100");
      return sendJson(res, 200, listReportedSkillsForUser(auth.user.id, {
        q,
        page: Number.isFinite(page) && page > 0 ? page : 1,
        pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 100
      }));
    }

    if (req.method === "POST" && url.pathname === "/api/openclaw/skills/report") {
      const auth = getOpenClawUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const body = await readJsonBody(req);
      const validation = validateReportPayload(body);
      if (validation.error) {
        return sendJson(res, 400, { error: validation.error });
      }
      const result = reportSkillsForUser(auth.user.id, validation.skills);
      return sendJson(res, 200, {
        accountId: auth.user.id,
        reportedAt: new Date().toISOString(),
        items: result.items,
        removedSkillKeys: result.removedSkillKeys
      });
    }

    if (req.method === "GET" && url.pathname === "/api/openclaw/skills/sync") {
      const auth = getOpenClawUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      return sendJson(res, 200, {
        accountId: auth.user.id,
        syncedAt: new Date().toISOString(),
        intervalSeconds: 300,
        skills: listSyncSkillsForUser(auth.user.id)
      });
    }

    if (req.method === "GET" && url.pathname === "/api/openclaw/config-updated-at") {
      const auth = getOpenClawUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const result = getConfigUpdatedAtForUser(auth.user.id);
      if (result.error) {
        return sendJson(res, 404, { error: result.error });
      }
      return sendJson(res, 200, {
        accountId: auth.user.id,
        configUpdatedAt: result.configUpdatedAt,
        pollIntervalMs: 1000
      });
    }

    if (req.method === "GET" && (url.pathname === "/api/shared-skills" || url.pathname === "/api/skills")) {
      const q = (url.searchParams.get("q") || "").trim();
      const page = Number(url.searchParams.get("page") || "1");
      const pageSize = Number(url.searchParams.get("pageSize") || "12");
      return sendJson(res, 200, listSharedSkills({
        q,
        page: Number.isFinite(page) && page > 0 ? page : 1,
        pageSize: Number.isFinite(pageSize) && pageSize > 0 && pageSize <= 60 ? pageSize : 12
      }));
    }

    if (req.method === "GET" && /^\/api\/(shared-skills|skills)\/[^/]+$/.test(url.pathname)) {
      const skillId = url.pathname.split("/").pop();
      const skill = getSkillById(skillId);
      if (!skill) {
        return sendJson(res, 404, { error: "skill not found" });
      }
      return sendJson(res, 200, { skill });
    }

    if (req.method === "GET" && /^\/api\/shared-skills\/[^/]+\/download$/.test(url.pathname)) {
      const skillId = url.pathname.split("/")[3];
      const skill = getSkillById(skillId);
      if (!skill || !skill.packagePath || !fs.existsSync(skill.packagePath)) {
        return sendJson(res, 404, { error: "skill package not found" });
      }
      const filename = skill.packageFilename || `${skill.slug || skill.name || "skill"}.zip`;
      return sendBinary(
        res,
        200,
        "application/zip",
        fs.readFileSync(skill.packagePath),
        { "Content-Disposition": `attachment; filename="${filename}"` }
      );
    }

    if (req.method === "GET" && /^\/api\/(shared-skills|skills)\/[^/]+\/versions$/.test(url.pathname)) {
      const parts = url.pathname.split("/");
      const skillId = parts[3];
      const versions = listSkillVersions(skillId);
      if (!versions) {
        return sendJson(res, 404, { error: "skill not found" });
      }
      return sendJson(res, 200, { items: versions });
    }

    if (req.method === "POST" && /^\/api\/reported-skills\/[^/]+\/desired-state$/.test(url.pathname)) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const body = await readJsonBody(req);
      const reportedSkillId = url.pathname.split("/")[3];
      if (!requireString(body.desiredState)) {
        return sendJson(res, 400, { error: "desiredState is required" });
      }
      if (!isAllowedState(body.desiredState.trim())) {
        return sendJson(res, 400, { error: "desiredState must be enabled or disabled" });
      }
      const result = setReportedSkillDesiredState({
        userId: auth.user.id,
        reportedSkillId,
        desiredState: body.desiredState.trim()
      });
      if (result.error) {
        return sendJson(res, result.code === "not_found" ? 404 : 400, { error: result.error });
      }
      return sendJson(res, 200, { item: result.item });
    }

    if (req.method === "POST" && /^\/api\/reported-skills\/[^/]+\/share$/.test(url.pathname)) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const reportedSkillId = url.pathname.split("/")[3];
      const result = shareReportedSkill({ userId: auth.user.id, reportedSkillId });
      if (result.error) {
        return sendJson(res, result.code === "not_found" ? 404 : 400, { error: result.error });
      }
      return sendJson(res, 200, { item: result.item, sharedSkill: result.sharedSkill });
    }

    if (req.method === "POST" && /^\/api\/reported-skills\/[^/]+\/upload-package$/.test(url.pathname)) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const reportedSkillId = url.pathname.split("/")[3];
      const rawFilename = req.headers["x-filename"] || "skill.zip";
      let decodedFilename = rawFilename;
      try {
        decodedFilename = decodeURIComponent(rawFilename);
      } catch (e) {
        // use raw if decoding fails
      }
      const filename = sanitizeShortText(decodedFilename, 120);
      console.log(`Uploading skill package: id=${reportedSkillId}, filename=${filename}, rawFilename=${rawFilename}`);

      if (!filename.toLowerCase().endsWith(".zip")) {
        return sendJson(res, 400, { error: `package must be a .zip file (received: ${filename})` });
      }
      const packageBuffer = await readRawBody(req);
      if (packageBuffer.length === 0) {
        return sendJson(res, 400, { error: "package file is required" });
      }
      if (packageBuffer.length > 10 * 1024 * 1024) {
        return sendJson(res, 400, { error: "package must be at most 10MB" });
      }
      const parsedZip = parseZipForSkillMarkdown(packageBuffer);
      if (parsedZip.error) {
        return sendJson(res, 400, { error: parsedZip.error });
      }
      const result = attachPackageToReportedSkill({
        userId: auth.user.id,
        reportedSkillId,
        filename,
        packageBuffer,
        skillMarkdown: parsedZip.skillMarkdown
      });
      if (result.error) {
        return sendJson(res, result.code === "not_found" ? 404 : 400, { error: result.error });
      }
      return sendJson(res, 200, {
        item: result.item,
        sharedSkill: result.sharedSkill,
        extractedSkillPath: parsedZip.skillPath
      });
    }

    if (req.method === "POST" && /^\/api\/reported-skills\/[^/]+\/unshare$/.test(url.pathname)) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const reportedSkillId = url.pathname.split("/")[3];
      const result = unshareReportedSkill({ userId: auth.user.id, reportedSkillId });
      if (result.error) {
        return sendJson(res, result.code === "not_found" ? 404 : 400, { error: result.error });
      }
      return sendJson(res, 200, { item: result.item });
    }

    if (req.method === "POST" && url.pathname === "/api/skills") {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const body = await readJsonBody(req);
      if (!requireString(body.name) || !requireString(body.summary)) {
        return sendJson(res, 400, { error: "name and summary are required" });
      }
      const skill = createSkill({
        name: body.name.trim(),
        summary: body.summary.trim(),
        version: requireString(body.version) ? body.version.trim() : "0.1.0",
        readmeMarkdown: requireString(body.readmeMarkdown) ? body.readmeMarkdown.trim() : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map((v) => String(v).trim()) : [],
        authorId: auth.user.id,
        status: typeof body.status === "string" && ["draft", "published", "archived"].includes(body.status) ? body.status : "published"
      });
      return sendJson(res, 201, { skill });
    }

    if (req.method === "PATCH" && /^\/api\/skills\/[^/]+$/.test(url.pathname)) {
      const auth = getAuthenticatedUser(req);
      if (auth.error) {
        return sendJson(res, auth.statusCode, { error: auth.error });
      }
      const skillId = url.pathname.split("/")[3];
      const body = await readJsonBody(req);
      const result = updateSkillById(skillId, auth.user.id, {
        name: requireString(body.name) ? body.name.trim() : undefined,
        summary: requireString(body.summary) ? body.summary.trim() : undefined,
        version: requireString(body.version) ? body.version.trim() : undefined,
        changelog: requireString(body.changelog) ? body.changelog.trim() : undefined,
        readmeMarkdown: requireString(body.readmeMarkdown) ? body.readmeMarkdown.trim() : undefined,
        tags: Array.isArray(body.tags) ? body.tags : undefined,
        status: typeof body.status === "string" ? body.status.trim() : undefined
      });
      if (result.error) {
        if (result.code === "not_found") {
          return sendJson(res, 404, { error: result.error });
        }
        if (result.code === "forbidden") {
          return sendJson(res, 403, { error: result.error });
        }
        return sendJson(res, 400, { error: result.error });
      }
      return sendJson(res, 200, { skill: result.skill });
    }

    return sendJson(res, 404, { error: "not found" });
  } catch (error) {
    console.error("Internal Server Error:", error);
    if (error instanceof SyntaxError) {
      return sendJson(res, 400, { error: "invalid json body" });
    }
    return sendJson(res, 500, { error: `internal server error: ${error.message}` });
  }
});

server.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
