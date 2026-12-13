import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "./server.js";

async function serve(t, request) {
  const app = createApp(request).listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => { app.close(); app.closeAllConnections(); });
  return "http://127.0.0.1:" + app.address().port + "/api";
}

const chat = (url, body, signal) => fetch(url + "/chat", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify(body), signal,
});

test("health, invalid input and identity errors", async t => {
  const url = await serve(t, async () => Response.json({}, {status:401}));
  assert.equal((await (await fetch(url + "/health")).json()).ok, true);
  assert.equal((await chat(url, {})).status, 400);
  const agents = await fetch(url + "/agents");
  assert.equal(agents.status, 401);
  assert.match((await agents.json()).error, /signed in/);
});

test("conversation and CRLF events", async t => {
  const url = await serve(t, async (path, init) => {
    if (path === "/conversations") return Response.json({id:"test"});
    assert.equal(JSON.parse(init.body).conversation, "test");
    return new Response('data: {"type":"response.output_text.delta","delta":"Hi"}\r\n\r\n');
  });
  const result = await (await chat(url, {agent:"a",message:"hello"})).text();
  assert.match(result, /event: token\ndata: {"delta":"Hi"}/);
  assert.match(result, /event: done/);
});

test("closing the tab cancels the upstream request", {timeout: 5000}, async t => {
  const started = Promise.withResolvers(), stopped = Promise.withResolvers();
  const url = await serve(t, async (path, {signal}) => {
    signal.addEventListener("abort", () => stopped.resolve(), {once:true});
    started.resolve();
    await stopped.promise;
    throw new Error("cancelled");
  });
  const controller = new AbortController();
  const pending = chat(url, {agent:"a",message:"hello"}, controller.signal).catch(e=>e);
  await started.promise;
  controller.abort();
  await Promise.all([pending, stopped.promise]);
});
