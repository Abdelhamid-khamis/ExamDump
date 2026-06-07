/**
 * extractor.js — Question extraction engine
 *
 * Handles the most common exam dump formats:
 *   • ExamTopics   — "QUESTION 1" on own line, text below
 *   • PassLeader   — "1." / "1.text" (no space), inline text
 *   • certqueen    — "1.An administrator…" (no space after period)
 *   • Broadcom/VMware PDF exports
 *   • Generic numbered formats
 *
 * STRICT: only uses data found in the PDF. No generated content.
 */
const Extractor = (() => {

  // ── Question-start patterns (tried in order) ────────────────────────────────
  function matchQuestionStart(text) {
    // 1. "1. text" / "1.text" / "1) text" / "Q1. text"
    //    NOTE: \s* (zero-or-more) handles "1.An" with no space.
    //    Require next char to be a letter to avoid matching "v1.3" or "192.168.x"
    let m = /^(?:Q(?:uestion)?\s*#?\s*)?(\d{1,4})[.)]\s*([A-Za-z].+)/.exec(text);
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

    // 5. Loose fallback: bare number + capital letter + long sentence
    //    "7 Which component…" — avoids matching page refs / version numbers
    m = /^(\d{1,4})\s+([A-Z].{14,})/.exec(text);
    if (m) return { num: +m[1], inlineText: m[2].trim() };

    return null;
  }

  // ── Regex patterns ──────────────────────────────────────────────────────────
  const RX = {
    choiceStrict: /^([A-F])[.)]\s+(.+)/i,
    choiceLoose:  /^([A-F])\s{2,}(.+)/i,

    // "Answer: B" / "Correct Answer: B" / "Correct Answers: A, C" /
    // "Answer(s): BC" / "Answer:" (blank — ordering/dragdrop)
    answerWithLetters: /^(?:Correct\s+)?Answers?\s*(?:\([^)]*\))?\s*[:\-]\s*([A-F][,\s./A-F]*)/i,
    answerBlank:       /^(?:Correct\s+)?Answers?\s*[:\-]?\s*$/i,

    // "Answer (Correct Order):" inside an explanation block — ordering answer
    answerInExplanation: /^Answer\s*\((?:Correct\s+)?Order\)/i,

    explanationStart: /^(?:Explanation|Rationale|Reference|Reason|Note|Solution)\s*[:\-]?\s*/i,
    multipleHint:     /(?:choose|select|pick)\s+(\w+)/i,

    orderHint: /(?:place\b.*?\border\b|correct\s+order|arrange\s+(?:the\s+)?(?:steps?|items?|following)|in\s+(?:the\s+)?(?:correct\s+)?(?:order|sequence)|configuration\s+sequence|following\s+steps?\s+in\s+order)/i,
    dragHint:  /(?:drag\s+(?:and\s+)?drop|match\s+(?:each|the)|map\s+(?:each|the))/i,
    imageHint: /(?:\[image\]|<image>|see\s+exhibit|refer\s+to\s+exhibit|exhibit\s+below|figure\s*\d)/i,

    // ── Noise lines to discard (watermarks, footers, cover-page text) ─────────
    // NOTE: built with 'i' flag so case-specific flags on individual patterns are honoured
    ignore: new RegExp([
      /^https?:\/\//,
      /^h\s?ps?s?:\/\//,                             // broken "h ps://" from PDF extraction
      /^(?:the\s+)?safer\s*,?\s*easier\s+way/,       // certqueen watermark
      /^it\s+certification\s+exams?\s+provider/,
      /^we\s*offer\s*free/,
      /^question\s+bank\s*$/,
      /^exam\s+dump\s*$/,
      /^all\s+rights\s+reserved/,
      /^\d{1,3}\s+\/\s+\d{2,}/,                      // "2 / 39" page counter
      /^\d{1,3}\s+of\s+\d{2,}/,                      // "2 of 39" page counter
      /^passleader\.com/,
      /^certbolt\.com/,
      /^certqueen\.com/,
      /^itexamanswers\.net/,
      /^actualtests\.com/,
      /^braindumps?\.\w/,
      /^\-{5,}|={5,}|_{5,}|\*{5,}$/,
    ].map(r => r.source).join('|'), 'i')
  };

  // ── Number word → digit ─────────────────────────────────────────────────────
  const WORD_NUMS = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8 };
  function parseChoiceCount(str) {
    const s = (str || '').toLowerCase();
    return WORD_NUMS[s] || (isNaN(+s) ? null : +s);
  }

  // ── Parse answer string → letter array ──────────────────────────────────────
  // Handles: "B" "A,C" "A C" "A/C" "A.C" "BC" "ABCD" "A D F"
  function parseAnswers(raw) {
    if (!raw) return [];
    const letters = [];
    const tokens = raw.toUpperCase().split(/[^A-F]+/).filter(Boolean);
    for (const t of tokens) {
      if (/^[A-F]$/.test(t))       letters.push(t);
      else if (/^[A-F]{2,6}$/.test(t)) letters.push(...t);
    }
    return [...new Set(letters)];
  }

  function matchChoice(text) {
    return RX.choiceStrict.exec(text) || RX.choiceLoose.exec(text);
  }

  // ── Extract ordered steps from explanation text ─────────────────────────────
  // Many certqueen/PassLeader PDFs don't label ordering steps as A/B/C choices.
  // Instead the correct sequence is listed under a header like
  //   "Configuration Sequence (in order):"  or  "Answer (Correct Order):"
  // This function finds that list and synthesises labeled choices from it.
  function extractStepsFromExplanation(explanationText) {
    if (!explanationText) return null;
    const lines = explanationText.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return null;

    // Optional header e.g. "Configuration Sequence (in order):" or "...(in order):"
    // Use [):]*  so it handles trailing "):" (two closing chars after "in order")
    const headerRx = /(?:correct order|in order)[):]*\s*$/i;
    let startIdx = 0;
    const headerIdx = lines.findIndex(l => headerRx.test(l));
    if (headerIdx >= 0) startIdx = headerIdx + 1;

    // Lines that clearly begin an explanation paragraph — stop here
    const stopRx = /^(?:You |This |By |With |After |Next[, ]|First[, ]|Then[, ]|Finally[, ]|Because |Since |Note |While |However |Additionally |Moreover |Therefore |Thus )/i;

    // Imperative verbs that make a long line acceptable as a step instruction
    const stepVerbRx = /^(?:create|run|apply|verify|select|open|choose|configure|review|define|grant|assign|deactivate|confirm|delete|install|deploy|enable|disable|set|add|remove|navigate|click|launch|enter|specify|update|modify|access|download|upload|register|activate|validate|check|complete|restart|stop|start)\b/i;

    const LETTERS = 'ABCDEFGHIJ';
    const steps   = [];
    let i = startIdx;

    while (i < lines.length && steps.length < 10) {
      let line = lines[i++];
      if (!line) continue;

      // Join PDF word-break continuation lines (e.g. "…--backup-\nlocation-config…")
      if (line.endsWith('-') && i < lines.length && lines[i]) {
        line = line + lines[i++];
      }

      if (RX.ignore.test(line)) continue;                         // skip watermarks / noise
      if (stopRx.test(line)) break;                               // clear prose opener
      if (/ because /i.test(line)) break;                         // explanatory clause
      if (line.length > 85 && !stepVerbRx.test(line)) break;     // long non-imperative line

      steps.push(line);
    }

    if (steps.length < 2) return null;
    return steps.map((text, idx) => ({ letter: LETTERS[idx], text }));
  }

  // questionText + choice texts only — never explanation/rawBlock.
  // Many PDFs have "drag and drop" in the explanation of a nearby question;
  // including it causes single-choice questions to be misclassified.
  function detectType(questionText, choices, answerCount) {
    const choiceText = choices.map(c => c.text).join(' ');
    const combined   = (questionText + ' ' + choiceText).toLowerCase();
    if (RX.dragHint.test(combined))  return 'dragdrop';
    if (RX.orderHint.test(combined)) return 'ordering';
    if (RX.imageHint.test(combined)) return 'image';
    if (answerCount > 1)             return 'multiple';
    const m = RX.multipleHint.exec(combined);
    if (m && parseChoiceCount(m[1]) > 1) return 'multiple';
    return 'single';
  }

  function buildLineList(pages) {
    const out = [];
    for (const pg of pages)
      for (const line of pg.lines)
        out.push({ text: line, page: pg.pageNum });
    return out;
  }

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

  function parseBlock(block) {
    const { num, startPage, lines } = block;
    const warnings = [];

    const questionLines   = [];
    const choices         = [];
    const explanationLines = [];
    const sourceLines     = [];
    let answerRaw         = null;
    let answerIsBlank     = false;  // true for ordering/dragdrop with empty Answer:
    let phase             = 'question';
    let multipleHintCount = null;

    for (const { text } of lines) {
      const t = text.trim();
      if (!t) continue;

      // ── Answer with letters ──────────────────────────────────────────────
      const aMatch = RX.answerWithLetters.exec(t);
      if (aMatch && !answerRaw) {
        answerRaw = aMatch[1].trim();
        sourceLines.push(t);
        phase = 'explanation';
        continue;
      }

      // ── Blank Answer: (ordering / drag-drop) ─────────────────────────────
      if (RX.answerBlank.test(t) && !answerRaw && phase !== 'explanation') {
        answerIsBlank = true;
        sourceLines.push(t);
        phase = 'explanation';
        continue;
      }

      // ── "Answer (Correct Order):" inside explanation ──────────────────────
      if (phase === 'explanation' && RX.answerInExplanation.test(t)) {
        sourceLines.push(t);
        continue;  // treat as section header; following lines go into explanation
      }

      // ── Choice ───────────────────────────────────────────────────────────
      const cMatch = matchChoice(t);
      if (cMatch && phase !== 'explanation') {
        if (phase === 'question') phase = 'choices';
        choices.push({ letter: cMatch[1].toUpperCase(), text: cMatch[2].trim() });
        continue;
      }

      // ── Route by phase ────────────────────────────────────────────────────
      if (phase === 'question') {
        if (/^(?:Topic|Section|Domain|Objective)\s+\d/i.test(t)) continue;
        const mh = RX.multipleHint.exec(t);
        if (mh) multipleHintCount = parseChoiceCount(mh[1]);
        questionLines.push(t);
      } else if (phase === 'choices') {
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

    const questionText = questionLines.join(' ').trim();
    let   answers      = parseAnswers(answerRaw);
    const type         = detectType(questionText, choices, answers.length);

    // ── Synthesise choices from explanation for ordering/dragdrop with no choices ─
    // certqueen/PassLeader embeds the correct step sequence in the explanation block
    // rather than listing labeled A/B/C choices in the question body.
    if ((type === 'ordering' || type === 'dragdrop') &&
        choices.length === 0 && answers.length === 0 && explanationLines.length > 0) {
      const synth = extractStepsFromExplanation(explanationLines.join('\n'));
      if (synth) {
        for (const c of synth) choices.push(c);
        for (const c of synth) answers.push(c.letter);
        answerIsBlank = false;
      }
    }

    // ── Validation ────────────────────────────────────────────────────────────
    if (!questionText) {
      return { valid: false, warning: `Q${num}: No question text found — skipped.` };
    }

    // Ordering / drag-drop questions may have a blank Answer: with steps in Explanation
    const isDragOrder = type === 'dragdrop' || type === 'ordering';
    if (answers.length === 0 && answerIsBlank && isDragOrder) {
      // Valid — answer is shown via the explanation block
      if (!explanationLines.length) {
        return { valid: false, warning: `Q${num}: Ordering/drag-drop question has no answer and no explanation — skipped.` };
      }
      // Fall through with empty answers array; UI will show explanation as the answer
    } else if (answers.length === 0 && !answerIsBlank) {
      return { valid: false, warning: `Q${num}: No answer found — skipped. (Expected "Answer: X" or "Correct Answer: X")` };
    }

    if (multipleHintCount && answers.length === 1 && type === 'multiple') {
      warnings.push(`Q${num}: "choose ${multipleHintCount}" detected but only 1 answer extracted.`);
    }

    return {
      valid: true,
      warnings,
      question: {
        id:            `Q${String(num).padStart(4, '0')}`,
        num,
        type,
        question:      questionText,
        choices:       choices.map(c => ({ ...c })),
        correctAnswer: answers,          // [] for ordering/drag-drop with blank Answer:
        explanation:   explanationLines.join('\n').trim(),
        sourcePage:    startPage,
        sourceBlock:   sourceLines.join('\n').trim(),
        rawBlock:      lines.map(l => l.text).join('\n')
      }
    };
  }

  function deduplicate(questions) {
    const seen = new Map();
    const dupes = [], unique = [];
    for (const q of questions) {
      const key = q.question.substring(0, 80).toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) dupes.push(q.id);
      else { seen.set(key, true); unique.push(q); }
    }
    return { unique, dupes };
  }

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

  function rawTextPreview(parsedPDF, maxLines = 120) {
    const lines = buildLineList(parsedPDF.pages);
    return lines.slice(0, maxLines).map(l => `p${l.page}: ${l.text}`).join('\n');
  }

  return { extract, rawTextPreview };
})();
