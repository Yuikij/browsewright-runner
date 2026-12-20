import { useEffect, useState } from "react"
import { Button } from "../../components/ui/button"
import { textareaClassName } from "../../components/ui/field"
import { t } from "../../../i18n/index.js"
import type { ReadyWorkspaceController } from "../../useWorkspaceController"

export type WorkbenchCodeViewProps = {
  controller: ReadyWorkspaceController
  isDirty: boolean
  setIsDirty: (isDirty: boolean) => void
}

export function WorkbenchCodeView({ controller, isDirty, setIsDirty }: WorkbenchCodeViewProps) {
  const { selectedScript, latestScript, saveEditedScript, setError, busy } = controller
  const [editMode, setEditMode] = useState(false)
  const [draftCode, setDraftCode] = useState("")
  const [saving, setSaving] = useState(false)

  const currentScriptCode = selectedScript?.code ?? latestScript?.code ?? ""

  useEffect(() => {
    if (!editMode) {
      setDraftCode(currentScriptCode)
      setIsDirty(false)
    }
  }, [currentScriptCode, editMode, setIsDirty])

  const handleSave = async () => {
    if (!draftCode.trim()) return
    setSaving(true)
    try {
      await saveEditedScript(draftCode, selectedScript?.id ?? latestScript?.id)
      setEditMode(false)
      setIsDirty(false)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {selectedScript ? `v${selectedScript.version} · ${selectedScript.source}` : t("wb.noScriptYet")}
        </span>
        <div className="flex items-center gap-2">
          {editMode ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setDraftCode(currentScriptCode)
                  setEditMode(false)
                  setIsDirty(false)
                }}
              >
                {t("common.cancel")}
              </Button>
              <Button size="sm" disabled={saving || busy || !isDirty} onClick={() => void handleSave()}>
                {saving ? t("wb.saving") : t("wb.saveScript")}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setDraftCode(currentScriptCode)
                setEditMode(true)
              }}
            >
              {t("wb.editCode")}
            </Button>
          )}
        </div>
      </div>

      {editMode ? (
        <textarea
          className={`${textareaClassName} min-h-[420px] font-mono text-xs leading-relaxed`}
          value={draftCode}
          onChange={(e) => {
            setDraftCode(e.target.value)
            setIsDirty(e.target.value !== currentScriptCode)
          }}
        />
      ) : (
        <pre className="min-h-[420px] max-h-[680px] overflow-auto whitespace-pre-wrap break-words rounded-xl border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
          {currentScriptCode || "// No script yet. Record steps or edit manually."}
        </pre>
      )}
    </div>
  )
}
