const fs = require("node:fs/promises");
const { join, dirname } = require("node:path");
const { createHash } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { createWriteStream } = require("node:fs");
const { releasesUrl } = require("./check-updates.cjs");

async function download(next, { directory, progress, platform = process.platform, arch = process.arch, request = fetch }) {
  const suffix = { win32: ["Windows", "exe"], darwin: ["macOS", "dmg"], linux: ["Linux", "AppImage"] }[platform];
  if (!suffix || !["x64","arm64"].includes(arch) || !/^\d+\.\d+\.\d+$/.test(next.version) ||
      next.name !== "Pata-" + next.version + "-" + suffix[0] + "-" + arch + "." + suffix[1] ||
      next.url !== releasesUrl + "/tag/v" + next.version ||
      !/^sha256:[a-f0-9]{64}$/.test(next.digest) || !Number.isSafeInteger(next.size) ||
      next.size <= 0 || next.size > 1024 ** 3) throw Error("Invalid release metadata");
  const url = releasesUrl + "/download/v" + next.version + "/" + next.name;
  const signal = AbortSignal.timeout(15 * 60 * 1000);
  const response = await request(url, { signal, redirect: "follow" });
  if (!response.ok || !response.body || !/^https:\/\/(github\.com|release-assets\.githubusercontent\.com)\//.test(response.url))
    throw Error("Download failed");
  const dir = await fs.mkdtemp(join(directory, "pata-update-"));
  const path = join(dir, next.name);
  try {
    const hash = createHash("sha256");
    let bytes = 0, last = -1;
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        bytes += chunk.length;
        if (bytes > next.size) throw Error("Oversized installer");
        hash.update(chunk);
        const percent = Math.floor(bytes * 100 / next.size);
        if (last !== percent) progress(last = percent);
        yield chunk;
      }
    }, createWriteStream(path, {flags:"wx", mode:0o600}), {signal});
    if (bytes !== next.size || "sha256:" + hash.digest("hex") !== next.digest) throw Error("Invalid installer");
    // Preserve the Windows internet-zone warning for files downloaded outside a browser.
    if (platform === "win32") await fs.writeFile(path + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=" + url + "\r\n");
    return path;
  } catch (error) {
    await fs.rm(dir, {recursive:true, force:true});
    throw error;
  }
}

async function install(next, { app, shell, progress, platform = process.platform,
  appImage = process.env.APPIMAGE, request, arch }) {
  const linux = platform === "linux";
  if (linux && (!appImage || !(await fs.lstat(appImage)).isFile())) throw Error("Missing AppImage");
  const directory = linux ? dirname(appImage) : app.getPath("temp");
  const path = await download(next, {directory, progress, platform, request, arch});
  try {
    if (linux) {
      await fs.chmod(path, 0o755);
      await fs.rename(path, appImage);
      await fs.rmdir(dirname(path)).catch(() => {});
      app.relaunch({execPath:appImage, args:[]});
    } else {
      const error = await shell.openPath(path);
      if (error) throw Error(error);
    }
    app.quit();
  } catch (error) {
    await fs.rm(dirname(path), {recursive:true, force:true});
    throw error;
  }
}
module.exports = { install };
