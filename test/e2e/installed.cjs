// The packaged tray denies control to a paired client until the person allows it.
const { open, assert } = require("./session.cjs");

async function test() {
  const { request, call, close } = await open({ auto: false });
  try {
    const { result } = await request("tools/list", {});
    assert.ok(result.tools.some(tool => tool.name === "screenshot"));
    for (const name of ["screenshot", "list_windows"]) assert.equal((await call(name)).code, "-32001");
    console.log("Bandeja, conector e recusa inicial OK");
  } finally { await close(); }
}
test().then(() => process.exit(0), error => { console.log("::error title=Aplicativo instalado::" + error.message); process.exit(1); });
