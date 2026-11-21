import type { ZodError } from 'zod'

export type ActionState =
  | { status: 'idle' }
  | { status: 'error'; message: string; fieldErrors?: Record<string, string> }
  | { status: 'success'; message?: string }

export const idleState: ActionState = { status: 'idle' }

export function actionError(
  message: string,
  fieldErrors?: Record<string, string>,
): ActionState {
  return { status: 'error', message, fieldErrors }
}

export function fieldErrorsFrom(error: ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_form'
    if (!out[path]) out[path] = issue.message
  }
  return out
}

export function parseForm<T>(
  schema: { safeParse: (data: unknown) => { success: true; data: T } | { success: false; error: ZodError } },
  formData: FormData,
): { ok: true; data: T } | { ok: false; state: ActionState } {
  const raw = Object.fromEntries(formData)
  const result = schema.safeParse(raw)
  if (!result.success) {
    return {
      ok: false,
      state: actionError(
        'Please correct the highlighted fields.',
        fieldErrorsFrom(result.error),
      ),
    }
  }
  return { ok: true, data: result.data }
}
