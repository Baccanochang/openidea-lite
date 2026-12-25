import { render, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { AgentTask } from "@/bindings";
import { usePairedHost } from "@/platform/hostCommands";
import { useActiveWorkspace, type Workspace } from "@/platform/phoneWorkspace";
import * as actions from "@/platform/actions";
import { PhoneDecisions } from "./PhoneConversation";
import { useAgents } from "./store";

it("opens a pending member and returns to the originating Lite task", () => {
  const host = { host: false, commands: [] };
  const lite = { key: "studio" } as Workspace;
  const state = useAgents.getState();
  const tasks = new Map(
    ["source", "member"].map((id) => [
      id,
      { id, title: id, status: id === "member" ? "needsInput" : "completed" } as AgentTask,
    ]),
  );
  usePairedHost.setState(host, true);
  useActiveWorkspace.setState({ current: lite });
  useAgents.setState({ tasks });
  const run = vi.spyOn(actions, "executeAction").mockImplementation(async () => true);
  const view = (id: string) => (
    <PhoneDecisions
      task={tasks.get(id)!}
      lite={lite}
      entries={[]}
      changes={null}
      head={null}
      drafts={{ current: new Map() }}
    />
  );
  const pane = render(view("source"));
  try {
    fireEvent.click(screen.getByText(/Next: member/));
    expect(run).toHaveBeenCalledWith("agents.openTask", "member");
    pane.rerender(view("member"));
    fireEvent.click(screen.getByText(/Return to source/));
    expect(run).toHaveBeenCalledWith("agents.openTask", "source");
  } finally {
    pane.unmount();
    run.mockRestore();
    useActiveWorkspace.setState({ current: null });
    usePairedHost.setState(null, true);
    useAgents.setState(state, true);
  }
});
