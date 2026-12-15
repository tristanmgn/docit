# DocIt

**English** · [Français](README.fr.md)

DocIt is a free Windows app that puts about a hundred file tools in one place: PDF, video, audio, images, conversions, file repair and a few AI tools. Everything runs on your computer. Your files are never uploaded anywhere.

![DocIt home screen](docs/screenshots/home-en.png)

## Download

1. Open the [Releases page](https://github.com/tristanmgn/docit/releases/latest).
2. Download `DocIt_x.y.z_x64-setup.exe` and run it.

A portable version (`DocIt-x.y.z-portable.zip`) is also available. Unzip it anywhere, for example on a USB stick, and run `DocIt.exe`. Settings and tools are stored in a `DocIt-donnees` folder next to it.

DocIt checks for new versions at startup and asks before installing anything. You can turn this off in Settings > About.

### "Windows protected your PC"

DocIt is not code-signed yet, so Windows SmartScreen may show this warning the first time. Click **More info**, then **Run anyway**. The installer is built automatically by GitHub Actions from the code in this repository, and you can check every step in the [Actions tab](https://github.com/tristanmgn/docit/actions).

## What it does

| Section | Examples |
| --- | --- |
| PDF (28 tools) | Merge, split, compress, reorder pages, PDF to Word/Excel/images, OCR, sign, redact, watermark, password, compare, edit text |
| Video & audio (17) | Convert, compress to a target size, trim, merge, extract audio, GIF, video editor with subtitles, screen recorder, audio editor |
| Images (18) | Convert (HEIC, RAW, SVG, WebP...), resize, compress, remove background, upscale, image editor, YouTube thumbnail maker |
| Universal converter | Drop any file and DocIt lists what it can turn it into |
| Repair (6) | Damaged PDF, ZIP, Office documents, images and videos, deleted file recovery |
| AI (6) | Summarize, translate and chat with a document, automatic subtitles, DocIt agent |
| Pro conversions (10) | JSON / YAML / XML / TOML / CSV, Base64, Markdown to PDF, e-mail to PDF, fonts, DXF/DWG, 3D models (STL, OBJ, STEP...) |
| Utilities (13) | QR codes, batch rename, duplicate and large file finder, secure delete, password-protected folders, unit and currency converter |

![Compress PDF tool](docs/screenshots/tool-en.png)

Other things worth knowing:

- Batch processing, history with "Redo", automations (chain several tools) and watched folders.
- Right-click any file in Windows Explorer and choose "Open with DocIt".
- Light, dark, mint, lavender and high-contrast themes, adjustable text size.
- English, French and Spanish.

![Dark theme](docs/screenshots/home-dark-en.png)

## AI

AI is optional. You can use:

- **Built-in AIs** that run on your PC with no account: background removal, upscaling, subtitles and a small text model. They are downloaded only if you ask for them.
- **Your own local AI**: Ollama, LM Studio, Jan, GPT4All or any OpenAI-compatible server.
- **An online AI with your own API key**: Claude, ChatGPT, Mistral, Gemini or OpenRouter. Keys are stored in the Windows Credential Manager.

Local AIs use a lot of CPU and GPU while they work, so DocIt stops them as soon as you cancel and shortly after each task. The "Saver" mode (default) limits them to a third of your processor.

### Use DocIt from another AI app (MCP)

DocIt can expose its tools to AI apps that support the Model Context Protocol, such as Claude Desktop, ChatGPT Desktop or LM Studio. In Settings > Connect DocIt to an AI, click **Add** next to the app. For any other MCP client, use **Copy the configuration**:

```json
{ "mcpServers": { "docit": { "command": "C:\\...\\DocIt.exe", "args": ["--mcp"] } } }
```

DocIt starts hidden for the task and closes afterwards. Your original files are never modified.

## Privacy

- Files are processed on your computer. DocIt has no account, no analytics and no tracking.
- DocIt connects to the Internet only to: download optional components (ffmpeg, qpdf, AI models) from GitHub and Hugging Face, check for updates on GitHub, fetch currency rates for the unit converter, and send your text to an online AI if you chose one.
- "Report a problem" opens a pre-filled GitHub issue in your browser. It contains the app version, your Windows version and recent error messages, with your user name removed from file paths. Nothing is sent until you click "Create" on GitHub.

## Report a problem or suggest an idea

In DocIt, go to Settings > About > **Report a problem**, or [open an issue](https://github.com/tristanmgn/docit/issues/new/choose) directly.

## Build from source

You need Node.js 22, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev     # run in development mode
npm run tauri build   # build the installer
```

Project layout:

- `src/`: the interface (HTML, CSS, JavaScript). `registry.js` lists every section and tool.
- `src/tools/`: the code of each tool.
- `src/i18n/`: translations. The interface is written in French and translated on screen.
- `src-tauri/`: the Rust side (files, external tools, AI, MCP server in `mcp.rs`, updater).
- `tests/`: automated tool, security and MCP tests. They run on GitHub before every build and are never included in the app.

## Credits

DocIt is built with [Tauri](https://tauri.app) and relies on great open source projects, including [pdf.js](https://mozilla.github.io/pdf.js/), [pdf-lib](https://pdf-lib.js.org), [FFmpeg](https://ffmpeg.org), [qpdf](https://qpdf.sourceforge.io), [Tesseract.js](https://tesseract.projectnaptha.com), [ONNX Runtime](https://onnxruntime.ai), [llama.cpp](https://github.com/ggml-org/llama.cpp), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), [rembg](https://github.com/danielgatis/rembg) models and [Phosphor Icons](https://phosphoricons.com).

## License

[MIT](LICENSE) © tristanmgn
