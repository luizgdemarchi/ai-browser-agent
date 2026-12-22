import { afterEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error CommonJS Electron module
import { install } from "../../desktop/install-update.cjs";
// @ts-expect-error CommonJS Electron module
import { checkUpdates } from "../../desktop/check-updates.cjs";

const root = mkdtempSync(join(tmpdir(),"pata-update-test-"));
afterEach(() => { for (const entry of readdirSync(root)) rmSync(join(root,entry),{recursive:true,force:true}); });
async function fixture(platform = "win32", data = "good") {
  const name = "Pata-0.4.2-" + (platform === "linux" ? "Linux-x64.AppImage" : platform === "darwin" ? "macOS-x64.dmg" : "Windows-x64.exe");
  const digest = "sha256:" + createHash("sha256").update("good").digest("hex");
  const next = await checkUpdates({platform, arch:"x64",version:"0.4.1",request:async()=>({ok:true,
    json:async()=>[{tag_name:"v0.4.2",assets:[{name,state:"uploaded",size:4,digest,browser_download_url:"https://invalid.example"}]}]})});
  const opts = {platform, arch:"x64", appImage:join(root,"Pata.AppImage"), progress:vi.fn(),
    app:{getPath:()=>root,quit:vi.fn(),relaunch:vi.fn()}, shell:{openPath:vi.fn().mockResolvedValue("")},
    request:vi.fn(async (url:string)=>({ok:true,url,body:new Response(data).body}))};
  return {next, opts};
}
it.each(["win32","darwin"])("opens the verified installer before quitting on %s",async platform=>{
  const {next,opts} = await fixture(platform);
  await install(next,opts);
  expect(opts.request.mock.calls[0][0]).toBe("https://github.com/luizgdemarchi/pata-desktop/releases/download/v0.4.2/"+next.name);
  expect(opts.progress).toHaveBeenCalledWith(100);
  const path = opts.shell.openPath.mock.calls[0][0];
  expect(readFileSync(path,"utf8")).toBe("good");
  if(platform==="win32") expect(readFileSync(path+":Zone.Identifier","utf8")).toContain("ZoneId=3");
  expect(opts.app.quit).toHaveBeenCalledOnce();
});
it.each(["evil","bad","extra"])("rejects altered or incomplete download %s",async data=>{
  const {next,opts} = await fixture("win32", data);
  await expect(install(next,opts)).rejects.toThrow();
  expect(opts.shell.openPath).not.toHaveBeenCalled();
  expect(opts.app.quit).not.toHaveBeenCalled();
  expect(readdirSync(root)).toEqual([]);
});
it("rejects missing digest, mismatched architecture or unsafe filenames before download",async()=>{
  const {next,opts} = await fixture();
  for(const patch of [{digest:undefined},{name:"../file.exe"},{name:next.name.replace("x64","arm64")}]){
    await expect(install({...next,...patch},opts)).rejects.toThrow();
  }
  expect(opts.request).not.toHaveBeenCalled();
});
it("stays open if the system refuses to launch the installer",async()=>{
  const {next,opts} = await fixture();
  opts.shell.openPath.mockResolvedValue("cancelled");
  await expect(install(next,opts)).rejects.toThrow();
  expect(opts.app.quit).not.toHaveBeenCalled();
  expect(readdirSync(root)).toEqual([]);
});
it("replaces the AppImage only after verification",async()=>{
  const {next,opts} = await fixture("linux");
  writeFileSync(opts.appImage,"old");
  await expect(install({...next,digest:"sha256:"+"0".repeat(64)},opts)).rejects.toThrow();
  expect(readFileSync(opts.appImage,"utf8")).toBe("old");
  await install(next,opts);
  expect(readFileSync(opts.appImage,"utf8")).toBe("good");
  expect(opts.app.relaunch).toHaveBeenCalledWith({execPath:opts.appImage,args:[]});
});
