#!/usr/bin/env node
/**
 * 도메인 설계 ↔ 코드 대조.
 *
 * `docs/domain-design/*.md`(사람이 확정한 설계)와 실제 코드·마이그레이션이 맞는지 본다.
 * 규칙은 `.agents/DOMAIN_DESIGN.md`, 설계 문서 해석은 `scripts/lib/design.cjs`(훅과 공용).
 *
 * ## 왜 만들었나
 * 비전공자는 설계를 건너뛰고 바로 코딩을 시킨다. 훅(agent-guard)이 에이전트의 Write 를 막지만,
 * Bash 로 만든 파일·훅이 없는 도구(Copilot 등)·훅을 끈 PC 는 지나간다. 에이전트 손이 닿지 않는
 * CI 가 마지막 방어선이다. erd-check(ERD ↔ FK)와 같은 생각이다 — 사람이 쓴 정리본이 코드와
 * 어긋나도 아무것도 실패하지 않으면 정리본은 금세 거짓이 된다.
 *
 * ## 무엇을 보나
 * 실패(error):
 *   - 설계 문서 형식: 도메인 이름·상태·코드 위치, 확정이면 승인(날짜 + 이름), 처리 칸의 형식
 *   - 같은 도메인 이름이나 같은 코드 위치를 두 설계가 선언
 *   - (--base) 이번 변경에서 **새로 생긴** 도메인 폴더가 확정된 설계에 선언돼 있지 않음
 *   - (--base) 이번 변경에서 새로 생긴 마이그레이션에 `-- design: <확정된 도메인>` 이 없음
 *   - 확정 설계의 코드가 이미 있는데(구현 시작) 설계에 적은 `rpc:<함수>` 가 마이그레이션에 없음
 * 경고(warning, 실패 아님):
 *   - 도메인 폴더의 파일 하나에서 DB 쓰기를 2번 이상 하는데 `.rpc(` 도 `TX-EXCEPTION` 도 없음
 *     (부분 커밋 위험 — `.agents/data/TRANSACTION.md`. 휴리스틱이라 실패시키지 않는다)
 *
 * ## 안 보는 것
 *   - 설계가 **좋은지**. 경계를 잘 그었는지는 사람과 리뷰가 본다.
 *   - 승인을 정말 사람이 적었는지. 훅이 승인 프롬프트를 띄우지만 CI 는 글자만 본다 — PR 리뷰가 본다.
 *   - 설계 이전부터 있던 폴더. --base 와 비교해 새로 생긴 것만 본다.
 *
 * ## 쓰는 법
 *   node scripts/design-check.mjs                     # 형식·RPC 대조 (새 폴더 판정 없음)
 *   node scripts/design-check.mjs --base origin/main  # PR: 기준 커밋에 없던 폴더·마이그레이션도 본다
 *   node scripts/design-check.mjs --selftest
 */

import { execSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import D from "./lib/design.cjs"

const ROOT = process.cwd()

// ── 판정 (순수 함수 — selftest 대상) ───────────────────────────────────────

/** 설계 목록의 형식 문제. */
export function designProblems(designs) {
  const out = []
  const seenDomain = new Map()
  const seenClaim = new Map()
  for (const d of designs) {
    const at = d.file + ": "
    if (!/^[a-z0-9][a-z0-9-]*$/.test(d.domain))
      out.push(at + "`- 도메인:` 은 영문 소문자·숫자·하이픈 이름이어야 합니다 (예: daily-report)")
    if (!D.STATES.includes(d.state))
      out.push(
        at + "`- 상태:` 는 " + D.STATES.join(" | ") + " 중 하나여야 합니다 (지금: " + d.state + ")",
      )
    if (D.isConfirmed(d) && !D.approved(d.approval))
      out.push(at + "확정된 설계에 `- 승인: YYYY-MM-DD 이름` 이 없습니다")
    if (d.claims.length === 0) out.push(at + "`- 코드 위치:` 가 비어 있습니다")
    for (const c of d.claims) {
      if (D.domainFolderOf(c) !== c)
        out.push(
          at +
            "코드 위치 `" +
            c +
            "` 는 도메인 폴더가 아닙니다 (apps/web/app/features/<이름>, apps/web/app/entities/<이름>, apps/<앱>/src/domains/<이름>)",
        )
      if (seenClaim.has(c))
        out.push(at + "코드 위치 `" + c + "` 를 " + seenClaim.get(c) + " 도 선언했습니다")
      else seenClaim.set(c, d.file)
    }
    if (d.domain) {
      if (seenDomain.has(d.domain))
        out.push(at + "도메인 `" + d.domain + "` 이 " + seenDomain.get(d.domain) + " 와 겹칩니다")
      else seenDomain.set(d.domain, d.file)
    }
    if (d.atomic === null)
      out.push(at + "`## 한 번에 끝나야 하는 작업` 절이 없습니다 (없으면 표에 `없음` 한 줄)")
    for (const row of d.atomic || []) {
      if (row.name === "없음") continue
      if (!D.parseHandling(row.handling))
        out.push(
          at +
            "작업 `" +
            row.name +
            "` 의 처리 칸은 `rpc:<함수명>` | `TX-EXCEPTION: <이유>` | `단일 쓰기` 중 하나여야 합니다 (지금: " +
            row.handling +
            ")",
        )
    }
  }
  return out
}

/** 지금 있는 도메인 폴더 중 기준 커밋(baseFiles)에 파일이 하나도 없던 것. */
export function newDomainFolders(headFolders, baseFiles) {
  const before = new Set(baseFiles.map(D.domainFolderOf).filter(Boolean))
  return headFolders.filter((f) => !before.has(f))
}

/** 새 도메인 폴더 중 확정된 설계가 선언하지 않은 것. */
export function unclaimedFolders(folders, designs) {
  return folders
    .map((f) => ({ folder: f, owners: D.claimants(designs, f) }))
    .filter(({ owners }) => !owners.some(D.isConfirmed))
    .map(
      ({ folder, owners }) =>
        folder +
        (owners.length ? " — 설계 " + owners[0].file + " 가 확정 전" : " — 선언한 설계 없음"),
    )
}

/** 새 마이그레이션의 `-- design:` 문제. */
export function migrationProblem(file, sql, designs) {
  const m = D.MIGRATION_DESIGN.exec(sql)
  if (!m) return file + " — 첫머리에 `-- design: <도메인>` 주석이 없습니다"
  if (!designs.some((d) => d.domain === m[1] && D.isConfirmed(d)))
    return file + " — 설계 `" + m[1] + "` 가 없거나 확정 전입니다"
  return null
}

/** 구현이 시작된(코드 위치가 하나라도 있는) 확정 설계의 rpc 중 마이그레이션에 없는 것. */
export function missingRpcs(designs, migrationSql, folderExists) {
  const out = []
  for (const d of designs) {
    if (!D.isConfirmed(d) || !d.claims.some(folderExists)) continue
    for (const row of d.atomic || []) {
      const h = D.parseHandling(row.handling)
      if (h?.kind !== "rpc") continue
      const re = new RegExp('function\\s+(?:(?:public|"public")\\.)?"?' + h.name + '"?\\s*\\(', "i")
      if (!re.test(migrationSql))
        out.push(
          d.file +
            ": 작업 `" +
            row.name +
            "` 의 RPC `" +
            h.name +
            "` 가 supabase/migrations/ 에 없습니다",
        )
    }
  }
  return out
}

const WRITE_CALL = /\.(?:insert|update|upsert|delete)\s*\(/g

/** 파일 하나에서 DB 쓰기를 여러 번 하는데 RPC·예외 표시가 없으면 경고 문구를. */
export function multiWriteWarning(file, src) {
  if (/\.test\.|\.spec\./.test(file)) return null
  const n = (src.match(WRITE_CALL) || []).length
  if (n < 2 || /\.rpc\s*\(/.test(src) || /TX-EXCEPTION/.test(src)) return null
  return (
    file +
    " — DB 쓰기 " +
    n +
    "번, RPC·TX-EXCEPTION 없음 (부분 커밋 위험, .agents/data/TRANSACTION.md)"
  )
}

// ── 저장소 읽기 ─────────────────────────────────────────────────────────────

const isDir = (p) => existsSync(p) && statSync(p).isDirectory()
const children = (p) => (isDir(p) ? readdirSync(p).filter((n) => isDir(join(p, n))) : [])

function headDomainFolders() {
  const out = []
  for (const kind of ["features", "entities"])
    for (const n of children(join(ROOT, "apps/web/app", kind)))
      out.push(`apps/web/app/${kind}/${n}`)
  for (const app of children(join(ROOT, "apps")))
    for (const n of children(join(ROOT, "apps", app, "src/domains")))
      out.push(`apps/${app}/src/domains/${n}`)
  return out
}

function walk(dir, acc = []) {
  if (!isDir(dir)) return acc
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (isDir(p)) walk(p, acc)
    else acc.push(p)
  }
  return acc
}

const MIG_DIR = "supabase/migrations"
const migrations = () =>
  isDir(join(ROOT, MIG_DIR))
    ? readdirSync(join(ROOT, MIG_DIR)).filter((f) => f.endsWith(".sql"))
    : []

function main(args) {
  const baseAt = args.indexOf("--base")
  const base = baseAt >= 0 ? args[baseAt + 1] : null
  const designs = D.loadDesigns(ROOT)
  const errors = [...designProblems(designs)]
  const warnings = []

  if (base) {
    let baseFiles
    try {
      baseFiles = execSync(`git ls-tree -r --name-only ${base}`, {
        encoding: "utf8",
        maxBuffer: 64 << 20,
      })
        .split("\n")
        .filter(Boolean)
    } catch {
      console.error(`ERROR  기준 커밋 ${base} 를 읽을 수 없습니다 (git fetch 했는지 확인)`)
      process.exit(1)
    }
    for (const p of unclaimedFolders(newDomainFolders(headDomainFolders(), baseFiles), designs))
      errors.push("새 도메인 폴더 " + p)
    const baseSet = new Set(baseFiles)
    for (const f of migrations()) {
      const rel = `${MIG_DIR}/${f}`
      if (baseSet.has(rel)) continue
      const p = migrationProblem(rel, readFileSync(join(ROOT, rel), "utf8"), designs)
      if (p) errors.push("새 마이그레이션 " + p)
    }
  } else {
    console.log("note   --base 없이 실행 — 새 도메인 폴더·새 마이그레이션 판정은 건너뜁니다")
  }

  const allSql = migrations()
    .map((f) => readFileSync(join(ROOT, MIG_DIR, f), "utf8"))
    .join("\n")
  errors.push(...missingRpcs(designs, allSql, (c) => isDir(join(ROOT, c))))

  for (const folder of headDomainFolders())
    for (const abs of walk(join(ROOT, folder))) {
      if (!/\.(?:ts|tsx)$/.test(abs)) continue
      const rel = abs.slice(ROOT.length + 1).replace(/\\/g, "/")
      const w = multiWriteWarning(rel, readFileSync(abs, "utf8"))
      if (w) warnings.push(w)
    }

  for (const w of warnings) console.log("warn   " + w)
  for (const e of errors) console.log("ERROR  " + e)
  console.log(
    `design-check: 설계 ${designs.length}개(확정 ${designs.filter(D.isConfirmed).length}) · 오류 ${errors.length} · 경고 ${warnings.length}`,
  )
  if (errors.length) {
    console.log(
      "고치는 법: 설계가 없거나 확정 전이면 /domain-design 으로 만들고 사용자가 확정합니다. RPC 가 없으면 마이그레이션에 함수를 추가하거나 설계의 처리 칸을 고칩니다(.agents/DOMAIN_DESIGN.md 4~5장)",
    )
    process.exit(1)
  }
}

// ── 자체 점검 ───────────────────────────────────────────────────────────────

async function selftest() {
  const assert = (await import("node:assert")).default
  const doc = (o) =>
    [
      "# 도메인 설계: 시험",
      "",
      `- 도메인: ${o.domain ?? "report"}`,
      `- 상태: ${o.state ?? "확정"}`,
      `- 승인: ${o.approval ?? "2026-12-04 홍길동"}`,
      `- 코드 위치: ${o.claims ?? "apps/web/app/features/report"}`,
      "",
      "## 한 번에 끝나야 하는 작업",
      "",
      "| 작업 | 함께 바뀌는 것 | 중간에 멈추면 생기는 손해 | 처리 |",
      "| --- | --- | --- | --- |",
      ...(o.rows ?? [
        "| 보고서 제출 | 보고서 상태, 결재 요청 | 제출됐는데 결재자가 모름 | `rpc:submit_report` |",
      ]),
      "",
      "## 나중에 해도 되는 작업",
      "",
    ].join("\n")
  const P = (o, f = "docs/domain-design/x.md") => D.parseDesign(f, doc(o))

  // 해석
  const d = P({})
  assert.strictEqual(d.domain, "report")
  assert.deepStrictEqual(d.claims, ["apps/web/app/features/report"])
  assert.deepStrictEqual(D.parseHandling(d.atomic[0].handling), {
    kind: "rpc",
    name: "submit_report",
  })
  assert.deepStrictEqual(D.parseHandling("TX-EXCEPTION: 로그만 남김"), {
    kind: "exception",
    reason: "로그만 남김",
  })
  assert.deepStrictEqual(D.parseHandling("단일 쓰기"), { kind: "single" })
  assert.strictEqual(D.parseHandling("나중에"), null)
  assert.ok(!D.isDesignFile("docs/domain-design/README.md"))
  assert.ok(!D.isDesignFile("docs/domain-design/_template.md"))
  assert.ok(D.isDesignFile("docs/domain-design/report.md"))

  // 형식
  assert.deepStrictEqual(designProblems([d]), [])
  assert.ok(
    designProblems([P({ approval: "(확정할 때 사람이 적는다)" })]).some((e) => e.includes("승인")),
  )
  assert.deepStrictEqual(designProblems([P({ state: "초안", approval: "" })]), [])
  assert.ok(designProblems([P({ state: "완료" })]).some((e) => e.includes("상태")))
  assert.ok(designProblems([P({ domain: "일일보고" })]).some((e) => e.includes("도메인")))
  assert.ok(
    designProblems([P({ claims: "apps/web/app/shared/ui" })]).some((e) =>
      e.includes("도메인 폴더가 아닙니다"),
    ),
  )
  assert.ok(
    designProblems([P({ rows: ["| 제출 | a | b | 나중에 |"] })]).some((e) => e.includes("처리 칸")),
  )
  assert.deepStrictEqual(designProblems([P({ rows: ["| 없음 | | | |"] })]), [])
  assert.ok(
    designProblems([P({}), P({ domain: "other" }, "docs/domain-design/y.md")]).some((e) =>
      e.includes("도 선언"),
    ),
  )
  assert.ok(
    designProblems([
      D.parseDesign(
        "docs/domain-design/z.md",
        "- 도메인: z\n- 상태: 초안\n- 코드 위치: apps/web/app/features/z\n",
      ),
    ]).some((e) => e.includes("한 번에 끝나야")),
  )

  // 새 폴더
  const base = [
    "apps/web/app/features/auth/ui/login-form.tsx",
    "apps/web/app/entities/item/model/a.ts",
  ]
  const head = [
    "apps/web/app/features/auth",
    "apps/web/app/entities/item",
    "apps/web/app/features/report",
    "apps/web/app/features/billing",
  ]
  assert.deepStrictEqual(newDomainFolders(head, base), [
    "apps/web/app/features/report",
    "apps/web/app/features/billing",
  ])
  const un = unclaimedFolders(
    ["apps/web/app/features/report", "apps/web/app/features/billing"],
    [d],
  )
  assert.strictEqual(un.length, 1)
  assert.ok(un[0].startsWith("apps/web/app/features/billing"))
  assert.ok(
    unclaimedFolders(["apps/web/app/features/report"], [P({ state: "초안" })])[0].includes(
      "확정 전",
    ),
  )

  // 마이그레이션
  assert.ok(migrationProblem("m.sql", "create table t();", [d]))
  assert.ok(migrationProblem("m.sql", "-- design: nope\ncreate table t();", [d]))
  assert.strictEqual(
    migrationProblem("m.sql", "-- 보고서\n-- design: report\ncreate table t();", [d]),
    null,
  )

  // RPC
  const sql = "create or replace function public.submit_report(p_id uuid) returns void"
  assert.deepStrictEqual(
    missingRpcs([d], sql, () => true),
    [],
  )
  assert.strictEqual(missingRpcs([d], "", () => true).length, 1)
  assert.deepStrictEqual(
    missingRpcs([d], "", () => false),
    [],
  ) // 구현 전이면 아직 요구하지 않는다
  assert.deepStrictEqual(
    missingRpcs([P({ state: "초안" })], "", () => true),
    [],
  )

  // 여러 번 쓰기
  const two = "await db.from('a').insert(x)\nawait db.from('b').update(y)"
  assert.ok(multiWriteWarning("a.repository.ts", two))
  assert.strictEqual(
    multiWriteWarning("a.repository.ts", "// TX-EXCEPTION: 감사 로그\n" + two),
    null,
  )
  assert.strictEqual(multiWriteWarning("a.repository.ts", "await db.rpc('f')\n" + two), null)
  assert.strictEqual(multiWriteWarning("a.test.ts", two), null)
  assert.strictEqual(multiWriteWarning("a.ts", "await db.from('a').insert(x)"), null)

  console.log("design-check selftest OK")
}

if (process.argv.includes("--selftest")) await selftest()
else main(process.argv.slice(2))
