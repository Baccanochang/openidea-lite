// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const mobile = resolve(import.meta.dirname, "../mobile");

it("keeps the Lite pairing profile and release version independent of the other clients", () => {
  const config = JSON.parse(readFileSync(resolve(mobile, "tauri.windows.conf.json"), "utf8"));
  // WebView2 must deliver File objects to Lite instead of local paths to the project host.
  expect(config.app.windows[0].dragDropEnabled).toBe(false);
  expect(config.build.beforeDevCommand).toContain("--mode lite");
  expect(config.build.beforeBuildCommand).toContain("--mode lite");
  const base = JSON.parse(readFileSync(resolve(mobile, "tauri.conf.json"), "utf8"));
  expect(base.build.beforeDevCommand).not.toContain("--mode lite");
  expect(base.build.beforeBuildCommand).not.toContain("--mode lite");
  expect(config.identifier).toBe("ai.l0ng.openidea.lite");
  expect(config.version).toMatch(/^\d+\.\d+\.\d+(-[\w.-]+)?$/);
});

it("lets Tauri finish a confirmed close only for the Lite main window", () => {
  const capability = JSON.parse(readFileSync(resolve(mobile, "capabilities/lite.json"), "utf8"));
  expect(capability.platforms).toEqual(["windows"]);
  expect(capability.windows).toEqual(["main"]);
  expect(capability.permissions).toEqual(["core:window:allow-destroy"]);
});
