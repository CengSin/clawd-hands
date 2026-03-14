import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.resolve(__dirname, "../data");
const dbFile = path.join(dataDir, "app.db");
const legacyDbFile = path.join(dataDir, "db.json");
const packagesDir = path.join(dataDir, "packages");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function makeApiKey() {
  return `chk_${crypto.randomBytes(24).toString("hex")}`;
}

function slugify(name) {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function normalizeState(value, fallback = "enabled") {
  if (value === "enabled" || value === "disabled") {
    return value;
  }
  return fallback;
}

function toStringArray(value) {
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
}

function parseTagsJson(value) {
  if (!value) {
    return [];
  }
  try {
    return toStringArray(JSON.parse(value));
  } catch {
    return [];
  }
}

function stringifyTags(value) {
  return JSON.stringify(toStringArray(value));
}

function ensureStorage() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(packagesDir)) {
    fs.mkdirSync(packagesDir, { recursive: true });
  }
}

function ensureColumn(tableName, columnName, columnSql) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!columns.some((column) => column.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnSql}`);
  }
}

function normalizeSharedSkill(row) {
  const sharedAt = row.sharedAt || row.createdAt || nowIso();
  return {
    id: row.id || makeId("shared"),
    userId: row.userId || row.authorId || "system",
    reportedSkillId: row.reportedSkillId || null,
    skillKey: row.skillKey || row.slug || row.id || makeId("skillkey"),
    title: row.title || row.name || "Untitled Skill",
    summary: row.summary || "",
    readmeMarkdown: row.readmeMarkdown || `# ${row.title || row.name || "Untitled Skill"}\n`,
    version: row.version || row.latestVersion || "0.1.0",
    tags: toStringArray(row.tags),
    status: row.status || "published",
    slug: row.slug || slugify(row.title || row.name || row.skillKey || row.id),
    packageFilename: row.packageFilename || null,
    packagePath: row.packagePath || null,
    packageUploadedAt: row.packageUploadedAt || null,
    sharedAt,
    createdAt: row.createdAt || sharedAt,
    updatedAt: row.updatedAt || sharedAt
  };
}

function buildLegacySkillMap(parsed) {
  return new Map((Array.isArray(parsed.skills) ? parsed.skills : []).map((skill) => [skill.id, skill]));
}

function normalizeReportedSkill(row, legacySkillMap = new Map()) {
  const legacy = legacySkillMap.get(row.skillId) || null;
  const lastReportedAt = row.lastReportedAt || row.updatedAt || row.installedAt || nowIso();
  const actualState = normalizeState(
    row.actualState || (typeof row.enabled === "boolean" ? (row.enabled ? "enabled" : "disabled") : null),
    row.status === "uninstalled" ? "disabled" : "enabled"
  );
  return {
    id: row.id || makeId("reported"),
    userId: row.userId,
    skillKey: row.skillKey || (legacy ? legacy.slug : null) || row.skillId || makeId("skillkey"),
    name: row.name || (legacy ? legacy.name : null) || "Unknown Skill",
    version: row.version || row.installedVersion || (legacy ? legacy.latestVersion : null) || "0.1.0",
    actualState,
    desiredState: normalizeState(row.desiredState, actualState),
    summary: row.summary || (legacy ? legacy.summary : "") || "",
    readmeMarkdown:
      row.readmeMarkdown ||
      (legacy ? legacy.readmeMarkdown : null) ||
      `# ${row.name || (legacy ? legacy.name : "Unknown Skill")}\n`,
    tags: toStringArray(row.tags || (legacy ? legacy.tags : [])),
    lastReportedAt,
    sharedSkillId: row.sharedSkillId || null,
    createdAt: row.createdAt || lastReportedAt,
    updatedAt: row.updatedAt || lastReportedAt
  };
}

function mapUser(row) {
  return row
    ? {
        id: row.id,
        username: row.username,
        email: row.email,
        passwordHash: row.password_hash,
        passwordSalt: row.password_salt,
        apiKey: row.api_key,
        avatarUrl: row.avatar_url || "",
        configUpdatedAt: row.config_updated_at || row.updated_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }
    : null;
}

function mapSession(row) {
  return row
    ? {
        id: row.id,
        userId: row.user_id,
        token: row.token,
        createdAt: row.created_at,
        expiresAt: row.expires_at
      }
    : null;
}

function mapReportedSkill(row) {
  return row
    ? {
        id: row.id,
        userId: row.user_id,
        skillKey: row.skill_key,
        name: row.name,
        version: row.version,
        actualState: row.actual_state,
        desiredState: row.desired_state,
        summary: row.summary || "",
        readmeMarkdown: row.readme_markdown || "",
        tags: parseTagsJson(row.tags_json),
        lastReportedAt: row.last_reported_at,
        sharedSkillId: row.shared_skill_id || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }
    : null;
}

function mapSharedSkill(row, author = null) {
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    userId: row.user_id,
    reportedSkillId: row.reported_skill_id || null,
    skillKey: row.skill_key,
    title: row.title,
    name: row.title,
    summary: row.summary || "",
    readmeMarkdown: row.readme_markdown || "",
    version: row.version,
    latestVersion: row.version,
    tags: parseTagsJson(row.tags_json),
    status: row.status,
    slug: row.slug,
    packageFilename: row.package_filename || null,
    packagePath: row.package_path || null,
    packageUploadedAt: row.package_uploaded_at || null,
    sharedAt: row.shared_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: author || { id: row.user_id, username: row.user_id === "system" ? "system" : "unknown" }
  };
}

function mapSkillVersion(row) {
  return row
    ? {
        id: row.id,
        skillId: row.skill_id,
        version: row.version,
        changelog: row.changelog,
        packageUrl: row.package_url,
        createdAt: row.created_at
      }
    : null;
}

ensureStorage();
const db = new Database(dbFile);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    avatar_url TEXT,
    api_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reported_skills (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    skill_key TEXT NOT NULL,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    actual_state TEXT NOT NULL CHECK (actual_state IN ('enabled', 'disabled')),
    desired_state TEXT NOT NULL CHECK (desired_state IN ('enabled', 'disabled')),
    summary TEXT NOT NULL DEFAULT '',
    readme_markdown TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    last_reported_at TEXT NOT NULL,
    shared_skill_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, skill_key),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS shared_skills (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    reported_skill_id TEXT,
    skill_key TEXT NOT NULL,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    summary TEXT NOT NULL DEFAULT '',
    readme_markdown TEXT NOT NULL DEFAULT '',
    package_filename TEXT,
    package_path TEXT,
    package_uploaded_at TEXT,
    version TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
    shared_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reported_skill_id) REFERENCES reported_skills(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS skill_versions (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL,
    version TEXT NOT NULL,
    changelog TEXT NOT NULL DEFAULT '',
    package_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (skill_id) REFERENCES shared_skills(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS skill_bindings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    skill_id TEXT NOT NULL,
    linked_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (skill_id) REFERENCES shared_skills(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_reported_skills_user_id ON reported_skills(user_id);
  CREATE INDEX IF NOT EXISTS idx_reported_skills_last_reported_at ON reported_skills(last_reported_at);
  CREATE INDEX IF NOT EXISTS idx_shared_skills_user_id ON shared_skills(user_id);
  CREATE INDEX IF NOT EXISTS idx_shared_skills_status_shared_at ON shared_skills(status, shared_at DESC);
  CREATE INDEX IF NOT EXISTS idx_shared_skills_reported_skill_id ON shared_skills(reported_skill_id);
  CREATE INDEX IF NOT EXISTS idx_skill_versions_skill_id_created_at ON skill_versions(skill_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_skill_bindings_user_id ON skill_bindings(user_id);
  CREATE INDEX IF NOT EXISTS idx_skill_bindings_skill_id ON skill_bindings(skill_id);

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

ensureColumn("users", "config_updated_at", "config_updated_at TEXT");

function ensureSystemUser() {
  const exists = db.prepare("SELECT 1 FROM users WHERE id = 'system' LIMIT 1").get();
  if (exists) {
    return;
  }
  const now = nowIso();
  db.prepare(`
    INSERT INTO users (id, email, username, password_hash, password_salt, avatar_url, api_key, config_updated_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "system",
    "system@clawd.local",
    "system",
    "",
    "",
    "",
    "chk_system",
    now,
    now,
    now
  );
}

function importLegacyJsonIfNeeded() {
  const imported = db.prepare("SELECT value FROM app_meta WHERE key = 'legacy_json_imported'").get();
  if (imported?.value === "1" || !fs.existsSync(legacyDbFile)) {
    return;
  }

  const raw = fs.readFileSync(legacyDbFile, "utf-8");
  const parsed = JSON.parse(raw);
  const legacySkillMap = buildLegacySkillMap(parsed);
  const sharedSkills = Array.isArray(parsed.sharedSkills)
    ? parsed.sharedSkills.map((row) => normalizeSharedSkill(row))
    : Array.isArray(parsed.skills)
      ? parsed.skills.map((row) => normalizeSharedSkill(row))
      : [];
  const reportedSkills = Array.isArray(parsed.reportedSkills)
    ? parsed.reportedSkills.map((row) => normalizeReportedSkill(row, legacySkillMap))
    : Array.isArray(parsed.userSkills)
      ? parsed.userSkills.map((row) => normalizeReportedSkill(row, legacySkillMap))
      : [];
  const skillBindings = Array.isArray(parsed.skillBindings)
    ? parsed.skillBindings
    : Array.isArray(parsed.purchases)
      ? parsed.purchases.map((row) => ({
          id: row.id || makeId("binding"),
          userId: row.userId,
          skillId: row.skillId,
          linkedAt: row.linkedAt || row.purchasedAt || nowIso()
        }))
      : [];

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (id, email, username, password_hash, password_salt, avatar_url, api_key, config_updated_at, created_at, updated_at)
    VALUES (@id, @email, @username, @passwordHash, @passwordSalt, @avatarUrl, @apiKey, @configUpdatedAt, @createdAt, @updatedAt)
  `);
  const insertSession = db.prepare(`
    INSERT OR IGNORE INTO sessions (id, user_id, token, created_at, expires_at)
    VALUES (@id, @userId, @token, @createdAt, @expiresAt)
  `);
  const insertReported = db.prepare(`
    INSERT OR IGNORE INTO reported_skills
    (id, user_id, skill_key, name, version, actual_state, desired_state, summary, readme_markdown, tags_json, last_reported_at, shared_skill_id, created_at, updated_at)
    VALUES (@id, @userId, @skillKey, @name, @version, @actualState, @desiredState, @summary, @readmeMarkdown, @tagsJson, @lastReportedAt, @sharedSkillId, @createdAt, @updatedAt)
  `);
  const insertShared = db.prepare(`
    INSERT OR IGNORE INTO shared_skills
    (id, user_id, reported_skill_id, skill_key, title, slug, summary, readme_markdown, package_filename, package_path, package_uploaded_at, version, tags_json, status, shared_at, created_at, updated_at)
    VALUES (@id, @userId, @reportedSkillId, @skillKey, @title, @slug, @summary, @readmeMarkdown, @packageFilename, @packagePath, @packageUploadedAt, @version, @tagsJson, @status, @sharedAt, @createdAt, @updatedAt)
  `);
  const insertVersion = db.prepare(`
    INSERT OR IGNORE INTO skill_versions (id, skill_id, version, changelog, package_url, created_at)
    VALUES (@id, @skillId, @version, @changelog, @packageUrl, @createdAt)
  `);
  const insertBinding = db.prepare(`
    INSERT OR IGNORE INTO skill_bindings (id, user_id, skill_id, linked_at)
    VALUES (@id, @userId, @skillId, @linkedAt)
  `);

  const runImport = db.transaction(() => {
    for (const user of Array.isArray(parsed.users) ? parsed.users : []) {
      insertUser.run({
        id: user.id,
        email: user.email,
        username: user.username,
        passwordHash: user.passwordHash,
        passwordSalt: user.passwordSalt,
        avatarUrl: user.avatarUrl || "",
        apiKey: user.apiKey || makeApiKey(),
        configUpdatedAt: user.configUpdatedAt || user.updatedAt || user.createdAt || nowIso(),
        createdAt: user.createdAt || nowIso(),
        updatedAt: user.updatedAt || user.createdAt || nowIso()
      });
    }

    for (const session of Array.isArray(parsed.sessions) ? parsed.sessions : []) {
      insertSession.run({
        id: session.id,
        userId: session.userId,
        token: session.token,
        createdAt: session.createdAt || nowIso(),
        expiresAt: session.expiresAt || nowIso()
      });
    }

    for (const row of reportedSkills) {
      insertReported.run({
        id: row.id,
        userId: row.userId,
        skillKey: row.skillKey,
        name: row.name,
        version: row.version,
        actualState: row.actualState,
        desiredState: row.desiredState,
        summary: row.summary,
        readmeMarkdown: row.readmeMarkdown,
        tagsJson: stringifyTags(row.tags),
        lastReportedAt: row.lastReportedAt,
        sharedSkillId: row.sharedSkillId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      });
    }

    for (const row of sharedSkills) {
      insertShared.run({
        id: row.id,
        userId: row.userId,
        reportedSkillId: row.reportedSkillId,
        skillKey: row.skillKey,
        title: row.title,
        slug: row.slug,
        summary: row.summary,
        readmeMarkdown: row.readmeMarkdown,
        packageFilename: row.packageFilename,
        packagePath: row.packagePath,
        packageUploadedAt: row.packageUploadedAt,
        version: row.version,
        tagsJson: stringifyTags(row.tags),
        status: row.status,
        sharedAt: row.sharedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      });
    }

    for (const row of Array.isArray(parsed.skillVersions) ? parsed.skillVersions : []) {
      const sharedExists = db.prepare("SELECT 1 FROM shared_skills WHERE id = ? LIMIT 1").get(row.skillId);
      if (sharedExists) {
        insertVersion.run({
          id: row.id || makeId("skillver"),
          skillId: row.skillId,
          version: row.version || "0.1.0",
          changelog: row.changelog || "",
          packageUrl: row.packageUrl || "",
          createdAt: row.createdAt || nowIso()
        });
      }
    }

    for (const row of skillBindings) {
      insertBinding.run({
        id: row.id || makeId("binding"),
        userId: row.userId,
        skillId: row.skillId,
        linkedAt: row.linkedAt || nowIso()
      });
    }

    db.prepare(`
      INSERT INTO app_meta (key, value)
      VALUES ('legacy_json_imported', '1')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();
  });

  runImport();
}

ensureSystemUser();
importLegacyJsonIfNeeded();

const statements = {
  insertUser: db.prepare(`
    INSERT INTO users (id, email, username, password_hash, password_salt, avatar_url, api_key, config_updated_at, created_at, updated_at)
    VALUES (@id, @email, @username, @passwordHash, @passwordSalt, @avatarUrl, @apiKey, @configUpdatedAt, @createdAt, @updatedAt)
  `),
  updateUser: db.prepare(`
    UPDATE users
    SET username = @username, avatar_url = @avatarUrl, updated_at = @updatedAt
    WHERE id = @id
  `),
  userById: db.prepare("SELECT * FROM users WHERE id = ?"),
  userByApiKey: db.prepare("SELECT * FROM users WHERE api_key = ?"),
  apiKeyByUserId: db.prepare("SELECT api_key FROM users WHERE id = ?"),
  configUpdatedAtByUserId: db.prepare("SELECT config_updated_at, updated_at FROM users WHERE id = ?"),
  rotateApiKey: db.prepare("UPDATE users SET api_key = ?, updated_at = ? WHERE id = ?"),
  insertSession: db.prepare(`
    INSERT INTO sessions (id, user_id, token, created_at, expires_at)
    VALUES (@id, @userId, @token, @createdAt, @expiresAt)
  `),
  sessionByToken: db.prepare("SELECT * FROM sessions WHERE token = ?"),
  deleteSessionByToken: db.prepare("DELETE FROM sessions WHERE token = ?"),
  expiredSessionDelete: db.prepare("DELETE FROM sessions WHERE token = ?"),
  sharedById: db.prepare("SELECT * FROM shared_skills WHERE id = ?"),
  reportedById: db.prepare("SELECT * FROM reported_skills WHERE id = ?"),
  sharedByReportedId: db.prepare("SELECT * FROM shared_skills WHERE reported_skill_id = ?"),
  reportedByUserAndKey: db.prepare("SELECT * FROM reported_skills WHERE user_id = ? AND skill_key = ?"),
  reportRowsByUser: db.prepare("SELECT * FROM reported_skills WHERE user_id = ?"),
  deleteReportedById: db.prepare("DELETE FROM reported_skills WHERE id = ?"),
  archiveSharedById: db.prepare("UPDATE shared_skills SET status = 'archived', updated_at = ? WHERE id = ?"),
  updateDesiredState: db.prepare("UPDATE reported_skills SET desired_state = ?, updated_at = ? WHERE id = ? AND user_id = ?"),
  versionsBySkillId: db.prepare("SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY datetime(created_at) DESC"),
  versionCountBySkillId: db.prepare("SELECT COUNT(*) AS count FROM skill_versions WHERE skill_id = ?"),
  linkedByUser: db.prepare("SELECT * FROM reported_skills WHERE user_id = ? ORDER BY datetime(last_reported_at) DESC"),
  syncByUser: db.prepare("SELECT * FROM reported_skills WHERE user_id = ? ORDER BY datetime(updated_at) DESC")
};

export function createUser({ username, email, passwordHash, passwordSalt }) {
  const usernameLower = username.toLowerCase();
  const emailLower = email.toLowerCase();
  const exists = db.prepare(`
    SELECT 1 FROM users
    WHERE lower(username) = ? OR lower(email) = ?
    LIMIT 1
  `).get(usernameLower, emailLower);
  if (exists) {
    return null;
  }

  const user = {
    id: makeId("user"),
    username,
    email,
    passwordHash,
    passwordSalt,
    apiKey: makeApiKey(),
    avatarUrl: "",
    configUpdatedAt: nowIso(),
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  statements.insertUser.run(user);
  return user;
}

export function getUserByEmailOrUsername(login) {
  const row = db.prepare(`
    SELECT * FROM users
    WHERE lower(email) = ? OR lower(username) = ?
    LIMIT 1
  `).get(login.toLowerCase(), login.toLowerCase());
  return mapUser(row);
}

export function getUserById(userId) {
  return mapUser(statements.userById.get(userId));
}

export function getUserByApiKey(apiKey) {
  return mapUser(statements.userByApiKey.get(apiKey));
}

export function getOrCreateApiKeyForUser(userId) {
  const row = statements.userById.get(userId);
  if (!row) {
    return { error: "user not found" };
  }
  if (!row.api_key) {
    const apiKey = makeApiKey();
    statements.rotateApiKey.run(apiKey, nowIso(), userId);
    return { apiKey };
  }
  return { apiKey: row.api_key };
}

export function rotateApiKeyForUser(userId) {
  const row = statements.userById.get(userId);
  if (!row) {
    return { error: "user not found" };
  }
  const apiKey = makeApiKey();
  statements.rotateApiKey.run(apiKey, nowIso(), userId);
  return { apiKey };
}

function touchUserConfigUpdatedAt(userId, timestamp = nowIso()) {
  db.prepare("UPDATE users SET config_updated_at = ?, updated_at = ? WHERE id = ?").run(timestamp, timestamp, userId);
  return timestamp;
}

export function getConfigUpdatedAtForUser(userId) {
  const row = statements.configUpdatedAtByUserId.get(userId);
  if (!row) {
    return { error: "user not found" };
  }
  return { configUpdatedAt: row.config_updated_at || row.updated_at || nowIso() };
}

export function updateUserById(userId, patch) {
  const row = statements.userById.get(userId);
  if (!row) {
    return { error: "user not found" };
  }

  let username = row.username;
  if (typeof patch.username === "string" && patch.username.trim()) {
    const nextUsername = patch.username.trim();
    const exists = db.prepare(`
      SELECT 1 FROM users
      WHERE id != ? AND lower(username) = ?
      LIMIT 1
    `).get(userId, nextUsername.toLowerCase());
    if (exists) {
      return { error: "username already exists" };
    }
    username = nextUsername;
  }

  const avatarUrl = typeof patch.avatarUrl === "string" ? patch.avatarUrl.trim() : (row.avatar_url || "");
  const updatedAt = nowIso();
  statements.updateUser.run({ id: userId, username, avatarUrl, updatedAt });
  return { user: getUserById(userId) };
}

export function createSession(userId) {
  const session = {
    id: makeId("sess"),
    userId,
    token: crypto.randomBytes(32).toString("hex"),
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString()
  };
  statements.insertSession.run(session);
  return session;
}

export function getSessionByToken(token) {
  const row = statements.sessionByToken.get(token);
  if (!row) {
    return null;
  }
  if (Date.now() > Date.parse(row.expires_at)) {
    statements.expiredSessionDelete.run(token);
    return null;
  }
  return mapSession(row);
}

export function deleteSessionByToken(token) {
  const result = statements.deleteSessionByToken.run(token);
  return result.changes > 0;
}

export function createSkill({ name, summary, tags = [], version = "0.1.0", installCommand, readmeMarkdown, authorId, status = "published" }) {
  const now = nowIso();
  const skill = normalizeSharedSkill({
    id: makeId("shared"),
    userId: authorId,
    skillKey: slugify(name) || makeId("skillkey"),
    title: name,
    summary,
    readmeMarkdown: readmeMarkdown || `# ${name}\n\n${summary}\n`,
    version,
    tags,
    status,
    slug: slugify(name),
    sharedAt: now,
    createdAt: now,
    updatedAt: now,
    installCommand
  });
  const run = db.transaction(() => {
    db.prepare(`
      INSERT INTO shared_skills
      (id, user_id, reported_skill_id, skill_key, title, slug, summary, readme_markdown, package_filename, package_path, package_uploaded_at, version, tags_json, status, shared_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      skill.id,
      skill.userId,
      skill.reportedSkillId,
      skill.skillKey,
      skill.title,
      skill.slug,
      skill.summary,
      skill.readmeMarkdown,
      skill.packageFilename,
      skill.packagePath,
      skill.packageUploadedAt,
      skill.version,
      stringifyTags(skill.tags),
      skill.status,
      skill.sharedAt,
      skill.createdAt,
      skill.updatedAt
    );
    db.prepare(`
      INSERT INTO skill_versions (id, skill_id, version, changelog, package_url, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(makeId("skillver"), skill.id, version, "Initial release", "", now);
  });
  run();
  return getSharedSkillById(skill.id);
}

export function updateSkillById(skillId, userId, patch) {
  const row = statements.sharedById.get(skillId);
  if (!row) {
    return { error: "skill not found", code: "not_found" };
  }
  if (row.user_id !== userId) {
    return { error: "forbidden", code: "forbidden" };
  }

  const next = {
    title: typeof patch.name === "string" && patch.name.trim() ? patch.name.trim() : row.title,
    summary: typeof patch.summary === "string" && patch.summary.trim() ? patch.summary.trim() : row.summary,
    readmeMarkdown: typeof patch.readmeMarkdown === "string" && patch.readmeMarkdown.trim() ? patch.readmeMarkdown.trim() : row.readme_markdown,
    tags: Array.isArray(patch.tags) ? patch.tags.map((v) => String(v).trim()).filter(Boolean) : parseTagsJson(row.tags_json),
    version: typeof patch.version === "string" && patch.version.trim() ? patch.version.trim() : row.version,
    status: typeof patch.status === "string" ? patch.status : row.status
  };

  if (!["draft", "published", "archived"].includes(next.status)) {
    return { error: "invalid status", code: "bad_request" };
  }

  const updatedAt = nowIso();
  const run = db.transaction(() => {
    db.prepare(`
      UPDATE shared_skills
      SET title = ?, slug = ?, summary = ?, readme_markdown = ?, tags_json = ?, version = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.title,
      slugify(next.title) || row.slug,
      next.summary,
      next.readmeMarkdown,
      stringifyTags(next.tags),
      next.version,
      next.status,
      updatedAt,
      skillId
    );

    if (next.version !== row.version) {
      db.prepare(`
        INSERT INTO skill_versions (id, skill_id, version, changelog, package_url, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        makeId("skillver"),
        skillId,
        next.version,
        typeof patch.changelog === "string" ? patch.changelog.trim() : "Version update",
        "",
        updatedAt
      );
    }
  });
  run();
  return { skill: getSharedSkillById(skillId) || getSkillById(skillId) };
}

export function listSharedSkills({ q = "", page = 1, pageSize = 12 }) {
  const clauses = ["s.status = 'published'"];
  const params = [];
  if (q) {
    clauses.push("(lower(s.title) LIKE ? OR lower(s.summary) LIKE ? OR lower(s.tags_json) LIKE ?)");
    const keyword = `%${q.toLowerCase()}%`;
    params.push(keyword, keyword, keyword);
  }

  const where = `WHERE ${clauses.join(" AND ")}`;
  const total = db.prepare(`SELECT COUNT(*) AS count FROM shared_skills s ${where}`).get(...params).count;
  const rows = db.prepare(`
    SELECT s.*, u.username AS author_username
    FROM shared_skills s
    LEFT JOIN users u ON u.id = s.user_id
    ${where}
    ORDER BY datetime(coalesce(s.shared_at, s.updated_at)) DESC
    LIMIT ? OFFSET ?
  `).all(...params, pageSize, (page - 1) * pageSize);

  return {
    items: rows.map((row) => mapSharedSkill(row, { id: row.user_id, username: row.author_username || (row.user_id === "system" ? "system" : "unknown") })),
    total,
    page,
    pageSize
  };
}

export function listSkills(options) {
  return listSharedSkills(options);
}

export function getSharedSkillById(skillId) {
  const row = db.prepare(`
    SELECT s.*, u.username AS author_username
    FROM shared_skills s
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND s.status = 'published'
    LIMIT 1
  `).get(skillId);
  return mapSharedSkill(row, row ? { id: row.user_id, username: row.author_username || (row.user_id === "system" ? "system" : "unknown") } : null);
}

export function getSkillById(skillId) {
  return getSharedSkillById(skillId);
}

export function listSkillVersions(skillId) {
  const shared = statements.sharedById.get(skillId);
  if (!shared) {
    return null;
  }
  const rows = statements.versionsBySkillId.all(skillId).map(mapSkillVersion);
  if (rows.length > 0) {
    return rows;
  }
  return [{
    id: makeId("skillver"),
    skillId,
    version: shared.version || "0.1.0",
    changelog: "Legacy imported version",
    packageUrl: "",
    createdAt: shared.created_at || nowIso()
  }];
}

export function listLinkedSkillsForUser(userId) {
  return statements.linkedByUser.all(userId).map((row) => ({
    id: row.id,
    skillKey: row.skill_key,
    skillName: row.name,
    latestVersion: row.version,
    linkedAt: row.created_at || row.last_reported_at,
    purchasedAt: row.created_at || row.last_reported_at
  }));
}

export function listReportedSkillsForUser(userId, { q = "", page = 1, pageSize = 100 } = {}) {
  const clauses = ["user_id = ?"];
  const params = [userId];
  if (q) {
    clauses.push("(lower(name) LIKE ? OR lower(skill_key) LIKE ? OR lower(summary) LIKE ?)");
    const keyword = `%${q.toLowerCase()}%`;
    params.push(keyword, keyword, keyword);
  }
  const where = `WHERE ${clauses.join(" AND ")}`;
  const total = db.prepare(`SELECT COUNT(*) AS count FROM reported_skills ${where}`).get(...params).count;
  const rows = db.prepare(`
    SELECT * FROM reported_skills
    ${where}
    ORDER BY datetime(last_reported_at) DESC
    LIMIT ? OFFSET ?
  `).all(...params, pageSize, (page - 1) * pageSize);
  return {
    items: rows.map(mapReportedSkill),
    total,
    page,
    pageSize
  };
}

export function reportSkillsForUser(userId, skills) {
  const now = nowIso();
  const items = Array.isArray(skills) ? skills : [];
  const touched = [];
  const reportedKeys = new Set();

  const upsertReported = db.prepare(`
    INSERT INTO reported_skills
    (id, user_id, skill_key, name, version, actual_state, desired_state, summary, readme_markdown, tags_json, last_reported_at, shared_skill_id, created_at, updated_at)
    VALUES (@id, @userId, @skillKey, @name, @version, @actualState, @desiredState, @summary, @readmeMarkdown, @tagsJson, @lastReportedAt, @sharedSkillId, @createdAt, @updatedAt)
    ON CONFLICT(user_id, skill_key) DO UPDATE SET
      name = excluded.name,
      version = excluded.version,
      actual_state = excluded.actual_state,
      summary = excluded.summary,
      readme_markdown = excluded.readme_markdown,
      tags_json = excluded.tags_json,
      last_reported_at = excluded.last_reported_at,
      updated_at = excluded.updated_at
  `);

  const run = db.transaction(() => {
    for (const input of items) {
      const skillKey = String(input.skillKey || input.slug || input.name || "").trim();
      const name = String(input.name || input.title || skillKey || "").trim();
      if (!skillKey || !name) {
        continue;
      }
      reportedKeys.add(skillKey);

      const existing = statements.reportedByUserAndKey.get(userId, skillKey);
      const actualState = normalizeState(input.actualState || input.state, existing ? existing.actual_state : "enabled");
      const desiredState = normalizeState(input.desiredState, existing ? existing.desired_state : actualState);
      const row = {
        id: existing?.id || makeId("reported"),
        userId,
        skillKey,
        name,
        version: String(input.version || existing?.version || "0.1.0").trim() || (existing?.version || "0.1.0"),
        actualState,
        desiredState: existing?.desired_state || desiredState,
        summary: String(input.summary || existing?.summary || "").trim(),
        readmeMarkdown: String(input.readmeMarkdown || existing?.readme_markdown || `# ${name}\n`).trim(),
        tagsJson: stringifyTags(input.tags && input.tags.length ? input.tags : parseTagsJson(existing?.tags_json)),
        lastReportedAt: now,
        sharedSkillId: existing?.shared_skill_id || null,
        createdAt: existing?.created_at || now,
        updatedAt: now
      };

      upsertReported.run(row);
      const current = statements.reportedByUserAndKey.get(userId, skillKey);

      if (current?.shared_skill_id) {
        db.prepare(`
          UPDATE shared_skills
          SET title = ?, summary = ?, version = ?, readme_markdown = ?, tags_json = ?, updated_at = ?
          WHERE id = ?
        `).run(
          name,
          row.summary,
          row.version,
          row.readmeMarkdown,
          row.tagsJson,
          now,
          current.shared_skill_id
        );
      }

      touched.push(mapReportedSkill(current));
    }

    const existingRows = statements.reportRowsByUser.all(userId);
    const removedRows = existingRows.filter((row) => !reportedKeys.has(row.skill_key));
    for (const row of removedRows) {
      if (row.shared_skill_id) {
        statements.archiveSharedById.run(now, row.shared_skill_id);
      }
      statements.deleteReportedById.run(row.id);
    }
    return removedRows.map((row) => row.skill_key);
  });

  const removedSkillKeys = run();
  return { items: touched.filter(Boolean), removedSkillKeys };
}

export function setReportedSkillDesiredState({ userId, reportedSkillId, desiredState }) {
  const row = statements.reportedById.get(reportedSkillId);
  if (!row || row.user_id !== userId) {
    return { error: "reported skill not found", code: "not_found" };
  }
  const changedAt = nowIso();
  statements.updateDesiredState.run(normalizeState(desiredState, row.desired_state || row.actual_state), changedAt, reportedSkillId, userId);
  touchUserConfigUpdatedAt(userId, changedAt);
  return { item: mapReportedSkill(statements.reportedById.get(reportedSkillId)) };
}

export function shareReportedSkill({ userId, reportedSkillId }) {
  const row = statements.reportedById.get(reportedSkillId);
  if (!row || row.user_id !== userId) {
    return { error: "reported skill not found", code: "not_found" };
  }

  const reported = mapReportedSkill(row);
  const now = nowIso();

  const run = db.transaction(() => {
    // Look for existing shared_skill by reported_skill_id
    const existing = db.prepare("SELECT * FROM shared_skills WHERE reported_skill_id = ?").get(reported.id);

    if (!existing) {
      const shared = normalizeSharedSkill({
        id: makeId("shared"),
        userId,
        reportedSkillId: reported.id,
        skillKey: reported.skillKey,
        title: reported.name,
        summary: reported.summary,
        readmeMarkdown: reported.readmeMarkdown,
        version: reported.version,
        tags: reported.tags,
        status: "published",
        slug: slugify(reported.name),
        sharedAt: now,
        createdAt: now,
        updatedAt: now
      });
      db.prepare(`
        INSERT INTO shared_skills
        (id, user_id, reported_skill_id, skill_key, title, slug, summary, readme_markdown, package_filename, package_path, package_uploaded_at, version, tags_json, status, shared_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        shared.id,
        shared.userId,
        shared.reportedSkillId,
        shared.skillKey,
        shared.title,
        shared.slug,
        shared.summary,
        shared.readmeMarkdown,
        shared.packageFilename,
        shared.packagePath,
        shared.packageUploadedAt,
        shared.version,
        stringifyTags(shared.tags),
        shared.status,
        shared.sharedAt,
        shared.createdAt,
        shared.updatedAt
      );
      db.prepare("UPDATE reported_skills SET shared_skill_id = ?, updated_at = ? WHERE id = ?").run(shared.id, now, reported.id);
    } else {
      db.prepare(`
        UPDATE shared_skills
        SET title = ?, summary = ?, readme_markdown = ?, version = ?, tags_json = ?, status = 'published', shared_at = coalesce(shared_at, ?), updated_at = ?
        WHERE id = ?
      `).run(reported.name, reported.summary, reported.readmeMarkdown, reported.version, stringifyTags(reported.tags), now, now, existing.id);
      db.prepare("UPDATE reported_skills SET shared_skill_id = ?, updated_at = ? WHERE id = ?").run(existing.id, now, reported.id);
    }
  });
  run();
  const item = mapReportedSkill(statements.reportedById.get(reportedSkillId));
  return { item, sharedSkill: item.sharedSkillId ? getSharedSkillById(item.sharedSkillId) : null };
}

export function attachPackageToReportedSkill({ userId, reportedSkillId, filename, packageBuffer, skillMarkdown }) {
  const row = statements.reportedById.get(reportedSkillId);
  if (!row || row.user_id !== userId) {
    return { error: "reported skill not found", code: "not_found" };
  }

  const reported = mapReportedSkill(row);
  const now = nowIso();
  const ext = path.extname(filename || "").toLowerCase() || ".zip";
  const safeBase = (reported.skillKey || reported.name || "skill").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase() || "skill";
  const storedFilename = `${safeBase}-${reported.id}${ext}`;
  const storedPath = path.join(packagesDir, storedFilename);
  fs.writeFileSync(storedPath, packageBuffer);

  const run = db.transaction(() => {
    db.prepare("UPDATE reported_skills SET readme_markdown = ?, updated_at = ? WHERE id = ?").run(skillMarkdown, now, reported.id);
    
    // Look for existing shared_skill by reported_skill_id instead of just row.shared_skill_id
    const existing = db.prepare("SELECT * FROM shared_skills WHERE reported_skill_id = ?").get(reported.id);
    
    if (!existing) {
      const shared = normalizeSharedSkill({
        id: makeId("shared"),
        userId,
        reportedSkillId: reported.id,
        skillKey: reported.skillKey,
        title: reported.name,
        summary: reported.summary,
        readmeMarkdown: skillMarkdown,
        version: reported.version,
        tags: reported.tags,
        status: "published",
        slug: slugify(reported.name),
        packageFilename: filename,
        packagePath: storedPath,
        packageUploadedAt: now,
        sharedAt: now,
        createdAt: now,
        updatedAt: now
      });
      db.prepare(`
        INSERT INTO shared_skills
        (id, user_id, reported_skill_id, skill_key, title, slug, summary, readme_markdown, package_filename, package_path, package_uploaded_at, version, tags_json, status, shared_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        shared.id,
        shared.userId,
        shared.reportedSkillId,
        shared.skillKey,
        shared.title,
        shared.slug,
        shared.summary,
        shared.readmeMarkdown,
        shared.packageFilename,
        shared.packagePath,
        shared.packageUploadedAt,
        shared.version,
        stringifyTags(shared.tags),
        shared.status,
        shared.sharedAt,
        shared.createdAt,
        shared.updatedAt
      );
      db.prepare("UPDATE reported_skills SET shared_skill_id = ?, updated_at = ? WHERE id = ?").run(shared.id, now, reported.id);
    } else {
      db.prepare(`
        UPDATE shared_skills
        SET title = ?, summary = ?, readme_markdown = ?, version = ?, tags_json = ?, status = 'published',
            package_filename = ?, package_path = ?, package_uploaded_at = ?, shared_at = coalesce(shared_at, ?), updated_at = ?
        WHERE id = ?
      `).run(
        reported.name,
        reported.summary,
        skillMarkdown,
        reported.version,
        stringifyTags(reported.tags),
        filename,
        storedPath,
        now,
        now,
        now,
        existing.id
      );
      db.prepare("UPDATE reported_skills SET shared_skill_id = ?, updated_at = ? WHERE id = ?").run(existing.id, now, reported.id);
    }
  });
  run();
  const item = mapReportedSkill(statements.reportedById.get(reportedSkillId));
  return { item, sharedSkill: item.sharedSkillId ? getSharedSkillById(item.sharedSkillId) : null };
}

export function unshareReportedSkill({ userId, reportedSkillId }) {
  const row = statements.reportedById.get(reportedSkillId);
  if (!row || row.user_id !== userId) {
    return { error: "reported skill not found", code: "not_found" };
  }
  const now = nowIso();
  if (row.shared_skill_id) {
    statements.archiveSharedById.run(now, row.shared_skill_id);
  }
  db.prepare("UPDATE reported_skills SET shared_skill_id = NULL, updated_at = ? WHERE id = ?").run(now, reportedSkillId);
  return { item: mapReportedSkill(statements.reportedById.get(reportedSkillId)) };
}

export function listSyncSkillsForUser(userId) {
  return statements.syncByUser.all(userId).map((row) => ({
    reportedSkillId: row.id,
    skillKey: row.skill_key,
    name: row.name,
    version: row.version,
    actualState: row.actual_state,
    desiredState: row.desired_state,
    updatedAt: row.updated_at
  }));
}

export function seedSkills() {
  const hasShared = db.prepare("SELECT 1 FROM shared_skills LIMIT 1").get();
  if (hasShared) {
    const versionCount = db.prepare("SELECT COUNT(*) AS count FROM skill_versions").get().count;
    if (versionCount === 0) {
      const sharedRows = db.prepare("SELECT * FROM shared_skills").all();
      const insertVersion = db.prepare(`
        INSERT INTO skill_versions (id, skill_id, version, changelog, package_url, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const run = db.transaction(() => {
        for (const skill of sharedRows) {
          insertVersion.run(makeId("skillver"), skill.id, skill.version || "0.1.0", "Seeded from existing skill", "", skill.created_at || nowIso());
        }
      });
      run();
    }
    return;
  }

  const now = nowIso();
  const seededSkills = [
    normalizeSharedSkill({
      id: makeId("shared"),
      userId: "system",
      skillKey: "git-commit-helper",
      title: "git-commit-helper",
      summary: "Generate clean conventional commits from staged diffs.",
      readmeMarkdown:
        "# git-commit-helper\n\nGenerate clean conventional commits from staged diffs.\n\n## Usage\n\n```bash\ngit add .\n# then run helper\n```\n",
      version: "1.0.0",
      tags: ["git", "productivity"],
      status: "published",
      slug: "git-commit-helper",
      sharedAt: now,
      createdAt: now,
      updatedAt: now
    }),
    normalizeSharedSkill({
      id: makeId("shared"),
      userId: "system",
      skillKey: "sql-review-bot",
      title: "sql-review-bot",
      summary: "Static checks for risky SQL patterns before deployment.",
      readmeMarkdown:
        "# sql-review-bot\n\nStatic checks for risky SQL patterns before deployment.\n\n- Detect `DELETE` without `WHERE`\n- Detect `SELECT *` on large tables\n",
      version: "0.8.2",
      tags: ["sql", "review", "safety"],
      status: "published",
      slug: "sql-review-bot",
      sharedAt: now,
      createdAt: now,
      updatedAt: now
    })
  ];

  const run = db.transaction(() => {
    for (const skill of seededSkills) {
      db.prepare(`
        INSERT INTO shared_skills
        (id, user_id, reported_skill_id, skill_key, title, slug, summary, readme_markdown, package_filename, package_path, package_uploaded_at, version, tags_json, status, shared_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        skill.id,
        skill.userId,
        skill.reportedSkillId,
        skill.skillKey,
        skill.title,
        skill.slug,
        skill.summary,
        skill.readmeMarkdown,
        skill.packageFilename,
        skill.packagePath,
        skill.packageUploadedAt,
        skill.version,
        stringifyTags(skill.tags),
        skill.status,
        skill.sharedAt,
        skill.createdAt,
        skill.updatedAt
      );
      db.prepare(`
        INSERT INTO skill_versions (id, skill_id, version, changelog, package_url, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(makeId("skillver"), skill.id, skill.version || "0.1.0", "Initial seeded release", "", skill.createdAt || now);
    }
  });
  run();
}
