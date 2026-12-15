// Tous les outils, chargés seulement quand on en ouvre un (démarrage plus rapide).
import { pdfTools } from "./pdf.js";
import { pdfTools2 } from "./pdf2.js";
import { mediaTools } from "./media.js";
import { moreTools } from "./more.js";
import { customTools } from "./custom.js";
import { editorTools } from "./editors.js";
import { aiTools } from "./ai.js";
import { aiImageTools, aiImageCustom } from "./aiImage.js";
import { extraTools } from "./extra.js";
import { proTools, proCustom } from "./pro.js";
import { tools3d } from "./convert3d.js";
import { filesCustom } from "./filesx.js";
import { media2Tools } from "./media2.js";
import { assistTools, assistCustom } from "./assist.js";
import { funCustom } from "./fun.js";
import { studioCustom } from "./studio.js";
import { imgEditCustom } from "./imgedit.js";
import { pdfTextCustom } from "./pdftext.js";
import { boardsCustom } from "./boards.js";
import { agentCustom } from "./agent.js";

export const IMPLS = { ...pdfTools, ...pdfTools2, ...mediaTools, ...moreTools, ...aiImageTools, ...proTools, ...tools3d, ...media2Tools, ...assistTools };
export const CUSTOM = { ...customTools, ...editorTools, ...aiTools, ...aiImageCustom, ...extraTools, ...proCustom, ...filesCustom, ...assistCustom, ...funCustom, ...studioCustom, ...imgEditCustom, ...pdfTextCustom, ...boardsCustom, ...agentCustom };
