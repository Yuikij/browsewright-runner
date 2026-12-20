import { useEffect, useMemo, useRef, useState } from "react"
import type { AuthProfile, ExecutionRun, TargetUrl } from "@browsewright/shared"
import { apiRoutes, streamUrl } from "../../apiRoutes.js"
import type { ReadyWorkspaceController } from "../../useWorkspaceController.js"

export type DetailTab = "overview"

export type ProfileFormState = {
  id?: string
  name: string
  description: string
  sourceCaseId: string
  usePersistentProfile: boolean
  prerequisiteAuthProfileIds: string[]
}

export const emptyFormState = (): ProfileFormState => ({
  name: "",
  description: "",
  sourceCaseId: "",
  usePersistentProfile: true,
  prerequisiteAuthProfileIds: [],
})

export interface ActiveRefresh {
  profileId: string
  targetUrlId: string
  runId: string
  testBaseUrl: string
  run: ExecutionRun | null
}

export function useAuthProfilesState(controller: ReadyWorkspaceController) {
  const {
    selectedProject,
    allCases,
    authProfiles,
    saveAuthProfile,
    refreshAuthProfiles,
    refreshAuthProfileState,
  } = controller

  const targetUrls: TargetUrl[] = selectedProject.targetUrls ?? []
  const projectCases = useMemo(() => allCases.filter((c) => c.projectId === selectedProject.id), [allCases, selectedProject.id])

  const [showForm, setShowForm] = useState(false)
  const [editingProfile, setEditingProfile] = useState<AuthProfile | null>(null)
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null)
  const [activeTargetUrlId, setActiveTargetUrlId] = useState<string>("")
  const [activeRefresh, setActiveRefresh] = useState<ActiveRefresh | null>(null)
  const refreshEsRef = useRef<EventSource | null>(null)

  useEffect(() => {
    const focus = controller.loginFocus
    if (!focus || focus.projectId !== selectedProject.id) return
    setSelectedProfileId(focus.profileId)
    setActiveTargetUrlId(focus.targetUrlId ?? "")
    controller.setLoginFocus(null)
  }, [controller.loginFocus, selectedProject.id, controller.setLoginFocus])

  const [sandbox, setSandbox] = useState<{ authProfileId: string; targetUrlId: string; targetLabel: string } | null>(null)

  const effectiveProfileId = useMemo(() => {
    if (selectedProfileId && authProfiles.some((p) => p.id === selectedProfileId)) {
      return selectedProfileId
    }
    return authProfiles.length > 0 ? authProfiles[0].id : null
  }, [authProfiles, selectedProfileId])

  const effectiveTargetUrlId = useMemo(() => {
    if (activeTargetUrlId && targetUrls.some((u) => u.id === activeTargetUrlId)) {
      return activeTargetUrlId
    }
    return targetUrls.find((u) => u.isPrimary)?.id ?? targetUrls[0]?.id ?? ""
  }, [targetUrls, activeTargetUrlId])

  useEffect(() => () => {
    refreshEsRef.current?.close()
  }, [])

  useEffect(() => {
    const status = activeRefresh?.run?.status
    if (!status) return
    const terminal = status === "passed" || status === "failed" || status === "cancelled" || status === "interrupted"
    if (terminal) {
      refreshEsRef.current?.close()
      refreshAuthProfiles()
    }
  }, [activeRefresh?.run?.status, refreshAuthProfiles])

  const selectedProfile = useMemo(
    () => authProfiles.find((p) => p.id === effectiveProfileId) ?? null,
    [authProfiles, effectiveProfileId],
  )

  const caseLabel = useMemo(() => {
    if (!selectedProfile) return null
    const testCase = allCases.find((c) => c.id === selectedProfile.sourceCaseId)
    return testCase ? `${testCase.caseCode}${testCase.purpose ? ` · ${testCase.purpose}` : ""}` : selectedProfile.sourceCaseId
  }, [selectedProfile, allCases])

  const openCreateForm = () => {
    setEditingProfile(null)
    setShowForm(true)
  }

  const openEditForm = (profile: AuthProfile) => {
    setEditingProfile(profile)
    setShowForm(true)
  }

  const handleSubmitForm = async (form: ProfileFormState) => {
    if (!form.name.trim() || !form.sourceCaseId) return
    await saveAuthProfile({
      id: form.id,
      projectId: selectedProject.id,
      name: form.name.trim(),
      description: form.description.trim(),
      sourceCaseId: form.sourceCaseId,
      usePersistentProfile: form.usePersistentProfile,
      prerequisiteAuthProfileIds: form.prerequisiteAuthProfileIds,
    })
    setShowForm(false)
  }

  const handleRefreshState = async (profile: AuthProfile, targetUrlId: string) => {
    const result = await refreshAuthProfileState(profile.id, targetUrlId)
    if (!result) return
    const initial: ActiveRefresh = {
      profileId: profile.id,
      targetUrlId,
      runId: result.runId,
      testBaseUrl: result.testBaseUrl,
      run: null,
    }
    setActiveRefresh(initial)
    refreshEsRef.current?.close()
    const es = new EventSource(streamUrl(apiRoutes.runs.stream(result.runId)))
    refreshEsRef.current = es
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as ExecutionRun
        setActiveRefresh((current) =>
          current && current.runId === data.id ? { ...current, run: data } : current,
        )
      } catch {
        // ignore
      }
    }
    es.onerror = () => {
      es.close()
      setActiveRefresh((current) => {
        if (current && (!current.run || current.run.status === "queued" || current.run.status === "running")) {
          return { ...current, run: { ...(current.run as any), status: "failed" } }
        }
        return current
      })
    }
  }

  return {
    controller,
    targetUrls,
    projectCases,
    showForm,
    setShowForm,
    editingProfile,
    effectiveProfileId,
    setSelectedProfileId,
    effectiveTargetUrlId,
    setActiveTargetUrlId,
    activeRefresh,
    setActiveRefresh,
    sandbox,
    setSandbox,
    selectedProfile,
    caseLabel,
    openCreateForm,
    openEditForm,
    handleSubmitForm,
    handleRefreshState,
  }
}
