import type { ProjectEditModalProps, EditTab } from "./types"
import { t } from "../../../i18n/index.js"

export function ProjectEditModal({
  controller,
  isEditing,
  setIsEditing,
  editTab,
  setEditTab,
  newModuleName,
  setNewModuleName,
  newModuleDesc,
  setNewModuleDesc,
}: ProjectEditModalProps) {
  const {
    busy,
    modules,
    projectForm,
    saveProject,
    saveModule,
    deleteModule,
    setProjectForm,
  } = controller

  if (!isEditing) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 dark:bg-slate-950/60 backdrop-blur-md animate-fade-in"
      onClick={() => setIsEditing(false)}
    >
      <div
        className="relative w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl border border-border/80 bg-card dark:bg-slate-900/95 p-6 shadow-2xl backdrop-blur-xl animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-border/40 mb-4">
          <h3 className="text-base font-bold text-foreground">
            {projectForm.id ? t("proj.editProject") : t("proj.newProject")}
          </h3>
          <button
            className="text-muted-foreground hover:text-foreground hover:bg-secondary/60 p-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center"
            onClick={() => setIsEditing(false)}
          >
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        </div>

        {projectForm.id && (
          <div className="flex gap-1.5 p-1 bg-secondary/40 border border-border/40 rounded-xl mb-5">
            {(["basic", "modules"] as EditTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setEditTab(tab)}
                className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg transition-all ${
                  editTab === tab
                    ? "bg-background text-foreground shadow-sm ring-1 ring-border/50"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab === "basic" ? t("proj.tabBasic") : t("proj.tabModules")}
              </button>
            ))}
          </div>
        )}

        {editTab === "basic" && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                {t("proj.nameLabel")}
              </label>
              <input
                className="block w-full rounded-xl border border-border/60 bg-background/30 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/50 shadow-sm transition-all focus:border-primary/80 focus:bg-background/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
                placeholder={t("proj.namePlaceholder")}
                value={projectForm.name}
                onChange={(event) => setProjectForm((current) => ({ ...current, name: event.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                {t("proj.descLabel")}
              </label>
              <textarea
                className="block w-full rounded-xl border border-border/60 bg-background/30 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/50 shadow-sm transition-all focus:border-primary/80 focus:bg-background/50 focus:outline-none focus:ring-2 focus:ring-primary/20 min-h-[5rem] resize-none"
                placeholder={t("proj.descPlaceholder")}
                value={projectForm.description}
                onChange={(event) => setProjectForm((current) => ({ ...current, description: event.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                {t("proj.baseUrlLabel")}
              </label>
              <input
                className="block w-full rounded-xl border border-border/60 bg-background/30 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/50 shadow-sm transition-all focus:border-primary/80 focus:bg-background/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
                placeholder={t("proj.baseUrlPlaceholder")}
                value={projectForm.testBaseUrl}
                onChange={(event) => setProjectForm((current) => ({ ...current, testBaseUrl: event.target.value }))}
              />
              <p className="text-[10px] text-muted-foreground">{t("proj.baseUrlHint")}</p>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                {t("proj.versionLabel")}
              </label>
              <input
                className="block w-full rounded-xl border border-border/60 bg-background/30 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/50 shadow-sm transition-all focus:border-primary/80 focus:bg-background/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
                placeholder="1.0.0"
                value={projectForm.version}
                onChange={(event) => setProjectForm((current) => ({ ...current, version: event.target.value }))}
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border/40">
              <button
                className="h-9 px-4 text-xs font-semibold rounded-lg border border-border bg-card hover:bg-secondary/40 text-muted-foreground hover:text-foreground transition-all cursor-pointer"
                type="button"
                onClick={() => setIsEditing(false)}
              >
                {t("proj.cancel")}
              </button>
              <button
                className="h-9 px-4 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-primary/95 transition-all shadow-sm cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                type="button"
                onClick={async () => {
                  await saveProject()
                  setIsEditing(false)
                }}
                disabled={busy}
              >
                <span className="material-symbols-outlined text-sm">save</span>
                {t("proj.saveProject")}
              </button>
            </div>
          </div>
        )}

        {editTab === "modules" && (
          <div className="space-y-4">
            <div className="flex items-end gap-3 p-4 bg-secondary/20 border border-border/40 rounded-xl">
              <div className="flex-1 space-y-1.5">
                <label className="block text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                  {t("proj.moduleNameLabel")}
                </label>
                <input
                  placeholder={t("proj.moduleNamePlaceholder")}
                  value={newModuleName}
                  onChange={(e) => setNewModuleName(e.target.value)}
                  className="block w-full rounded-xl border border-border/60 bg-background/40 px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary/80 focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <div className="flex-1 space-y-1.5">
                <label className="block text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                  {t("proj.moduleDescLabel")}
                </label>
                <input
                  placeholder={t("proj.moduleDescPlaceholder")}
                  value={newModuleDesc}
                  onChange={(e) => setNewModuleDesc(e.target.value)}
                  className="block w-full rounded-xl border border-border/60 bg-background/40 px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary/80 focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <button
                className="h-8.5 px-4 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-primary/95 transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1 shrink-0"
                type="button"
                disabled={busy || !newModuleName.trim()}
                onClick={async () => {
                  await saveModule(newModuleName.trim(), newModuleDesc.trim())
                  setNewModuleName("")
                  setNewModuleDesc("")
                }}
              >
                <span className="material-symbols-outlined text-sm">add</span>
                {t("proj.add")}
              </button>
            </div>

            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {modules.map((mod) => (
                <div
                  className="flex items-center justify-between p-3 rounded-xl border border-border/40 bg-card/10 hover:bg-card/20 transition-colors"
                  key={mod.id}
                >
                  <div className="space-y-0.5">
                    <strong className="text-xs font-semibold text-foreground">{mod.name}</strong>
                    {mod.description && <p className="text-[10px] text-muted-foreground">{mod.description}</p>}
                  </div>
                  <button
                    className="text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 cursor-pointer p-1.5 rounded hover:bg-rose-500/10 transition-colors flex items-center justify-center"
                    type="button"
                    onClick={() => deleteModule(mod.id)}
                    disabled={busy}
                  >
                    <span className="material-symbols-outlined text-sm">delete</span>
                  </button>
                </div>
              ))}
              {modules.length === 0 && (
                <div className="py-10 text-center text-xs text-muted-foreground italic bg-secondary/5 border border-dashed border-border/40 rounded-xl">
                  {t("proj.noModules")}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
