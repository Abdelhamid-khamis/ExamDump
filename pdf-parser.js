/**
 * pdf-parser.js — PDF text extraction using PDF.js
 * Returns structured page-by-page text for the extractor.
 */
const PDFParser = (() => {
  const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const WORKER_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  let pdfLibLoaded = false;

  // ── Load PDF.js dynamically ─────────────────────────────────────────────────
  function loadPDFJS() {
    return new Promise((resolve, reject) => {
      if (pdfLibLoaded && window.pdfjsLib) return resolve();
      const script = document.createElement('script');
      script.src = PDFJS_CDN;
      script.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_CDN;
        pdfLibLoaded = true;
        resolve();
      };
      script.onerror = () => reject(new Error('Failed to load PDF.js from CDN. Check your internet connection.'));
      document.head.appendChild(script);
    });
  }

  // ── Extract text items from a single page ───────────────────────────────────
  async function extractPageText(page) {
    const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    const lines = [];
    let lastY = null;
    let currentLine = [];

    for (const item of content.items) {
      if (!item.str) continue;
      const y = Math.round(item.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 3) {
        if (currentLine.length) lines.push(currentLine.join(' ').trim());
        currentLine = [];
      }
      currentLine.push(item.str);
      lastY = y;
    }
    if (currentLine.length) lines.push(currentLine.join(' ').trim());
    return lines.filter(l => l.length > 0);
  }

  // ── Main parse function ─────────────────────────────────────────────────────
  async function parse(file, onProgress) {
    if (!file || file.type !== 'application/pdf') {
      throw new Error('Invalid file. Please upload a valid PDF document.');
    }
    if (file.size > 200 * 1024 * 1024) {
      throw new Error('File too large (max 200 MB). Please use a smaller exam dump.');
    }

    await loadPDFJS();

    const arrayBuffer = await file.arrayBuffer();
    let pdfDoc;
    try {
      pdfDoc = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    } catch (e) {
      throw new Error(`Cannot open PDF: ${e.message}. The file may be corrupted, password-protected, or in an unsupported format.`);
    }

    const totalPages = pdfDoc.numPages;
    const pages = [];

    for (let i = 1; i <= totalPages; i++) {
      if (onProgress) onProgress(i, totalPages);
      const page = await pdfDoc.getPage(i);
      const lines = await extractPageText(page);
      pages.push({ pageNum: i, lines });
    }

    return { totalPages, pages };
  }

  return { parse };
})();
