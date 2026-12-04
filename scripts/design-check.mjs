#!/usr/bin/env node
/**
 * 새 도메인 폴더 ↔ 확정된 도메인 설계 대조.
 *
 * 규칙은 `.agents/DOMAIN_DESIGN.md`, 설계 문서 해석은 `scripts/lib/design.cjs`(훅과 공용).
 *
 * ## 왜 만들었나
 * 훅(agent-guard)이 확정 설계 없는 새 도메인 폴더에 대한 Write 를 막지만, Bash 로 만든 파일·훅이
 * 없는 도구(Copilot)·훅을 끈 PC 는 지나간다. 같은 판정을 에이전트 손이 닿지 않는 CI 에서 한 번 더 한다.
 *
 * ## 무엇을 보나
 *   - 설계 문서의 기계가 읽는 칸: 도메인 이름, 상태, 확정이면 승인(날짜 + 이름), 코드 위치(겹침 없음)
 *   - (--base) 기준 커밋에 없던 **새** 도메인 폴더를 확정된 설계가 선언했는가
 *
 * ## 안 보는 것
 *   - 설계가 좋은지, 승인을 정말 사람이 했는지 — PR 리뷰가 본다.
 *   - 설계 이전부터 있던 폴더 — 새로 생긴 것만 본다.
 *
 * ## 쓰는 법
 *   node scripts/design-check.mjs                    # 설계 문서 형식만
 *   node scripts/design-check.mjs --base <ref>       # PR: 새 도메인 폴더까지
 *   node scripts/design-check.mjs --selftest
 */

import { execSync } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import D from "./lib/design.cjs"

const ROOT = process.cwd()

/** 설계 목록의 형식 문제. */
export function designProblems(designs) {
  const out = []
  const seenDomain = new Map()
  const seenClaim = new Map()
  for (const d of designs) {
    const at = d.file + ": "
    if (!/^[a-z0-9][a-z0-9-]*$/.test(d.domain))
      out.push(at + "`- 도메인:` 은 영문 소문자·숫자·하이픈 이름이어야 합니다 (예: daily-report)")
    else if (seenDomain.has(d.domain))
      out.push(at + "도메인 `" + d.domain + "` 이 " + seenDomain.get(d.domain) + " 와 겹칩니다")
    else seenDomain.set(d.domain, d.file)
    if (!D.STATES.includes(d.state))
      out.push(at + "`- 상태:` 는 초안 또는 확정이어야 합니다 (지금: " + d.state + ")")
    if (D.isConfirmed(d) && !D.approved(d.approval))
      out.push(at + "확정된 설계에 `- 승인: YYYY-MM-DD 이름` 이 없습니다")
    if (d.claims.length === 0) out.push(at + "`- 코드 위치:` 가 비어 있습니다")
    for (const c of d.claims) {
      if (D.domainFolderOf(c) !== c)
        out.push(at + "코드 위치 `" + c + "` 는 도메인 폴더가 아닙니다 (양식의 주석 참고)")
      else if (seenClaim.has(c))
        out.push(at + "코드 위치 `" + c + "` 를 " + seenClaim.get(c) + " 도 선언했습니다")
      else seenClaim.set(c, d.file)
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

function main(args) {
  const baseAt = args.indexOf("--base")
  const base = baseAt >= 0 ? args[baseAt + 1] : null
  const designs = D.loadDesigns(ROOT)
  const errors = designProblems(designs)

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
  } else {
    console.log("note   --base 없이 실행 — 새 도메인 폴더 판정은 건너뜁니다")
  }

  for (const e of errors) console.log("ERROR  " + e)
  console.log(
    `design-check: 설계 ${designs.length}개(확정 ${designs.filter(D.isConfirmed).length}) · 오류 ${errors.length}`,
  )
  if (errors.length) {
    console.log(
      "고치는 법: /domain-design 으로 설계를 만들고 사용자가 확정합니다(.agents/DOMAIN_DESIGN.md)",
    )
    process.exit(1)
  }
}

async function selftest() {
  const assert = (await import("node:assert")).default
  const doc = (o) =>
    [
      `- 도메인: ${o.domain ?? "report"}`,
      `- 상태: ${o.state ?? "확정"}`,
      `- 승인: ${o.approval ?? "2026-12-04 홍길동"}`,
      `- 코드 위치: ${o.claims ?? "apps/web/app/features/report"}`,
    ].join("\n")
  const P = (o, f = "docs/domain-design/x.md") => D.parseDesign(f, doc(o))
  const d = P({})

  assert.strictEqual(d.domain, "report")
  assert.deepStrictEqual(d.claims, ["apps/web/app/features/report"])
  assert.ok(!D.isDesignFile("docs/domain-design/_template.md"))
  assert.ok(D.isDesignFile("docs/domain-design/report.md"))

  // 형식
  assert.deepStrictEqual(designProblems([d]), [])
  assert.deepStrictEqual(designProblems([P({ state: "초안", approval: "" })]), [])
  const has = (o, word) => designProblems([P(o)]).some((e) => e.includes(word))
  assert.ok(has({ approval: "(확정할 때 사람이 적는다)" }, "승인"))
  assert.ok(has({ state: "완료" }, "상태"))
  assert.ok(has({ domain: "일일보고" }, "도메인"))
  assert.ok(has({ claims: "apps/web/app/shared/ui" }, "도메인 폴더가 아닙니다"))
  assert.ok(has({ claims: "" }, "비어 있습니다"))
  const two = designProblems([P({}), P({ domain: "other" }, "docs/domain-design/y.md")])
  assert.ok(two.some((e) => e.includes("도 선언")))

  // 새 폴더
  const base = ["apps/web/app/features/auth/ui/login-form.tsx", "apps/web/app/entities/item/a.ts"]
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
  const un = unclaimedFolders(newDomainFolders(head, base), [d])
  assert.strictEqual(un.length, 1)
  assert.ok(un[0].startsWith("apps/web/app/features/billing"))
  const draft = unclaimedFolders(["apps/web/app/features/report"], [P({ state: "초안" })])
  assert.ok(draft[0].includes("확정 전"))

  console.log("design-check selftest OK")
}

if (process.argv.includes("--selftest")) await selftest()
else main(process.argv.slice(2))
