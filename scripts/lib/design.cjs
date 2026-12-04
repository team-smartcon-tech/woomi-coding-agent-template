"use strict"

// 도메인 설계 문서(docs/domain-design/*.md) 읽기 — agent-guard(훅)와 design-check(CI)가 같이 쓴다.
// 판정을 두 곳에 따로 두면 훅과 CI 가 조용히 어긋난다(agent-guard.cjs 머리말의 교훈) — 그래서 한 파일이다.
// 규칙은 .agents/DOMAIN_DESIGN.md. 기계가 읽는 칸은 머리말 네 줄뿐이다:
//   `- 도메인:` `- 상태:` `- 승인:` `- 코드 위치:`

const fs = require("fs")
const path = require("path")

const DESIGN_DIR = "docs/domain-design"

// 새 도메인 폴더로 보는 자리. 백엔드를 어디에 두든(같은 Worker 안 Hono / loader·action / 별도 worker)
// 걸리도록 세 곳을 다 본다. 설계가 `코드 위치` 에 여러 폴더를 적어 소유를 선언한다.
const DOMAIN_ROOTS = [
  /^(apps\/web\/app\/features\/[^/]+)(?:\/|$)/,
  /^(apps\/web\/app\/entities\/[^/]+)(?:\/|$)/,
  /^(apps\/[^/]+\/src\/domains\/[^/]+)(?:\/|$)/,
]

const STATES = ["초안", "확정"]

/** 저장소 루트 기준 경로로 바꾼다. 훅 payload 는 절대경로·역슬래시로 온다. */
function toRel(p, root = process.cwd()) {
  // Git Bash·MSYS 는 `C:\x` 를 `/c/x` 로 준다. 드라이브 표기를 맞춰야 앞부분을 떼어 낼 수 있다.
  const norm = (x) =>
    String(x || "")
      .replace(/\\/g, "/")
      .replace(/^\/([a-zA-Z])\//, "$1:/")
  let s = norm(p)
  const r = norm(root).replace(/\/$/, "")
  if (s.toLowerCase().startsWith(r.toLowerCase() + "/")) s = s.slice(r.length + 1)
  return s.replace(/^\.\//, "")
}

/** 경로가 도메인 폴더 안이면 그 도메인 폴더(`apps/web/app/features/x`)를, 아니면 null. */
function domainFolderOf(rel) {
  for (const re of DOMAIN_ROOTS) {
    const m = re.exec(rel)
    if (m) return m[1]
  }
  return null
}

/** 설계 파일인가. `_` 로 시작하는 파일(양식)과 README 는 아니다. */
const isDesignFile = (rel) =>
  new RegExp("^" + DESIGN_DIR + "/[^/_][^/]*\\.md$").test(rel) && !/\/README\.md$/i.test(rel)

function field(md, name) {
  const m = new RegExp("^\\s*-\\s*" + name + "\\s*:\\s*(.*)$", "m").exec(md)
  return m ? m[1].trim() : null
}

function parseDesign(file, md) {
  return {
    file,
    domain: (field(md, "도메인") || "").replace(/`/g, ""),
    state: field(md, "상태") || "",
    approval: field(md, "승인") || "",
    claims: (field(md, "코드 위치") || "")
      .split(",")
      .map((s) => s.replace(/`/g, "").trim().replace(/\/$/, ""))
      .filter(Boolean),
  }
}

/** 승인 칸이 사람이 적은 값인가 — `YYYY-MM-DD 이름`. 양식의 안내문 그대로면 빈 것으로 본다. */
const approved = (s) => /^\d{4}-\d{2}-\d{2}\s+\S/.test(String(s || "").trim())

const isConfirmed = (d) => d.state === "확정"

function loadDesigns(root = process.cwd()) {
  const dir = path.join(root, DESIGN_DIR)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .map((f) => DESIGN_DIR + "/" + f)
    .filter(isDesignFile)
    .map((rel) => parseDesign(rel, fs.readFileSync(path.join(root, rel), "utf8")))
}

/** 이 도메인 폴더를 소유한다고 선언한 설계들. */
function claimants(designs, folder) {
  return designs.filter((d) => d.claims.some((c) => folder === c || folder.startsWith(c + "/")))
}

module.exports = {
  DESIGN_DIR,
  STATES,
  toRel,
  domainFolderOf,
  isDesignFile,
  parseDesign,
  approved,
  isConfirmed,
  loadDesigns,
  claimants,
}
