// Treat each JSON-RPC line as a unit. Async iteration also applies
// backpressure while the handler waits.
async function lines(stream, limit, handle) {
  let pending = "";
  stream.setEncoding("utf8");
  for await (const chunk of stream) {
    pending += chunk;
    let i;
    while ((i = pending.indexOf("\n")) >= 0) {
      if (i > limit) throw Error("Frame too large");
      const msg = JSON.parse(pending.slice(0, i));
      pending = pending.slice(i + 1);
      if (msg?.jsonrpc !== "2.0") throw Error("Expected JSON-RPC");
      await handle(msg);
    }
    if (pending.length > limit) throw Error("Frame too large");
  }
}
module.exports = { lines };
