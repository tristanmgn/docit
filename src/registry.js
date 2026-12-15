// Liste de toutes les rubriques et de tous les outils de DocIt.
// "ready: true" = disponible ; sinon l'outil s'affiche avec le badge "Bientôt".
// "ai: true" = outil d'intelligence artificielle.

export const CATEGORIES = [
  { id: "pdf", name: "PDF", icon: "FileText", color: "#D9534F", desc: "Fusionner, diviser, compresser, signer et plus." },
  { id: "video", name: "Vidéo & audio", icon: "Clapperboard", color: "#7C5CD6", desc: "Convertir, monter, découper et plus." },
  { id: "image", name: "Images", icon: "Image", color: "#2E9E77", desc: "Convertir, redimensionner, compresser et plus." },
  { id: "convert", name: "Convertisseur universel", icon: "ArrowLeftRight", color: "#D98E1A", desc: "Dépose n'importe quel fichier, DocIt propose les conversions." },
  { id: "repair", name: "Réparation", icon: "Wrench", color: "#16968A", desc: "Réparer des fichiers abîmés, récupérer des fichiers." },
  { id: "ai", name: "IA", icon: "Sparkles", color: "#C2508A", desc: "Résumer, traduire, discuter avec un PDF." },
  { id: "pro", name: "Conversions pro", icon: "Code", color: "#4F6BD8", desc: "Données, code, tableurs, e-mails, polices, plans et 3D." },
  { id: "utils", name: "Utilitaires", icon: "Blocks", color: "#2E86DE", desc: "QR codes, archives, renommage en lot et plus." },
];

const t = (cat, id, icon, name, desc, ready = false, extra = {}) => ({ cat, id, icon, name, desc, ready, ...extra });

export const TOOLS = [
  // ---------- PDF ----------
  t("pdf", "pdf-merge", "Combine", "Fusionner PDF", "Assembler plusieurs PDF en un seul, dans l'ordre voulu.", true),
  t("pdf", "pdf-split", "Scissors", "Diviser PDF", "Séparer un PDF en plusieurs fichiers.", true),
  t("pdf", "pdf-organize", "LayoutGrid", "Organiser les pages", "Réordonner, pivoter ou supprimer des pages visuellement.", true),
  t("pdf", "pdf-remove", "Trash2", "Supprimer des pages", "Retirer les pages dont tu n'as pas besoin.", true),
  t("pdf", "pdf-extract", "FileOutput", "Extraire des pages", "Garder seulement certaines pages dans un nouveau PDF.", true),
  t("pdf", "pdf-rotate", "RotateCw", "Pivoter PDF", "Tourner toutes les pages ou seulement certaines.", true),
  t("pdf", "pdf-compress", "Minimize2", "Compresser PDF", "Réduire la taille d'un PDF.", true),
  t("pdf", "img-to-pdf", "FileImage", "Images en PDF", "Transformer des JPG/PNG en un PDF.", true),
  t("pdf", "pdf-to-img", "Images", "PDF en images", "Transformer chaque page en image JPG ou PNG.", true),
  t("pdf", "pdf-to-text", "Type", "PDF en texte", "Récupérer tout le texte d'un PDF.", true),
  t("pdf", "pdf-watermark", "Droplet", "Filigrane", "Ajouter un texte en filigrane sur les pages.", true),
  t("pdf", "phone-scan", "Smartphone", "Scanner avec le téléphone", "Prendre tes pages en photo avec ton téléphone et en faire un PDF.", true),
  t("pdf", "pdf-numbers", "ListOrdered", "Numéros de page", "Numéroter automatiquement les pages.", true),
  t("pdf", "pdf-sign", "PenLine", "Signer PDF", "Dessiner ta signature et la placer sur le document.", true),
  t("pdf", "pdf-meta", "Tag", "Modifier les infos", "Changer le titre, l'auteur, ou tout effacer.", true),
  t("pdf", "pdf-to-word", "FileText", "PDF en Word", "Convertir un PDF en document Word modifiable.", true),
  t("pdf", "pdf-to-excel", "Sheet", "PDF en Excel", "Récupérer les tableaux d'un PDF.", true),
  t("pdf", "pdf-to-ppt", "Presentation", "PDF en PowerPoint", "Convertir un PDF en présentation.", true),
  t("pdf", "office-to-pdf", "FileInput", "Word/Excel/PPT en PDF", "Convertir des documents Office en PDF.", true),
  t("pdf", "html-to-pdf", "Globe", "Page web en PDF", "Enregistrer une page web en PDF.", true, { online: true }),
  t("pdf", "pdf-ocr", "ScanText", "OCR", "Rendre le texte d'un PDF scanné sélectionnable.", true),
  t("pdf", "pdf-text-edit", "TextEdit", "Modifier le texte d'un PDF", "Cliquer sur un texte du PDF et le réécrire, comme dans Word.", true, { keywords: "éditer modifier texte word corriger réécrire" }),
  t("pdf", "pdf-edit", "PencilLine", "Modifier / annoter", "Écrire, surligner, remplir des formulaires.", true),
  t("pdf", "pdf-protect", "Lock", "Protéger par mot de passe", "Ajouter un mot de passe à un PDF.", true),
  t("pdf", "pdf-unlock", "LockOpen", "Déverrouiller PDF", "Retirer le mot de passe d'un PDF (si tu le connais).", true),
  t("pdf", "pdf-redact", "EyeOff", "Caviarder", "Masquer définitivement des informations sensibles.", true),
  t("pdf", "pdf-compare", "GitCompare", "Comparer deux PDF", "Voir les différences entre deux versions.", true),
  t("pdf", "pdf-sign-request", "SignaturePen", "Demander une signature", "Ajouter des zones à signer pour d'autres personnes, puis leur envoyer le PDF.", true, { keywords: "signature électronique faire signer contrat" }),

  // ---------- Vidéo & audio ----------
  t("video", "video-editor", "VideoEditor", "Éditeur vidéo", "Monter une vidéo comme sur CapCut : couper, déplacer, musique, textes, sous-titres automatiques, formats TikTok et YouTube.", true, { keywords: "montage capcut éditer timeline frise tiktok reels shorts sous-titres" }),
  t("video", "screen-record", "ScreenShare", "Enregistrer l'écran", "Filmer ton écran, avec le son de l'ordinateur ou ton micro.", true),
  t("video", "audio-edit", "AudioWaveform", "Éditeur audio", "Couper un passage, faire un fondu, régler le volume d'un son.", true),
  t("video", "video-convert", "RefreshCw", "Convertir une vidéo", "MP4, MKV, WEBM, MOV, AVI et d'autres formats.", true, { ffmpeg: true }),
  t("video", "video-audio", "Music", "Extraire l'audio", "Récupérer le son d'une vidéo en MP3, WAV ou autre.", true, { ffmpeg: true }),
  t("video", "audio-convert", "AudioLines", "Convertir un audio", "MP3, WAV, FLAC, OGG, M4A et d'autres formats.", true, { ffmpeg: true }),
  t("video", "video-compress", "Minimize2", "Compresser une vidéo", "Réduire le poids d'une vidéo.", true, { ffmpeg: true }),
  t("video", "video-trim", "Scissors", "Découper", "Garder seulement un passage d'une vidéo ou d'un audio.", true, { ffmpeg: true }),
  t("video", "video-gif", "Film", "Vidéo en GIF", "Créer un GIF animé à partir d'une vidéo.", true, { ffmpeg: true }),
  t("video", "video-mute", "VolumeX", "Couper le son", "Retirer la piste audio d'une vidéo.", true, { ffmpeg: true }),
  t("video", "video-merge", "Combine", "Assembler des vidéos", "Mettre plusieurs vidéos bout à bout.", true),
  t("video", "video-bg-remove", "UserFocus", "Supprimer l'arrière-plan d'une vidéo", "Détourer une personne ou un objet dans une vidéo, avec un fond transparent, vert, flouté ou de couleur (IA).", true, { ai: true, ffmpeg: true, keywords: "fond détourer détourage green screen écran vert transparent" }),
  t("video", "video-subtitles", "Captions", "Transcription / sous-titres", "Créer automatiquement les sous-titres, ou transcrire un audio en texte (IA).", true, { ai: true, keywords: "dictée dicter voix en texte transcrire" }),
  t("video", "slideshow", "Slideshow", "Diaporama photo", "Transformer des photos en vidéo, avec transitions et musique.", true, { keywords: "photos vidéo montage souvenirs" }),
  t("video", "video-montage", "VideoCamera", "Montage simple", "Mettre des vidéos bout à bout avec des fondus et une musique de fond.", true, { keywords: "éditer vidéo transitions" }),
  t("video", "vocal-remove", "Microphone", "Retirer la voix", "Garder la musique sans le chant, pour le karaoké.", true, { keywords: "karaoké instrumental voix" }),
  t("video", "tts", "AudioLines", "Lire un texte à voix haute", "Transformer un texte en fichier audio avec les voix de Windows.", true, { keywords: "synthèse vocale voix audio livre" }),

  // ---------- Images ----------
  t("image", "image-editor", "ImageEditor", "Éditeur d'images", "Retoucher comme sur Pixlr : calques, filtres, textes, formes, pinceau, gomme et détourage.", true, { keywords: "pixlr photoshop retouche calque filtre dessin détourer" }),
  t("image", "yt-thumbnail", "Thumbnail", "Miniature YouTube", "Créer une miniature accrocheuse avec des modèles, un gros titre et ton visage détouré en un clic.", true, { keywords: "youtube miniature thumbnail vignette vidéo" }),
  t("image", "img-convert", "RefreshCw", "Convertir une image", "PNG, JPG, WEBP et d'autres formats.", true),
  t("image", "screen-capture", "Camera", "Capture d'écran annotée", "Capturer l'écran puis ajouter flèches, textes, surlignage et flou.", true),
  t("image", "img-resize", "Scaling", "Redimensionner", "Changer la taille de plusieurs images d'un coup.", true),
  t("image", "img-compress", "Minimize2", "Compresser des images", "Réduire le poids des images.", true),
  t("image", "img-metadata", "ShieldCheck", "Supprimer les métadonnées", "Effacer les infos cachées comme le lieu ou l'appareil.", true),
  t("image", "img-bg-remove", "WandSparkles", "Supprimer l'arrière-plan", "Détourer automatiquement une photo (IA).", true, { ai: true }),
  t("image", "img-crop", "Crop", "Recadrer", "Couper les bords d'une image.", true),
  t("image", "img-upscale", "ZoomIn", "Agrandir (IA)", "Augmenter la résolution sans flou.", true, { ai: true }),
  t("image", "img-eraser", "Eraser", "Gomme magique", "Effacer un objet ou une personne d'une photo.", true, { ai: true }),
  t("image", "img-heic", "Smartphone", "HEIC en JPG", "Convertir les photos d'iPhone.", true),
  t("image", "raw-jpg", "Camera2", "Photo RAW en JPG", "Convertir les photos RAW des appareils photo (CR2, NEF, ARW, DNG).", true, { keywords: "canon nikon sony appareil photo" }),
  t("image", "svg-png", "Vector", "SVG en PNG", "Transformer une image vectorielle en image PNG, à la taille voulue.", true),
  t("image", "img-ico", "Window", "Icône et favicon", "Créer une icône Windows (.ico) ou un pack favicon pour un site.", true, { keywords: "ico favicon icone" }),
  t("image", "gif-meme", "Sticker", "Studio GIF et mèmes", "Texte en haut et en bas, autocollants, et passage de vidéo transformé en GIF.", true, { keywords: "meme mème gif animé autocollant sticker vidéo texte" }),
  t("image", "color-palette", "Eyedropper", "Palette de couleurs", "Tirer les couleurs d'une image, ou prendre une couleur n'importe où à l'écran.", true, { keywords: "couleur pipette hex rgb palette css" }),
  t("image", "img-base64", "Code", "Image en Base64", "Obtenir le code Base64 d'une image, pour du HTML ou du CSS.", true),

  // ---------- Réparation ----------
  t("repair", "repair-pdf", "FileCheck", "Réparer un PDF", "Récupérer un PDF qui ne s'ouvre plus.", true),
  t("repair", "repair-zip", "FileArchive", "Réparer un ZIP", "Récupérer le contenu d'une archive abîmée.", true),
  t("repair", "repair-office", "Wrench", "Réparer Word/Excel", "Récupérer un document Office corrompu.", true),
  t("repair", "repair-image", "Image", "Réparer une image", "Récupérer une photo abîmée.", true),
  t("repair", "repair-video", "Clapperboard", "Réparer une vidéo", "Récupérer une vidéo qui ne se lit plus.", true),
  t("repair", "recover-files", "ArchiveRestore", "Récupérer des fichiers supprimés", "Retrouver des fichiers effacés par erreur.", true),

  // ---------- IA ----------
  t("ai", "ai-summary", "AlignLeft", "Résumer un document", "Obtenir l'essentiel d'un long document.", true, { ai: true }),
  t("ai", "ai-translate", "Languages", "Traduire un document", "Traduire en gardant les titres et paragraphes.", true, { ai: true }),
  t("ai", "ai-agent", "Robot", "Agent DocIt", "Une IA en ligne enchaîne elle-même les outils de DocIt pour faire ce que tu demandes.", true, { ai: true, keywords: "agent automatique automatiser enchaîner claude chatgpt" }),
  t("ai", "ai-assistant", "Sparkles", "Assistant DocIt", "Dis ce que tu veux faire, l'assistant choisit les bons outils.", true, { ai: true, keywords: "aide demander" }),
  t("ai", "doc-search", "MagnifyingGlass", "Rechercher dans mes documents", "Retrouver un passage dans tous les PDF et Word d'un dossier.", true, { ai: true, keywords: "chercher trouver recherche" }),
  t("ai", "ai-chat", "MessageSquare", "Discuter avec un document", "Poser des questions sur un PDF, un Word ou un texte.", true, { ai: true }),

  // ---------- Conversions pro ----------
  t("pro", "data-convert", "Braces", "JSON, YAML, XML, TOML, CSV", "Convertir des fichiers de données d'un format à l'autre.", true, { keywords: "json yaml xml toml csv données" }),
  t("pro", "code-format", "FileCode", "Mettre en forme du code", "Rendre lisible ou compresser du JSON, HTML, CSS ou JavaScript.", true, { keywords: "minifier formater beautify" }),
  t("pro", "md-convert", "FileMd", "Markdown en PDF ou HTML", "Transformer un fichier Markdown en joli document.", true),
  t("pro", "excel-csv", "FileCsv", "Excel et CSV", "Convertir un classeur Excel en CSV, ou l'inverse.", true, { keywords: "xlsx tableur" }),
  t("pro", "excel-merge", "FileXls", "Fusionner des Excel", "Réunir plusieurs classeurs en un seul.", true, { keywords: "xlsx tableur combiner" }),
  t("pro", "vcard-excel", "AddressBook", "Contacts vCard en Excel", "Transformer un fichier de contacts (.vcf) en tableau.", true, { keywords: "contacts vcf téléphone" }),
  t("pro", "mail-pdf", "EnvelopeOpen", "E-mail en PDF", "Convertir un e-mail (.eml, .msg d'Outlook) en PDF, avec ses pièces jointes.", true, { keywords: "outlook eml msg courriel" }),
  t("pro", "font-convert", "TextAa", "Convertir une police", "TTF et OTF en WOFF pour le web, ou l'inverse.", true, { keywords: "font police woff ttf otf" }),
  t("pro", "cad-convert", "Ruler", "Plan DXF ou DWG en PDF", "Convertir un plan de dessin technique en PDF ou en SVG.", true, { keywords: "autocad cao plan dxf dwg" }),
  t("pro", "convert-3d", "Cube", "Convertisseur 3D", "STL, OBJ, 3MF, GLB, PLY, STEP, IGES : convertir un modèle 3D.", true, { keywords: "stl step iges obj 3mf impression 3d cao solidworks" }),

  // ---------- Utilitaires ----------
  t("utils", "viewer", "Eye", "Visionneuse universelle", "Ouvrir et regarder presque n'importe quel fichier : PDF, Word, Excel, vidéo, son, ZIP et plus.", true),
  t("utils", "diagram", "Diagram", "Diagrammes", "Dessiner un organigramme ou un schéma d'étapes, puis l'exporter en PDF ou en image.", true, { keywords: "organigramme schéma flowchart logigramme diagramme" }),
  t("utils", "whiteboard", "Whiteboard", "Tableau blanc", "Dessiner, écrire et annoter une image ou un PDF, puis exporter en PDF.", true, { keywords: "dessin annoter tableau blanc whiteboard croquis" }),
  t("utils", "qr-make", "QrCode", "Créer un QR code", "Pour un lien, un texte ou un Wi-Fi.", true),
  t("utils", "qr-read", "ScanLine", "Lire un QR code", "Décoder un QR code depuis une image.", true),
  t("utils", "archive", "FolderArchive", "Archives ZIP", "Créer ou ouvrir des archives.", true),
  t("utils", "batch-rename", "TextCursorInput", "Renommer en lot", "Renommer plein de fichiers d'un coup.", true),
  t("utils", "file-finder", "Copies", "Doublons et gros fichiers", "Trouver les fichiers en double et ceux qui prennent le plus de place.", true, { keywords: "nettoyer place disque doublon" }),
  t("utils", "secure-delete", "Shredder", "Suppression sécurisée", "Détruire un fichier pour qu'il ne puisse jamais être récupéré.", true, { keywords: "effacer détruire broyer" }),
  t("utils", "folder-lock", "FolderLock", "Dossier protégé", "Protéger un dossier par un mot de passe (chiffrement AES-256).", true, { keywords: "chiffrer crypter mot de passe" }),
  t("utils", "unit-convert", "Scales", "Convertisseur d'unités", "Longueurs, poids, cuisine, températures, données et devises au taux du jour.", true, { keywords: "unité conversion devise euro dollar cuisine cuillère température celsius" }),
  t("utils", "text-diff", "GitCompare", "Comparer deux textes", "Voir ce qui a changé entre deux versions d'un texte.", true, { keywords: "différences diff" }),
  t("utils", "encode-text", "Hash", "Base64 et URL", "Encoder ou décoder un texte en Base64 ou pour une adresse web.", true, { keywords: "encoder décoder base64 url" }),
];

export const toolById = (id) => TOOLS.find((x) => x.id === id);
export const catById = (id) => CATEGORIES.find((c) => c.id === id);

/** Outils capables de traiter une extension donnée (pour le convertisseur universel). */
export const CONVERSIONS = {
  pdf: ["pdf-to-img", "pdf-to-text", "pdf-compress", "pdf-to-word", "pdf-to-excel", "pdf-to-ppt"],
  jpg: ["img-convert", "img-to-pdf", "img-resize", "img-compress"],
  jpeg: ["img-convert", "img-to-pdf", "img-resize", "img-compress"],
  png: ["img-convert", "img-to-pdf", "img-resize", "img-compress"],
  webp: ["img-convert", "img-to-pdf", "img-resize", "img-compress"],
  bmp: ["img-convert", "img-to-pdf"],
  gif: ["img-convert"],
  heic: ["img-heic"],
  mp4: ["video-convert", "video-audio", "video-gif", "video-compress"],
  mkv: ["video-convert", "video-audio", "video-compress"],
  mov: ["video-convert", "video-audio", "video-gif", "video-compress"],
  avi: ["video-convert", "video-audio", "video-compress"],
  webm: ["video-convert", "video-audio", "video-gif"],
  mp3: ["audio-convert"],
  wav: ["audio-convert"],
  flac: ["audio-convert"],
  ogg: ["audio-convert"],
  m4a: ["audio-convert"],
  docx: ["office-to-pdf"],
  doc: ["office-to-pdf"],
  xlsx: ["office-to-pdf"],
  pptx: ["office-to-pdf"],
  html: ["html-to-pdf", "code-format"],
  json: ["data-convert", "code-format"], yaml: ["data-convert"], yml: ["data-convert"], xml: ["data-convert"], toml: ["data-convert"],
  csv: ["data-convert", "excel-csv", "excel-merge"], css: ["code-format"], js: ["code-format"],
  md: ["md-convert"], markdown: ["md-convert"], txt: ["md-convert", "tts", "text-diff"],
  xls: ["excel-csv", "excel-merge", "office-to-pdf"], ods: ["excel-csv", "excel-merge"],
  vcf: ["vcard-excel"], eml: ["mail-pdf"], msg: ["mail-pdf"],
  ttf: ["font-convert"], otf: ["font-convert"], woff: ["font-convert"],
  dxf: ["cad-convert"], dwg: ["cad-convert"], svg: ["svg-png", "img-ico"],
  stl: ["convert-3d"], obj: ["convert-3d"], ply: ["convert-3d"], glb: ["convert-3d"], gltf: ["convert-3d"], "3mf": ["convert-3d"], off: ["convert-3d"],
  step: ["convert-3d"], stp: ["convert-3d"], iges: ["convert-3d"], igs: ["convert-3d"],
  cr2: ["raw-jpg"], cr3: ["raw-jpg"], nef: ["raw-jpg"], arw: ["raw-jpg"], dng: ["raw-jpg"], orf: ["raw-jpg"], raf: ["raw-jpg"], rw2: ["raw-jpg"],
};
for (const e of ["jpg", "jpeg", "png", "webp", "bmp"]) CONVERSIONS[e].push("img-ico", "img-base64", "slideshow", "img-bg-remove");
for (const e of ["mp3", "wav", "flac", "ogg", "m4a"]) CONVERSIONS[e].push("vocal-remove", "video-subtitles");
for (const e of ["mp4", "mov", "mkv", "webm", "avi"]) CONVERSIONS[e]?.push("video-bg-remove");
for (const e of ["mp4", "mkv", "mov", "avi", "webm"]) CONVERSIONS[e].push("video-montage", "video-trim");
CONVERSIONS.xlsx.push("excel-csv", "excel-merge");
CONVERSIONS.docx.push("text-diff");
CONVERSIONS.pdf.push("pdf-sign-request", "pdf-ocr");
