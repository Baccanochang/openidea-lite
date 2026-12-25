import { commandSession } from "./hostCommands";
import { tx } from "./i18n";

/** WebView2 commits the handle's temporary contents only on successful close. */
export async function saveLocalText(name: string, text: string, owner = commandSession()): Promise<string | null> {
  const picker = (
    window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> }
  ).showSaveFilePicker;
  if (!picker) throw Error(tx("Local saving is unavailable."));
  if (owner !== commandSession()) return null;
  let file: FileSystemFileHandle;
  try {
    file = await picker.call(window, { suggestedName: name.split(/[\\/]/).pop() || "export.txt" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
  if (owner !== commandSession()) return null;
  const stream = await file.createWritable();
  try {
    await stream.write(text);
    if (owner !== commandSession()) {
      await stream.abort();
      return null;
    }
    await stream.close();
    return file.name;
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}
