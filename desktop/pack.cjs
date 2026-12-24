const { build, Platform, Arch } = require("electron-builder");
const { writeFileSync } = require("node:fs");
const arch = process.platform === "darwin" && process.env.PATA_CROSS_MAC_ARM64 === "true" ? "arm64" : process.arch;
const release = process.env.PATA_RELEASE === "true";
const config = require("./package.json").build;
const platform = { win32: Platform.WINDOWS, darwin: Platform.MAC, linux: Platform.LINUX }[process.platform];
if (!platform || !["x64","arm64"].includes(process.arch)) throw Error("Plataforma incompatível");
// Cross builds are signed locally before hdiutil creates the community DMG.
const cross = !release && process.platform === "darwin" && process.env.PATA_CROSS_MAC_ARM64 === "true";
if (release) {
  if (process.platform !== "linux") config.forceCodeSigning = true;
  writeFileSync("updates-enabled", "release");
  config.extraResources.push({ from:"updates-enabled", to:"updates-enabled" });
}
const system = {win32:"Windows", darwin:"macOS", linux:"Linux"}[process.platform];
config.artifactName = config.artifactName.replace("${os}", system).replace("${arch}", arch);
config.publish.channel = "latest-" + arch;
build({ targets: platform.createTarget(cross ? ["dir"] : undefined, Arch[arch]), config, publish:"never" })
  .catch(err => {console.error(err); process.exitCode = 1;});
