import "./styles.css";
import "./styles/unova.css";
import "./styles/gen5Theme.css";
import { applyAiFeaturesParam } from "./pokeweb/aiFeatureAccess";
import { hasStoredEditorSession } from "./pokeweb/romDatabase";
import { attachGen5ButtonRoles } from "./ui/gen5ButtonRoles";
import { renderHome } from "./ui/homeEditor";
import { homeTabFromHash, homeTabUrl, type HomeTab } from "./ui/homeTabs";

async function start(): Promise<void> {
  const root = document.getElementById("app");
  if (!root) throw new Error("Missing app element");
  attachGen5ButtonRoles(document.body);
  applyAiFeaturesParam();

  // The editor owns recovery when storage cannot be inspected.
  if (import.meta.env.MODE === "codex-dev" || await hasStoredEditorSession().catch(() => true)) {
    try {
      const { startEditor } = await import("./main");
      await startEditor();
    } catch (error) {
      const panel = document.createElement("section");
      panel.className = "upload-page";
      const body = document.createElement("div");
      body.className = "upload-panel";
      const status = document.createElement("p");
      status.setAttribute("role", "alert");
      status.textContent = error instanceof Error ? error.message : String(error);
      const retry = document.createElement("button");
      retry.className = "btn";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => window.location.reload());
      body.append(status, retry);
      panel.append(body);
      root.replaceChildren(panel);
    }
    return;
  }

  const initialTab = homeTabFromHash(window.location.hash) ?? "upload";
  const historyState = (tab: HomeTab) => ({ route: "upload", homeTab: tab });
  const historyListener = new AbortController();
  window.history.replaceState(historyState(initialTab), "", homeTabUrl(initialTab));
  const home = renderHome(root, {
    aboutPanelMarkup: root.querySelector("#home-panel-about")?.outerHTML ?? "",
    initialTab,
    onSelect: (tab) => window.history.pushState(historyState(tab), "", homeTabUrl(tab)),
    openRom: async (source, selectedNarcs, progress) => {
      if (source instanceof File) {
        if (!source.name.toLowerCase().endsWith(".nds")) throw new Error("Please upload a .nds ROM file");
        progress("Reading ROM file");
        const [{ openRomInEditor }, buffer] = await Promise.all([import("./main"), source.arrayBuffer()]);
        await openRomInEditor({ bytes: new Uint8Array(buffer), fileName: source.name, path: "" }, selectedNarcs, progress);
      } else {
        const { openRomInEditor } = await import("./main");
        await openRomInEditor(source, selectedNarcs, progress);
      }
      historyListener.abort();
    },
    beforeCompare: async () => {
      const { clearActiveProject } = await import("./pokeweb/persistence");
      await clearActiveProject();
    },
  });
  window.addEventListener("popstate", () => home.select(homeTabFromHash(window.location.hash) ?? "upload"), { signal: historyListener.signal });
}

void start();
