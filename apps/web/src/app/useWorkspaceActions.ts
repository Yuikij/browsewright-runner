import type { WorkspaceActionParams } from "./hooks/types.js"
import { useProjectActions } from "./hooks/actions/useProjectActions.js"
import { useTestActions } from "./hooks/actions/useTestActions.js"
import { useTaskActions } from "./hooks/actions/useTaskActions.js"
import { useRecorderActions } from "./hooks/actions/useRecorderActions.js"

export function useWorkspaceActions(params: WorkspaceActionParams) {
  const projectActions = useProjectActions(params)
  const testActions = useTestActions(params, projectActions.refreshWorkspace)
  const taskActions = useTaskActions(params)
  const recorderActions = useRecorderActions(params)

  return {
    ...projectActions,
    ...testActions,
    ...taskActions,
    ...recorderActions,
  }
}
