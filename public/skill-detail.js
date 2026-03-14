const markdownRootEl = document.querySelector("#markdown-root");
const skillMetaEl = document.querySelector("#skill-meta");
const skillPackageMetaEl = document.querySelector("#skill-package-meta");
const skillTitleEl = document.querySelector("#skill-title");
const downloadSkillBtnEl = document.querySelector("#download-skill-btn");
let currentSkill = null;

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replaceAll("\r\n", "\n").split("\n");
  const html = [];
  let inCode = false;
  let inList = false;
  let paragraphLines = [];

  function flushParagraph() {
    if (paragraphLines.length > 0) {
      html.push(`<p>${escapeHtml(paragraphLines.join(" "))}</p>`);
      paragraphLines = [];
    }
  }

  function closeList() {
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
  }

  for (const line of lines) {
    if (line.startsWith("```")) {
      flushParagraph();
      closeList();
      if (!inCode) {
        inCode = true;
        html.push("<pre><code>");
      } else {
        inCode = false;
        html.push("</code></pre>");
      }
      continue;
    }

    if (inCode) {
      html.push(`${escapeHtml(line)}\n`);
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      closeList();
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${escapeHtml(heading[2])}</h${level}>`);
      continue;
    }

    const listItem = line.match(/^[-*]\s+(.*)$/);
    if (listItem) {
      flushParagraph();
      if (!inList) {
        inList = true;
        html.push("<ul>");
      }
      html.push(`<li>${escapeHtml(listItem[1])}</li>`);
      continue;
    }

    paragraphLines.push(line.trim());
  }

  flushParagraph();
  closeList();
  if (inCode) {
    html.push("</code></pre>");
  }

  return html.join("");
}

function formatDateTime(value) {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString("zh-CN", { hour12: false });
}

async function loadSkillDetail() {
  const skillId = window.location.pathname.split("/").pop();
  const res = await fetch(`/api/skills/${skillId}`);
  if (!res.ok) {
    skillTitleEl.textContent = "Skill not found";
    markdownRootEl.textContent = "Skill not found.";
    downloadSkillBtnEl.disabled = true;
    return;
  }
  const data = await res.json();
  const skill = data.skill;
  currentSkill = skill;
  skillTitleEl.textContent = skill.name || "Untitled Skill";
  skillMetaEl.textContent = `${skill.name} · by ${skill.author?.username || "unknown"} · v${skill.latestVersion}`;
  skillPackageMetaEl.textContent = skill.packageFilename
    ? `包文件: ${skill.packageFilename} · 上传时间: ${formatDateTime(skill.packageUploadedAt)}`
    : "包文件: 暂无";
  markdownRootEl.innerHTML = renderMarkdown(skill.readmeMarkdown || `# ${skill.name}\n\n${skill.summary || ""}`);
  downloadSkillBtnEl.disabled = !skill.packagePath;
  if (!skill.packagePath) {
    downloadSkillBtnEl.textContent = "暂无可下载 Skill 包";
  }
}

function downloadSkillMarkdown() {
  if (!currentSkill || !currentSkill.id) {
    return;
  }
  window.location.href = `/api/shared-skills/${currentSkill.id}/download`;
}

downloadSkillBtnEl.addEventListener("click", downloadSkillMarkdown);
loadSkillDetail();
