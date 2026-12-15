# DocIt

[English](README.md) · **Français**

DocIt est une application Windows gratuite qui réunit une centaine d'outils pour tes fichiers : PDF, vidéo, audio, images, conversions, réparation de fichiers et quelques outils d'IA. Tout se fait sur ton ordinateur, tes fichiers ne sont envoyés nulle part.

![Accueil de DocIt](docs/screenshots/home-fr.png)

## Télécharger

1. Ouvre la [page des versions](https://github.com/tristanmgn/docit/releases/latest).
2. Télécharge `DocIt_x.y.z_x64-setup.exe` et lance-le.

Il existe aussi une version portable (`DocIt-x.y.z-portable.zip`). Décompresse-la où tu veux, par exemple sur une clé USB, et lance `DocIt.exe`. Les réglages et les outils sont rangés dans un dossier `DocIt-donnees` juste à côté.

DocIt regarde au démarrage si une nouvelle version est sortie et te demande avant d'installer quoi que ce soit. Tu peux couper ça dans Paramètres > À propos.

### « Windows a protégé votre ordinateur »

DocIt n'est pas encore signé numériquement, donc Windows SmartScreen peut afficher ce message la première fois. Clique sur **Informations complémentaires**, puis **Exécuter quand même**. L'installateur est fabriqué automatiquement par GitHub Actions à partir du code de ce dépôt, et chaque étape est visible dans l'onglet [Actions](https://github.com/tristanmgn/docit/actions).

## Ce que fait DocIt

| Rubrique | Exemples |
| --- | --- |
| PDF (28 outils) | Fusionner, diviser, compresser, réorganiser les pages, PDF en Word/Excel/images, OCR, signer, caviarder, filigrane, mot de passe, comparer, modifier le texte |
| Vidéo & audio (17) | Convertir, compresser à une taille précise, découper, assembler, extraire le son, GIF, éditeur vidéo avec sous-titres, enregistreur d'écran, éditeur audio |
| Images (18) | Convertir (HEIC, RAW, SVG, WebP...), redimensionner, compresser, supprimer l'arrière-plan, agrandir, éditeur d'images, miniatures YouTube |
| Convertisseur universel | Dépose n'importe quel fichier et DocIt te dit en quoi il peut le transformer |
| Réparation (6) | PDF, ZIP, documents Office, images et vidéos abîmés, récupération de fichiers effacés |
| IA (6) | Résumer, traduire et discuter avec un document, sous-titres automatiques, agent DocIt |
| Conversions pro (10) | JSON / YAML / XML / TOML / CSV, Base64, Markdown en PDF, e-mail en PDF, polices, DXF/DWG, modèles 3D (STL, OBJ, STEP...) |
| Utilitaires (13) | QR codes, renommage en lot, doublons et gros fichiers, suppression sécurisée, dossiers protégés par mot de passe, convertisseur d'unités et de devises |

![Outil Compresser un PDF](docs/screenshots/tool-fr.png)

Et aussi :

- Traitement par lot, historique avec « Refaire », automatisations (plusieurs outils à la suite) et dossiers surveillés.
- Clic droit sur un fichier dans l'explorateur Windows, puis « Ouvrir avec DocIt ».
- Thèmes clair, sombre, menthe, lavande et contraste élevé, taille du texte réglable.
- Français, anglais et espagnol.

![Thème sombre](docs/screenshots/home-dark-fr.png)

## IA

L'IA est facultative. Tu peux utiliser :

- **Les IA intégrées**, qui tournent sur ton PC sans compte : suppression d'arrière-plan, agrandissement, sous-titres et une petite IA de texte. Elles ne sont téléchargées que si tu le demandes.
- **Ta propre IA locale** : Ollama, LM Studio, Jan, GPT4All ou tout serveur compatible OpenAI.
- **Une IA en ligne avec ta clé** : Claude, ChatGPT, Mistral, Gemini ou OpenRouter. Les clés sont rangées dans le gestionnaire d'identification de Windows.

Les IA locales font beaucoup travailler le processeur et la carte graphique. DocIt les arrête dès que tu annules, et peu après chaque tâche. Le mode « Économe » (par défaut) leur laisse un tiers du processeur.

### Utiliser DocIt depuis une autre application d'IA (MCP)

DocIt peut prêter ses outils aux applications d'IA compatibles MCP (Model Context Protocol), comme Claude Desktop, ChatGPT Desktop ou LM Studio. Dans Paramètres > Connecter DocIt à une IA, clique sur **Ajouter** à côté de l'application. Pour une autre application, utilise **Copier la configuration** :

```json
{ "mcpServers": { "docit": { "command": "C:\\...\\DocIt.exe", "args": ["--mcp"] } } }
```

DocIt se lance caché pour la tâche, puis se ferme. Tes fichiers d'origine ne sont jamais modifiés.

## Vie privée

- Les fichiers sont traités sur ton ordinateur. DocIt n'a ni compte, ni statistiques, ni pistage.
- DocIt se connecte à Internet seulement pour : télécharger les composants facultatifs (ffmpeg, qpdf, modèles d'IA) depuis GitHub et Hugging Face, chercher les mises à jour sur GitHub, récupérer les taux de change du convertisseur, et envoyer ton texte à une IA en ligne si tu en as choisi une.
- « Signaler un problème » ouvre une demande GitHub pré-remplie dans ton navigateur. Elle contient la version de DocIt, celle de Windows et les derniers messages d'erreur, sans ton nom d'utilisateur dans les chemins. Rien n'est envoyé tant que tu n'as pas cliqué sur « Create » sur GitHub.

## Signaler un problème ou proposer une idée

Dans DocIt : Paramètres > À propos > **Signaler un problème**. Tu peux aussi [ouvrir une demande](https://github.com/tristanmgn/docit/issues/new/choose) directement.

## Compiler DocIt

Il faut Node.js 22, Rust et les [prérequis de Tauri](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev     # lancer en mode développement
npm run tauri build   # fabriquer l'installateur
```

Organisation du code :

- `src/` : l'interface (HTML, CSS, JavaScript). `registry.js` liste les rubriques et les outils.
- `src/tools/` : le code de chaque outil.
- `src/i18n/` : les traductions. L'interface est écrite en français et traduite à l'écran.
- `src-tauri/` : la partie Rust (fichiers, outils externes, IA, serveur MCP dans `mcp.rs`, mises à jour).
- `tests/` : tests automatiques des outils, de sécurité et du serveur MCP. Ils tournent sur GitHub avant chaque construction et ne sont jamais inclus dans l'application.

## Remerciements

DocIt est construit avec [Tauri](https://tauri.app) et s'appuie sur de très bons projets libres, dont [pdf.js](https://mozilla.github.io/pdf.js/), [pdf-lib](https://pdf-lib.js.org), [FFmpeg](https://ffmpeg.org), [qpdf](https://qpdf.sourceforge.io), [Tesseract.js](https://tesseract.projectnaptha.com), [ONNX Runtime](https://onnxruntime.ai), [llama.cpp](https://github.com/ggml-org/llama.cpp), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), les modèles de [rembg](https://github.com/danielgatis/rembg) et [Phosphor Icons](https://phosphoricons.com).

## Licence

[MIT](LICENSE) © tristanmgn
