type ErrorRecord = Record<string, unknown>;

function asRecord(value: unknown): ErrorRecord | undefined {
  return typeof value === "object" && value !== null ? value as ErrorRecord : undefined;
}

/** Return the error and its causes, stopping at cycles or an unusually deep chain. */
export function errorChain(error: unknown): ErrorRecord[] {
  const chain: ErrorRecord[] = [];
  let current = asRecord(error);
  while (current && !chain.includes(current) && chain.length < 5) {
    chain.push(current);
    current = asRecord(current.cause);
  }
  return chain;
}

/** Log fields only: never include error objects, query parameters, or request bodies. */
export function errorLogFields(error: unknown): { message: string; code: string | number | undefined } {
  const chain = errorChain(error);
  const err = chain[0];
  let code: string | number | undefined;
  for (const item of chain) {
    const value = item.code;
    if ((typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value)) || typeof value === "number") {
      code = value;
      break;
    }
  }

  let message = typeof err?.message === "string" ? err.message : "Unknown error";
  const databaseError = chain.some((item) =>
    (typeof item.query === "string" && "params" in item) ||
    (typeof item.message === "string" && item.message.startsWith("Failed query:")) ||
    (typeof item.severity === "string" && typeof item.code === "string")
  );
  if (databaseError) {
    message = "Database query failed";
  } else if (err && "body" in err && err instanceof SyntaxError) {
    message = "Invalid request body";
  }
  return { message, code };
}
