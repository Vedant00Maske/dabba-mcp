// One error shape for REST and MCP (PLAN.md 10): { error: { code, message, details, retryable } }.
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    readonly details: Record<string, unknown> = {},
    readonly retryable = false,
  ) {
    super(message);
  }
  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        details: this.details,
        retryable: this.retryable,
      },
    };
  }
}

export const ID_HINT =
  'Ids look like R001 or D0001. Use search_restaurants or get_menu to find real ones.';
