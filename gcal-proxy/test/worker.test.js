import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

const env = { API_KEY: "fake-key" };
const timestamp = "2026-12-10T19:00:00-08:00";
const request = (path, input) => new Request(`https://worker.example${path}`, {
  method: "POST",
  body: JSON.stringify({ input, timestamp }),
});

for (const [path, input, output] of [
  ["/event", "Dinner tomorrow at 7", {
    Type: "Event", Title: "Dinner", Start: "2026-12-11T19:00:00", End: "", Other: "",
  }],
  ["/recurrence", "Every Friday", { freq: "WEEKLY", interval: 1 }],
]) {
  test(`${path} sends the configured Gemini model and returns the extension's JSON shape`, async (t) => {
    const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
      assert.equal(options.method, "POST");
      assert.equal(options.headers["x-goog-api-key"], env.API_KEY);
      const payload = JSON.parse(options.body);
      assert.equal(payload.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(payload.generationConfig.responseJsonSchema.required, path === "/event" ? ["Type", "Title", "Start", "End", "Other"] : ["freq", "interval"]);
      assert.ok(payload.contents[0].parts[0].text.includes(input));
      assert.ok(payload.contents[0].parts[0].text.includes(timestamp));
      assert.match(payload.systemInstruction.parts[0].text, path === "/event" ? /Title/ : /freq/);
      return Response.json({ candidates: [{ content: { parts: [
        { thought: true, text: "Not part of the result" },
        { text: JSON.stringify(output) },
      ] } }] });
    });
    const response = await worker.fetch(request(path, input), env);
    assert.equal(mock.mock.callCount(), 1);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "application/json");
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    assert.deepEqual(await response.json(), output);
  });
}

test("missing model output is an error rather than an empty success", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ candidates: [] }));
  t.mock.method(console, "error", () => {});
  const response = await worker.fetch(request("/event", "Dinner"), env);
  assert.equal(response.status, 500);
  assert.equal(typeof (await response.json()).error, "string");
});

test("CORS preflight works without calling Gemini", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected fetch"); });
  const response = await worker.fetch(new Request("https://worker.example/event", { method: "OPTIONS" }), {});
  assert.ok(response.ok);
  assert.equal(response.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
  assert.equal(mock.mock.callCount(), 0);
});

test("429 exposes only sanitized quota and retry information", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: {
    status: "RESOURCE_EXHAUSTED",
    message: "private project=1234, credential=secret",
    details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [
        { quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
          quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
          quotaValue: "0", quotaDimensions: { project: "private-project" } },
        { quotaMetric: "do-not-echo-this", quotaValue: "1234" },
      ] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "2.25s" },
      { "@type": "type.googleapis.com/google.rpc.ErrorInfo", metadata: { consumer: "projects/1234" } },
    ],
  } }, { status: 429, headers: { "X-Private": "secret" } }));
  const result = await worker.fetch(request("/recurrence", "synthetic"), env);
  assert.equal(result.status, 429);
  assert.equal(result.headers.get("x-private"), null);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await result.json(), {
    error: "Gemini rate limited this request",
    upstream: { httpStatus: 429, model: "gemini-3.5-flash-lite", status: "RESOURCE_EXHAUSTED",
      quotas: [{ kind: "requests_per_day", limit: 0 }], retryAfterSeconds: 3 },
  });
});

test("bare non-JSON 429 stays actionable without exposing the body", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("private upstream payload", { status: 429 }));
  const result = await worker.fetch(request("/event", "synthetic"), env);
  assert.equal(result.status, 429);
  assert.deepEqual(await result.json(), {
    error: "Gemini rate limited this request",
    upstream: { httpStatus: 429, model: "gemini-3.5-flash-lite" },
  });
});

test("explicit next weekdays use the supplied local date, not the server date", async (t) => {
  for (const [timestamp, input, expected] of [
    ["12/10/2026, 10:00:00 AM", "Coffee next Saturday", "Coffee 2026-12-12"],
    ["2026-12-31T23:30:00-08:00", "Review next Thursday", "Review 2027-01-07"],
    ["invalid reference", "Coffee next Saturday", "Coffee next Saturday"],
    ["2026-02-31T10:00:00Z", "Coffee next Saturday", "Coffee next Saturday"],
  ]) {
    const mock = t.mock.method(globalThis, "fetch", async (_url, options) => {
      assert.equal(JSON.parse(options.body).contents[0].parts[0].text, "Reference timestamp: " + timestamp + "\n\nUser input: " + expected);
      return Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] });
    });
    const response = await worker.fetch(new Request("https://worker.example/event", {
      method: "POST", body: JSON.stringify({ input, timestamp }),
    }), env);
    assert.equal(response.status, 200);
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
  }
});
