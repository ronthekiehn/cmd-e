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
      assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent");
      assert.equal(options.method, "POST");
      assert.equal(options.headers["x-goog-api-key"], env.API_KEY);
      const payload = JSON.parse(options.body);
      assert.equal(payload.generationConfig.responseMimeType, "application/json");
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
