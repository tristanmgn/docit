// Barre de titre de DocIt (remplace le cadre de Windows) : déplacer, réduire, agrandir, fermer.
import { isApp } from "./platform.js";

export async function startTitlebar() {
  if (!isApp) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  const bar = document.querySelector(".titlebar");
  bar.querySelector(".min").onclick = () => win.minimize();
  bar.querySelector(".max").onclick = () => win.toggleMaximize();
  bar.querySelector(".close").onclick = () => win.close();
}
