import { useCallback, useEffect, useMemo, useState } from "react"
import type {
  RunTaskCollectionResponse,
  Task,
  TaskCollection,
  TaskCollectionBuiltinColumn,
  TaskCollectionColumn,
  TaskCollectionDetail,
  TaskCollectionRowView,
} from "@browsewright/shared"

import { apiRoutes } from "../../apiRoutes"
import { request } from "../../api"
import { EmptyState } from "../../components/empty-state"
import { Badge } from "../../components/ui/badge"
import { Button } from "../../components/ui/button"
import { Card, CardContent } from "../../components/ui/card"
import { inputClassName } from "../../components/ui/field"
import { formatDateTime, formatDuration, resolveUrl, translateStatus } from "../../utils"
import { mintAndCopyTaskLink } from "../../taskLinkActions"
import { t } from "../../../i18n/index.js"

const ALL_BUILTINS: TaskCollectionBuiltinColumn[] = ["task", "status", "result", "evidence", "duration"]

const BUILTIN_LABELS: Record<TaskCollectionBuiltinColumn, string> = {
  task: "collections.builtin.task",
  status: "collections.builtin.status",
  result: "collections.builtin.result",
  evidence: "collections.builtin.evidence",
  duration: "collections.builtin.duration",
}

type StatusFilter = "all" | "passed" | "failed" | "unbound"

type TaskCollectionsViewProps = {
  projectId: string
  tasks: Task[]
  busy: boolean
  onRunTask: (taskId: string) => unknown
  onOpenTask: (taskId: string) => void
  onOpenTaskRun: (taskRunId: string) => void
}

const makeColumnKey = () => `col_${Math.random().toString(36).slice(2, 8)}`

const parseInitialColumns = (raw: string): TaskCollectionColumn[] => {
  const seen = new Set<string>()
  const cols: TaskCollectionColumn[] = []
  for (const part of raw.split(/[,，\n]+/)) {
    const label = part.trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    cols.push({ key: label, label, visible: true })
  }
  return cols
}

const isRowActive = (row: TaskCollectionRowView) =>
  row.latest?.status === "running" ||
  row.latest?.status === "queued" ||
  row.latest?.status === "paused" ||
  row.latest?.status === "cancelling"

const getRowFilterBucket = (row: TaskCollectionRowView): Exclude<StatusFilter, "all"> | "other" => {
  if (!row.taskId || !row.latest) return "unbound"
  if (row.latest.status === "passed") return "passed"
  if (row.latest.status === "failed") return "failed"
  return "other"
}

export function TaskCollectionsView({
  projectId,
  tasks,
  busy: outerBusy,
  onRunTask,
  onOpenTask,
  onOpenTaskRun,
}: TaskCollectionsViewProps) {
  const [collections, setCollections] = useState<TaskCollection[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<TaskCollectionDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [expandedCells, setExpandedCells] = useState<Set<string>>(() => new Set())
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null)

  const handleCopyTaskLink = async (taskId: string) => {
    const url = await mintAndCopyTaskLink(taskId).catch(() => null)
    if (url) {
      setCopiedTaskId(taskId)
      window.setTimeout(() => setCopiedTaskId((cur) => (cur === taskId ? null : cur)), 2000)
    }
  }

  // Collection create/edit modal state
  const [showCollectionModal, setShowCollectionModal] = useState(false)
  const [editingCollectionId, setEditingCollectionId] = useState<string | null>(null)
  const [colNameInput, setColNameInput] = useState("")
  const [colDescInput, setColDescInput] = useState("")
  const [colInitColsInput, setColInitColsInput] = useState("")

  // Column manager drawer/panel state
  const [showColumnManager, setShowColumnManager] = useState(false)
  const [draftColumns, setDraftColumns] = useState<TaskCollectionColumn[]>([])
  const [draftHiddenBuiltins, setDraftHiddenBuiltins] = useState<TaskCollectionBuiltinColumn[]>([])
  const [newColLabel, setNewColLabel] = useState("")

  // Row editor modal state
  const [rowModalOpen, setRowModalOpen] = useState(false)
  const [editingRowId, setEditingRowId] = useState<string | null>(null)
  const [rowTaskId, setRowTaskId] = useState<string>("")
  const [rowCells, setRowCells] = useState<Record<string, string>>({})

  const busy = outerBusy || saving

  const loadCollections = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await request<TaskCollection[]>(apiRoutes.collections.list(projectId))
      const list = res.data ?? []
      setCollections(list)
      setSelectedId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev
        return list[0]?.id ?? null
      })
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setLoading(false)
    }
  }, [projectId])

  const loadDetail = useCallback(
    async (collectionId: string, silent = false) => {
      if (!silent) setError(null)
      try {
        const res = await request<TaskCollectionDetail>(apiRoutes.collections.detail(projectId, collectionId))
        setDetail(res.data)
        setCollections((prev) =>
          prev.map((c) =>
            c.id === res.data.id
              ? {
                  ...c,
                  name: res.data.name,
                  description: res.data.description,
                  columns: res.data.columns,
                  hiddenBuiltins: res.data.hiddenBuiltins,
                  rowCount: res.data.rowCount,
                  updatedAt: res.data.updatedAt,
                }
              : c,
          ),
        )
      } catch (reason) {
        if (!silent) setError((reason as Error).message)
      }
    },
    [projectId],
  )

  useEffect(() => {
    setDetail(null)
    setSelectedId(null)
    void loadCollections()
  }, [loadCollections])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    void loadDetail(selectedId)
  }, [selectedId, loadDetail])

  // Poll every 2s while batch is running or any row task is actively running
  const shouldPoll = Boolean(detail?.batchRunning || detail?.rows.some(isRowActive))
  useEffect(() => {
    if (!shouldPoll || !selectedId) return
    const timer = window.setInterval(() => {
      void loadDetail(selectedId, true)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [shouldPoll, selectedId, loadDetail])

  const visibleColumns = useMemo(
    () => (detail?.columns ?? []).filter((col) => col.visible !== false),
    [detail?.columns],
  )

  const hiddenBuiltinSet = useMemo(
    () => new Set<TaskCollectionBuiltinColumn>(detail?.hiddenBuiltins ?? []),
    [detail?.hiddenBuiltins],
  )

  const visibleBuiltins = useMemo(
    () => ALL_BUILTINS.filter((key) => !hiddenBuiltinSet.has(key)),
    [hiddenBuiltinSet],
  )

  const stats = useMemo(() => {
    const rows = detail?.rows ?? []
    let passed = 0
    let failed = 0
    let running = 0
    let unbound = 0
    for (const row of rows) {
      if (!row.taskId || !row.latest) {
        unbound += 1
      } else if (row.latest.status === "passed") {
        passed += 1
      } else if (row.latest.status === "failed") {
        failed += 1
      } else if (isRowActive(row)) {
        running += 1
      }
    }
    const bound = rows.length - unbound
    const passRate = bound > 0 ? Math.round((passed / bound) * 100) : 0
    return { total: rows.length, passed, failed, running, unbound, bound, passRate }
  }, [detail?.rows])

  const filteredRows = useMemo(() => {
    const rows = detail?.rows ?? []
    const q = searchQuery.trim().toLowerCase()
    return rows.filter((row) => {
      if (statusFilter !== "all" && getRowFilterBucket(row) !== statusFilter) {
        return false
      }
      if (!q) return true
      if (row.latest?.taskName?.toLowerCase().includes(q)) return true
      if (row.latest?.summary?.toLowerCase().includes(q)) return true
      return Object.values(row.cells).some((value) => value.toLowerCase().includes(q))
    })
  }, [detail?.rows, searchQuery, statusFilter])

  const openCreateCollection = () => {
    setEditingCollectionId(null)
    setColNameInput("")
    setColDescInput("")
    setColInitColsInput("编号, 模块, 步骤, 预期结果")
    setShowCollectionModal(true)
  }

  const openEditCollection = () => {
    if (!detail) return
    setEditingCollectionId(detail.id)
    setColNameInput(detail.name)
    setColDescInput(detail.description ?? "")
    setColInitColsInput("")
    setShowCollectionModal(true)
  }

  const handleSaveCollection = async () => {
    const name = colNameInput.trim()
    if (!name) return
    setSaving(true)
    setError(null)
    try {
      const payload = editingCollectionId
        ? { id: editingCollectionId, name, description: colDescInput.trim() }
        : {
            name,
            description: colDescInput.trim() || undefined,
            columns: parseInitialColumns(colInitColsInput),
          }
      const res = await request<TaskCollectionDetail>(apiRoutes.collections.save(projectId), {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setShowCollectionModal(false)
      await loadCollections()
      setSelectedId(res.data.id)
      setDetail(res.data)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteCollection = async () => {
    if (!detail) return
    if (!window.confirm(t("collections.deleteCollectionConfirm", { name: detail.name }))) return
    setSaving(true)
    setError(null)
    try {
      await request(apiRoutes.collections.remove(projectId, detail.id), { method: "DELETE" })
      setDetail(null)
      setSelectedId(null)
      await loadCollections()
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const toggleColumnManager = () => {
    if (!detail) return
    if (!showColumnManager) {
      setDraftColumns(detail.columns.map((c) => ({ ...c })))
      setDraftHiddenBuiltins([...(detail.hiddenBuiltins ?? [])])
      setNewColLabel("")
    }
    setShowColumnManager((v) => !v)
  }

  const handleAddDraftColumn = () => {
    const label = newColLabel.trim()
    if (!label) return
    const key = draftColumns.some((c) => c.key === label) ? makeColumnKey() : label
    setDraftColumns((prev) => [...prev, { key, label, visible: true }])
    setNewColLabel("")
  }

  const handleMoveDraftColumn = (index: number, dir: -1 | 1) => {
    const target = index + dir
    if (target < 0 || target >= draftColumns.length) return
    setDraftColumns((prev) => {
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  const handleToggleBuiltin = (key: TaskCollectionBuiltinColumn) => {
    setDraftHiddenBuiltins((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    )
  }

  const handleSaveColumns = async () => {
    if (!detail) return
    setSaving(true)
    setError(null)
    try {
      const res = await request<TaskCollectionDetail>(apiRoutes.collections.save(projectId), {
        method: "POST",
        body: JSON.stringify({
          id: detail.id,
          name: detail.name,
          description: detail.description,
          columns: draftColumns,
          hiddenBuiltins: draftHiddenBuiltins,
        }),
      })
      setDetail(res.data)
      setShowColumnManager(false)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const openAddRow = () => {
    if (!detail) return
    setEditingRowId(null)
    setRowTaskId("")
    const initial: Record<string, string> = {}
    for (const col of detail.columns) initial[col.key] = ""
    setRowCells(initial)
    setRowModalOpen(true)
  }

  const openEditRow = (row: TaskCollectionRowView) => {
    if (!detail) return
    setEditingRowId(row.id)
    setRowTaskId(row.taskId ?? "")
    const initial: Record<string, string> = {}
    for (const col of detail.columns) initial[col.key] = row.cells[col.key] ?? ""
    for (const [k, v] of Object.entries(row.cells)) {
      if (!(k in initial)) initial[k] = v
    }
    setRowCells(initial)
    setRowModalOpen(true)
  }

  const handleSaveRow = async () => {
    if (!detail) return
    setSaving(true)
    setError(null)
    try {
      const res = await request<TaskCollectionDetail>(apiRoutes.collections.upsertRows(projectId, detail.id), {
        method: "POST",
        body: JSON.stringify({
          rows: [
            {
              id: editingRowId ?? undefined,
              taskId: rowTaskId || null,
              cells: rowCells,
            },
          ],
        }),
      })
      setDetail(res.data)
      setRowModalOpen(false)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteRow = async (rowId: string) => {
    if (!detail) return
    if (!window.confirm(t("collections.deleteRowConfirm"))) return
    setSaving(true)
    setError(null)
    try {
      const res = await request<TaskCollectionDetail>(apiRoutes.collections.deleteRow(projectId, detail.id, rowId), {
        method: "DELETE",
      })
      setDetail(res.data)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleMoveRow = async (rowId: string, dir: -1 | 1) => {
    if (!detail) return
    const idx = detail.rows.findIndex((r) => r.id === rowId)
    const target = idx + dir
    if (idx < 0 || target < 0 || target >= detail.rows.length) return
    const nextOrder = detail.rows.map((r) => r.id)
    const [moved] = nextOrder.splice(idx, 1)
    nextOrder.splice(target, 0, moved)
    setSaving(true)
    setError(null)
    try {
      const res = await request<TaskCollectionDetail>(apiRoutes.collections.reorder(projectId, detail.id), {
        method: "POST",
        body: JSON.stringify({ rowIds: nextOrder }),
      })
      setDetail(res.data)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleRunBatch = async (mode: "all" | "failed") => {
    if (!detail) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await request<RunTaskCollectionResponse>(apiRoutes.collections.run(projectId, detail.id), {
        method: "POST",
        body: JSON.stringify({ mode, wait: false }),
      })
      if (res.data.queuedCount === 0) {
        setNotice(t("collections.noRunnableRows"))
      } else if (res.data.skipped.length > 0) {
        setNotice(t("collections.skippedSummary", { count: res.data.skipped.length }))
      }
      await loadDetail(detail.id, true)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleStopBatch = async () => {
    if (!detail) return
    setSaving(true)
    setError(null)
    try {
      await request(apiRoutes.collections.stop(projectId, detail.id), {
        method: "POST",
        body: JSON.stringify({}),
      })
      await loadDetail(detail.id, true)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleRunSingleRow = async (taskId: string) => {
    if (!detail) return
    await onRunTask(taskId)
    window.setTimeout(() => {
      void loadDetail(detail.id, true)
    }, 600)
  }

  const toggleExpandCell = (key: string) => {
    setExpandedCells((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const renderStatusBadge = (row: TaskCollectionRowView) => {
    if (!row.taskId || !row.latest) {
      return <Badge tone="default">{t("collections.statusUnbound")}</Badge>
    }
    if (row.latest.status === "never_run") {
      return <Badge tone="default">{t("collections.statusNeverRun")}</Badge>
    }
    const tone =
      row.latest.status === "passed"
        ? "success"
        : row.latest.status === "failed"
          ? "danger"
          : "warning"
    return <Badge tone={tone}>{translateStatus(row.latest.status)}</Badge>
  }

  return (
    <div className="space-y-4">
      {/* Collection Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {collections.map((col) => {
            const active = col.id === selectedId
            return (
              <button
                key={col.id}
                type="button"
                onClick={() => {
                  setSelectedId(col.id)
                  setShowColumnManager(false)
                  setNotice(null)
                }}
                className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? "border-primary/40 bg-primary/10 text-primary shadow-sm"
                    : "border-border/60 bg-secondary/20 text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">table_chart</span>
                <span className="truncate max-w-[180px]">{col.name}</span>
                <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground border border-border/40">
                  {col.rowCount}
                </span>
              </button>
            )
          })}
          {!loading && collections.length === 0 ? (
            <span className="text-xs text-muted-foreground px-2">{t("collections.emptyTitle")}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {detail ? (
            <>
              <Button variant="ghost" size="sm" disabled={busy} onClick={openEditCollection} className="rounded-xl text-xs">
                <span className="material-symbols-outlined text-sm">edit</span>
                {t("collections.editCollection")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={handleDeleteCollection}
                className="rounded-xl text-xs text-rose-500 hover:text-rose-600 hover:bg-rose-500/10"
              >
                <span className="material-symbols-outlined text-sm">delete</span>
                {t("collections.deleteCollection")}
              </Button>
            </>
          ) : null}
          <Button size="sm" disabled={busy} onClick={openCreateCollection} className="rounded-xl text-xs">
            <span className="material-symbols-outlined text-sm">add</span>
            {t("collections.newCollection")}
          </Button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
          {notice}
        </div>
      ) : null}

      {!detail ? (
        <Card>
          <CardContent className="py-12">
            <EmptyState
              title={t("collections.emptyTitle")}
              description={t("collections.emptyDesc")}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Summary & Toolbar */}
          <div className="rounded-2xl border border-border/80 bg-card/70 backdrop-blur p-4 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-semibold text-foreground">{detail.name}</h3>
                  {detail.description ? (
                    <span className="text-xs text-muted-foreground">{detail.description}</span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span>{t("collections.total")}: <strong className="font-mono text-foreground">{stats.total}</strong></span>
                  <span className="text-emerald-600 dark:text-emerald-400">{t("collections.passed")}: <strong className="font-mono">{stats.passed}</strong></span>
                  <span className="text-rose-600 dark:text-rose-400">{t("collections.failed")}: <strong className="font-mono">{stats.failed}</strong></span>
                  {stats.running > 0 ? (
                    <span className="text-amber-600 dark:text-amber-400">{t("collections.running")}: <strong className="font-mono">{stats.running}</strong></span>
                  ) : null}
                  <span>{t("collections.unbound")}: <strong className="font-mono text-foreground">{stats.unbound}</strong></span>
                  {stats.bound > 0 ? (
                    <span className="font-mono text-[11px] bg-secondary px-2 py-0.5 rounded-full text-foreground">
                      {stats.passRate}%
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {detail.batchRunning ? (
                  <Button size="sm" disabled={busy} onClick={handleStopBatch} className="rounded-xl text-xs bg-rose-600 hover:bg-rose-700 text-white">
                    <span className="material-symbols-outlined text-sm">stop</span>
                    {t("collections.stop")}
                  </Button>
                ) : (
                  <>
                    <Button size="sm" disabled={busy || stats.bound === 0} onClick={() => void handleRunBatch("all")} className="rounded-xl text-xs">
                      <span className="material-symbols-outlined text-sm">play_arrow</span>
                      {t("collections.runAll")}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || stats.failed === 0}
                      onClick={() => void handleRunBatch("failed")}
                      className="rounded-xl text-xs"
                    >
                      <span className="material-symbols-outlined text-sm">replay</span>
                      {t("collections.retryFailed")}
                    </Button>
                  </>
                )}
                <Button variant="secondary" size="sm" disabled={busy} onClick={openAddRow} className="rounded-xl text-xs">
                  <span className="material-symbols-outlined text-sm">add</span>
                  {t("collections.addRow")}
                </Button>
                <Button variant="ghost" size="sm" onClick={toggleColumnManager} className="rounded-xl text-xs border border-border/60">
                  <span className="material-symbols-outlined text-sm">view_column</span>
                  {t("collections.columns")}
                </Button>
              </div>
            </div>

            {stats.total > 0 ? (
              <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden flex">
                {stats.passed > 0 ? (
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${(stats.passed / stats.total) * 100}%` }}
                  />
                ) : null}
                {stats.failed > 0 ? (
                  <div
                    className="h-full bg-rose-500 transition-all duration-300"
                    style={{ width: `${(stats.failed / stats.total) * 100}%` }}
                  />
                ) : null}
                {stats.running > 0 ? (
                  <div
                    className="h-full bg-amber-400 animate-pulse transition-all duration-300"
                    style={{ width: `${(stats.running / stats.total) * 100}%` }}
                  />
                ) : null}
              </div>
            ) : null}

            {detail.batchRunning ? (
              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <span className="h-3 w-3 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
                {t("collections.batchRunningBanner")}
              </div>
            ) : null}

            {/* Filter Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-1 rounded-xl bg-secondary/40 p-1 border border-border/50">
                {(["all", "passed", "failed", "unbound"] as StatusFilter[]).map((key) => {
                  const labelKey =
                    key === "all"
                      ? "collections.filterAll"
                      : key === "passed"
                        ? "collections.passed"
                        : key === "failed"
                          ? "collections.failed"
                          : "collections.unbound"
                  const active = statusFilter === key
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setStatusFilter(key)}
                      className={`rounded-lg px-3 py-1 text-xs font-medium transition-all cursor-pointer ${
                        active
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t(labelKey)}
                    </button>
                  )
                })}
              </div>
              <div className="flex items-center gap-2 w-full sm:w-72">
                <span className="material-symbols-outlined text-base text-muted-foreground">search</span>
                <input
                  className={`${inputClassName} h-8 text-xs`}
                  placeholder={t("collections.searchPlaceholder")}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {/* Column Manager Panel */}
            {showColumnManager ? (
              <div className="rounded-xl border border-border bg-background/80 p-4 space-y-4">
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-foreground">{t("collections.customColsTitle")}</h4>
                    <div className="flex gap-2">
                      <input
                        className={`${inputClassName} h-8 text-xs flex-1`}
                        placeholder={t("collections.addColPlaceholder")}
                        value={newColLabel}
                        onChange={(e) => setNewColLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            handleAddDraftColumn()
                          }
                        }}
                      />
                      <Button size="sm" variant="secondary" onClick={handleAddDraftColumn} className="h-8 text-xs rounded-lg">
                        {t("collections.addCol")}
                      </Button>
                    </div>
                    {draftColumns.length === 0 ? (
                      <p className="text-xs text-muted-foreground">{t("collections.noCustomCols")}</p>
                    ) : (
                      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                        {draftColumns.map((col, idx) => (
                          <div key={col.key} className="flex items-center gap-2 rounded-lg border border-border/60 bg-card px-2 py-1.5">
                            <input
                              type="checkbox"
                              checked={col.visible !== false}
                              onChange={(e) =>
                                setDraftColumns((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, visible: e.target.checked } : item)),
                                )
                              }
                            />
                            <input
                              className={`${inputClassName} h-7 text-xs flex-1 py-0.5`}
                              value={col.label}
                              onChange={(e) =>
                                setDraftColumns((prev) =>
                                  prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)),
                                )
                              }
                            />
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveDraftColumn(idx, -1)}
                              className="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-sm">arrow_upward</span>
                            </button>
                            <button
                              type="button"
                              disabled={idx === draftColumns.length - 1}
                              onClick={() => handleMoveDraftColumn(idx, 1)}
                              className="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-sm">arrow_downward</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDraftColumns((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-rose-500 hover:text-rose-600 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-sm">close</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-foreground">{t("collections.builtinColsTitle")}</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {ALL_BUILTINS.map((key) => {
                        const visible = !draftHiddenBuiltins.includes(key)
                        return (
                          <label
                            key={key}
                            className="flex items-center gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs cursor-pointer hover:bg-secondary/30"
                          >
                            <input type="checkbox" checked={visible} onChange={() => handleToggleBuiltin(key)} />
                            <span>{t(BUILTIN_LABELS[key])}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-border/40">
                  <Button variant="ghost" size="sm" onClick={() => setShowColumnManager(false)} className="text-xs rounded-lg">
                    {t("collections.cancel")}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void handleSaveColumns()} className="text-xs rounded-lg">
                    {t("collections.saveCols")}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Collection Table */}
          <div className="rounded-2xl border border-border/80 bg-card overflow-hidden shadow-sm">
            {detail.rows.length === 0 ? (
              <div className="p-10">
                <EmptyState
                  title={t("collections.emptyRowsTitle")}
                  description={t("collections.emptyRowsDesc")}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-secondary/30 text-[11px] text-muted-foreground border-b border-border/60">
                    <tr>
                      <th className="px-3 py-3 font-medium w-10 text-center">#</th>
                      {visibleColumns.map((col) => (
                        <th key={col.key} className="px-4 py-3 font-medium min-w-[140px] max-w-[320px]">
                          {col.label}
                        </th>
                      ))}
                      {visibleBuiltins.map((key) => (
                        <th key={key} className="px-4 py-3 font-medium whitespace-nowrap bg-primary/[0.03] border-l border-border/40">
                          {t(BUILTIN_LABELS[key])}
                        </th>
                      ))}
                      <th className="px-3 py-3 font-medium text-right whitespace-nowrap border-l border-border/40">
                        {t("collections.actions")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50 align-top">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={2 + visibleColumns.length + visibleBuiltins.length}
                          className="px-6 py-10 text-center text-muted-foreground"
                        >
                          {t("collections.emptyFiltered")}
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row, displayIdx) => {
                        const fullIndex = detail.rows.findIndex((r) => r.id === row.id)
                        const shotUrl = row.latest?.screenshotUrl ? resolveUrl(row.latest.screenshotUrl) : null
                        const running = isRowActive(row)
                        return (
                          <tr key={row.id} className="hover:bg-secondary/15 transition-colors">
                            <td className="px-3 py-3 text-center font-mono text-[11px] text-muted-foreground">
                              {displayIdx + 1}
                            </td>
                            {visibleColumns.map((col) => {
                              const value = row.cells[col.key] ?? ""
                              const cellKey = `${row.id}:${col.key}`
                              const isLong = value.length > 90 || value.split("\n").length > 3
                              const expanded = expandedCells.has(cellKey)
                              return (
                                <td key={col.key} className="px-4 py-3 min-w-[140px] max-w-[320px]">
                                  {value ? (
                                    <div className="space-y-1">
                                      <div
                                        className={`whitespace-pre-wrap break-words leading-relaxed text-foreground ${
                                          isLong && !expanded ? "line-clamp-3" : ""
                                        }`}
                                      >
                                        {value}
                                      </div>
                                      {isLong ? (
                                        <button
                                          type="button"
                                          onClick={() => toggleExpandCell(cellKey)}
                                          className="text-[10px] text-primary hover:underline cursor-pointer"
                                        >
                                          {expanded ? t("collections.collapseText") : t("collections.expandText")}
                                        </button>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <span className="text-muted-foreground/50">—</span>
                                  )}
                                </td>
                              )
                            })}
                            {visibleBuiltins.map((key) => {
                              if (key === "task") {
                                return (
                                  <td key={key} className="px-4 py-3 whitespace-nowrap border-l border-border/30 bg-primary/[0.015]">
                                    {row.taskId && row.latest ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenTask(row.taskId!)}
                                        className="text-left group cursor-pointer"
                                      >
                                        <div className="font-medium text-foreground group-hover:text-primary transition-colors">
                                          {row.latest.taskName}
                                        </div>
                                        <div className="text-[10px] text-muted-foreground mt-0.5">
                                          {t("tasks.stepsCount", { count: row.latest.stepCount })}
                                        </div>
                                      </button>
                                    ) : (
                                      <span className="text-muted-foreground/60">—</span>
                                    )}
                                  </td>
                                )
                              }
                              if (key === "status") {
                                return (
                                  <td key={key} className="px-4 py-3 whitespace-nowrap border-l border-border/30 bg-primary/[0.015]">
                                    {renderStatusBadge(row)}
                                  </td>
                                )
                              }
                              if (key === "result") {
                                return (
                                  <td key={key} className="px-4 py-3 min-w-[160px] max-w-[280px] border-l border-border/30 bg-primary/[0.015]">
                                    {row.latest?.summary ? (
                                      <span
                                        className={`whitespace-pre-wrap break-words leading-relaxed ${
                                          row.latest.status === "failed"
                                            ? "text-rose-600 dark:text-rose-400"
                                            : row.latest.status === "passed"
                                              ? "text-emerald-700 dark:text-emerald-300"
                                              : "text-muted-foreground"
                                        }`}
                                      >
                                        {row.latest.summary}
                                      </span>
                                    ) : (
                                      <span className="text-muted-foreground/50">—</span>
                                    )}
                                  </td>
                                )
                              }
                              if (key === "evidence") {
                                return (
                                  <td key={key} className="px-4 py-3 whitespace-nowrap border-l border-border/30 bg-primary/[0.015]">
                                    <div className="flex items-center gap-2">
                                      {shotUrl ? (
                                        <img
                                          src={shotUrl}
                                          alt={t("collections.viewScreenshot")}
                                          onClick={() => setLightboxUrl(shotUrl)}
                                          className="h-10 w-16 rounded-md border border-border/60 object-cover cursor-zoom-in hover:brightness-105 transition"
                                        />
                                      ) : null}
                                      {row.latest?.taskRunId ? (
                                        <button
                                          type="button"
                                          onClick={() => onOpenTaskRun(row.latest!.taskRunId!)}
                                          className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
                                        >
                                          {t("collections.openRunDetail")}
                                        </button>
                                      ) : !shotUrl ? (
                                        <span className="text-muted-foreground/50">—</span>
                                      ) : null}
                                    </div>
                                  </td>
                                )
                              }
                              return (
                                <td key={key} className="px-4 py-3 whitespace-nowrap border-l border-border/30 bg-primary/[0.015] font-mono text-[11px] text-muted-foreground">
                                  {row.latest?.startedAt ? (
                                    <div className="space-y-0.5">
                                      <div className="text-foreground">
                                        {formatDuration(row.latest.startedAt, row.latest.finishedAt)}
                                      </div>
                                      <div className="text-[10px]">
                                        {formatDateTime(row.latest.startedAt)}
                                      </div>
                                    </div>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                              )
                            })}
                            <td className="px-3 py-3 whitespace-nowrap text-right border-l border-border/30">
                              <div className="inline-flex items-center gap-1">
                                {row.taskId ? (
                                  <button
                                    type="button"
                                    title={t("tasks.copyShareUrlHint")}
                                    onClick={() => void handleCopyTaskLink(row.taskId!)}
                                    className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[16px]">
                                      {copiedTaskId === row.taskId ? "check" : "link"}
                                    </span>
                                  </button>
                                ) : null}
                                {row.taskId ? (
                                  <button
                                    type="button"
                                    disabled={busy || running}
                                    title={t("collections.rowRun")}
                                    onClick={() => void handleRunSingleRow(row.taskId!)}
                                    className="p-1.5 rounded-lg text-primary hover:bg-primary/10 disabled:opacity-40 cursor-pointer"
                                  >
                                    <span className={`material-symbols-outlined text-[16px] ${running ? "animate-spin" : ""}`}>
                                      {running ? "sync" : "play_arrow"}
                                    </span>
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy}
                                  title={t("collections.rowEdit")}
                                  onClick={() => openEditRow(row)}
                                  className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[16px]">edit</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy || fullIndex <= 0}
                                  onClick={() => void handleMoveRow(row.id, -1)}
                                  className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]">arrow_upward</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy || fullIndex >= detail.rows.length - 1}
                                  onClick={() => void handleMoveRow(row.id, 1)}
                                  className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]">arrow_downward</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  title={t("collections.rowDelete")}
                                  onClick={() => void handleDeleteRow(row.id)}
                                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[16px]">delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create / Edit Collection Modal */}
      {showCollectionModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl space-y-4">
            <h3 className="text-sm font-semibold text-foreground">
              {editingCollectionId ? t("collections.editCollection") : t("collections.newCollection")}
            </h3>
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">{t("collections.nameLabel")}</span>
                <input
                  className={inputClassName}
                  placeholder={t("collections.namePlaceholder")}
                  value={colNameInput}
                  onChange={(e) => setColNameInput(e.target.value)}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">{t("collections.descLabel")}</span>
                <input
                  className={inputClassName}
                  placeholder={t("collections.descPlaceholder")}
                  value={colDescInput}
                  onChange={(e) => setColDescInput(e.target.value)}
                />
              </label>
              {!editingCollectionId ? (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">{t("collections.initColsLabel")}</span>
                  <textarea
                    className={`${inputClassName} min-h-[72px]`}
                    placeholder={t("collections.initColsPlaceholder")}
                    value={colInitColsInput}
                    onChange={(e) => setColInitColsInput(e.target.value)}
                  />
                </label>
              ) : null}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" size="sm" onClick={() => setShowCollectionModal(false)}>
                {t("collections.cancel")}
              </Button>
              <Button size="sm" disabled={busy || !colNameInput.trim()} onClick={() => void handleSaveCollection()}>
                {t("collections.save")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Add / Edit Row Modal */}
      {rowModalOpen && detail ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl border border-border bg-card shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-border/60 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {editingRowId ? t("collections.editRowTitle") : t("collections.addRowTitle")}
              </h3>
              <button
                type="button"
                onClick={() => setRowModalOpen(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">{t("collections.bindTaskLabel")}</span>
                <select
                  className={inputClassName}
                  value={rowTaskId}
                  onChange={(e) => setRowTaskId(e.target.value)}
                >
                  <option value="">{t("collections.bindTaskNone")}</option>
                  {tasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.name} ({t("tasks.stepsCount", { count: task.items.length })})
                    </option>
                  ))}
                </select>
              </label>

              {detail.columns.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("collections.noCustomCols")}</p>
              ) : (
                detail.columns.map((col) => (
                  <label key={col.key} className="block space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">{col.label}</span>
                    <textarea
                      className={`${inputClassName} min-h-[64px] text-xs`}
                      value={rowCells[col.key] ?? ""}
                      onChange={(e) => setRowCells((prev) => ({ ...prev, [col.key]: e.target.value }))}
                    />
                  </label>
                ))
              )}
            </div>
            <div className="px-5 py-3 border-t border-border/60 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setRowModalOpen(false)}>
                {t("collections.cancel")}
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void handleSaveRow()}>
                {t("collections.save")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Screenshot Lightbox */}
      {lightboxUrl ? (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 cursor-zoom-out"
        >
          <img
            src={lightboxUrl}
            alt={t("collections.viewScreenshot")}
            className="max-h-full max-w-full rounded-xl border border-white/10 shadow-2xl"
          />
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 rounded-full bg-black/60 px-3 py-1.5 text-xs text-white hover:bg-black/80 cursor-pointer"
          >
            {t("collections.close")}
          </button>
        </div>
      ) : null}
    </div>
  )
}
