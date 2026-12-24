import { expect, it, vi } from "vitest";
// @ts-expect-error Plain Electron module.
import { createDisplays } from "../../desktop/displays.cjs";

type Point = { x: number, y: number };
// Primary at 150% and a second monitor at 100% to its left, as Windows reports them.
function fixture(platform = "win32") {
  const displays = [
    { id: 22, scaleFactor: 1, bounds: { x: -1920, y: 0, width: 1920, height: 1080 } },
    { id: 11, scaleFactor: 1.5, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
  ];
  const thumbnail = (width: number, height: number, empty = false) => ({ isEmpty: () => empty,
    getSize: () => ({ width, height }), toPNG: () => Buffer.from("png") });
  const sources = [{ display_id: "11", thumbnail: thumbnail(1568, 882) }, { display_id: "22", thumbnail: thumbnail(1568, 882) }];
  const desktopCapturer = { getSources: vi.fn(async () => sources) };
  const screen = {
    getPrimaryDisplay: () => displays.find(item => item.id === 11)!, getAllDisplays: () => [...displays],
    dipToScreenPoint: ({ x, y }: Point) => x < 0 ? { x, y } : { x: x * 1.5, y: y * 1.5 },
    screenToDipPoint: ({ x, y }: Point) => x < 0 ? { x, y } : { x: x / 1.5, y: y / 1.5 },
    getDisplayNearestPoint: ({ x }: Point) => x < 0 ? displays[0] : displays[1],
  };
  return { displays, sources, thumbnail, screen, desktopCapturer, api: createDisplays({ screen, desktopCapturer }, platform) };
}

it("numbers the primary monitor first and reports physical pixels", () => {
  const { api } = fixture();
  expect(api.list()).toEqual([
    { number: 1, primary: true, width: 2880, height: 1620, x: 0, y: 0 },
    { number: 2, primary: false, width: 1920, height: 1080, x: -1920, y: 0 },
  ]);
  expect(api.containing({ x: 2000, y: 100, width: 600, height: 400 })).toBe(1);
  expect(api.containing({ x: -900, y: 100, width: 600, height: 400 })).toBe(2);
});

it("captures the requested monitor and maps its pixels to the right place on each scale", async () => {
  const { api, desktopCapturer } = fixture();
  const first = await api.capture(1), second = await api.capture(2);
  expect(desktopCapturer.getSources).toHaveBeenLastCalledWith({ types: ["screen"], thumbnailSize: { width: 1568, height: 882 } });
  expect(second).toMatchObject({ width: 1568, height: 882, display: { id: 22 }, image: { mimeType: "image/png" } });
  expect(api.point(first, 0, 0)).toEqual({ dip: { x: 0, y: 0 }, native: { x: 0, y: 0 } });
  expect(api.point(first, 1567, 881).native).toEqual({ x: 2879, y: 1619 });
  expect(api.point(second, 0, 0).native).toEqual({ x: -1920, y: 0 });
  expect(api.point(second, 1567, 881).native).toEqual({ x: -1, y: 1079 });
});

it("refuses a monitor that moved, changed scale, disappeared or has no image", async () => {
  const f = fixture();
  const shot = await f.api.capture(2);
  f.displays[0] = { ...f.displays[0], bounds: { ...f.displays[0].bounds, y: 200 } };
  expect(f.api.point(shot, 5, 5)).toBeUndefined();
  f.displays.shift();
  expect(f.api.point(shot, 5, 5)).toBeUndefined();
  await expect(f.api.capture(2)).rejects.toMatchObject({ code: "DISPLAY_NOT_FOUND" });
  f.sources[0].thumbnail = f.thumbnail(0, 0, true);
  await expect(f.api.capture(1)).rejects.toMatchObject({ code: "CAPTURE_FAILED" });
});

it("only assumes an unnamed source when there is a single monitor", async () => {
  const f = fixture("linux");
  f.sources.splice(0, 2, { display_id: "", thumbnail: f.thumbnail(1568, 882) });
  await expect(f.api.capture(1)).rejects.toMatchObject({ code: "CAPTURE_FAILED" });
  f.displays.shift();
  await expect(f.api.capture(1)).resolves.toMatchObject({ width: 1568 });
});

it("gives macOS scaled points multiplied by the primary scale", async () => {
  const f = fixture("darwin");
  const shot = await f.api.capture(2);
  expect(f.api.point(shot, 784, 441)).toEqual({ dip: { x: -960, y: 540 }, native: { x: -1440, y: 810 } });
});
