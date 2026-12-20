import { useState } from "react"
import { ArrowRight, FolderPlus, Play } from "lucide-react"
import type { WorkspaceController } from "./useWorkspaceController"
import { appName } from "./constants"
import { lang, setLang, t } from "../i18n"
import { Button } from "./components/ui/button"
import { AgentSetup } from "./components/AgentSetup"
import { Field, inputClassName, textareaClassName } from "./components/ui/field"
import { request } from "./api"
import { apiRoutes } from "./apiRoutes"

export function EmptyWorkspace({
  controller: c,
  legacyDatabasePresent,
}: {
  controller: WorkspaceController
  legacyDatabasePresent?: boolean
}) {
  const [pending, setPending] = useState(false)
  const [custom, setCustom] = useState(false)
  const { projectForm, setProjectForm } = c
  async function begin(sample: boolean) {
    setPending(true)
    c.setError(null)
    try {
      if (sample) {
        const { data } = await request<{ projectId: string; taskId: string }>(apiRoutes.example(), {
          method: "POST",
          body: JSON.stringify({ lang }),
        })
        const launch = await request<{ taskRun: { id: string } }>(apiRoutes.tasks.run(data.taskId), {
          method: "POST",
          body: "{}",
        })
        await c.refreshWorkspace(data.projectId)
        c.setActiveTaskRunId(launch.data.taskRun.id)
        c.setActiveSection("runs")
      } else {
        const { data } = await request<{ id: string }>(apiRoutes.projects.create(), {
          method: "POST",
          body: JSON.stringify({ name: t("home.defaultName"), description: t("home.defaultDescription") }),
        })
        await c.refreshWorkspace(data.id)
        c.setActiveSection("automations")
      }
    } catch (error) {
      c.setError((error as Error).message)
      await c.refreshWorkspace().catch(() => undefined)
    } finally {
      setPending(false)
    }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-7 px-5 py-12">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 text-lg font-semibold">
          <span className="grid size-9 place-items-center rounded-xl bg-primary text-white">B</span>
          {appName}
        </div>
        <Button size="sm" variant="ghost" onClick={() => setLang(lang === "zh" ? "en" : "zh")}>
          {lang === "zh" ? "English" : "中文"}
        </Button>
      </div>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">{t("home.welcome")}</h1>
        <p className="mt-3 leading-relaxed text-muted-foreground">{t("home.intro")}</p>
      </div>
      {legacyDatabasePresent && (
        <p role="status" className="rounded-xl bg-amber-500/10 p-4 text-sm">
          {t("home.legacy")}
        </p>
      )}
      <div className="rounded-2xl border bg-card p-6 shadow-sm">
        <h2 className="text-lg font-semibold">{t("home.example")}</h2>
        <p className="mt-2 mb-5 text-sm leading-relaxed text-muted-foreground">{t("home.exampleHint")}</p>
        <div className="flex flex-wrap gap-3">
          <Button disabled={pending || c.busy} onClick={() => void begin(true)}>
            <Play size={16} />
            {t("home.try")}
          </Button>
          <AgentSetup />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="ghost" disabled={pending || c.busy} onClick={() => void begin(false)}>
          <FolderPlus size={16} />
          {t("home.blank")}
        </Button>
        <button
          className="flex items-center gap-1 text-sm text-primary"
          aria-expanded={custom}
          onClick={() => setCustom(!custom)}
        >
          {t("home.custom")}
          <ArrowRight size={15} />
        </button>
      </div>
      {custom && (
        <div className="space-y-4">
          <Field label={t("empty.projectName")}>
            <input
              className={inputClassName}
              value={projectForm.name}
              onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })}
            />
          </Field>
          <Field label={t("empty.projectDesc")}>
            <textarea
              className={textareaClassName}
              value={projectForm.description}
              onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
            />
          </Field>
          <Button disabled={pending || c.busy} onClick={c.saveProject}>
            {t("empty.saveEnter")}
          </Button>
        </div>
      )}
      {c.error && (
        <p role="alert" className="text-sm text-destructive">
          {c.error}
        </p>
      )}
    </main>
  )
}
