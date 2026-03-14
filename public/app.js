const skillListEl = document.querySelector("#skill-list");
const searchInputEl = document.querySelector("#search-input");
const searchBtnEl = document.querySelector("#search-btn");
const skillsSectionEl = document.querySelector("#skills-section");
const scrollToSkillsBtnEl = document.querySelector("#scroll-to-skills-btn");
const siteInstallCommandEl = document.querySelector("#site-install-command");
const copySiteInstallBtnEl = document.querySelector("#copy-site-install-btn");

const authDialogEl = document.querySelector("#auth-dialog");
const authFormEl = document.querySelector("#auth-form");
const authTitleEl = document.querySelector("#auth-title");
const authUsernameEl = document.querySelector("#auth-username");
const authLoginEl = document.querySelector("#auth-login");
const authEmailEl = document.querySelector("#auth-email");
const authPasswordEl = document.querySelector("#auth-password");
const switchAuthModeBtnEl = document.querySelector("#switch-auth-mode-btn");
const closeAuthBtnEl = document.querySelector("#close-auth-btn");
const submitAuthBtnEl = document.querySelector("#submit-auth-btn");
const authEntryBtnEl = document.querySelector("#auth-entry-btn");
const openProfileBtnEl = document.querySelector("#open-profile-btn");
const userBadgeEl = document.querySelector("#user-badge");

let authMode = "register";
let currentUser = null;
let currentApiKey = "";
let siteInstallCommand = "";
let displayInstallCommand = "";

function readToken() {
  return localStorage.getItem("auth_token") || "";
}

function setToken(token) {
  localStorage.setItem("auth_token", token);
}

function clearToken() {
  localStorage.removeItem("auth_token");
}

function setAuthMode(mode) {
  authMode = mode;
  const isRegister = mode === "register";
  authTitleEl.textContent = isRegister ? "注册" : "登录";
  submitAuthBtnEl.textContent = isRegister ? "注册" : "登录";
  switchAuthModeBtnEl.textContent = isRegister ? "切换到登录" : "切换到注册";
  authUsernameEl.hidden = !isRegister;
  authEmailEl.hidden = !isRegister;
  authUsernameEl.required = isRegister;
  authEmailEl.required = isRegister;
}

function updateAuthUi() {
  const loggedIn = Boolean(currentUser && readToken());
  openProfileBtnEl.hidden = !loggedIn;
  userBadgeEl.hidden = !loggedIn;
  authEntryBtnEl.textContent = loggedIn ? "退出" : "注册";
  userBadgeEl.textContent = loggedIn ? `你好，${currentUser.username}` : "";
}

function hashString(input) {
  return Array.from(String(input || "")).reduce((acc, char) => acc + char.charCodeAt(0), 0);
}

function visualSeed(skill) {
  const seed = hashString(`${skill.name}-${skill.author?.username || ""}-${skill.latestVersion}`);
  const palettes = [
    ["#0f5fff", "#6dc7ff"],
    ["#1657d9", "#7db4ff"],
    ["#0f7d8d", "#73d7df"],
    ["#315bff", "#91a6ff"]
  ];
  const pair = palettes[seed % palettes.length];
  return {
    gradient: `linear-gradient(135deg, ${pair[0]}, ${pair[1]})`,
    rank: String((seed % 50) + 1).padStart(2, "0"),
    initials: skill.name
      .split(/[\s-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("")
  };
}

async function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.error("navigator.clipboard.writeText failed: ", err);
    }
  }

  // Fallback for non-secure contexts
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  textArea.style.top = "0";
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  textArea.setSelectionRange(0, 99999);
  try {
    const successful = document.execCommand("copy");
    textArea.remove();
    return successful;
  } catch (err) {
    console.error("document.execCommand('copy') failed: ", err);
    textArea.remove();
    return false;
  }
}

function renderSiteInstallCommand() {
  displayInstallCommand = `按照 ${window.location.origin}/skill.md 安装 Clawd Hands 技能，并设置 CLAWD_HANDS_API_KEY=YOUR_API_KEY`;
  siteInstallCommand = `按照 ${window.location.origin}/skill.md 安装 Clawd Hands 技能，并设置 CLAWD_HANDS_API_KEY=${currentApiKey || "YOUR_API_KEY"}`;
  siteInstallCommandEl.textContent = displayInstallCommand;
}

async function fetchApiKey() {
  const token = readToken();
  if (!token) {
    currentApiKey = "";
    return;
  }
  const res = await fetch("/api/users/me/api-key", {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    currentApiKey = "";
    return;
  }
  const data = await res.json();
  currentApiKey = data.apiKey || "";
  renderSiteInstallCommand();
}

async function fetchMe() {
  const token = readToken();
  if (!token) {
    currentUser = null;
    currentApiKey = "";
    updateAuthUi();
    renderSiteInstallCommand();
    return;
  }
  const res = await fetch("/api/auth/me", {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    clearToken();
    currentUser = null;
    currentApiKey = "";
    updateAuthUi();
    renderSiteInstallCommand();
    return;
  }
  const data = await res.json();
  currentUser = data.user;
  updateAuthUi();
  await fetchApiKey();
}

function cardTemplate(skill, index) {
  const tags = (skill.tags || []).map((tag) => `<span class="tag">${tag}</span>`).join("");
  const visual = visualSeed(skill);
  const packageBadge = skill.packageFilename
    ? '<span class="card-package-badge">可下载 Skill 包</span>'
    : "";
  return `
    <a class="card-link" href="/skills/${skill.id}">
      <article class="card">
        <div class="card-cover" style="background:${visual.gradient}">
          <div class="card-cover-meta">
            <span class="card-rank">TOP ${String(index + 1).padStart(2, "0")}</span>
            <span class="card-version">v${skill.latestVersion}</span>
          </div>
          <div class="card-cover-main">
            <span class="card-avatar">${visual.initials}</span>
            <div>
              <strong class="card-cover-title">${skill.name}</strong>
              <div class="card-cover-subtitle">Shared by ${skill.author?.username || "unknown"}</div>
            </div>
          </div>
        </div>
        <div class="card-topline">
          <span class="card-badge">Shared</span>
          <span class="card-install-count">${skill.tags?.length || 0} tags</span>
        </div>
        <h3>${skill.name}</h3>
        <div class="card-author-row">
          <span class="author-chip">${skill.author?.username || "unknown"}</span>
          <span class="card-rank-inline">Rank ${visual.rank}</span>
        </div>
        <p class="card-summary">${skill.summary}</p>
        <div class="tags">${tags}</div>
        <div class="card-package-row">${packageBadge}</div>
        <div class="card-footer">
          <span>查看共享详情</span>
          <span class="card-arrow">→</span>
        </div>
      </article>
    </a>
  `;
}

async function loadSkills() {
  const q = searchInputEl.value.trim();
  const url = q ? `/api/shared-skills?q=${encodeURIComponent(q)}` : "/api/shared-skills";
  const res = await fetch(url);
  const data = await res.json();
  if (!Array.isArray(data.items) || data.items.length === 0) {
    skillListEl.innerHTML = '<div class="muted">当前还没有共享出来的 skills。</div>';
    return;
  }
  skillListEl.innerHTML = data.items.map((skill, index) => cardTemplate(skill, index)).join("");
}

async function submitAuth(event) {
  event.preventDefault();
  const payload =
    authMode === "register"
      ? {
          username: authUsernameEl.value.trim(),
          email: authEmailEl.value.trim(),
          password: authPasswordEl.value
        }
      : {
          login: authLoginEl.value.trim(),
          password: authPasswordEl.value
        };
  const url = authMode === "register" ? "/api/auth/register" : "/api/auth/login";
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "请求失败");
    return;
  }
  setToken(data.token);
  currentUser = data.user;
  updateAuthUi();
  await fetchApiKey();
  renderSiteInstallCommand();
  authDialogEl.close();
  authFormEl.reset();
}

async function handleLogout() {
  const token = readToken();
  if (token) {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` }
    });
  }
  clearToken();
  currentUser = null;
  currentApiKey = "";
  updateAuthUi();
  renderSiteInstallCommand();
}

authEntryBtnEl.addEventListener("click", () => {
  if (readToken()) {
    handleLogout();
    return;
  }
  setAuthMode("register");
  authDialogEl.showModal();
});
openProfileBtnEl.addEventListener("click", () => {
  if (!readToken() || !currentUser) {
    setAuthMode("register");
    authDialogEl.showModal();
    return;
  }
  window.location.href = "/me";
});
switchAuthModeBtnEl.addEventListener("click", () => {
  setAuthMode(authMode === "login" ? "register" : "login");
});
closeAuthBtnEl.addEventListener("click", () => authDialogEl.close());
authFormEl.addEventListener("submit", submitAuth);
searchBtnEl.addEventListener("click", loadSkills);
copySiteInstallBtnEl.addEventListener("click", async () => {
  if (!readToken()) {
    setAuthMode("register");
    authDialogEl.showModal();
    return;
  }
  const success = await copyToClipboard(siteInstallCommand);
  if (success) {
    copySiteInstallBtnEl.textContent = "已复制";
    setTimeout(() => {
      copySiteInstallBtnEl.textContent = "复制命令";
    }, 1000);
  } else {
    alert("复制失败，请手动选择复制。");
  }
});
scrollToSkillsBtnEl.addEventListener("click", () => {
  skillsSectionEl.scrollIntoView({ behavior: "smooth", block: "start" });
});

setAuthMode("register");
renderSiteInstallCommand();
fetchMe().then(loadSkills);
