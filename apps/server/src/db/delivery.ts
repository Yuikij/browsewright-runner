import type { DatabaseSync } from "node:sqlite"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { validateAgainstFields, type TestCase } from "@browsewright/shared"
import { getTestCase } from "./repositories/testCases.js"
import { getScript } from "./repositories/scripts.js"

export function deliverySchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE case_releases (
      case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, snapshot TEXT NOT NULL, run_id TEXT NOT NULL,
      source_revision INTEGER, created_at TEXT NOT NULL, PRIMARY KEY(case_id,revision)
    );
    CREATE TABLE run_checks (
      run_id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL, managed INTEGER NOT NULL, revision INTEGER, request_key TEXT UNIQUE, input_hash TEXT
    );
    CREATE INDEX checks_by_case ON run_checks(case_id, fingerprint);
    CREATE TABLE agent_grants (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      digest TEXT UNIQUE NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL, revoked_at TEXT
    );
    CREATE TABLE agent_proposals (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
      grant_id TEXT NOT NULL, base_id TEXT, code TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE ops_events (
      id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      actor TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX events_by_project ON ops_events(project_id, id DESC);
    CREATE TABLE plan_fires (
      plan_id TEXT NOT NULL REFERENCES schedule_triggers(id) ON DELETE CASCADE,
      target TEXT NOT NULL, state TEXT NOT NULL, run_id TEXT, reviewed_at TEXT,
      PRIMARY KEY(plan_id,target)
    );
  `)
}
export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode })
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex")
const now = () => new Date().toISOString()
const select = (c: TestCase) => ({
  id: c.id,
  projectId: c.projectId,
  caseCode: c.caseCode,
  purpose: c.purpose,
  latestScriptId: c.latestScriptId,
  dependencyCaseIds: c.dependencyCaseIds,
  contract: c.contract,
  authProfileId: c.authProfileId,
  url: c.url,
  needsStealth: c.needsStealth,
})
type Item = ReturnType<typeof select>
type Snapshot = { root: Item; dependencies: Item[] }
export type Release = { revision: number; snapshot: Snapshot }
export type Scope = "inspect" | "operate" | "propose" | "published" | "workspace"
export type Grant = { id: string; projectId: string; scope: Scope }
export class Delivery {
  constructor(private sql: DatabaseSync) {}
  private atomic<T>(fn: () => T) {
    this.sql.exec("BEGIN IMMEDIATE")
    try {
      const result = fn()
      this.sql.exec("COMMIT")
      return result
    } catch (e) {
      this.sql.exec("ROLLBACK")
      throw e
    }
  }
  event(project: string, actor: string, action: string, subject: string) {
    this.sql
      .prepare("INSERT INTO ops_events(project_id,actor,action,subject,created_at) VALUES(?,?,?,?,?)")
      .run(project, actor, action, subject, now())
  }
  requireCase(project: string, id: string) {
    const c = getTestCase(this.sql, id)
    if (!c || c.projectId !== project) fail(404, "Case not found")
    return c
  }
  private snapshot(c: TestCase): Snapshot {
    const done = new Set<string>()
    const stack = new Set<string>()
    const dependencies: Item[] = []
    const visit = (item: TestCase) => {
      if (stack.has(item.id)) fail(409, "Circular dependency")
      if (done.has(item.id)) return
      stack.add(item.id)
      for (const dep of item.dependencyCaseIds ?? []) visit(this.requireCase(c.projectId, dep))
      stack.delete(item.id)
      done.add(item.id)
      if (item.id !== c.id) dependencies.push(select(item))
    }
    visit(c)
    return { root: select(c), dependencies }
  }
  private validate(snapshot: Snapshot) {
    for (const c of [snapshot.root, ...snapshot.dependencies]) {
      this.requireCase(snapshot.root.projectId, c.id)
      if (!c.latestScriptId || getScript(this.sql, c.latestScriptId)?.testCaseId !== c.id)
        fail(409, "Missing release script")
    }
  }
  current(id: string, revision?: number): Release | undefined {
    const row =
      revision === undefined
        ? this.sql
            .prepare("SELECT revision,snapshot FROM case_releases WHERE case_id=? ORDER BY revision DESC LIMIT 1")
            .get(id)
        : this.sql
            .prepare("SELECT revision,snapshot FROM case_releases WHERE case_id=? AND revision=?")
            .get(id, revision)
    if (row) return { revision: Number(row.revision), snapshot: JSON.parse(String(row.snapshot)) }
  }
  live(c: TestCase, release = this.current(c.id)) {
    if (!release) return c
    const root = release.snapshot.root
    if (root.projectId !== c.projectId || root.id !== c.id) fail(409, "Release does not belong to this case")
    return {
      ...c,
      ...root,
      contract: root.contract,
      url: root.url,
      needsStealth: root.needsStealth,
      authProfileId: root.authProfileId,
    }
  }
  dependency(release: Release, id: string) {
    const item = release.snapshot.dependencies.find((d) => d.id === id)
    if (!item) fail(409, "Missing pinned dependency")
    return {
      ...this.requireCase(release.snapshot.root.projectId, id),
      ...item,
      authProfileId: item.authProfileId,
      url: item.url,
      needsStealth: item.needsStealth,
    }
  }
  invocation(scope: string, key: string, caseId: string, payload: unknown) {
    const requestKey = digest(JSON.stringify([scope, caseId, key]))
    const inputHash = digest(JSON.stringify(payload))
    const row = this.sql.prepare("SELECT run_id,input_hash FROM run_checks WHERE request_key=?").get(requestKey)
    return {
      requestKey,
      inputHash,
      conflict: !!row && row.input_hash !== inputHash,
      previous: row ? String(row.run_id) : undefined,
    }
  }
  record(
    id: string,
    root: TestCase,
    deps: TestCase[],
    managed: boolean,
    revision?: number,
    invocation?: { requestKey: string; inputHash: string },
  ) {
    const fp = digest(JSON.stringify({ root: select(root), dependencies: deps.map(select) }))
    this.sql
      .prepare("INSERT INTO run_checks VALUES(?,?,?,?,?,?,?)")
      .run(
        id,
        root.id,
        fp,
        Number(managed),
        revision ?? null,
        invocation?.requestKey ?? null,
        invocation?.inputHash ?? null,
      )
  }
  managed(id: string) {
    return !!this.sql.prepare("SELECT 1 FROM run_checks WHERE run_id=? AND managed=1").get(id)
  }
  private evidence(snapshot: Snapshot) {
    const row = this.sql
      .prepare(
        `SELECT r.id,r.status,r.api_result FROM run_checks c JOIN runs r ON r.id=c.run_id
      WHERE c.case_id=? AND c.fingerprint=? AND r.project_id=? AND r.script_id=? AND r.parent_run_id IS NULL AND r.run_type='step'
      ORDER BY r.started_at DESC LIMIT 1`,
      )
      .get(
        snapshot.root.id,
        digest(JSON.stringify(snapshot)),
        snapshot.root.projectId,
        snapshot.root.latestScriptId ?? null,
      )
    if (!row || row.status !== "passed") return null
    const contract = snapshot.root.contract
    if (contract && !validateAgainstFields(contract.response, JSON.parse(String(row.api_result ?? "{}"))).ok)
      return null
    return String(row.id)
  }
  versions(project: string, id: string) {
    const c = this.requireCase(project, id)
    const versions = this.sql
      .prepare(
        `SELECT revision,source_revision AS sourceRevision,created_at AS createdAt,run_id AS runId,
      json_extract(snapshot,'$.root.latestScriptId') AS scriptId FROM case_releases WHERE case_id=? ORDER BY revision DESC`,
      )
      .all(id)
    const proposals = this.sql
      .prepare(
        "SELECT id,base_id AS baseId,code,summary,created_at AS createdAt FROM agent_proposals WHERE case_id=? ORDER BY created_at DESC",
      )
      .all(id)
    let verified: string | null = null
    try {
      verified = this.evidence(this.snapshot(c))
    } catch (e) {
      if (!(e instanceof Error && "statusCode" in e)) throw e
    }
    return { versions, proposals, verified, latestScriptId: c.latestScriptId ?? null }
  }
  publish(
    project: string,
    id: string,
    actor: string,
    change: { expectedRevision: number; runId?: string; restore?: number },
  ) {
    return this.atomic(() => {
      const c = this.requireCase(project, id)
      const previous = this.current(id)
      if ((previous?.revision ?? 0) !== change.expectedRevision) fail(409, "Release changed. Refresh before editing.")
      const source = change.restore ? this.current(id, change.restore) : undefined
      if (change.restore && !source) fail(404, "Revision not found")
      const snap = source?.snapshot ?? this.snapshot(c)
      this.validate(snap)
      const runId = source
        ? this.sql.prepare("SELECT run_id FROM case_releases WHERE case_id=? AND revision=?").get(id, source.revision)
            ?.run_id
        : this.evidence(snap)
      if (!runId || (!source && runId !== change.runId))
        fail(409, "Run the current script successfully before publishing")
      const revision = change.expectedRevision + 1
      this.sql
        .prepare("INSERT INTO case_releases VALUES(?,?,?,?,?,?)")
        .run(id, revision, JSON.stringify(snap), runId, source?.revision ?? null, now())
      this.event(project, actor, source ? "rollback" : "publish", id + "@" + revision)
      return { revision }
    })
  }
  issue(project: string, scope: Scope, actor: string) {
    const id = randomUUID(),
      token = "bw_" + randomBytes(32).toString("base64url")
    const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString()
    this.sql
      .prepare("INSERT INTO agent_grants VALUES (?,?,?,?,?,?,NULL)")
      .run(id, project, digest(token), scope, now(), expiresAt)
    this.event(project, actor, "issue." + scope, id)
    return { id, token, expiresAt }
  }
  resolve(token: string): Grant | undefined {
    const row = this.sql
      .prepare(
        "SELECT id,project_id AS projectId,scope FROM agent_grants WHERE digest=? AND revoked_at IS NULL AND expires_at>?",
      )
      .get(digest(token), now())
    if (row) return { id: String(row.id), projectId: String(row.projectId), scope: row.scope as Scope }
  }
  access(project: string) {
    return {
      grants: this.sql
        .prepare(
          "SELECT id,scope,expires_at AS expiresAt FROM agent_grants WHERE project_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC",
        )
        .all(project, now()),
      events: this.sql
        .prepare(
          "SELECT action,subject,actor,created_at AS createdAt FROM ops_events WHERE project_id=? ORDER BY id DESC LIMIT 30",
        )
        .all(project),
    }
  }
  revoke(project: string, id: string, actor: string) {
    if (
      !this.sql
        .prepare("UPDATE agent_grants SET revoked_at=? WHERE project_id=? AND id=? AND revoked_at IS NULL")
        .run(now(), project, id).changes
    )
      fail(404, "Grant not found")
    this.event(project, actor, "revoke", id)
  }
  propose(project: string, caseId: string, actor: string, code: string, summary: string) {
    const c = this.requireCase(project, caseId)
    const id = randomUUID()
    if (Number(this.sql.prepare("SELECT count(*) AS n FROM agent_proposals WHERE case_id=?").get(caseId)?.n) >= 10)
      fail(409, "Review pending suggestions first")
    this.sql
      .prepare("INSERT INTO agent_proposals VALUES(?,?,?,?,?,?,?)")
      .run(id, caseId, actor, c.latestScriptId ?? null, code, summary, now())
    this.event(project, actor, "propose", caseId)
    return { id, status: "pending_review" }
  }
  dismiss(project: string, caseId: string, id: string, actor: string) {
    this.requireCase(project, caseId)
    if (!this.sql.prepare("DELETE FROM agent_proposals WHERE id=? AND case_id=?").run(id, caseId).changes)
      fail(404, "Proposal not found")
    this.event(project, actor, "dismiss", caseId)
  }
  claim(plan: string, target: string, state = "pending") {
    return !!this.sql
      .prepare("INSERT OR IGNORE INTO plan_fires(plan_id,target,state) VALUES(?,?,?)")
      .run(plan, target, state).changes
  }
  settle(plan: string, target: string, state: string, runId?: string) {
    this.sql
      .prepare("UPDATE plan_fires SET state=?,run_id=? WHERE plan_id=? AND target=?")
      .run(state, runId ?? null, plan, target)
  }
  review(project: string, plan: string, through: string, actor: string) {
    if (
      !this.sql
        .prepare(
          "SELECT 1 FROM plan_fires WHERE plan_id=? AND target=? AND reviewed_at IS NULL AND state IN ('missed','unknown','failed')",
        )
        .get(plan, through)
    )
      fail(409, "Incident changed")
    if (
      !this.sql
        .prepare(
          `UPDATE plan_fires SET reviewed_at=? WHERE plan_id=? AND target<=? AND reviewed_at IS NULL
      AND state IN ('missed','unknown','failed') AND plan_id IN (SELECT id FROM schedule_triggers WHERE project_id=?)`,
        )
        .run(now(), plan, through, project).changes
    )
      fail(404, "No matching incident")
    this.event(project, actor, "review", plan + "@" + through)
  }
  reconcile() {
    this.sql.exec("UPDATE plan_fires SET state='unknown' WHERE state='pending'")
  }
}
