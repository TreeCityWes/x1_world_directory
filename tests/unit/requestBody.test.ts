import { describe, expect, it } from "vitest";
import { readJsonObject } from "@/lib/requestBody";

const request = (body: string, headers?: Record<string, string>) => new Request("http://localhost", {
  method: "POST", body, headers,
});

describe("bounded request JSON", () => {
  it("reads ordinary objects", async () => {
    await expect(readJsonObject(request('{"name":"ninja"}'))).resolves.toEqual({ name: "ninja" });
  });
  it.each(["null", "[]", "42", '"hello"', "{", ""])("rejects non-object or malformed JSON: %s", async (body) => {
    await expect(readJsonObject(request(body))).rejects.toMatchObject({ status: 400 });
  });
  it("limits actual bytes without trusting Content-Length", async () => {
    await expect(readJsonObject(request(JSON.stringify({ x: "a".repeat(9000) }), { "content-length": "2" })))
      .rejects.toMatchObject({ status: 413 });
  });
  it("rejects advertised oversized bodies early", async () => {
    await expect(readJsonObject(request("{}", { "content-length": "99999" }))).rejects.toMatchObject({ status: 413 });
  });
  it("counts UTF-8 bytes rather than characters", async () => {
    await expect(readJsonObject(request(JSON.stringify({ x: "🌍".repeat(3000) })))).rejects.toMatchObject({ status: 413 });
  });
});
