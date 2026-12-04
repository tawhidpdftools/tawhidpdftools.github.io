# Third-party notices — Tawhid's PDF Tools

## Ghostscript WebAssembly

This project uses a WebAssembly build of Ghostscript for the Compress PDF feature.

- Ghostscript project: https://www.ghostscript.com/
- Ghostscript WebAssembly loader: https://github.com/palpfiction/pdf-compressor
- Original browser integration: https://github.com/laurentmmeyer/ghostscript-pdf-compress.wasm
- Ghostscript WASM binary is fetched from the pinned source revision:
  https://cdn.jsdelivr.net/gh/palpfiction/pdf-compressor@4dc0783ab6b0ddd7e42a3a195a1d2dd5463aed2d/gs-worker.wasm
- License: GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later).
- Full license text: LICENSE-Ghostscript.txt

The generated loader in gs-worker.js and the Ghostscript WebAssembly binary are distributed under the applicable AGPL terms. The upstream projects and Ghostscript authors retain their respective copyrights.

## User data

The selected PDF is processed in the user's browser in a Web Worker. The PDF bytes are not sent to the Ghostscript CDN; only the engine binary is downloaded.
