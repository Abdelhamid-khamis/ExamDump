/**
 * extractor.js — Question extraction engine
 *
 * Supports VMware/Broadcom-style dumps and other common exam formats.
 * STRICT MODE: only uses data found in the PDF. No generated content.
 */
const Extractor = (() => {

  // ── Regex patterns ──────────────────────────────────────────────────────────
  const RX = {
    // Question start: "1." "Q1." "Question 1" "1)" etc.
    questionStart: /^(?:(?:QUESTION|Question|Q)\s*)?(\d{1,4})[.)]\s+(.+)/,
    // Choice line: "A." "A)" "A " followed by text  (not "Answer:")
    choice: /^([A-F])[.)]\s+(.+)/i,
    // Answer line variations
    answer: /^(?:Correct\s+)?Answer[s]?\s*[:\-]\s*([A-F][,\s/A-F]*)/i,
    // Explanation start
    explanationStart: /^(?:Explanation|Rationale|Reference|Reason)\s*[:\-]?\s*/i,
    // "Choose N" / "Select N" hints
    multipleHint: /(?:choose|select|pick)\s+(\w+)/i,
    // Ordering / drag-drop hints — broad match to catch phrase variations
    orderHint: /(?:place\b.*?\border\b|correct\s+order|arrange\s+(?:the\s+)?(?:steps?|items?|following)|in\s+(?:the\s+)?(?:correct\s+)?(?:order|sequence)|configuration\s+sequence|following\s+steps?\s+in\s+order)/i,
    dragHint: /(?:drag\s+(?:and\s+)?drop|match\s+(?:each|the)|map\s+(?:each|the))/i,
    // Image reference
    imageHint: /(?:\[image\]|<image>|see\s+exhibit|refer\s+to\s+exhibit|exhibit\s+below|figure\s+\d)/i,
    // Page / section separators to ignore
    ignore: /^(?:www\.|http|page\s+\d|question\s+bank|exam\s+dump|copyright|\d{1,3}\s+of\s+\d+|passleader|examtopics|certbolt|itexamanswers|\-{3,}|={3,}|_{3,}|\*{3,})/i,
  };

  // ── Number word → digit ─────────────────────────────────────────────────────
  const WORD_NUMS = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8 };

  function parseChoiceCount(str) {
    const s = str.toLowerCase();
    if (WORD_NUMS[s]) return WORD_NUMS[s];
    const n = parseInt(s, 10);
    return isNaN(n) ? null : n;
  }

  // ── Parse answer string → array of letters ──────────────────────────────────
  function parseAnswers(raw) {
    if (!raw) return [];
    // Handle "BC", "A,C", "A C", "A/C", "A, C"
    return raw.toUpperCase().replace(/[^A-F]/g, ' ').split(/\s+/).filter(c => /^[A-F]$/.test(c));
  }

  // ── Detect question type ────────────────────────────────────────────────────
  function detectType(questionText, choiceCount, answerCount, allText) {
    const combined = (questionText + ' ' + allText).toLowerCase();
    if (RX.dragHint.test(combined)) return 'dragdrop';
    if (RX.orderHint.test(combined)) return 'ordering';
    if (RX.imageHint.test(combined)) return 'image';
    if (answerCount > 1) return 'multiple';
    // Check "choose N" in question or nearby text
    const m = RX.multipleHint.exec(combined);
    if (m) {
      const n = parseChoiceCount(m[1]);
      if (n && n > 1) return 'multiple';
    }
    return 'single';
  }

  // ── Build flat line list from pages ────────────────────────────────────────
  function buildLineList(pages) {
    const lines = [];
    for (const page of pages) {
      for (const line of page.lines) {
        lines.push({ text: line, page: page.pageNum });
      }
    }
    return lines;
  }

  // ── Split lines into question blocks ───────────────────────────────────────
  function splitIntoBlocks(lines) {
    const blocks = [];
    let current = null;

    for (const lineObj of lines) {
      const { text, page } = lineObj;
      if (!text.trim()) continue;
      if (RX.ignore.test(text.trim())) continue;

      const qMatch = RX.questionStart.exec(text.trim());
      if (qMatch) {
        if (current) blocks.push(current);
        current = {
          num: parseInt(qMatch[1], 10),
          startPage: page,
          lines: [{ text: qMatch[2].trim(), page }]
        };
      } else if (current) {
        current.lines.push({ text: text.trim(), page });
      }
    }
    if (current) blocks.push(current);
    return blocks;
  }

  // ── Parse a single question block ──────────────────────────────────────────
  function parseBlock(block) {
    const { num, startPage, lines } = block;
    const warnings = [];

    let questionLines = [];
    let choices = [];
    let answerRaw = null;
    let explanationLines = [];
    let sourceLines = []; // raw answer+explanation block for Source Verification

    let phase = 'question';
    let choiceCount = 0;
    let multipleHintCount = null;

    for (const lineObj of lines) {
      const { text, page } = lineObj;
      const trimmed = text.trim();
      if (!trimmed) continue;

      // Answer line
      const aMatch = RX.answer.exec(trimmed);
      if (aMatch) {
        answerRaw = aMatch[1].trim();
        sourceLines.push(trimmed);
        phase = 'explanation';
        continue;
      }

      // Choice line
      const cMatch = RX.choice.exec(trimmed);
      if (cMatch && phase !== 'explanation') {
        phase = 'choices';
        choices.push({ letter: cMatch[1].toUpperCase(), text: cMatch[2].trim() });
        choiceCount++;
        continue;
      }

      if (phase === 'question') {
        // Detect "choose N" in question text
        const mh = RX.multipleHint.exec(trimmed);
        if (mh) multipleHintCount = parseChoiceCount(mh[1]);
        questionLines.push(trimmed);
      } else if (phase === 'choices') {
        // Text after choices but before answer — might be continuation of last choice
        if (choices.length > 0 && !RX.explanationStart.test(trimmed)) {
          choices[choices.length - 1].text += ' ' + trimmed;
        }
      } else if (phase === 'explanation') {
        const clean = trimmed.replace(RX.explanationStart, '').trim();
        if (clean) {
          explanationLines.push(clean);
          sourceLines.push(clean);
        }
      }
    }

    const questionText = questionLines.join(' ').trim();
    const answers = parseAnswers(answerRaw);

    // Validation
    if (!questionText) {
      return { valid: false, warning: `Q${num}: No question text found.` };
    }
    if (answers.length === 0) {
      return { valid: false, warning: `Q${num}: No answer found — question skipped.` };
    }

    // Type detection
    const fullText = lines.map(l => l.text).join(' ');
    const type = detectType(questionText, choiceCount, answers.length, fullText);

    // Override with hint
    let finalAnswers = answers;
    if (multipleHintCount && answers.length === 1 && type === 'multiple') {
      warnings.push(`Q${num}: Answer may be incomplete — "choose ${multipleHintCount}" detected but only 1 answer found.`);
    }

    const id = `Q${String(num).padStart(4, '0')}`;

    return {
      valid: true,
      warnings,
      question: {
        id,
        num,
        type,
        question: questionText,
        choices: choices.map(c => ({ ...c })),
        correctAnswer: finalAnswers,
        explanation: explanationLines.join(' ').trim() || '',
        sourcePage: startPage,
        sourceBlock: sourceLines.join('\n').trim(),
        rawBlock: lines.map(l => l.text).join('\n')
      }
    };
  }

  // ── Deduplication ───────────────────────────────────────────────────────────
  function deduplicate(questions) {
    const seen = new Map();
    const dupes = [];
    const unique = [];
    for (const q of questions) {
      const key = q.question.substring(0, 80).toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) {
        dupes.push(q.id);
      } else {
        seen.set(key, true);
        unique.push(q);
      }
    }
    return { unique, dupes };
  }

  // ── Main extract function ───────────────────────────────────────────────────
  function extract(parsedPDF, onProgress) {
    const { pages } = parsedPDF;
    const lines = buildLineList(pages);
    const blocks = splitIntoBlocks(lines);

    const questions = [];
    const warnings = [];
    const skipped = [];

    for (let i = 0; i < blocks.length; i++) {
      if (onProgress) onProgress(i + 1, blocks.length);
      const result = parseBlock(blocks[i]);
      if (result.valid) {
        questions.push(result.question);
        if (result.warnings.length) warnings.push(...result.warnings);
      } else {
        skipped.push(result.warning);
      }
    }

    const { unique, dupes } = deduplicate(questions);

    return {
      questions: unique,
      report: {
        totalBlocks: blocks.length,
        extracted: unique.length,
        skipped: skipped.length,
        duplicates: dupes.length,
        warnings,
        skipReasons: skipped
      }
    };
  }

  return { extract };
})();
