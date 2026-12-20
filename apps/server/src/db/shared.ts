export const now = () => new Date().toISOString()

export const parseJson = <T,>(value: string | null | undefined, fallback: T): T => {
  if (!value) {
    return fallback
  }

  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}
