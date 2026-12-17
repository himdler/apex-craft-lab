# Vendored third-party code

Everything here ships inside the product. The page makes **no request for code**
at runtime — no CDN, no Google Fonts, no analytics library beyond the optional
visit counter in `index.html`. That is what lets a buyer open `index.html` from
disk, on a plane, and still merge a PDF.

## pdf-lib 1.17.1 — building and writing PDFs

| | |
| --- | --- |
| File | `pdf-lib.min.js` (UMD build, exposes `window.PDFLib`) |
| Source | https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js |
| sha256 | `0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f` |
| Licence | MIT — `LICENSE-pdf-lib.txt` |

Used for: creating the output document, embedding source pages as form
objects, drawing watermarks, page numbers and signature images, splitting and
serialising.

## pdf.js 3.11.174 (pdfjs-dist, legacy build) — reading and drawing PDFs

| | |
| --- | --- |
| File | `pdf.min.js` (UMD legacy build, exposes `window.pdfjsLib`) |
| Source | https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.min.js |
| sha256 | `978fd1b2d134a98e98966186a97777bebf87d8e770dadab1ece3687e21a5aa6c` |
| Licence | Apache-2.0 — `LICENSE-pdfjs.txt` |

| | |
| --- | --- |
| File | `worker-source.js` |
| Source | https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js |
| sha256 | `6cd931028613eaf3d3d744d4e3db1ae30f25e61cb7136e3d8a8e25428d9a124c` |
| Licence | Apache-2.0 |

`worker-source.js` is the unmodified worker wrapped in one assignment
(`window.PDFJS_WORKER_SOURCE = "<the worker as a JSON string>"`). `src/pdfdoc.js`
turns it into a Blob URL and hands that to pdf.js as `workerSrc`. Why: Chrome
refuses to start a `Worker` from a `file://` URL, so a worker file next to the
page would break the "open it from disk" promise. A Blob URL works from both
`file://` and `https://`.

Regenerate the wrapper after bumping pdf.js:

```bash
curl -sSfL -o /tmp/pdf.worker.min.js \
  https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js
python3 - <<'PY'
import json, pathlib
worker = pathlib.Path('/tmp/pdf.worker.min.js').read_text(encoding='utf-8')
out = ("/*! Local PDF Studio — pdf.js worker as a blob source (see vendor/SOURCE.md) */\n"
       "(function (global) {\n  'use strict';\n  global.PDFJS_WORKER_SOURCE = "
       + json.dumps(worker) + ";\n})(typeof window !== 'undefined' ? window : globalThis);\n")
pathlib.Path('vendor/worker-source.js').write_text(out, encoding='utf-8')
PY
```

## Studio core

`license.js`, `i18n.js` and `design-tokens.css` are generated from
`studio/core/` by `scripts/sync_core.py`; `SOURCE.json` records the source
hashes and `scripts/qa.py` fails when a copy goes stale.
