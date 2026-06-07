/**
 * extractor.js — Question extraction engine
 *
 * Handles the most common exam dump formats:
 *   • ExamTopics  — "QUESTION 1" on own line, text below
 *   • PassLeader  — "1." inline text
 *   • Broadcom/VMware PDF exports
 *   • Generic numbered formats
 *
 * STRICT: only uses data found in the PDF. No generated content.
 */
const Extractor = (() => {

  // ── Question-start patterns (tried in order) ────────────────────────────────
  // Returns { num, inlineText } or null.
  function matchQuestionStart(text) {
    // 1. "1. text" / "1) text" / "Q1. text" / "Question 1. text"
    let m = /^(?:Q(?:uestion)?\s*#?\s*)?(\d{1,4})[.)]\s+(.+)/.exec(text);
    if (m) return { num: +m[1], inlineText: m[2].trim() };

    // 2. "QUESTION 1" / "Question 1" / "Q 1" standalone (ExamTopics)
    m = /^(?:QUESTION|Question|Q(?:uestion)?)\s*#?\s*(\d{1,4})\s*$/i.exec(text);
    if (m) return { num: +m[1], inlineText: '' };

    // 3. "Question No: 1" / "Q No. 1"
    m = /^Q(?:uestion)?\s*(?:No|Num|Number)[.:\s]\s*(\d{1,4})\s*$/i.exec(text);
    if (m) return { num: +m[1], inlineText: '' };

    // 4. "Topic X, Question Y" / "Section X – Question Y"
    m = /(?:Question|Q)[:\s#]+(\d{1,4})\s*$/i.exec(text);
    if (m) return { num: +m[1], inlineText: '' };

    // 5. Loose fallback: bare number at line start followed by a long sentence
    //    "1 Which of the following…" — requires capital letter + 15+ chars to
    //    avoid matching page numbers, footers, etc.
    m = /^(\d{1,4})\s+([A-Z].{14,})/.exec(text);
    if (m) return { num: +m[1], inlineText: m[2].trim() };

    return null;
  }

  // ── Regex patterns ──────────────────────────────────────────────────────────
  const RX = {
    // Strict choice:  "A. text" / "A) text"
    choiceStrict: /^([A-F])[.)]\s+(.+)/i,
    // Loose choice:   "A  text" (2+ spaces, used by some PDF renderers)
    choiceLoose:  /^([A-F])\s{2,}(.+)/i,

    // Answer — handles all common spellings and formats
    // "Answer: B" / "Correct Answer: B" / "Answers: B, C" / "Answer(s): B"
    // "Correct Answers: BC" / "ANSWER: B"
    answer: /^(?:Correct\s+)?Answers?\s*(?:\([^)]*\))?\s*[:\-]\s*([A-F][,\s./A-F]*)/i,

    // Explanation / rationale block start
    explanationStart: /^(?:Explanation|Rationale|Reference|Reason|Note|Solution)\s*[:\-]?\s*/i,

    // Multiple-choice hint in question text
    multipleHint: /(?:choose|select|pick)\s+(\w+)/i,

    // Question type hints
    orderHint:  /(?:place\b.*?\border\b|correct\s+order|arrange\s+(?:the\s+)?(?:steps?|items?|following)|in\s+(?:the\s+)?(?:correct\s+)?(?:order|sequence)|configuration\s+sequence|following\s+steps?\s+in\s+order)/i,
    dragHint:   /(?:drag\s+(?:and\s+)?drop|match\s+(?:each|the)|map\s+(?:each|the))/i,
    imageHint:  /(?:\[image\]|<image>|see\s+exhibit|refer\s+to\s+exhibit|exhibit\s+below|figure\s*\d)/i,

    // Lines that are definitely noise (headers / footers / watermarks)
    // NOTE: we do NOT block "examtopics" lines because the question body
    //       itself may appear right after one.
    ignore: /^(?:https?:\/\/|question\s+bank\s*$|exam\s+dump\s*$|all\s+rights\s+reserved|\d{1,3}\s+of\s+\d{3,}|passleader\.com|certbolt\.com|itexamanswers\.net|actualtests\.com|braindumps?\.\w|\-{5,}|={5,}|_{5,}|\*{5,})/i,
  };

  // ── Number word → digit ─────────────────────────────────────────────────────
  const WORD_NUMS = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8 };
  function parseChoiceCount(str) {
    const s = (str || '').toLowerCase();
    return WORD_NUMS[s] || (isNaN(+s) ? null : +s);
  }

  // ── Parse answer string → sorted letter array ───────────────────────────────
  // Handles: "B" "A,C" "A C" "A/C" "A.C" "BC" "ABC" "A, B, C"
  function parseAnswers(raw) {
    if (!raw) return [];
    const letters = [];
    // Split on any non-alpha separator, then handle adjacent-letter runs like "BC"
    const tokens = raw.toUpperCase().split(/[^A-F]+/).filter(Boolean);
    for (const t of tokens) {
      if (/^[A-F]$/.test(t))      letters.push(t);          // single letter
      else if (/^[A-F]{2,6}$/.test(t)) letters.push(...t);  // "BC" → B, C
    }
    return [...new Set(letters)];
  }

  // ── Match a choice line using strict then loose pattern ─────────────────────
  function matchChoice(text) {
    return RX.choiceStrict.exec(text) || RX.choiceLoose.exec(text);
  }

  // ── Detect question type ────────────────────────────────────────────────────
  function detectType(questionText, answerCount, allText) {
    const combined = (questionText + ' ' + allText).toLowerCase();
    if (RX.dragHint.test(combined))  return 'dragdrop';
    if (RX.orderHint.test(combined)) return 'ordering';
    if (RX.imageHint.test(combined)) return 'image';
    if (answerCount > 1)             return 'multiple';
    const m = RX.multipleHint.exec(combined);
    if (m && parseChoiceCount(m[1]) > 1) return 'multiple';
    return 'single';
  }

  // ── Build flat line list from parsed pages ──────────────────────────────────
  function buildLineList(pages) {
    const out = [];
    for (const pg of pages)
      for (const line of pg.lines)
        out.push({ text: line, page: pg.pageNum });
    return out;
  }

  // ── Split line list into per-question blocks ────────────────────────────────
  function splitIntoBlocks(lines) {
    const blocks = [];
    let current = null;

    for (const lineObj of lines) {
      const raw = lineObj.text.trim();
      if (!raw) continue;
      if (RX.ignore.test(raw)) continue;

      const qm = matchQuestionStart(raw);
      if (qm) {
        if (current) blocks.push(current);
        current = {
          num: qm.num,
          startPage: lineObj.page,
          lines: qm.inlineText ? [{ text: qm.inlineText, page: lineObj.page }] : []
        };
      } else if (current) {
        current.lines.push({ text: raw, page: lineObj.page });
      }
    }
    if (current) blocks.push(current);
    return blocks;
  }

  // ── Parse one question block into a structured question ─────────────────────
  function parseBlock(block) {
    const { num, startPage, lines } = block;
    const warnings = [];

    const questionLines  = [];
    const choices        = [];
    const explanationLines = [];
    const sourceLines    = [];   // raw extracted answer+explanation for Source Verification
    let answerRaw        = null;
    let phase            = 'question';
    let multipleHintCount = null;

    for (const { text } of lines) {
      const t = text.trim();
      if (!t) continue;

      // ── Answer line — highest priority check ──────────────────────────────
      const aMatch = RX.answer.exec(t);
      if (aMatch) {
        // Only capture the first answer line (some dumps repeat it)
        if (!answerRaw) {
          answerRaw = aMatch[1].trim();
          sourceLines.push(t);
        }
        phase = 'explanation';
        continue;
      }

      // ── Choice line ───────────────────────────────────────────────────────
      const cMatch = matchChoice(t);
      if (cMatch && phase !== 'explanation') {
        // Guard: don't treat "A." at start of explanation as a choice
        if (phase === 'question') phase = 'choices';
        choices.push({ letter: cMatch[1].toUpperCase(), text: cMatch[2].trim() });
        continue;
      }

      // ── Route by phase ────────────────────────────────────────────────────
      if (phase === 'question') {
        // Skip lines that are clearly section labels (e.g. "Topic 1, LO2")
        if (/^(?:Topic|Section|Domain|Objective)\s+\d/i.test(t)) continue;
        const mh = RX.multipleHint.exec(t);
        if (mh) multipleHintCount = parseChoiceCount(mh[1]);
        questionLines.push(t);

      } else if (phase === 'choices') {
        // A non-choice line inside choices — wrap onto previous choice text
        // unless it looks like a section header
        if (choices.length > 0 && !RX.explanationStart.test(t) && t.length > 3) {
          choices[choices.length - 1].text += ' ' + t;
        }

      } else if (phase === 'explanation') {
        const clean = t.replace(RX.explanationStart, '').trim();
        if (clean) {
          explanationLines.push(clean);
          sourceLines.push(clean);
        }
      }
    }

    // ── Validation ────────────────────────────────────────────────────────────
    const questionText = questionLines.join(' ').trim();
    const answers      = parseAnswers(answerRaw);

    if (!questionText) {
      return { valid: false, warning: `Q${num}: No question text found — skipped.` };
    }
    if (answers.length === 0) {
      return { valid: false, warning: `Q${num}: No answer found — skipped. (Looked for "Answer:" or "Correct Answer:")` };
    }

    // ── Type detection ────────────────────────────────────────────────────────
    const fullText = lines.map(l => l.text).join(' ');
    const type = detectType(questionText, answers.length, fullText);

    if (multipleHintCount && answers.length === 1 && type === 'multiple') {
      warnings.push(`Q${num}: "choose ${multipleHintCount}" detected but only 1 answer extracted.`);
    }

    return {
      valid: true,
      warnings,
      question: {
        id:           `Q${String(num).padStart(4, '0')}`,
        num,
        type,
        question:     questionText,
        choices:      choices.map(c => ({ ...c })),
        correctAnswer: answers,
        explanation:  explanationLines.join(' ').trim(),
        sourcePage:   startPage,
        sourceBlock:  sourceLines.join('\n').trim(),
        rawBlock:     lines.map(l => l.text).join('\n')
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
      if (seen.has(key)) { dupes.push(q.id); }
      else { seen.set(key, true); unique.push(q); }
    }
    return { unique, dupes };
  }

  // ── Main extract ─────────────────────────────────────────────────────────────
  function extract(parsedPDF, onProgress) {
    const lines  = buildLineList(parsedPDF.pages);
    const blocks = splitIntoBlocks(lines);

    const questions = [], warnings = [], skipped = [];

    for (let i = 0; i < blocks.length; i++) {
      if (onProgress) onProgress(i + 1, blocks.length);
      const result = parseBlock(blocks[i]);
      if (result.valid) {
        questions.push(result.question);
        warnings.push(...result.warnings);
      } else {
        skipped.push(result.warning);
      }
    }

    const { unique, dupes } = deduplicate(questions);
    return {
      questions: unique,
      report: {
        totalBlocks: blocks.length,
        extracted:   unique.length,
        skipped:     skipped.length,
        duplicates:  dupes.length,
        warnings,
        skipReasons: skipped
      }
    };
  }

  // ── Raw text preview — first N lines, used by UI debug panel ────────────────
  function rawTextPreview(parsedPDF, maxLines = 120) {
    const lines = buildLineList(parsedPDF.pages);
    return lines
      .slice(0, maxLines)
      .map(l => `p${l.page}: ${l.text}`)
      .join('\n');
  }

  return { extract, rawTextPreview };
})();
