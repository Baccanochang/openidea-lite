/* eslint-disable no-await-in-loop -- Serialize chunks and files to bound memory on the shared P2P connection. */
import type { FileEntry } from "@/bindings";
import { fromBase64, toBase64 } from "@/platform/base64";
import { commandSession, usePairedHost } from "@/platform/hostCommands";
import { commands, call } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { notifications } from "@/workbench/contributions";
import { upsertTask } from "@/workbench/tasks";
import { nameOf, parentOf, joinPath } from "./paths";

type Folder = FileSystemDirectoryHandle;
const picker = globalThis as unknown as Window & {
  showDirectoryPicker(options: { mode: string }): Promise<Folder>;
  showOpenFilePicker(options: { multiple: boolean }): Promise<FileSystemFileHandle[]>;
};
let busy = false;
function supports(...names: string[]) {
  return (
    import.meta.env.MODE === "lite" &&
    !!usePairedHost.getState() &&
    names.every((n) => commandSession()?.commands.includes(n))
  );
}
export const liteDownload = () =>
  supports("fs_read_dir", "fs_read_range") && typeof picker.showDirectoryPicker === "function";
export const liteUpload = (folder = false) =>
  supports("fs_create_file_bytes") &&
  (folder
    ? supports("fs_create_dir") && typeof picker.showDirectoryPicker === "function"
    : typeof picker.showOpenFilePicker === "function");

export function checkName(name: string) {
  if (
    !name ||
    /[\\/:*?"<>|]|[. ]$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name) ||
    Array.from(name).some((c) => c.charCodeAt(0) < 32)
  )
    throw Error(name);
}
export async function transfer(
  paths: readonly string[],
  mode: "download" | "Files" | "Folder",
  files?: readonly File[],
) {
  const session = commandSession(),
    project = useProject.getState().project;
  if (
    !session ||
    !project ||
    busy ||
    !(files ? supports("fs_create_file_bytes") : mode === "download" ? liteDownload() : liteUpload(mode === "Folder"))
  )
    return;
  busy = true;
  let cancelled = false,
    current = "",
    count = 0;
  const title = mode === "download" ? tx("Downloading files") : tx("Upload Files");
  const task = {
    id: "lite-transfer",
    title,
    cancel: () => {
      cancelled = true;
    },
  };
  function check() {
    if (cancelled || commandSession() !== session || useProject.getState().project !== project)
      throw new DOMException("Cancelled", "AbortError");
  }
  function progress(path: string, fraction: number | null = null) {
    check();
    current = path;
    upsertTask({ ...task, message: path, fraction, done: false });
  }
  async function download(folder: Folder, path: string, depth = 0, known?: FileEntry) {
    progress(path);
    const name = nameOf(path);
    checkName(name);
    const entry = known ?? (await call(commands.fsReadDir(parentOf(path)))).find((e) => e.name === name);
    check();
    if (!entry || entry.kind === "symlink" || depth > 100) throw Error(path);
    if (entry.kind === "dir") {
      const children = await call(commands.fsReadDir(path));
      check();
      const names = new Set<string>();
      for (const child of children) {
        checkName(child.name);
        const key = child.name.toUpperCase();
        if (names.has(key)) throw Error(child.name);
        names.add(key);
      }
      const sub = await folder.getDirectoryHandle(name, { create: true });
      for (const child of children) await download(sub, joinPath(path, child.name), depth + 1, child);
      return;
    }
    let handle: FileSystemFileHandle;
    try {
      handle = await folder.getFileHandle(name);
      if (!window.confirm(tx("Overwrite existing file?") + "\n" + path)) return;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e;
      check();
      handle = await folder.getFileHandle(name, { create: true });
    }
    check();
    const stream = await handle.createWritable();
    try {
      let offset = 0;
      while (offset < entry.size) {
        progress(path, offset / entry.size);
        const chunk = await call(commands.fsReadRange(path, offset, 256 * 1024));
        check();
        const bytes = fromBase64(chunk.data);
        if (
          chunk.offset !== offset ||
          chunk.total !== entry.size ||
          !bytes.length ||
          offset + bytes.length > entry.size
        )
          throw Error(path);
        await stream.write(new Uint8Array(bytes));
        offset += bytes.length;
      }
      check();
      await stream.close();
      count++;
    } catch (e) {
      await stream.abort().catch(() => {});
      throw e;
    }
  }
  async function upload(handle: FileSystemHandle | File, parent: string, depth = 0) {
    const path = joinPath(parent, handle.name);
    progress(path);
    checkName(handle.name);
    if (depth > 100) throw Error(path);
    if ("kind" in handle && handle.kind === "directory") {
      await call(commands.fsCreateDir(path));
      for await (const child of (handle as Folder & { values(): AsyncIterable<FileSystemHandle> }).values())
        await upload(child, path, depth + 1);
    } else {
      const file = "kind" in handle ? await (handle as FileSystemFileHandle).getFile() : handle;
      if (file.size > 8 * 1024 * 1024) throw Error(tx("Upload limit: 8 MiB"));
      const data = toBase64(new Uint8Array(await file.arrayBuffer()));
      check();
      await call(commands.fsCreateFileBytes(path, data));
      count++;
    }
  }
  try {
    if (mode === "download") {
      const folder = await picker.showDirectoryPicker({ mode: "readwrite" });
      if (new Set(paths.map((p) => nameOf(p).toUpperCase())).size !== paths.length) throw Error(paths.join("\n"));
      for (const path of paths) await download(folder, path);
    } else {
      const items =
        files ??
        (mode === "Files"
          ? await picker.showOpenFilePicker({ multiple: true })
          : [await picker.showDirectoryPicker({ mode: "read" })]);
      const names = new Set<string>();
      for (const item of items) {
        checkName(item.name);
        if (names.has(item.name.toUpperCase())) throw Error(item.name);
        names.add(item.name.toUpperCase());
      }
      for (const item of items) await upload(item, paths[0]!);
      check();
      void executeAction("project.refresh");
    }
    check();
    notifications().notify({ title, level: "info", body: String(count) });
  } catch (e) {
    if (!(e instanceof DOMException && e.name === "AbortError"))
      notifications().notify({
        title,
        level: "error",
        body: current + "\n" + (e instanceof Object && "message" in e ? String(e.message) : String(e)),
      });
  } finally {
    busy = false;
    upsertTask({ ...task, message: current, fraction: null, done: true });
  }
}
