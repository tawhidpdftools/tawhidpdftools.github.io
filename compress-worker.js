/*
 * Tawhid's PDF Tools — Ghostscript WebAssembly compression worker
 *
 * Ghostscript WASM engine source:
 * https://github.com/palpfiction/pdf-compressor
 * Original integration based on:
 * https://github.com/laurentmmeyer/ghostscript-pdf-compress.wasm
 *
 * Ghostscript is licensed under AGPL-3.0. See LICENSE-Ghostscript.txt
 * and THIRD-PARTY-NOTICES.md in this repository.
 *
 * PDF data is processed locally in this worker. The WASM engine binary
 * is fetched from a pinned jsDelivr URL; the user's PDF is never uploaded.
 */

const GS_WASM_URL = 'https://cdn.jsdelivr.net/gh/palpfiction/pdf-compressor@4dc0783ab6b0ddd7e42a3a195a1d2dd5463aed2d/gs-worker.wasm';
let finished = false;
let inputBuffer = null;
let mode = 'balanced';
let startedAt = Date.now();
let engineLogs = [];

function postProgress(message) {
  self.postMessage({ type: 'progress', message });
}

function fail(message) {
  if (finished) return;
  finished = true;
  self.postMessage({
    type: 'error',
    message: message || 'Ghostscript could not compress this PDF. The original file is unchanged.'
  });
}

function validPdfHeader(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}

function compressionArgs(selectedMode) {
  const preset = selectedMode === 'print' ? '/prepress'
    : selectedMode === 'smallest' ? '/screen'
    : '/ebook';

  const args = [
    '-dSAFER',
    '-sDEVICE=pdfwrite',
    '-dCompatibilityLevel=1.4',
    '-dPDFSETTINGS=' + preset,
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    '-dDetectDuplicateImages=true',
    '-dCompressFonts=true',
    '-dSubsetFonts=true',
    '-dNoOutputFonts=false',
    '-dPreserveAnnots=true'
  ];

  if (selectedMode === 'print') {
    // Do not intentionally downsample image pixels in the high-quality preset.
    args.push(
      '-dDownsampleColorImages=false',
      '-dDownsampleGrayImages=false',
      '-dDownsampleMonoImages=false',
      '-dPassThroughJPEGImages=true'
    );
  }

  args.push('-sOutputFile=output.pdf', 'input.pdf');
  return args;
}

function onGhostscriptFinished() {
  if (finished) return;
  try {
    postProgress('Checking the compressed PDF…');
    const output = self.Module.FS.readFile('output.pdf');
    if (!(output instanceof Uint8Array) || output.length < 8 || !validPdfHeader(output)) {
      fail('Ghostscript did not produce a readable PDF. Your original file is unchanged.');
      return;
    }

    // Copy to a standalone transferable buffer before terminating the worker.
    const result = output.slice();
    finished = true;
    self.postMessage({
      type: 'complete',
      buffer: result.buffer,
      originalSize: inputBuffer.byteLength,
      compressedSize: result.byteLength,
      pageCount: null,
      elapsedMs: Date.now() - startedAt,
      engine: 'Ghostscript WebAssembly'
    }, [result.buffer]);
  } catch (error) {
    fail('The compressed PDF could not be read: ' + (error && error.message ? error.message : String(error)));
  }
}

self.addEventListener('message', async function(event) {
  if (finished) return;
  const data = event.data || {};
  inputBuffer = data.buffer;
  mode = data.mode || 'balanced';
  startedAt = Date.now();

  try {
    if (!(inputBuffer instanceof ArrayBuffer) || inputBuffer.byteLength === 0) {
      throw new Error('The selected PDF could not be read. Please choose it again.');
    }
    if (!['print', 'balanced', 'smallest'].includes(mode)) {
      throw new Error('Choose a valid compression level.');
    }
    if (!validPdfHeader(new Uint8Array(inputBuffer))) {
      throw new Error('This file does not appear to be a valid PDF.');
    }

    postProgress('Loading Ghostscript compression engine…');
    const response = await fetch(GS_WASM_URL, { cache: 'force-cache' });
    if (!response.ok) throw new Error('Could not download the Ghostscript engine (HTTP ' + response.status + ').');
    const wasmBinary = await response.arrayBuffer();
    if (!wasmBinary.byteLength) throw new Error('The Ghostscript WebAssembly engine downloaded empty.');

    postProgress('Preparing Ghostscript…');
    self.Module = {
      wasmBinary,
      locateFile: function(path) {
        return path.endsWith('.wasm') ? GS_WASM_URL : path;
      },
      preRun: [function() {
        self.Module.FS.writeFile('input.pdf', new Uint8Array(inputBuffer));
      }],
      postRun: [onGhostscriptFinished],
      arguments: compressionArgs(mode),
      print: function(message) {
        if (message && engineLogs.length < 120) engineLogs.push(String(message));
      },
      printErr: function(message) {
        if (message && engineLogs.length < 120) engineLogs.push(String(message));
      },
      onAbort: function(reason) {
        fail('Ghostscript stopped unexpectedly: ' + String(reason));
      },
      onRuntimeInitialized: function() {
        postProgress(mode === 'print'
          ? 'Applying high-quality PDF optimization (image resolution retained)…'
          : mode === 'balanced'
            ? 'Compressing images at balanced quality while retaining text…'
            : 'Applying stronger image compression while retaining text…');
      },
      totalDependencies: 0,
      noExitRuntime: 0
    };

    // Classic worker + local generated Emscripten loader; its WASM binary is pinned above.
    importScripts('./gs-worker.js');
  } catch (error) {
    fail(error && error.message ? error.message : String(error));
  }
});
