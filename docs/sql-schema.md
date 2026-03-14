# SQL Schema Draft

## 目标

把当前 `data/db.json` 中的运行数据迁移为关系型数据库结构，优先覆盖现有 MVP 功能：

- 用户注册 / 登录 / 会话
- API Key
- OpenClaw 上报本地 Skills
- 网站维护 `actual_state / desired_state`
- 用户上传 Skill 包并共享
- 首页共享区与详情页

这版设计优先兼容当前代码结构，不追求一次性过度规范化。

## 推荐数据库

- 本地开发 / 轻量部署：`SQLite`
- 后续正式部署：`PostgreSQL`

## 表设计

### 1. `users`

```sql
CREATE TABLE users (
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
```

说明：
- `api_key` 目前直接挂在用户表上，和现有实现一致。
- 如果后续要支持多 key，再拆 `user_api_keys`。

### 2. `sessions`

```sql
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
```

说明：
- 继续保留当前 token session 模式。

### 3. `reported_skills`

```sql
CREATE TABLE reported_skills (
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
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE (user_id, skill_key)
);

CREATE INDEX idx_reported_skills_user_id ON reported_skills(user_id);
CREATE INDEX idx_reported_skills_last_reported_at ON reported_skills(last_reported_at);
```

说明：
- 这是 OpenClaw 上报的“本地 skill 当前快照”。
- `UNIQUE (user_id, skill_key)` 对应当前代码里“同一个用户同一个 `skillKey` 只有一条记录”。
- `tags` 先用 `tags_json` 存，减少第一轮迁移复杂度。

### 4. `shared_skills`

```sql
CREATE TABLE shared_skills (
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

CREATE INDEX idx_shared_skills_user_id ON shared_skills(user_id);
CREATE INDEX idx_shared_skills_status_shared_at ON shared_skills(status, shared_at DESC);
CREATE INDEX idx_shared_skills_reported_skill_id ON shared_skills(reported_skill_id);
```

说明：
- 共享区读取这张表。
- `package_path` 继续只存服务器本地文件路径；数据库不保存包二进制。
- 详情页展示内容来自 `readme_markdown`，它由上传 zip 后提取的 `SKILL.md` 内容填充。

### 5. `skill_versions`

```sql
CREATE TABLE skill_versions (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,
  version TEXT NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  package_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (skill_id) REFERENCES shared_skills(id) ON DELETE CASCADE
);

CREATE INDEX idx_skill_versions_skill_id_created_at ON skill_versions(skill_id, created_at DESC);
```

说明：
- 当前项目里这张表已经有基础使用，但版本回滚暂时不做。

### 6. `skill_bindings`

```sql
CREATE TABLE skill_bindings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  linked_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (skill_id) REFERENCES shared_skills(id) ON DELETE CASCADE
);

CREATE INDEX idx_skill_bindings_user_id ON skill_bindings(user_id);
CREATE INDEX idx_skill_bindings_skill_id ON skill_bindings(skill_id);
```

说明：
- 这张表目前历史包袱较多，当前功能里使用不重。
- 如果后续确认不再需要“关联 skill”概念，可以删。

## 可选的第二阶段规范化

如果后面数据量变大，建议再拆这两部分：

### A. `tags`

当前方案先把标签保存在 `tags_json`。

后续可拆成：

```sql
CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE shared_skill_tags (
  shared_skill_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (shared_skill_id, tag_id),
  FOREIGN KEY (shared_skill_id) REFERENCES shared_skills(id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);
```

### B. `user_api_keys`

如果后续需要：
- 多设备
- key 轮换记录
- 单 key 失效

可以拆成独立表。

## 从当前 JSON 的迁移映射

### `users`
- `users[] -> users`

### `sessions`
- `sessions[] -> sessions`

### `reportedSkills`
- `reportedSkills[] -> reported_skills`

### `sharedSkills`
- `sharedSkills[] -> shared_skills`

### `skillVersions`
- `skillVersions[] -> skill_versions`

### `skillBindings`
- `skillBindings[] -> skill_bindings`

## 迁移顺序建议

1. 先建 SQL 表
2. 写一次性迁移脚本，从 `data/db.json` 导入
3. 保持现有 HTTP API 不变
4. 只替换 [src/store.js](/Users/cengsin/codex-workspace/clawd-hands/src/store.js) 的持久化实现
5. 完成后停用 `data/db.json`

## 我对这版结构的判断

这版是“尽量不打断当前功能”的迁移方案：

- 优点：切换成本低，和现有代码结构接近
- 缺点：`tags_json`、`package_path` 这类字段还不够优雅

但对当前项目阶段，这是合理取舍。
