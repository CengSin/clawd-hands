const profileFormEl = document.querySelector("#profile-form");
const usernameEl = document.querySelector("#profile-username");
const avatarEl = document.querySelector("#profile-avatar");
const profileMetaEl = document.querySelector("#profile-meta");
const reportedSkillsListEl = document.querySelector("#reported-skills-list");
const profileFeedbackEl = document.querySelector("#profile-feedback");
const skillPackageInputEl = document.querySelector("#skill-package-input");
let pendingUploadSkillId = "";
let feedbackTimer = null;

function readToken() {
  return localStorage.getItem("auth_token") || "";
}

function authHeaders() {
  const token = readToken();
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`
  };
}

function stateLabel(state) {
  return state === "disabled" ? "禁用" : "启用";
}

function showFeedback(message, type = "success") {
  if (!profileFeedbackEl) {
    return;
  }
  if (feedbackTimer) {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
  }
  profileFeedbackEl.textContent = message;
  profileFeedbackEl.className = `feedback-banner ${type}`;
  profileFeedbackEl.hidden = false;
  feedbackTimer = window.setTimeout(() => {
    profileFeedbackEl.hidden = true;
  }, 4000);
}

function renderReportedSkills(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    reportedSkillsListEl.innerHTML = '<div class="muted">OpenClaw 还没有上报任何 Skills。</div>';
    return;
  }

  reportedSkillsListEl.innerHTML = rows
    .map((row) => {
      const desiredAction = row.desiredState === "enabled" ? "disabled" : "enabled";
      const desiredLabel = desiredAction === "enabled" ? "设为启用" : "设为禁用";
      const shareLabel = row.sharedSkillId ? "重新上传 Skill 包" : "上传并共享";
      const shareAction = "share";
      return `
        <article class="stack-item">
          <div class="stack-item-head">
            <div>
              <div><strong>${row.name}</strong> · ${row.version}</div>
              <div class="muted">skillKey: ${row.skillKey}</div>
            </div>
            <div class="inline-actions">
              <span class="state-pill ${row.actualState === "enabled" ? "state-on" : "state-off"}">实际: ${stateLabel(row.actualState)}</span>
              <span class="state-pill ${row.desiredState === "enabled" ? "state-on" : "state-off"}">目标: ${stateLabel(row.desiredState)}</span>
            </div>
          </div>
          <p class="stack-summary">${row.summary || "暂无说明"}</p>
          <div class="muted">最近上报: ${row.lastReportedAt || "-"} · 共享状态: ${row.sharedSkillId ? "已共享" : "未共享"}</div>
          <div class="dialog-actions top-gap">
            <button class="btn" data-action="desired" data-id="${row.id}" data-next-state="${desiredAction}">${desiredLabel}</button>
            <button class="btn primary" data-action="${shareAction}" data-id="${row.id}">${shareLabel}</button>
            ${row.sharedSkillId ? `<button class="btn" data-action="unshare" data-id="${row.id}">取消共享</button>` : ""}
          </div>
        </article>
      `;
    })
    .join("");
}

async function loadReportedSkills() {
  const res = await fetch("/api/users/me/reported-skills", { headers: authHeaders() });
  const data = res.ok ? await res.json() : { items: [] };
  renderReportedSkills(data.items || []);
}

async function loadProfile() {
  const token = readToken();
  if (!token) {
    window.location.href = "/";
    return;
  }

  const meRes = await fetch("/api/users/me", { headers: authHeaders() });
  if (!meRes.ok) {
    window.location.href = "/";
    return;
  }

  const meData = await meRes.json();
  const user = meData.user;
  usernameEl.value = user.username || "";
  avatarEl.value = user.avatarUrl || "";
  profileMetaEl.textContent = `账号ID: ${user.id} | 邮箱: ${user.email}`;
  await loadReportedSkills();
}

async function saveProfile(event) {
  event.preventDefault();
  const payload = {
    username: usernameEl.value.trim(),
    avatarUrl: avatarEl.value.trim()
  };
  const res = await fetch("/api/users/me", {
    method: "PATCH",
    headers: authHeaders(),
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    showFeedback(data.error || "保存失败", "error");
    return;
  }
  profileMetaEl.textContent = `账号ID: ${data.user.id} | 邮箱: ${data.user.email}`;
  showFeedback("保存成功");
}

async function handleSkillAction(event) {
  const button = event.target.closest("[data-action]");
  if (!button) {
    return;
  }
  button.disabled = true;

  const id = button.dataset.id;
  const action = button.dataset.action;
  let url = "";
  let options = { method: "POST", headers: authHeaders() };

  if (action === "desired") {
    url = `/api/reported-skills/${id}/desired-state`;
    options.body = JSON.stringify({ desiredState: button.dataset.nextState });
  } else if (action === "share") {
    pendingUploadSkillId = id;
    skillPackageInputEl.value = "";
    skillPackageInputEl.click();
    button.disabled = false;
    return;
  } else if (action === "unshare") {
    url = `/api/reported-skills/${id}/unshare`;
  }

  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) {
    button.disabled = false;
    showFeedback(data.error || "操作失败", "error");
    return;
  }
  await loadReportedSkills();
  showFeedback(action === "unshare" ? "已取消共享" : "目标状态已更新");
}

async function uploadSkillPackage(event) {
  const file = event.target.files && event.target.files[0];
  const reportedSkillId = pendingUploadSkillId;
  pendingUploadSkillId = "";
  skillPackageInputEl.value = "";

  if (!file || !reportedSkillId) {
    return;
  }

  if (!file.name.toLowerCase().endsWith(".zip")) {
    alert("请上传包含 SKILL.md 的 zip 包。");
    return;
  }

  const token = readToken();
  const res = await fetch(`/api/reported-skills/${reportedSkillId}/upload-package`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Filename": file.name
    },
    body: file
  });

  const data = await res.json();
  if (!res.ok) {
    showFeedback(data.error || "共享失败", "error");
    return;
  }

  await loadReportedSkills();
  const uploadedFile = data.sharedSkill?.packageFilename || file.name;
  const extractedPath = data.extractedSkillPath || "SKILL.md";
  showFeedback(`共享成功：${uploadedFile} · 已提取 ${extractedPath}`);
}

profileFormEl.addEventListener("submit", saveProfile);
reportedSkillsListEl.addEventListener("click", handleSkillAction);
skillPackageInputEl.addEventListener("change", uploadSkillPackage);
loadProfile();
