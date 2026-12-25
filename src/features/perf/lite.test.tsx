import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { usePairedHost } from "@/platform/hostCommands";
import { commands } from "@/platform/ipc";
import { MemoryStatus } from "./MemoryStatus";

it("polls visible Lite hosts read-only and ignores a previous host response", async () => {
  vi.stubEnv("MODE", "lite");
  vi.useFakeTimers();
  const host = { host: false, commands: ["host_metrics"] };
  usePairedHost.setState(host, true);
  const sample = (cpuPercent: number) =>
    ({ status: "ok", data: { cpuPercent } }) as Awaited<ReturnType<typeof commands.hostMetrics>>;
  let resolve!: (data: ReturnType<typeof sample>) => void;
  const metrics = vi
    .spyOn(commands, "hostMetrics")
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    )
    .mockResolvedValue(sample(42));
  const view = render(<MemoryStatus />);
  try {
    expect(metrics).toHaveBeenCalledWith(false);
    await act(async () => {
      usePairedHost.setState({ ...host }, true);
    });
    await act(async () => {
      resolve(sample(88));
    });
    expect(screen.getByText(/42%/)).toBeDefined();
    expect(screen.queryByText(/88%/)).toBeNull();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(metrics).toHaveBeenCalledTimes(2);
    act(() => {
      usePairedHost.setState(null, true);
    });
    visibility.mockRestore();
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(metrics).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/42%/)).toBeNull();
  } finally {
    view.unmount();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    usePairedHost.setState(null, true);
  }
});
