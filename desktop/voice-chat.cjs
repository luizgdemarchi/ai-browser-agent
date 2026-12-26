const { randomInt } = require("node:crypto");

// Exactly one authenticated connection, one request and one reply at a time.
// No transcript is written to the tray log.
function createChat({ signal, cancel, connected, allowed }) {
  const code = String(randomInt(100000, 1000000));
  let owner, waiter, pending, turn = 0, attempts = 0;
  const end = "Sessão encerrada. Pare de chamar voice_turn.";
  const fail = message => ({ error: "VOICE_OFF", notes: [message] });
  const idle = () => ({ notes: ["Sem fala ainda. Repita voice_turn com o mesmo código e sem resposta."] });
  function deliver() {
    if (!pending || !waiter || pending.sent) return;
    if (!allowed()) return cancel();
    pending.sent = true;
    waiter({ notes: [JSON.stringify({ turn, transcript: pending.text })] });
  }
  signal.addEventListener("abort", () => {
    waiter?.(fail(end));
    pending?.finish("");
  }, { once: true });
  return {
    code,
    disconnect(identity) { if (identity === owner) cancel(); },
    ask(text) {
      return new Promise(resolve => {
        if (signal.aborted || !owner || pending) return resolve("");
        turn++;
        const timeout = setTimeout(cancel, 120000);
        pending = { text, finish(answer) {
          clearTimeout(timeout);
          pending = undefined;
          resolve(answer);
        } };
        deliver();
      });
    },
    exchange({ code: supplied, reply, turn: number }, identity, request) {
      if (signal.aborted || request.aborted || !allowed()) return fail(end);
      if (owner && owner !== identity) return fail("Outro cliente já está conectado.");
      if (supplied !== code) {
        if (++attempts >= 5) cancel();
        return fail("Código incorreto. Confira com a pessoa.");
      }
      if (waiter || (reply !== undefined && (!pending?.sent || number !== turn || !reply.trim())))
        return fail("Resposta fora de ordem.");
      if (!owner) {
        owner = identity;
        connected();
      }
      if (reply !== undefined) pending.finish(reply);
      else if (pending?.sent) return fail("Responda ao turno " + turn + " antes de continuar.");
      return new Promise(resolve => {
        const timer = setTimeout(() => waiter(idle()), 25000);
        waiter = result => {
          clearTimeout(timer);
          request.removeEventListener("abort", cancel);
          waiter = undefined;
          resolve(result);
        };
        request.addEventListener("abort", cancel, { once: true });
        deliver();
      });
    },
  };
}
module.exports = { createChat };
