/**
 * Pokeweb's save editor: a page of its own, linked from the homepage. It opens a Black, White, Black 2 or White 2 save
 * and the ROM it was made with; both stay in the browser.
 */
import "../styles/saveEditor.css";
import { SaveEditorApp } from "./app";

const root = document.getElementById("save-editor")!;
const app = new SaveEditorApp(root);
void app.init();
