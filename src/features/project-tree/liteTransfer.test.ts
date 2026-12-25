import { it, expect } from "vitest";
import { checkName } from "./liteTransfer";
it.each(["..", ".", "a/b", "a\\b", "a:b", "CON.txt", "NUL", "COM1", "aux.", "x ", "a?", ""])(
  "rejects unsafe component %s",
  (name) => expect(() => checkName(name)).toThrow(),
);
it.each(["中文 空格.zip", "app.jar", "图.png"])("accepts %s", (name) => expect(() => checkName(name)).not.toThrow());

import { afterEach, vi, beforeEach } from "vitest";
import { transfer } from "./liteTransfer";
import { usePairedHost } from "@/platform/hostCommands";
import { useProject } from "@/platform/project";
import { commands } from "@/platform/ipc";
import { fromBase64, toBase64 } from "@/platform/base64";
import { createHash } from "node:crypto";
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const notify = vi.fn();
vi.mock("@/workbench/contributions", async (orig) => ({
  ...(await orig<typeof import("@/workbench/contributions")>()),
  notifications: () => ({ notify }),
}));
const host = { host: false, commands: ["fs_read_dir", "fs_read_range", "fs_create_file_bytes", "fs_create_dir"] };
const prev = useProject.getState();
beforeEach(() => {
  vi.stubEnv("MODE", "lite");
  usePairedHost.setState({ ...host }, true);
  useProject.setState({ project: { root: "/repo" } as NonNullable<typeof prev.project> });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  usePairedHost.setState(null, true);
  useProject.setState(prev, true);
});
it.each([0, 1024, 1048576, 10485760, 104857600])(
  "streams %i binary bytes",
  async (size) => {
    const source = new Uint8Array(size).map((_, i) => i % 251);
    const out = createHash("sha256");
    const start = performance.now();
    const close = vi.fn();
    vi.stubGlobal("showDirectoryPicker", async () => ({
      getFileHandle: async () => ({
        createWritable: async () => ({ write: (data: Uint8Array) => out.update(data), close, abort: async () => {} }),
      }),
    }));
    vi.stubGlobal("confirm", () => true);
    vi.spyOn(commands, "fsReadDir").mockResolvedValue({
      status: "ok",
      data: [
        {
          name: "中文 a.zip",
          size,
          kind: "file",
          path: "/repo/中文 a.zip",
          mtimeMs: null,
          ignored: false,
          excluded: false,
          hidden: false,
        },
      ],
    });
    const read = vi.spyOn(commands, "fsReadRange").mockImplementation(async (_, offset, len) => ({
      status: "ok",
      data: { offset, total: size, data: toBase64(source.subarray(offset, offset + len)) },
    }));
    await transfer(["/repo/中文 a.zip"], "download");
    expect(close).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(Math.ceil(size / 262144));
    expect(out.digest("hex")).toBe(hash(source));
    console.log("mock bytes, ms, rss", size, performance.now() - start, process.memoryUsage().rss);
  },
  30000,
);
it("uploads multiple files and preserves bytes", async () => {
  const source = new Uint8Array([0, 255, 1]);
  vi.stubGlobal("showOpenFilePicker", async () =>
    ["a.jar", "图.png"].map((name) => ({
      name,
      kind: "file",
      getFile: async () => ({ size: 3, arrayBuffer: () => source.buffer }),
    })),
  );
  const write = vi.spyOn(commands, "fsCreateFileBytes").mockResolvedValue({ status: "ok", data: null });
  await transfer(["/repo"], "Files");
  expect(write).toHaveBeenCalledTimes(2);
  expect(hash(fromBase64(write.mock.calls[1]![1]))).toBe(hash(source));
});
it("stops on session replacement while choosing files", async () => {
  vi.stubGlobal("showOpenFilePicker", async () => {
    usePairedHost.setState({ ...host }, true);
    return [{ name: "a" }];
  });
  const write = vi.spyOn(commands, "fsCreateFileBytes");
  await transfer(["/repo"], "Files");
  expect(write).not.toHaveBeenCalled();
});

it("copies WebView files without a local path and rejects case conflicts before sending", async () => {
  const write = vi.spyOn(commands, "fsCreateFileBytes").mockResolvedValue({ status: "ok", data: null });
  const file = new File(["abc"], "a.txt");
  await transfer(["/repo"], "Files", [file, new File(["x"], "A.txt")]);
  expect(write).not.toHaveBeenCalled();
  await transfer(["/repo"], "Files", [file]);
  expect(write).toHaveBeenCalledWith("/repo/a.txt", "YWJj");
});
