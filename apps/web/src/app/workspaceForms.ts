import type { UpsertProjectRequest, UpsertTaskRequest, UpsertTestCaseRequest } from "@browsewright/shared"

export const emptyProjectForm = (): UpsertProjectRequest => ({ name: "", description: "", testBaseUrl: "", version: "" })

export const emptyTaskForm = (): Omit<UpsertTaskRequest, "projectId"> => ({
  name: "",
  description: "",
  items: [],
  executionMode: { kind: "oneshot" },
  artifactPolicy: "always",
})

export const emptyCaseForm = (): Omit<UpsertTestCaseRequest, "projectId"> => ({
  caseCode: "",
  moduleName: "",
  moduleId: "",
  purpose: "",
  dependencyCaseIds: [],
  authProfileId: undefined,
  steps: [""],
  expectedResult: "",
  testType: "functional",
  bugId: "",
  note: "",
  aiScript: "",
  apiIntended: false,
})
