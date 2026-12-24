import { expect, it } from "vitest";
// @ts-expect-error Plain Electron module.
import { createDriver } from "../../desktop/driver.cjs";

// A real child process that speaks the driver's side of the protocol.
const fixture = `
  const rl = require("node:readline").createInterface({ input: process.stdin });
  let ready = false;
  rl.on("line", line => {
    const { id, method, params } = JSON.parse(line);
    if (method === "notifications/initialized") ready = true;
    if (id === undefined) return;
    const reply = result => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
    if (method === "initialize") return setTimeout(() => reply({}), 50);
    if (params.name === "crash") process.exit(1);
    if (params.name === "hang") return;
    if (params.name === "garbage") return console.log("{");
    if (params.name === "reject") return console.log(JSON.stringify({ jsonrpc: "2.0", id, error: { code: 1, message: "não" } }));
    reply({ ready, pid: process.pid, arguments: params.arguments, env: {
      telemetry: process.env.CUA_DRIVER_RS_TELEMETRY_ENABLED, update: process.env.CUA_DRIVER_RS_UPDATE_CHECK, track: process.env.DO_NOT_TRACK } });
  });`;
const start = (timeout?: number) => createDriver({ program: process.execPath, args: ["-e", fixture], timeout });

it("starts once, after the handshake, with telemetry and self-updates off", async () => {
  const driver = start();
  const [a, b] = await Promise.all([driver.call("a", { x: 1 }), driver.call("b")]);
  expect(a).toMatchObject({ ready: true, arguments: { x: 1 }, env: { telemetry: "false", update: "false", track: "1" } });
  expect(b.pid).toBe(a.pid);
  driver.close();
  await expect(driver.call("a")).rejects.toMatchObject({ code: "DRIVER_STOPPED" });
});

it.each(["crash", "hang", "garbage"])("fails pending calls on %s and recovers in a new process", async name => {
  const driver = start(3000);
  try {
    const { pid } = await driver.call("a");
    const other = expect(driver.call(name, {}, 300)).rejects.toMatchObject({ code: "DRIVER_STOPPED" });
    await other;
    expect((await driver.call("a")).pid).not.toBe(pid);
  } finally { driver.close(); }
});

it("rejects refused requests without losing the process and cancels work on close", async () => {
  const driver = start();
  const { pid } = await driver.call("a");
  await expect(driver.call("reject")).rejects.toMatchObject({ code: "ACTION_FAILED" });
  expect((await driver.call("a")).pid).toBe(pid);
  const pending = expect(driver.call("hang")).rejects.toMatchObject({ code: "DRIVER_STOPPED" });
  driver.close();
  await pending;
});

it("reports a missing executable instead of throwing", async () => {
  const driver = createDriver({ program: "/nao/existe" });
  await expect(driver.call("a")).rejects.toMatchObject({ code: "DRIVER_STOPPED" });
  driver.close();
});
