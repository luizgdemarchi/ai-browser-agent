const { LONG_EDGE } = require("./displays.cjs");

const TEXT_LIMIT = 12000; // Characters of accessibility text per reply.
const VIEW_LIMIT = 64;
// These accept a posted key and ignore it.
const TERMINAL = /^(windowsterminal|mintty|alacritty|wezterm)/i;
const BROWSER = /edge|chrom|firefox|brave|opera|vivaldi|safari|browser/i;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const refuse = (code, message, details) => { throw Object.assign(Error(message), { code, details }); };

// What the driver reports, in the words the agent and the person need.
const refusals = new Map(Object.entries({
  surface_identity_unproven: ["CAPTURE_FAILED", "O compositor Wayland não confirmou a identidade da janela. Confira as permissões de captura ou use uma sessão X11."],
  screen_locked: ["CAPTURE_BLOCKED", "A sessão está bloqueada. Aguarde a pessoa desbloquear a tela."],
  background_uipi_blocked: ["ELEVATED_WINDOW", "Este aplicativo roda como administrador e o sistema bloqueia o controle. Só a pessoa pode operá-lo."],
  background_occluded: ["FOREGROUND_REQUIRED", "O ponto está coberto por outra janela. Tente o controle por element."],
  stale_element_token: ["STALE_VIEW", "A janela mudou. Capture de novo e use os números novos."],
  element_disabled: ["ELEMENT_DISABLED", "O controle está desativado. Confira o que falta para habilitá-lo."],
  element_not_visible: ["ELEMENT_NOT_VISIBLE", "O controle está fora da área visível. Role a janela e capture de novo."],
  point_outside_window: ["OUT_OF_IMAGE", "O ponto fica fora da janela."],
  window_minimized: ["WINDOW_MINIMIZED", "A janela está minimizada. Peça para a pessoa restaurá-la ou use focus_window com a concordância dela."],
  window_target_not_found: ["WINDOW_NOT_FOUND", "A janela não existe mais. Liste as janelas."],
  window_target_mismatch: ["WINDOW_NOT_FOUND", "A janela agora pertence a outro aplicativo. Liste as janelas."],
  foreground_unavailable: ["FOREGROUND_DENIED", "O sistema não permitiu trazer a janela para a frente. Peça para a pessoa clicar nela."],
  menu_path_unavailable: ["MENU_NOT_FOUND", "Este caminho de menu não existe ou não está acessível. Confira os nomes na captura."],
  option_not_found: ["ACTION_FAILED", "A opção não existe neste controle."],
  input_delivery_unavailable: ["TEXT_NOT_SUPPORTED", "Esta janela não recebe texto do controle nativo, nem em primeiro plano. Use outro aplicativo, como o Terminal do Windows no lugar do console clássico, ou peça para a pessoa digitar."],
  app_unresponsive: ["APP_NOT_RESPONDING", "O aplicativo não está respondendo. Espere e capture de novo."],
}));
const needsForeground = ["FOREGROUND_REQUIRED",
  "Este aplicativo não aceita esta ação em segundo plano. Nada foi feito. Tente element ou set_value. " +
  "Se não der, explique que será preciso usar o mouse e o teclado e espere a concordância da pessoa para repetir com foreground."];

function outcome(result) {
  const data = result?.structuredContent ?? {};
  const code = data.code ?? data.refusal?.code ?? data.error?.code;
  if (!result?.isError && data.effect !== "refused") return data.effect;
  const text = (result?.content ?? []).filter(item => item.type === "text").map(item => item.text).join("\n").slice(0, 400);
  if (code === "tool_invocation_failed" && text.startsWith("X11 window enumeration unavailable:"))
    refuse("DISPLAY_UNAVAILABLE", "Abra o Pata na sessão gráfica Linux da pessoa e confira a conexão com o servidor X11.");
  const [name, message] = refusals.get(code) ??
    (String(code).startsWith("background_") ? needsForeground : ["ACTION_FAILED", "O sistema recusou a ação. Capture de novo antes de tentar outra forma."]);
  refuse(name, message, text);
}
const effects = {
  confirmed: "Ação concluída.",
  partial: "A ação foi aplicada só em parte. Confira a imagem.",
  suspected_noop: "O aplicativo não mostrou mudança. Confira a imagem antes de repetir.",
};

// One per authenticated connection. Views, window numbers and the native
// process are never shared between clients.
function createComputer({ driver, displays, ownPid = process.pid, platform = process.platform, settle = 400, ownTitle }) {
  const views = new Map();
  let lastView = 0, known;

  async function windows() {
    const result = await driver.call("list_windows");
    outcome(result);
    const all = (result.structuredContent?.windows ?? []).map(item => ({
      id: item.window_id, pid: item.pid, app: String(item.app_name ?? ""), title: String(item.title ?? ""),
      bounds: item.bounds ?? { x: 0, y: 0, width: 0, height: 0 }, order: item.z_index ?? -1,
      visible: item.is_on_screen !== false && item.minimized !== true, minimized: item.minimized === true,
    })).sort((a, b) => b.order - a.order);
    const own = all.filter(item => item.pid === ownPid);
    const list = all.filter(item => item.pid !== ownPid &&
      (item.visible || item.minimized || platform !== "win32") &&
      (item.title || (item.visible && item.bounds.width >= 120 && item.bounds.height >= 80)));
    const fresh = known && list.filter(item => !known.has(item.id));
    known = new Map(list.map(item => [item.id, item]));
    return { list, own, fresh: fresh ?? [], front: list.find(item => item.visible && item.title && item.order !== -1) };
  }
  function describe(item, front, titles = true) {
    const place = item.minimized ? "minimizada" : !item.visible ? "fora da tela" :
      "monitor " + (displays.containing(item.bounds) ?? "?") + (item === front ? " · na frente" : "");
    return "[" + item.id + "] " + item.app + (titles ? " · " + JSON.stringify(item.title) : "") + " · " + place;
  }
  // Titles can hold private data. `discreet` replaces them under a mask.
  function listing(items, front) {
    return { details: items.map(item => describe(item, front)).join("\n"),
      discreet: items.map(item => describe(item, front, false)).join("\n") };
  }

  function remember(target) {
    // Coordinates of a whole monitor stop being reliable after any action.
    for (const [number, view] of views) if (view.key === target.key) views.delete(number);
    if (views.size >= VIEW_LIMIT) views.delete(views.keys().next().value);
    views.set(++lastView, target);
    return lastView;
  }
  function forget(view) {
    for (const [number, other] of views) if (other === view || other.display) views.delete(number);
  }

  async function lookAtWindow(id, { query, native = false, pid } = {}) {
    let item = known?.get(id);
    if (!item) item = (await windows()).list.find(other => other.id === id);
    if (!item || (pid !== undefined && item.pid !== pid)) refuse("WINDOW_NOT_FOUND", "Janela não encontrada. Liste as janelas.");
    // Protected mode compares the image with the window rectangle, so it needs
    // every native pixel and no accessibility text.
    const result = await driver.call("get_window_state", { pid: item.pid, window_id: id,
      max_image_dimension: native ? 0 : LONG_EDGE, include_accessibility_tree: !native, ...(query ? { query } : {}) });
    const data = result.structuredContent ?? {};
    const image = (result.content ?? []).find(part => part.type === "image");
    if (result.isError || !image) {
      const reason = data.code ?? data.refusal?.code ?? data.screenshot_error;
      if (refusals.has(reason)) refuse(...refusals.get(reason));
      const now = (await windows()).list.find(other => other.id === id);
      if (!now) refuse("WINDOW_NOT_FOUND", "A janela foi fechada. Liste as janelas.");
      if (now.minimized) refuse(...refusals.get("window_minimized"));
      refuse("CAPTURE_FAILED", "Não foi possível capturar esta janela.", String(data.screenshot_error ?? "").slice(0, 400));
    }
    const view = remember({ key: "window/" + id, window: item, snapshot: data.snapshot_id,
      width: data.screenshot_width, height: data.screenshot_height });
    const notes = ["view " + view + " · janela " + id + " · imagem de " + data.screenshot_width + "×" + data.screenshot_height + " px"];
    if (String(data.degraded_reason).startsWith("chromium_occluded"))
      notes.push("Janela de navegador coberta. Imagem e controles podem estar atrasados até ela ficar visível.");
    else if (!native && !data.element_count)
      notes.push("Esta janela não expõe controles. Use x,y da imagem.");
    const tree = String(data.tree_markdown ?? "");
    let details = item.app + " · " + JSON.stringify(data.window_title ?? item.title);
    if (data.owned_windows?.length) details += "\nJanelas ligadas a esta:\n" +
      data.owned_windows.map(other => "[" + other.window_id + "] " + JSON.stringify(other.title)).join("\n");
    const lastLine = tree.lastIndexOf("\n", TEXT_LIMIT);
    if (!native && tree) details += "\nControles:\n" + (tree.length <= TEXT_LIMIT ? tree :
      tree.slice(0, lastLine > 0 ? lastLine : TEXT_LIMIT) + "\n(lista cortada. Use query para procurar um controle)");
    return { view, notes, details, image: { mimeType: image.mimeType, data: image.data } };
  }
  async function lookAtDisplay(number) {
    const { list, front } = await windows();
    const { image, width, height, display } = await displays.capture(number);
    const view = remember({ key: "display/" + display.id, display, width, height });
    const here = list.filter(item => item.visible && displays.containing(item.bounds) === number);
    const { details, discreet } = listing(here, front);
    return { view, image, notes: ["view " + view + " · monitor " + number + " · imagem de " + width + "×" + height + " px"],
      details: "Janelas neste monitor:\n" + details, discreet: "Janelas neste monitor:\n" + discreet };
  }

  // The person answers confirmations. The agent must not click, type into or
  // raise anything drawn by the tray itself.
  async function ownSurface(point) {
    const { own, front } = await windows();
    const covering = own.filter(item => item.visible && item.title !== ownTitle);
    if (point ? covering.some(({ bounds: b }) => point.x >= b.x && point.y >= b.y && point.x < b.x + b.width && point.y < b.y + b.height)
      : covering.some(item => !front || item.order > front.order))
      refuse("PROTECTED_WINDOW", "Há uma janela do pata-desktop neste ponto. Só a pessoa pode responder a ela.");
  }

  // Maps a validated tool call to one native request.
  function windowRequest(name, args, view) {
    // The driver raises the window for menus on Windows, whatever was asked.
    if (platform === "win32" && !args.foreground &&
        (name === "menu" || (name === "press_keys" && TERMINAL.test(view.window.app)))) refuse(...needsForeground);
    const target = { pid: view.window.pid, window_id: view.window.id };
    const mode = { delivery_mode: args.foreground ? "foreground" : "background" };
    if (args.element !== undefined) {
      if (!view.snapshot) refuse("ELEMENT_NOT_FOUND", "Esta captura não tem controles numerados. Use x,y.");
      // Linux AT-SPI tokens already bind both the process and the window.
      if (platform === "linux") delete target.window_id;
      Object.assign(target, { element_token: view.snapshot + ":" + args.element });
    }
    if (args.x !== undefined) Object.assign(target, { x: args.x, y: args.y });
    switch (name) {
      case "click": return ["click", { ...target, ...mode, button: args.button ?? "left", count: args.count ?? 1,
        ...(args.modifiers?.length ? { modifier: args.modifiers } : {}) }];
      case "type_text": return ["type_text", { ...target, ...mode, text: args.text, literal: true }];
      case "set_value": return ["set_value", { ...target, ...(platform === "linux" ? mode : {}), value: args.value }];
      case "press_keys": return args.keys.length === 1 ? ["press_key", { ...target, ...mode, key: args.keys[0] }] :
        ["hotkey", { ...target, ...mode, keys: args.keys }];
      case "scroll": return ["scroll", { ...target, ...mode, direction: args.direction, amount: args.amount ?? 3 }];
      case "drag": return ["drag", { ...target, ...mode, from_x: args.from_x, from_y: args.from_y, to_x: args.to_x, to_y: args.to_y }];
      case "menu": return ["invoke_menu", { ...target, ...mode, path: args.path }];
    }
    refuse("DISPLAY_VIEW_REQUIRED", "Esta ação precisa da captura de um monitor. Use screenshot com display.");
  }
  function displayRequest(name, args, view) {
    const scope = { scope: "desktop" };
    const at = (px, py) => {
      const place = displays.point(view, px, py);
      if (!place) refuse("STALE_VIEW", "Os monitores mudaram. Capture de novo.");
      return place;
    };
    if (args.element !== undefined || ["set_value", "menu"].includes(name) || (name === "type_text" && args.x !== undefined))
      refuse("WINDOW_VIEW_REQUIRED", "Esta ação precisa da captura de uma janela. Use screenshot com window.");
    if (name === "drag") {
      const from = at(args.from_x, args.from_y), to = at(args.to_x, args.to_y);
      return { points: [from, to], request: ["drag", { ...scope, from_x: from.native.x, from_y: from.native.y, to_x: to.native.x, to_y: to.native.y }] };
    }
    if (name === "type_text") return { points: [], request: ["type_text", { ...scope, text: args.text, literal: true }] };
    if (name === "press_keys") return { points: [], request: args.keys.length === 1 ?
      ["press_key", { ...scope, key: args.keys[0] }] : ["hotkey", { ...scope, keys: args.keys }] };
    const place = args.x === undefined ? at(Math.floor(view.width / 2), Math.floor(view.height / 2)) : at(args.x, args.y);
    const { x, y } = place.native;
    return { points: [place], request: name === "hover" ? ["move_cursor", { ...scope, x, y }] :
      name === "scroll" ? ["scroll", { ...scope, x, y, delivery_mode: "foreground", direction: args.direction, amount: args.amount ?? 3 }] :
      ["click", { ...scope, x, y, delivery_mode: "foreground", button: args.button ?? "left", count: args.count ?? 1,
        ...(args.modifiers?.length ? { modifier: args.modifiers } : {}) }] };
  }

  async function act(name, args, { before, window }) {
    const view = views.get(args.view);
    if (!view || (window && (view.window?.id !== window.id || view.window.pid !== window.pid)))
      refuse("STALE_VIEW", "Este view não vale mais. Use o da captura mais recente ou capture de novo.");
    for (const [px, py] of [[args.x, args.y], [args.from_x, args.from_y], [args.to_x, args.to_y]])
      if (px !== undefined && (px >= view.width || py >= view.height))
        refuse("OUT_OF_IMAGE", "O ponto fica fora da imagem de " + view.width + "×" + view.height + " px.");
    let request, points;
    if (view.display) {
      ({ request, points } = displayRequest(name, args, view));
      if (args.foreground !== true) refuse("FOREGROUND_REQUIRED",
        "Ações em um monitor usam o mouse e o teclado da pessoa. Prefira a captura da janela. " +
        "Se não der, peça a concordância dela e repita com foreground.");
    } else request = windowRequest(name, args, view);
    if (view.display || args.foreground) {
      // macOS reports window bounds in scaled units, like the monitor list.
      if (points?.length) for (const { native, dip } of points) await ownSurface(platform === "darwin" ? dip : native);
      else await ownSurface();
    }
    before({ name, background: !view.display && !args.foreground, point: points?.at(-1)?.dip });
    let effect;
    try {
      effect = outcome(await driver.call(...request));
    } catch (error) {
      // A refusal left the window untouched. Anything else may have acted.
      if (["STALE_VIEW", "ACTION_FAILED", "DRIVER_STOPPED"].includes(error.code)) forget(view);
      throw error;
    }
    forget(view);
    const note = effects[effect] ?? "Ação enviada. Confira o resultado na imagem.";
    // Protected mode reviews every capture, including the one after an action.
    if (window) return { notes: ["Ação enviada. Peça outra captura para conferir o resultado."] };
    await pause(settle);
    const { list, fresh, front } = await windows();
    // Native handles can be recycled between dispatch and the follow-up image.
    const opened = fresh.length ? listing(fresh, front) : undefined;
    let next;
    try {
      next = view.display ? await lookAtDisplay(displays.list().find(item => item.id === view.display.id)?.number ?? view.display.number)
        : await lookAtWindow(view.window.id, { pid: view.window.pid });
    } catch (error) {
      if (!["WINDOW_NOT_FOUND", "WINDOW_MINIMIZED", "CAPTURE_FAILED"].includes(error.code)) throw error;
      const rest = listing(list, front);
      return { notes: [note, "A janela não está mais disponível para captura. Confira a lista e escolha a próxima."],
        details: rest.details, discreet: rest.discreet };
    }
    next.notes.unshift(note);
    if (opened) {
      next.details = "Janelas novas:\n" + opened.details + "\n" + next.details;
      next.discreet = "Janelas novas:\n" + opened.discreet + (next.discreet ? "\n" + next.discreet : "");
    }
    return next;
  }

  // The window that has the keyboard. Stacking order alone can't tell: a new
  // window may be on top without focus. Only Windows lets applications take it.
  async function focused() {
    if (platform !== "win32") return;
    const active = ((await driver.call("list_apps")).structuredContent?.apps ?? []).find(item => item.active);
    return active && (await windows()).list.find(item => item.pid === active.pid && item.visible);
  }
  // Several applications activate themselves when they open. Give the keyboard
  // back only while the new window has it. The person may have moved on.
  async function giveBack(person, found) {
    if (!person || person.id === found.id || (await focused())?.id !== found.id) return "Aberto em segundo plano.";
    const back = await driver.call("bring_to_front", { pid: person.pid, window_id: person.id });
    return back.isError ? "O aplicativo tomou o foco da pessoa ao abrir e o sistema não deixou devolver. Avise-a." :
      "O aplicativo tomou o foco ao abrir. A janela que a pessoa usava voltou para a frente.";
  }

  async function open(args, { before }) {
    const person = await focused();
    const previous = new Map((await windows()).list.map(item => [item.id, item.title]));
    before({ name: "open_app", background: true });
    const result = await driver.call("launch_app", args.url ? { urls: [args.url] } : { name: args.name });
    try { outcome(result); }
    catch (error) {
      refuse("APP_NOT_FOUND", "O sistema não conseguiu abrir. Confira o nome ou o endereço com a pessoa.", error.details);
    }
    const launched = new Set((result.structuredContent?.windows ?? []).map(item => item.window_id));
    let found, listed;
    for (let i = 0; i < 20 && !found; i++) {
      await pause(settle);
      listed = await windows();
      const candidates = listed.list.filter(item => item.visible && item.bounds.width >= 60 && item.bounds.height >= 60);
      found = candidates.find(item => !previous.has(item.id) && launched.has(item.id)) ??
        candidates.find(item => !previous.has(item.id)) ??
        // Single-instance applications answer with the window they already had.
        (i >= 5 ? candidates.find(item => launched.has(item.id)) : undefined) ??
        // An open browser adds a tab, which changes the title of its window.
        (i >= 3 && args.url ? candidates.find(item => BROWSER.test(item.app) && previous.get(item.id) !== item.title) : undefined);
    }
    if (!found) return { notes: ["Abertura solicitada, sem janela nova até agora. " +
      (args.url ? "O endereço pode ter aberto em uma janela de navegador já existente." : "Liste as janelas de novo em alguns segundos.")],
      ...listing(listed.list, listed.front) };
    await pause(settle);
    const note = await giveBack(person, found);
    const next = await lookAtWindow(found.id, { pid: found.pid });
    next.notes.unshift(note);
    return next;
  }

  // Returns { notes, details?, discreet?, image?, view? }. `details` always
  // comes from applications; only `notes` is written by the tray.
  async function run(name, args, context) {
    if (name === "list_windows") {
      const { list, front } = await windows();
      const filter = args.app?.toLowerCase();
      const items = filter ? list.filter(item => (item.app + " " + item.title).toLowerCase().includes(filter)) : list;
      return { notes: [items.length ? items.length + (front ? " janelas, da frente para trás." : " janelas. Ordem desconhecida, escolha pelo número.") : "Nenhuma janela encontrada."], ...listing(items, front) };
    }
    if (name === "list_displays") return { notes: displays.list().map(({ number, width, height, x, y, primary }) =>
      "monitor " + number + " · " + width + "×" + height + " px · posição " + x + "," + y + (primary ? " · principal" : "")) };
    if (name === "screenshot") {
      if (args.wait_ms) await pause(args.wait_ms);
      if (args.display !== undefined) return lookAtDisplay(args.display);
      if (context.window) return lookAtWindow(context.window.id, { native: true, pid: context.window.pid });
      const id = args.window ?? (await windows()).front?.id;
      if (id === undefined) refuse("WINDOW_NOT_FOUND", "Não foi possível identificar a janela da frente. Use list_windows e informe window.");
      return lookAtWindow(id, { query: args.query });
    }
    if (name === "open_app") return open(args, context);
    if (name === "focus_window") {
      const item = (await windows()).list.find(other => other.id === args.window);
      if (!item) refuse("WINDOW_NOT_FOUND", "Janela não encontrada. Liste as janelas.");
      await ownSurface();
      context.before({ name, background: false });
      outcome(await driver.call("bring_to_front", { pid: item.pid, window_id: item.id }));
      await pause(settle);
      const next = await lookAtWindow(item.id, { pid: item.pid });
      next.notes.unshift("Janela trazida para a frente.");
      return next;
    }
    return act(name, args, context);
  }
  return { run, close: () => driver.close() };
}
module.exports = { createComputer };
