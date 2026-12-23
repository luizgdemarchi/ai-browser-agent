import { expect, it } from "vitest";
// @ts-expect-error Electron loads this CommonJS module directly.
import { checkUpdates } from "../../desktop/check-updates.cjs";

function release(version: string, arch = "x64") {
  return { tag_name: "pata-local-" + version, prerelease: version.includes("-"),
    assets: [{ state: "uploaded", name: "Pata-Local-" + version + "-Windows-" + arch + ".exe" }] };
}
const current = release("0.3.0-beta.3");
function check(rows: unknown[], version = "0.3.0-beta.3", ok = true) {
  return checkUpdates({ version, autoLocal: true, platform: "win32", arch: "x64",
    request: async () => ({ ok, json: async () => rows }) });
}

it("offers only the newest matching local installer and builds a trusted URL", async () => {
  await expect(check([release("0.3.0-beta.9"), { ...release("0.3.0-beta.10"), html_url: "https://invalid.example" },
    release("0.4.0", "arm64"), { ...release("0.5.0"), draft: true },
    { ...release("0.6.0"), tag_name: "pata-0.6.0" }, current])).resolves.toMatchObject({
    version: "0.3.0-beta.10", url: "https://github.com/luizgdemarchi/pata-desktop/releases/tag/pata-local-0.3.0-beta.10",
  });
});
it("reports up to date for the same build or an older build", async () => {
  await expect(check([current, release("0.3.0-beta.2")])).resolves.toBeNull();
});
it("prefers stable over its beta and never moves stable to a beta", async () => {
  await expect(check([release("0.3.0")])).resolves.toMatchObject({version:"0.3.0"});
  await expect(check([release("0.3.0"), release("0.4.0-beta.1")], "0.3.0")).resolves.toBeNull();
});
it("reports missing installers and network errors separately from up to date", async () => {
  await expect(check([])).rejects.toThrow();
  await expect(check([current], undefined, false)).rejects.toThrow();
});

it.each([["win32","Windows","exe"],["darwin","macOS","dmg"],["linux","Linux","AppImage"]])(
  "finds stable installers on %s in the renamed repository", async (platform, system, ext) => {
    const name = `Pata-0.3.0-${system}-arm64.${ext}`;
    const next = await checkUpdates({version:"0.2.2", autoLocal:false, platform, arch:"arm64",
      request: async (url:string) => {
        expect(url).toBe("https://api.github.com/repos/luizgdemarchi/pata-desktop/releases?per_page=100");
        return {ok:true,json:async()=>[{tag_name:"v0.3.0",assets:[{name,state:"uploaded"}]}]};
      }});
    expect(next).toMatchObject({name,version:"0.3.0"});
  });

it("lets paired Windows installations discover stable v tags", async () => {
  const stable = {tag_name:"v0.3.0", prerelease:false,
    assets:[{state:"uploaded",name:"Pata-0.3.0-Windows-x64.exe"}]};
  await expect(check([current,stable])).resolves.toMatchObject({version:"0.3.0"});
  await expect(check([stable],"0.3.0")).resolves.toBeNull();
});

it("requires manual installation for legacy tags and betas, preferring stable v assets on ties", async () => {
  const legacy = release("0.4.2");
  const stable = { tag_name: "v0.4.2", assets: [{ state: "uploaded", name: "Pata-0.4.2-Windows-x64.exe" }] };
  const beta = { tag_name: "v0.4.2-beta.1", assets: [{ state: "uploaded", name: "Pata-0.4.2-beta.1-Windows-x64.exe" }] };
  await expect(check([legacy])).resolves.toMatchObject({ manualOnly: true });
  await expect(check([beta])).resolves.toMatchObject({ manualOnly: true });
  for (const rows of [[legacy, stable], [stable, legacy]]) {
    await expect(check(rows)).resolves.toMatchObject({ manualOnly: false, name: stable.assets[0].name });
  }
});
