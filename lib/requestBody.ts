/** Bound JSON before parsing, including chunked bodies without Content-Length. */
export class RequestBodyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function readJsonObject(req: Request, limit = 8192): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length")) > limit) {
    throw new RequestBodyError(413, "body_too_large");
  }
  const reader = req.body?.getReader();
  if (!reader) throw new RequestBodyError(400, "invalid_json");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => undefined);
        throw new RequestBodyError(413, "body_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new RequestBodyError(400, "invalid_json");
  }
}
