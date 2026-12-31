export class UserError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export function messageOf(error: unknown, fallback: string) {
  if (error instanceof UserError) return error.message
  // Provider errors and child processes can include private input or an access token.
  console.error(fallback, error instanceof Error ? error.name : 'Unknown error')
  return fallback
}
