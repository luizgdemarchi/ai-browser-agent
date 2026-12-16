// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"enableIframePageLoading":true}}
import { beforeEach, describe, expect, it, vi } from "vitest";
import { collect, kindOf, locate, selectOption } from "../../src/extension/reader.js";
import { ToolError } from "../../src/shared/protocol.js";

function fakeRect(el: Element, x: number, y: number, w = 100, h = 20) {
  (el as HTMLElement).getBoundingClientRect = () =>
    ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON() {} }) as DOMRect;
}

describe("reader", () => {
  beforeEach(() => {
    document.title = "Teste";
    document.body.innerHTML = `
      <button id="b">Entrar</button>
      <input id="e" placeholder="Email">
      <input type="hidden" name="secret">
      <div style="display:none"><a href="#" id="hid">Oculto</a></div>
      <select id="s"><option value="a">Opção A</option><option value="b">Opção B</option></select>`;
    fakeRect(document.getElementById("b")!, 10, 10);
    fakeRect(document.getElementById("e")!, 10, 50, 200, 30);
    fakeRect(document.getElementById("hid")!, 10, 90);
    fakeRect(document.getElementById("s")!, 10, 130);
    for (const el of document.querySelectorAll("*")) (el as HTMLElement).scrollIntoView = () => {};
  });

  it("lists only visible interactive elements, numbered from 1", () => {
    const page = collect(document);
    expect(page.title).toBe("Teste");
    expect(page.elements.map((e) => [e.index, e.tag, e.label])).toEqual([
      [1, "button", "Entrar"],
      [2, "input", "Email"],
      [3, "select", "Opção A"],
    ]);
  });

  it("locates an element by its index at the center of its box", () => {
    collect(document);
    vi.spyOn(document, "elementFromPoint").mockReturnValue(document.getElementById("e"));
    expect(locate(2)).toEqual({ x: 110, y: 65 });
    vi.restoreAllMocks();
  });

  it("provides nearby text to distinguish repeated controls", () => {
    document.body.innerHTML = `<ul><li>Produto A <button>Comprar</button></li><li>Produto B <button>Comprar</button></li></ul>`;
    document.querySelectorAll("button").forEach((el) => fakeRect(el, 0, 0));
    expect(collect(document).elements.map((el) => [el.label, el.context])).toEqual([["Comprar", "Produto A"], ["Comprar", "Produto B"]]);
  });

  it("prefers the closest card and excludes hidden text from its context", () => {
    document.body.innerHTML = `<section><div>Produto A <span style="display:none">segredo</span><div><button>Comprar</button></div></div><div>Produto B <button>Comprar</button></div></section>`;
    document.querySelectorAll("button").forEach((el) => fakeRect(el, 0, 0));
    expect(collect(document).elements.map((el) => el.context)).toEqual(["Produto A", "Produto B"]);
  });

  it("rejects disabled, covered and removed elements", () => {
    const button = document.getElementById("b") as HTMLButtonElement;
    collect(document);
    button.disabled = true;
    expect(() => locate(1)).toThrow(/ELEMENT_DISABLED/);
    button.disabled = false;
    vi.spyOn(document, "elementFromPoint").mockReturnValue(document.body);
    expect(() => locate(1)).toThrow(/ELEMENT_COVERED/);
    button.remove();
    expect(() => locate(1)).toThrow(/ELEMENT_NOT_FOUND/);
    vi.restoreAllMocks();
  });

  it("accepts a descendant at the exact fractional click point", () => {
    const button = document.getElementById("b")!;
    button.innerHTML = "<span>Entrar</span>";
    fakeRect(button, 10.1, 10.2, 101, 21);
    collect(document);
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(button.firstElementChild);
    expect(locate(1)).toEqual({ x: 60.6, y: 20.7 });
    expect(hit).toHaveBeenCalledWith(60.6, 20.7);
    vi.restoreAllMocks();
  });

  it("checks the target and the frame in their respective documents", () => {
    document.body.innerHTML = `<iframe></iframe><div id="overlay"></div>`;
    const frame = document.querySelector("iframe")!;
    const inner = frame.contentDocument!;
    // happy-dom does not populate frameElement even with iframe loading enabled.
    Object.defineProperty(inner.defaultView!, "frameElement", { configurable: true, value: frame });
    inner.body.innerHTML = `<button>Dentro</button>`;
    const button = inner.querySelector("button")!;
    button.scrollIntoView = () => {};
    fakeRect(button, 10, 20, 40, 20);
    fakeRect(frame, 100, 200, 300, 200);
    const innerHit = vi.spyOn(inner, "elementFromPoint").mockReturnValue(button);
    const outerHit = vi.spyOn(document, "elementFromPoint").mockReturnValue(frame);
    expect(collect(document).elements.map((el) => el.label)).toEqual(["Dentro"]);
    expect(locate(1)).toEqual({ x: 130, y: 230 });
    expect(innerHit).toHaveBeenCalledWith(30, 30);
    expect(outerHit).toHaveBeenCalledWith(130, 230);
    outerHit.mockReturnValue(document.getElementById("overlay"));
    expect(() => locate(1)).toThrow(/ELEMENT_COVERED/);
    vi.restoreAllMocks();
  });

  it("rejects controls disabled by an aria-disabled ancestor", () => {
    const button = document.getElementById("b")!;
    const wrapper = document.createElement("div");
    wrapper.setAttribute("aria-disabled", "true");
    button.before(wrapper);
    wrapper.append(button);
    collect(document);
    expect(() => locate(1)).toThrow(/ELEMENT_DISABLED/);
  });

  it("throws ELEMENT_NOT_FOUND for an unknown index", () => {
    collect(document);
    try {
      locate(99);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ToolError);
      expect((e as ToolError).code).toBe("ELEMENT_NOT_FOUND");
    }
  });

  it("selects an option by text and fires change", () => {
    collect(document);
    const s = document.getElementById("s") as HTMLSelectElement;
    let changed = 0;
    s.addEventListener("change", () => changed++);
    selectOption(3, "Opção B");
    expect(s.value).toBe("b");
    expect(changed).toBe(1);
  });
  it("labels input buttons by value and image inputs by alt", () => {
    document.body.innerHTML = `
      <input type="submit" id="s1" value="Entrar">
      <input type="image" id="s2" alt="Buscar" src="x.png">`;
    fakeRect(document.getElementById("s1")!, 0, 0);
    fakeRect(document.getElementById("s2")!, 0, 30);
    expect(collect(document).elements.map((e) => e.label)).toEqual(["Entrar", "Buscar"]);
  });

  it("never returns password values", () => {
    document.body.innerHTML = `<input type="password" id="p" placeholder="Senha"><input type="password" id="q">`;
    (document.getElementById("p") as HTMLInputElement).value = "segredo123";
    fakeRect(document.getElementById("p")!, 0, 0);
    fakeRect(document.getElementById("q")!, 0, 30);
    const values = collect(document).elements.map((e) => e.value);
    expect(values).toEqual(["••••", ""]);
    expect(JSON.stringify(collect(document))).not.toContain("segredo123");
  });

  it("tells fill_form how to set each kind of field", () => {
    document.body.innerHTML = `<input type="checkbox" id="c" checked><input id="t"><select id="s"><option>A</option></select>`;
    for (const id of ["c", "t", "s"]) fakeRect(document.getElementById(id)!, 0, 0);
    collect(document);
    expect(kindOf(1)).toEqual({ kind: "toggle", checked: true });
    expect(kindOf(2)).toEqual({ kind: "text", checked: false });
    expect(kindOf(3)).toEqual({ kind: "select", checked: false });
  });
});
