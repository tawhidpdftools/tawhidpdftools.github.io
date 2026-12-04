const CDN_BASES = [
  'https://cdn.jsdelivr.net/npm/pdfstudio@0.4.0',
  'https://unpkg.com/pdfstudio@0.4.0'
];

let toolkitPromise;

function withTimeout(promise, milliseconds, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(message)), milliseconds);
    })
  ]);
}

async function loadToolkitFrom(base) {
  const module = await withTimeout(
    import(base + '/dist/index.js'),
    30000,
    'The PDF engine script did not load from ' + base + '.'
  );

  if (!module || typeof module.createPdfToolkit !== 'function') {
    throw new Error('The PDF engine was loaded, but its setup function was missing.');
  }

  return withTimeout(
    module.createPdfToolkit({
      wasmUrl: base + '/dist/wasm/qpdf.wasm'
    }),
    45000,
    'The PDF WebAssembly file did not finish loading from ' + base + '.'
  );
}

function getToolkit() {
  if (!toolkitPromise) {
    toolkitPromise = (async () => {
      const failures = [];
      for (const base of CDN_BASES) {
        try {
          return await loadToolkitFrom(base);
        } catch (error) {
          failures.push(
            base + ': ' + (error && error.message ? error.message : 'unknown error')
          );
        }
      }
      throw new Error(
        'Could not load the PDF compression engine. Check your internet connection, then try again. Details: ' +
        failures.join(' | ')
      );
    })().catch((error) => {
      toolkitPromise = null;
      throw error;
    });
  }
  return toolkitPromise;
}

self.addEventListener('message', async (event) => {
  const data = event.data || {};
  const buffer = data.buffer;
  const mode = data.mode;

  try {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) {
      throw new Error('The selected PDF could not be read. Please choose it again.');
    }
    const maxInputBytes = 25 * 1024 * 1024;
    if (buffer.byteLength > maxInputBytes) {
      throw new Error('This PDF is larger than the current 25 MB browser-compression limit. Split it into smaller PDFs and try again. Your original file is unchanged.');
    }
    if (!['print', 'balanced', 'smallest'].includes(mode)) {
      throw new Error('Choose a valid compression level.');
    }

    self.postMessage({ type: 'progress', message: 'Loading the PDF engine…' });
    const toolkit = await getToolkit();
    const input = new Uint8Array(buffer);

    self.postMessage({ type: 'progress', message: 'Checking the PDF…' });
    if (await toolkit.requiresPassword(input)) {
      throw new Error('This PDF requires a password. Remove its password protection first, then try again.');
    }

    const originalPages = await toolkit.pageCount(input);
    if (!Number.isInteger(originalPages) || originalPages < 1) {
      throw new Error('The PDF does not contain any readable pages.');
    }

    self.postMessage({
      type: 'progress',
      message: mode === 'print'
        ? 'Applying lossless PDF optimization…'
        : 'Recompressing embedded images while keeping text and page content…'
    });

    let output;
    if (mode === 'print') {
      output = await toolkit.compress(input, {
        compressionLevel: 9,
        objectStreams: true
      });
    } else {
      const quality = mode === 'balanced' ? 82 : 60;
      output = await toolkit.raw([input], [
        '--compress-streams=y',
        '--decode-level=generalized',
        '--recompress-flate',
        '--compression-level=9',
        '--object-streams=generate',
        '--optimize-images',
        '--jpeg-quality=' + quality,
        '$in0',
        '$out'
      ]);
    }

    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error('The compression engine did not produce a valid PDF.');
    }

    self.postMessage({ type: 'progress', message: 'Verifying the compressed PDF…' });
    const outputPages = await toolkit.pageCount(output);
    if (outputPages !== originalPages) {
      throw new Error('The compressed PDF did not pass the page-count check. Your original file is unchanged.');
    }

    const resultBuffer = output.buffer.slice(
      output.byteOffset,
      output.byteOffset + output.byteLength
    );

    self.postMessage({
      type: 'complete',
      buffer: resultBuffer,
      originalSize: input.byteLength,
      compressedSize: output.byteLength,
      pageCount: outputPages
    }, [resultBuffer]);
  } catch (error) {
    self.postMessage({
      type: 'error',
      message: error && error.message
        ? error.message
        : 'Could not compress this PDF. The file may be damaged or unsupported.'
    });
  }
});
