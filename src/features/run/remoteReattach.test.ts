import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  runConfigs: vi.fn(),
  runTemplates: vi.fn(),
  runList: vi.fn(),
  runStop: vi.fn(),
  runAttach: vi.fn(),
}));
vi.mock("@/platform/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/ipc")>()),
  isTauri: () => true,
  commands: ipc,
}));
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  Channel: class {},
}));
vi.mock("@/platform/remote", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/remote")>()),
  isRemoteWindow: () => import.meta.env.MODE !== "lite",
}));

import type { RunConfig } from "@/platform/ipc";
import { usePairedHost, resetPairedProject } from "@/platform/hostCommands";
import { useProject } from "@/platform/project";
import { closeSessionTab, loadConfigs, resetRuns, stopSession, subscribeOutput, useRun } from "./store";

const config: RunConfig = {
  id: "app",
  name: "app",
  kind: "python",
  command: "python",
  args: [],
  cwd: null,
  env: {},
  detected: false,
  isTest: false,
  debugAdapter: null,
};
const info = (id: number) => ({ id, configId: "app", name: "app", pid: id, running: true, pty: false });
const ok = (data: unknown) => ({ status: "ok", data });
const runIds = () => useRun.getState().sessions.map((s) => s.runId);

beforeEach(() => {
  resetRuns(false);
  localStorage.clear();
  useProject.setState({ project: { root: "/p", trusted: true } as never });
  ipc.runTemplates.mockResolvedValue(ok([]));
  ipc.runConfigs.mockResolvedValue(ok([config]));
  ipc.runAttach.mockImplementation((id: number) => Promise.resolve(ok({ info: info(id), config, buffered: [] })));
});

afterEach(() => {
  resetRuns(false);
  vi.unstubAllEnvs();
  usePairedHost.setState(null, true);
  vi.clearAllMocks();
});

it("picks up the running processes once per opened project", async () => {
  ipc.runList.mockResolvedValue([info(1)]);
  await loadConfigs();
  await vi.waitFor(() => expect(runIds()).toEqual([1]));

  // Started by this window: its tab doesn't know the id yet when the configurations are read again.
  ipc.runList.mockResolvedValue([info(1), info(2)]);
  await loadConfigs();
  await new Promise((r) => setTimeout(r, 10));
  expect(runIds()).toEqual([1]);
  expect(ipc.runAttach).toHaveBeenCalledTimes(1);

  // Connected again: both are found.
  resetRuns(false);
  await loadConfigs();
  await vi.waitFor(() => expect(runIds()).toEqual([1, 2]));
});

it("tries again when the first list could not be read", async () => {
  ipc.runList.mockRejectedValueOnce(new Error("connection lost")).mockResolvedValue([info(1)]);
  await loadConfigs();
  await new Promise((r) => setTimeout(r, 10));
  expect(runIds()).toEqual([]);
  await loadConfigs();
  await vi.waitFor(() => expect(runIds()).toEqual([1]));
});

it("restores only the active Lite view even when hosts reuse a root and run ID", async () => {
  vi.stubEnv("MODE", "lite");
  const host = { host: false, commands: ["run_list", "run_attach"] };
  usePairedHost.setState(host, true);
  let finish!: (value: unknown) => void;
  ipc.runList.mockResolvedValue([info(1)]);
  ipc.runAttach.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await loadConfigs();
  await vi.waitFor(() => expect(ipc.runAttach).toHaveBeenCalledTimes(1));
  resetPairedProject(host);
  resetRuns(false);
  await loadConfigs();
  await vi.waitFor(() => expect(runIds()).toEqual([1]));
  const active = useRun.getState().sessions[0];
  finish(ok({ info: info(1), config, buffered: [] }));
  await loadConfigs();
  expect(useRun.getState().sessions).toEqual([active]);
  expect(ipc.runAttach).toHaveBeenCalledTimes(2);
  usePairedHost.setState({ ...host, commands: ["run_list"] }, true);
  resetRuns(false);
  await loadConfigs();
  expect(ipc.runList).toHaveBeenCalledTimes(2);
});

it("orders buffered and live output across attach and rejects stale channels", async () => {
  vi.stubEnv("MODE", "lite");
  const host = { commands: ["run_attach", "run_list"], host: false };
  usePairedHost.setState(host, true);
  ipc.runList.mockResolvedValue([info(1)]);
  const chunk = (text: string) => ({ kind: "stdout", text });
  ipc.runAttach.mockImplementationOnce(async (id, channel) => {
    channel.onmessage(chunk("early\n"));
    return ok({ info: info(id), config, buffered: [chunk("prior\n")] });
  });
  await loadConfigs();
  await vi.waitFor(() => expect(runIds()).toEqual([1]));
  const channel = ipc.runAttach.mock.calls[0]![1];
  channel.onmessage(chunk("live\n"));
  usePairedHost.setState({ ...host }, true);
  channel.onmessage(chunk("stale\n"));
  let output = "";
  const off = subscribeOutput(1, (_, text) => {
    output += text;
  });
  off();
  expect(output).toBe("prior\nearly\nlive\n");
});

it("only an explicit Stop reaches a Lite process, never tab closure or teardown", async () => {
  vi.stubEnv("MODE", "lite");
  usePairedHost.setState({ host: false, commands: ["run_attach", "run_list", "run_stop"] }, true);
  ipc.runList.mockResolvedValue([info(1), info(2), info(3)]);
  ipc.runStop.mockResolvedValue(ok(null));
  await loadConfigs();
  await vi.waitFor(() => expect(runIds()).toEqual([1, 2, 3]));
  const sessions = useRun.getState().sessions;
  await closeSessionTab(sessions[0]!.id);
  await stopSession(sessions[1]!.id);
  resetRuns();
  expect(ipc.runStop.mock.calls).toEqual([[2]]);
});
