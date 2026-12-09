---
name: open-with
description: Discover OS-registered external applications for any local file and open or reveal workspace files externally (e.g. PdfCraft, Preview, PhotoCraft, Word). Use when the user asks to open a file in an external app, check which apps can open a file, or browse files in the Open With side panel.
---

# Open With (External Apps)

Use the `open_with` MCP tools when the user wants to open a file in a specific desktop application or inspect available apps:

1. **List available apps for a file**: Call `list_open_with_apps` with `filePath` to discover all OS-registered applications for that file type (e.g., `PdfCraft`, `Preview`, `Microsoft Word`).
2. **Open a file externally**: Call `open_file_externally` with:
   - `filePath`: absolute path to the file
   - `mode`: `"default"` (OS default app), `"app"` (specific app using `appTarget` from `list_open_with_apps` or an app name such as `"PdfCraft"`), or `"picker"` (native OS app chooser)
3. **Reveal in Finder / Explorer**: Call `reveal_in_file_manager` with `targetPath`.
4. **Open interactive panel**: Call `open_with_panel` to open the side pane file browser with right-click "Open With" support.
