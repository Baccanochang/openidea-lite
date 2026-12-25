import { act, fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useFormFactor } from "@/platform/formFactor";
import { usePairedHost } from "@/platform/hostCommands";
import { commands } from "@/platform/ipc";
import { useSettingsPages } from "@/workbench/contributions";
import { registerPluginsPage } from "./settingsPages";

afterEach(() => {
  cleanup();
  usePairedHost.setState(null, true);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("registers Plugins once when Lite grows from a phone window", () => {
  vi.stubEnv("MODE", "lite");
  useFormFactor.setState({ formFactor: "phone" });
  const dispose = registerPluginsPage();
  const page = () => useSettingsPages.getState().pages.get("plugins");
  try {
    expect(page()).toBeUndefined();
    useFormFactor.setState({ formFactor: "desktop" });
    const first = page();
    expect(first).toBeDefined();
    useFormFactor.setState({ formFactor: "phone" });
    expect(page()).toBeUndefined();
    useFormFactor.setState({ formFactor: "desktop" });
    expect(page()).toBeDefined();
  } finally {
    dispose();
    useFormFactor.setState({ formFactor: "desktop" });
  }
  expect(page()).toBeUndefined();
});

it.each(["missing", "empty", "permission denied", "offline"])("distinguishes %s in Lite", async (reason) => {
  vi.stubEnv("MODE", "lite");
  usePairedHost.setState({ host: false, commands: reason === "missing" ? [] : ["plugin_list"] }, true);
  const list = vi.spyOn(commands, "pluginList");
  if (reason === "empty") list.mockResolvedValue({ status: "ok", data: { plugins: [], ui: [], activeTheme: null } });
  else list.mockRejectedValue(Error(reason));
  const dispose = registerPluginsPage();
  try {
    const Page = useSettingsPages.getState().pages.get("plugins")!.component!;
    render(<Page />);
    await screen.findByText(
      reason === "missing"
        ? /does not provide a plugin list/
        : reason === "empty"
          ? /No plugins installed/
          : new RegExp(reason),
    );
    expect(list).toHaveBeenCalledTimes(reason === "missing" ? 0 : 1);
  } finally {
    dispose();
  }
});

it("refreshes only the active host's read-only snapshot", async () => {
  vi.stubEnv("MODE", "lite");
  const host = { host: false, desktop: "A", commands: ["plugin_list"] };
  usePairedHost.setState(host, true);
  const result = (name: string) =>
    ({
      status: "ok",
      data: { plugins: [{ id: "test", name, enabled: true, source: "dev", version: "1" }], ui: [], activeTheme: null },
    }) as unknown as Awaited<ReturnType<typeof commands.pluginList>>;
  let finish!: (value: ReturnType<typeof result>) => void;
  vi.spyOn(commands, "pluginList")
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    )
    .mockResolvedValueOnce(result("second"))
    .mockResolvedValue(result("updated"));
  const dispose = registerPluginsPage();
  try {
    const Page = useSettingsPages.getState().pages.get("plugins")!.component!;
    render(<Page />);
    await screen.findByText("A");
    await act(async () => {
      usePairedHost.setState({ ...host, desktop: "B" }, true);
    });
    await act(async () => {
      finish(result("stale"));
    });
    expect(await screen.findByText(/second 1/)).toBeDefined();
    expect(screen.queryByText(/stale/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/updated 1/)).toBeDefined();
  } finally {
    dispose();
  }
});
