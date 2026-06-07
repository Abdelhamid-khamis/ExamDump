/**
 * app.js — Main application controller
 * Manages views, events, and ties all modules together.
 */
(async () => {
  'use strict';

  // ── DOM helpers ──────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const $$ = sel => document.querySelectorAll(sel);
  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  };

  // ── Views ─────────────────────────────────────────────────────────────────────
  const views = $$('.view');
  function showView(id) {
    views.forEach(v => v.classList.toggle('active', v.id === id));
    window.scrollTo(0, 0);
  }

  // ── State ─────────────────────────────────────────────────────────────────────
  let timerInterval = null;
  let questionTimer = 0;
  let totalTimer = 0;
  let currentQuestions = [];
  let settings = Storage.getSettings();

  // ── Boot ──────────────────────────────────────────────────────────────────────
  async function boot() {
    applyTheme(settings.theme);
    const count = Storage.getQuestionCountSync();
    if (count > 0) {
      // Ask to resume
      const session = Storage.getSession();
      if (session) {
        showResumeDialog(session, count);
      } else {
        showDashboard();
      }
    } else {
      showView('view-upload');
    }
  }

  // ── Resume dialog ─────────────────────────────────────────────────────────────
  function showResumeDialog(session, count) {
    $('resume-count').textContent = count;
    $('resume-mode').textContent = session.mode || 'exam';
    $('resume-progress').textContent = `Question ${(session.current || 0) + 1} of ${session.questionIds?.length || '?'}`;
    showView('view-resume');
  }

  $('btn-resume-yes')?.addEventListener('click', async () => {
    const state = await QuizEngine.resume();
    if (state) startQuizUI(state);
    else showDashboard();
  });

  $('btn-resume-no')?.addEventListener('click', () => {
    Storage.clearSession();
    showDashboard();
  });

  // ── Upload ────────────────────────────────────────────────────────────────────
  const dropZone = $('drop-zone');
  const fileInput = $('file-input');

  dropZone?.addEventListener('click', () => fileInput?.click());
  dropZone?.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone?.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  });
  fileInput?.addEventListener('change', e => {
    const file = e.target.files[0];
    if (file) handleFileUpload(file);
  });

  // Keep parsed PDF in memory so we can show raw text on failure
  let _lastParsed = null;

  async function handleFileUpload(file) {
    showProgress('Initializing PDF parser…', 0);
    showView('view-extracting');
    _lastParsed = null;
    try {
      // Parse PDF
      const parsed = await PDFParser.parse(file, (page, total) => {
        showProgress(`Extracting text… page ${page}/${total}`, Math.round((page / total) * 50));
      });
      _lastParsed = parsed;

      showProgress('Analyzing questions…', 55);

      // Extract questions
      const result = Extractor.extract(parsed, (i, total) => {
        showProgress(`Processing question block ${i}/${total}…`, 55 + Math.round((i / total) * 40));
      });

      showProgress('Saving question bank…', 97);

      if (result.questions.length === 0) {
        showExtractionError(null, result.report, parsed);
        return;
      }

      await Storage.saveQuestions(result.questions);
      showProgress('Done!', 100);
      showExtractionReport(result.report);

    } catch (err) {
      showExtractionError(err.message, null, _lastParsed);
    }
  }

  function showProgress(msg, pct) {
    const bar = $('progress-bar');
    const label = $('progress-label');
    if (bar) bar.style.width = pct + '%';
    if (label) label.textContent = msg;
  }

  function showExtractionError(msg, extractReport, parsedPDF) {
    showView('view-extracting');
    showProgress('Extraction failed', 0);
    const container = $('extraction-report');
    if (!container) return;

    // Build human-readable diagnosis
    let diagnosis = msg
      ? `<div class="error-box"><strong>PDF Error:</strong> ${escHtml(msg)}</div>`
      : `<div class="error-box">
           <strong>No questions extracted.</strong>
           The PDF was read successfully but no question blocks matching a known format were found.
         </div>`;

    // Show skip reasons if any
    let skipHtml = '';
    if (extractReport?.skipReasons?.length) {
      skipHtml = `<details open><summary style="color:var(--warning)">${extractReport.skipReasons.length} block(s) found but skipped</summary>
        <ul>${extractReport.skipReasons.map(r => `<li>${escHtml(r)}</li>`).join('')}</ul>
      </details>`;
    }

    // Format hints
    const hints = `
      <div class="debug-hints">
        <p><strong>Common causes &amp; fixes:</strong></p>
        <ul>
          <li>Questions must be numbered: <code>1.</code> <code>QUESTION 1</code> <code>Q1.</code> <code>1)</code></li>
          <li>Each question must have an answer line: <code>Answer: B</code> or <code>Correct Answer: B</code></li>
          <li>Scanned / image PDFs cannot be parsed — the PDF must contain selectable text</li>
          <li>Password-protected PDFs are not supported</li>
        </ul>
      </div>`;

    // Raw text preview — the most useful debugging tool
    let rawHtml = '';
    if (parsedPDF) {
      const preview = Extractor.rawTextPreview(parsedPDF, 150);
      rawHtml = `
        <details>
          <summary style="color:var(--accent)">📄 Raw extracted text (first 150 lines) — check format here</summary>
          <pre class="raw-preview">${escHtml(preview)}</pre>
        </details>`;
    }

    container.innerHTML = diagnosis + skipHtml + hints + rawHtml + `
      <div class="report-actions" style="margin-top:16px">
        <button class="btn btn-primary" id="btn-try-again">Try Another File</button>
      </div>`;

    $('btn-try-again')?.addEventListener('click', () => showView('view-upload'));
  }

  function showExtractionReport(report) {
    const container = $('extraction-report');
    if (!container) return;

    const warnHtml = report.warnings.length
      ? `<details><summary>${report.warnings.length} warning(s)</summary><ul>${report.warnings.map(w => `<li>${escHtml(w)}</li>`).join('')}</ul></details>`
      : '';

    const skipHtml = report.skipReasons.length
      ? `<details><summary>${report.skipReasons.length} skipped question(s)</summary><ul>${report.skipReasons.map(w => `<li>${escHtml(w)}</li>`).join('')}</ul></details>`
      : '';

    container.innerHTML = `
      <div class="report-grid">
        <div class="report-stat"><span class="stat-num">${report.extracted}</span><span class="stat-label">Extracted</span></div>
        <div class="report-stat"><span class="stat-num">${report.skipped}</span><span class="stat-label">Skipped</span></div>
        <div class="report-stat"><span class="stat-num">${report.duplicates}</span><span class="stat-label">Duplicates removed</span></div>
        <div class="report-stat"><span class="stat-num">${report.totalBlocks}</span><span class="stat-label">Total blocks</span></div>
      </div>
      ${warnHtml}${skipHtml}
      <div class="report-actions">
        <button class="btn btn-primary" id="btn-go-dashboard">Start Studying</button>
        <button class="btn btn-secondary" id="btn-upload-another">Upload Another File</button>
      </div>`;

    $('btn-go-dashboard')?.addEventListener('click', showDashboard);
    $('btn-upload-another')?.addEventListener('click', () => showView('view-upload'));
  }

  // ── Dashboard ─────────────────────────────────────────────────────────────────
  async function showDashboard() {
    showView('view-dashboard');
    const count = await Storage.getQuestionCount();
    const stats = Storage.getStats();
    const lastUpload = Storage.getLastUpload();
    const weakCount = Storage.getWeakQuestions().length;

    $('dash-total').textContent = count;
    $('dash-correct').textContent = stats?.correct ?? '—';
    $('dash-incorrect').textContent = stats?.incorrect ?? '—';
    $('dash-pct').textContent = stats ? stats.percentage + '%' : '—';
    $('dash-weak').textContent = weakCount;
    $('dash-upload-date').textContent = lastUpload ? new Date(lastUpload).toLocaleDateString() : '—';
  }

  $('btn-start-exam')?.addEventListener('click', () => startSession(QuizEngine.MODES.EXAM));
  $('btn-start-study')?.addEventListener('click', () => startSession(QuizEngine.MODES.STUDY));
  $('btn-start-review')?.addEventListener('click', () => showReviewOptions());
  $('btn-start-weak')?.addEventListener('click', () => startSession(QuizEngine.MODES.WEAK));
  $('btn-go-stats')?.addEventListener('click', showStatsView);
  $('btn-go-search')?.addEventListener('click', () => showView('view-search'));
  $('btn-upload-new')?.addEventListener('click', () => showView('view-upload'));

  // ── Review options modal ─────────────────────────────────────────────────────
  function showReviewOptions() {
    $('modal-review').classList.remove('hidden');
  }
  $('btn-review-all')?.addEventListener('click', () => { closeModal('modal-review'); startSession(QuizEngine.MODES.REVIEW, {}); });
  $('btn-review-wrong')?.addEventListener('click', () => { closeModal('modal-review'); startSession(QuizEngine.MODES.REVIEW, { correct: false }); });
  $('btn-review-correct')?.addEventListener('click', () => { closeModal('modal-review'); startSession(QuizEngine.MODES.REVIEW, { correct: true }); });
  $('btn-review-flagged')?.addEventListener('click', () => { closeModal('modal-review'); startSession(QuizEngine.MODES.REVIEW, { flagged: true }); });
  $('btn-close-review-modal')?.addEventListener('click', () => closeModal('modal-review'));

  function closeModal(id) { $(id)?.classList.add('hidden'); }

  // ── Start session ─────────────────────────────────────────────────────────────
  async function startSession(mode, options = {}) {
    const state = await QuizEngine.start(mode, options);
    if (!state || state.questions.length === 0) {
      alert('No questions available for this mode.');
      return;
    }
    startQuizUI(state);
  }

  // ── Quiz UI ───────────────────────────────────────────────────────────────────
  function startQuizUI(state) {
    currentQuestions = state.questions;
    showView('view-quiz');
    $('quiz-mode-label').textContent = state.mode.toUpperCase();
    $('quiz-total').textContent = currentQuestions.length;
    startTimers();
    renderQuestion();
  }

  function startTimers() {
    clearInterval(timerInterval);
    totalTimer = 0;
    questionTimer = 0;
    timerInterval = setInterval(() => {
      totalTimer++;
      questionTimer++;
      const s = totalTimer;
      $('timer-display').textContent = `${String(Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor((s%3600)/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
    }, 1000);
  }

  function renderQuestion() {
    const state = QuizEngine.getState();
    if (!state) return;
    const q = QuizEngine.currentQuestion();
    if (!q) return;
    questionTimer = 0;

    const idx = state.current;
    $('quiz-current').textContent = idx + 1;

    // Progress bar
    const pct = Math.round(((idx + 1) / currentQuestions.length) * 100);
    $('quiz-progress-bar').style.width = pct + '%';

    // Flag button
    const isFlagged = !!state.flags[q.id];
    $('btn-flag').classList.toggle('flagged', isFlagged);
    $('btn-flag').textContent = isFlagged ? '⚑ Flagged' : '⚐ Flag';

    // Navigation
    $('btn-prev').disabled = idx === 0;
    $('btn-next').disabled = false;
    const isLast = idx === currentQuestions.length - 1;
    $('btn-next').textContent = isLast ? 'Finish' : 'Next →';

    // Question type badge
    const typeBadge = { single:'Single Choice', multiple:'Multiple Choice', ordering:'Ordering', dragdrop:'Drag & Drop', image:'Image-Based' };
    const badge = $('question-type-badge');
    badge.textContent = typeBadge[q.type] || q.type;
    badge.className = `badge badge-${q.type}`;
    $('question-source-page').textContent = `Page ${q.sourcePage}`;
    $('question-id-label').textContent = q.id;

    // Question text
    $('question-text').innerHTML = formatText(q.question);

    // Choices
    renderChoices(q, state);

    // Hide answer panel; reset source block to visible for each new question
    $('answer-panel').classList.add('hidden');
    const srcBlock = $('source-block-text');
    if (srcBlock) srcBlock.classList.remove('hidden');
    const toggleBtn = $('btn-toggle-source');
    if (toggleBtn) toggleBtn.textContent = 'Hide';
    $('btn-submit').classList.remove('hidden');
    $('btn-submit').disabled = false;
    $('btn-submit').textContent = 'Submit Answer';

    // If already answered in study/review mode, re-show answer
    const prevAnswer = state.answers[q.id];
    if (prevAnswer && state.mode !== QuizEngine.MODES.EXAM) {
      showAnswerPanel(q, prevAnswer.userAnswer, prevAnswer.correct, state.mode);
    }
  }

  function renderChoices(q, state) {
    const container = $('choices-container');
    container.innerHTML = '';

    if (q.type === 'ordering') {
      renderOrderingChoices(q, container, state);
      return;
    }
    if (q.type === 'dragdrop') {
      renderDragDropChoices(q, container, state);
      return;
    }

    const isMultiple = q.type === 'multiple';
    const prevAnswer = state.answers[q.id];

    q.choices.forEach(choice => {
      const isSelected = prevAnswer?.userAnswer?.includes(choice.letter);
      const inputType = isMultiple ? 'checkbox' : 'radio';
      const item = el('label', `choice-item ${isSelected ? 'selected' : ''}`);
      item.innerHTML = `
        <input type="${inputType}" name="choice" value="${escHtml(choice.letter)}" ${isSelected ? 'checked' : ''}>
        <span class="choice-letter">${escHtml(choice.letter)}</span>
        <span class="choice-text">${formatText(choice.text)}</span>`;
      item.addEventListener('change', () => {
        $$('.choice-item').forEach(i => i.classList.remove('selected'));
        if (isMultiple) {
          $$('input[name="choice"]:checked').forEach(cb => cb.closest('.choice-item').classList.add('selected'));
        } else {
          item.classList.add('selected');
        }
      });
      container.appendChild(item);
    });

    if (q.type === 'image') {
      const note = el('div', 'image-note', '<em>Note: Image-based question. Refer to the exhibit in your PDF.</em>');
      container.insertBefore(note, container.firstChild);
    }
  }

  // ── Local shuffle (for ordering initial display) ─────────────────────────────
  function shuffleArr(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ── Drag-and-drop / ordering renderer ────────────────────────────────────────
  function renderOrderingChoices(q, container, state) {
    const isDD = q.type === 'dragdrop';
    const prevAnswer = state.answers[q.id];

    // ── Case A: No labeled choices — sequence lives in the explanation ─────────
    if (q.choices.length === 0) {
      const hint = isDD ? 'Drag-and-drop / sequence question' : 'Ordering question';
      container.innerHTML = `
        <div class="ordering-no-choices">
          <p><strong>${hint}</strong></p>
          <p class="text-muted" style="margin-top:6px">
            The correct sequence for this question is shown in the
            <strong>Official Explanation</strong> after you submit.
          </p>
          <p class="text-muted" style="margin-top:4px;font-size:13px">
            Click <strong>Submit Answer</strong> to reveal it.
          </p>
        </div>`;
      return;
    }

    // ── Case B: Labeled choices — render draggable list ───────────────────────
    const hintText = isDD
      ? '<strong>↕ Drag &amp; Drop</strong> — Arrange items into the correct order:'
      : '<strong>↕ Ordering</strong> — Drag items into the correct order:';

    // Preserve previous answer order; otherwise shuffle so correct order isn't the default
    const order = prevAnswer?.userAnswer?.length
      ? [...prevAnswer.userAnswer]
      : shuffleArr(q.choices.map(c => c.letter));

    container.appendChild(el('p', 'ordering-hint', hintText));

    const list = el('ul', 'ordering-list');
    list.id = 'ordering-list';

    let dragSrc = null;

    function updatePositions() {
      [...list.children].forEach((li, i) => {
        const pos = li.querySelector('.ordering-pos');
        if (pos) pos.textContent = i + 1;
      });
    }

    function attachDrag(li, letter) {
      // ── Desktop drag ───────────────────────────────────────────────────────
      li.addEventListener('dragstart', e => {
        dragSrc = li;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', letter);
        requestAnimationFrame(() => li.classList.add('dragging'));
      });
      li.addEventListener('dragend', () => {
        dragSrc = null;
        li.classList.remove('dragging');
        list.querySelectorAll('.drag-over-top,.drag-over-bottom')
            .forEach(x => x.classList.remove('drag-over-top','drag-over-bottom'));
        updatePositions();
      });
      li.addEventListener('dragover', e => {
        e.preventDefault();
        if (!dragSrc || dragSrc === li) return;
        e.dataTransfer.dropEffect = 'move';
        const mid = li.getBoundingClientRect().top + li.getBoundingClientRect().height / 2;
        list.querySelectorAll('.drag-over-top,.drag-over-bottom')
            .forEach(x => x.classList.remove('drag-over-top','drag-over-bottom'));
        li.classList.add(e.clientY < mid ? 'drag-over-top' : 'drag-over-bottom');
      });
      li.addEventListener('dragleave', () => {
        li.classList.remove('drag-over-top','drag-over-bottom');
      });
      li.addEventListener('drop', e => {
        e.preventDefault();
        e.stopPropagation();
        if (!dragSrc || dragSrc === li) return;
        const mid = li.getBoundingClientRect().top + li.getBoundingClientRect().height / 2;
        list.insertBefore(dragSrc, e.clientY < mid ? li : li.nextSibling);
        li.classList.remove('drag-over-top','drag-over-bottom');
        updatePositions();
      });

      // ── Touch drag (mobile) ────────────────────────────────────────────────
      li.addEventListener('touchstart', () => {
        li.classList.add('dragging');
      }, { passive: true });
      li.addEventListener('touchmove', e => {
        e.preventDefault();
        const touch = e.touches[0];
        const target = document.elementFromPoint(touch.clientX, touch.clientY)?.closest?.('.ordering-item');
        list.querySelectorAll('.drag-over-top,.drag-over-bottom')
            .forEach(x => x.classList.remove('drag-over-top','drag-over-bottom'));
        if (target && target !== li) {
          const mid = target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
          target.classList.add(touch.clientY < mid ? 'drag-over-top' : 'drag-over-bottom');
        }
      }, { passive: false });
      li.addEventListener('touchend', e => {
        li.classList.remove('dragging');
        list.querySelectorAll('.drag-over-top,.drag-over-bottom')
            .forEach(x => x.classList.remove('drag-over-top','drag-over-bottom'));
        const touch = e.changedTouches[0];
        const target = document.elementFromPoint(touch.clientX, touch.clientY)?.closest?.('.ordering-item');
        if (target && target !== li) {
          const mid = target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
          list.insertBefore(li, touch.clientY < mid ? target : target.nextSibling);
          updatePositions();
        }
      });
    }

    order.forEach(letter => {
      const choice = q.choices.find(c => c.letter === letter);
      if (!choice) return;
      const li = el('li', 'ordering-item');
      li.dataset.letter = letter;
      li.draggable = true;
      li.innerHTML = `
        <span class="drag-handle" aria-hidden="true">⠿</span>
        <span class="ordering-pos">0</span>
        <span class="ordering-letter">${escHtml(letter)}</span>
        <span class="ordering-text">${formatText(choice.text)}</span>`;
      attachDrag(li, letter);
      list.appendChild(li);
    });

    updatePositions();
    container.appendChild(list);
  }

  function renderDragDropChoices(q, container, state) {
    renderOrderingChoices(q, container, state);
  }

  function getSelectedAnswers(q) {
    if (q.type === 'ordering' || q.type === 'dragdrop') {
      // No-choice explanation questions: return a sentinel so the submit guard passes
      if (q.choices.length === 0) return ['__explanation__'];
      return [...$$('#ordering-list .ordering-item')].map(li => li.dataset.letter);
    }
    return [...$$('input[name="choice"]:checked')].map(i => i.value);
  }

  // ── Submit ────────────────────────────────────────────────────────────────────
  $('btn-submit')?.addEventListener('click', async () => {
    const state = QuizEngine.getState();
    if (!state) return;
    const q = QuizEngine.currentQuestion();
    const selected = getSelectedAnswers(q);
    const isExplanationOnly = selected.length === 1 && selected[0] === '__explanation__';
    if (selected.length === 0) { alert('Please select an answer.'); return; }

    // For explanation-only ordering questions, record [] as the answer (checkAnswer returns true for [])
    const result = await QuizEngine.submitAnswer(isExplanationOnly ? [] : selected);
    if (!result) return;

    if (state.mode === QuizEngine.MODES.EXAM) {
      // In exam mode, just advance
      if (state.current < currentQuestions.length - 1) {
        QuizEngine.next();
        renderQuestion();
      } else {
        finishExam();
      }
    } else {
      showAnswerPanel(q, selected, result.correct, state.mode);
    }
  });

  function showAnswerPanel(q, userAnswer, isCorrect, mode) {
    $('btn-submit').classList.add('hidden');
    const panel = $('answer-panel');
    panel.classList.remove('hidden');

    // Ordering / drag-drop with no letter answers — always show as "see explanation"
    const noLetterAnswer = (q.type === 'ordering' || q.type === 'dragdrop') && q.correctAnswer.length === 0;

    panel.classList.toggle('correct', !noLetterAnswer && isCorrect);
    panel.classList.toggle('incorrect', !noLetterAnswer && !isCorrect);

    if (noLetterAnswer) {
      $('answer-verdict').textContent = 'See Correct Sequence Below';
      $('answer-verdict').className = 'verdict';
      $('answer-verdict').style.color = 'var(--accent)';
    } else {
      $('answer-verdict').textContent = isCorrect ? '✓ Correct!' : '✗ Incorrect';
      $('answer-verdict').className = `verdict ${isCorrect ? 'correct' : 'incorrect'}`;
      $('answer-verdict').style.color = '';
    }

    // Correct answer display
    const isOrdering = q.type === 'ordering' || q.type === 'dragdrop';
    const correctChoices = q.choices.filter(c => q.correctAnswer.includes(c.letter));
    if (noLetterAnswer) {
      $('answer-correct').innerHTML = `<em style="color:var(--text3)">Sequence shown in explanation below</em>`;
    } else if (isOrdering) {
      // Show numbered correct sequence
      $('answer-correct').innerHTML = q.correctAnswer.map((l, i) => {
        const ch = q.choices.find(c => c.letter === l);
        return `<div class="order-answer-row"><span class="order-pos-badge">${i + 1}</span><span class="answer-badge">${escHtml(l)}</span> ${ch ? formatText(ch.text) : ''}</div>`;
      }).join('');
    } else {
      $('answer-correct').innerHTML = correctChoices.map(c =>
        `<span class="answer-badge">${escHtml(c.letter)}</span> ${formatText(c.text)}`
      ).join('<br>');
    }

    // Highlight standard choice items
    $$('.choice-item').forEach(item => {
      const letter = item.querySelector('input')?.value;
      if (!letter) return;
      item.classList.toggle('choice-correct', q.correctAnswer.includes(letter));
      item.classList.toggle('choice-wrong', userAnswer.includes(letter) && !q.correctAnswer.includes(letter));
    });
    $$('input[name="choice"]').forEach(i => i.disabled = true);

    // Lock and grade ordering/dragdrop items
    if (isOrdering) {
      const orderItems = [...$$('#ordering-list .ordering-item')];
      orderItems.forEach(li => {
        li.draggable = false;
        li.style.cursor = 'default';
      });
      // Grade by position when correct answer has explicit letter sequence
      if (q.correctAnswer.length > 0 && Array.isArray(userAnswer) && userAnswer.length > 0 &&
          !userAnswer.includes('__explanation__')) {
        orderItems.forEach((li, i) => {
          const inCorrectPos = q.correctAnswer[i] === li.dataset.letter;
          li.classList.toggle('ordering-correct', inCorrectPos);
          li.classList.toggle('ordering-wrong', !inCorrectPos);
        });
      }
    }

    // Explanation (ONLY from PDF — never generated)
    const expSection = $('answer-explanation');
    if (q.explanation) {
      expSection.innerHTML = `<div class="explanation-header">Official Explanation</div><div class="explanation-body">${formatText(q.explanation)}</div>`;
    } else {
      expSection.innerHTML = `<div class="explanation-header">Official Explanation</div><div class="explanation-body no-explanation">No explanation found in the source document for this question.</div>`;
    }

    // Source verification panel
    $('source-page-ref').textContent = `Source: Page ${q.sourcePage} · ${q.id}`;
    $('source-block-text').textContent = q.sourceBlock || 'Source block not available.';

    // Mnemonic
    const mnemonic = Analytics.generateMnemonic(q.question, correctChoices);
    const mnemonicEl = $('answer-mnemonic');
    if (mnemonic) {
      mnemonicEl.innerHTML = `<div class="mnemonic-header">AI Generated Memory Aid</div><div class="mnemonic-body">${escHtml(mnemonic)}</div>`;
      mnemonicEl.classList.remove('hidden');
    } else {
      mnemonicEl.classList.add('hidden');
    }

    // AI mnemonic async
    const apiKey = settings.apiKey;
    if (apiKey) {
      Analytics.generateAIMnemonic(q.question, correctChoices, q.explanation, apiKey).then(ai => {
        if (ai && mnemonicEl) {
          mnemonicEl.innerHTML = `<div class="mnemonic-header">AI Generated Memory Aid</div><div class="mnemonic-body">${escHtml(ai)}</div>`;
          mnemonicEl.classList.remove('hidden');
        }
      });
    }
  }

  // ── Navigation buttons ────────────────────────────────────────────────────────
  $('btn-prev')?.addEventListener('click', () => { QuizEngine.prev(); renderQuestion(); });
  $('btn-next')?.addEventListener('click', () => {
    const state = QuizEngine.getState();
    if (!state) return;
    if (state.current >= currentQuestions.length - 1) { finishExam(); return; }
    QuizEngine.next();
    renderQuestion();
  });
  $('btn-flag')?.addEventListener('click', () => {
    const q = QuizEngine.currentQuestion();
    if (!q) return;
    const flagged = QuizEngine.toggleFlag(q.id);
    $('btn-flag').classList.toggle('flagged', flagged);
    $('btn-flag').textContent = flagged ? '⚑ Flagged' : '⚐ Flag';
  });

  $('btn-end-exam')?.addEventListener('click', () => {
    if (confirm('End exam and see results?')) finishExam();
  });

  // ── Finish ────────────────────────────────────────────────────────────────────
  async function finishExam() {
    clearInterval(timerInterval);
    const summary = await QuizEngine.finish();
    showResults(summary);
  }

  // ── Results ───────────────────────────────────────────────────────────────────
  function showResults(stats) {
    showView('view-results');
    if (!stats) return;

    $('results-score').textContent = stats.percentage + '%';
    $('results-correct').textContent = stats.correct;
    $('results-incorrect').textContent = stats.incorrect;
    $('results-total').textContent = stats.total;
    $('results-time').textContent = formatTime(totalTimer);

    const circle = $('score-circle');
    if (circle) {
      const deg = Math.round(stats.percentage * 3.6);
      circle.style.background = `conic-gradient(var(--accent) ${deg}deg, var(--border) ${deg}deg)`;
    }

    // Weak areas
    const weakList = $('results-weak-list');
    if (weakList) {
      weakList.innerHTML = stats.weakAreas.length
        ? stats.weakAreas.map(a => `<li>${a.type}: ${a.pct}%</li>`).join('')
        : '<li>None — great job!</li>';
    }

    // Most missed
    const missedList = $('results-missed-list');
    if (missedList) {
      missedList.innerHTML = stats.mostMissed.length
        ? stats.mostMissed.slice(0, 5).map(m => `<li class="missed-item"><span>${escHtml(m.question)}…</span><span class="miss-badge">${m.missCount}×</span></li>`).join('')
        : '<li>None</li>';
    }

    const btnReview = $('btn-review-results');
    if (btnReview) btnReview.onclick = () => startSession(QuizEngine.MODES.REVIEW, {});
    const btnWeak = $('btn-practice-weak');
    if (btnWeak) btnWeak.onclick = () => startSession(QuizEngine.MODES.WEAK);
    const btnBackResults = $('btn-back-dashboard-results');
    if (btnBackResults) btnBackResults.onclick = showDashboard;
  }

  // ── Stats view ────────────────────────────────────────────────────────────────
  async function showStatsView() {
    showView('view-stats');
    const questions = await Storage.getQuestions();
    if (!questions.length) return;
    const stats = await Analytics.computeStats(questions);
    renderStats(stats);
  }

  function renderStats(stats) {
    $('stats-total').textContent = stats.total;
    $('stats-correct').textContent = stats.correct;
    $('stats-incorrect').textContent = stats.incorrect;
    $('stats-unanswered').textContent = stats.unanswered;
    $('stats-pct').textContent = stats.percentage + '%';
    $('stats-avg-time').textContent = stats.avgTime + 's';

    const typeTable = $('stats-type-table');
    if (typeTable) {
      typeTable.innerHTML = Object.entries(stats.typeStats).map(([type, s]) => {
        const total = s.correct + s.incorrect;
        const pct = total > 0 ? Math.round((s.correct / total) * 100) : 0;
        return `<tr><td>${type}</td><td>${s.correct}</td><td>${s.incorrect}</td><td>${pct}%</td></tr>`;
      }).join('');
    }

    const weakList = $('stats-weak-list');
    if (weakList) {
      weakList.innerHTML = stats.mostMissed.slice(0, 10).map(m =>
        `<li class="missed-item"><span class="missed-q">${escHtml(m.question)}…</span><span class="miss-badge">${m.missCount}×</span></li>`
      ).join('') || '<li>No missed questions yet.</li>';
    }
  }

  $('btn-back-stats')?.addEventListener('click', showDashboard);

  // ── Search ────────────────────────────────────────────────────────────────────
  let searchDebounce = null;
  $('search-input')?.addEventListener('input', e => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => performSearch(e.target.value), 300);
  });

  async function performSearch(query) {
    const results = await QuizEngine.search(query);
    const container = $('search-results');
    if (!container) return;
    if (!query.trim()) { container.innerHTML = ''; return; }
    if (!results.length) { container.innerHTML = '<p class="no-results">No questions found.</p>'; return; }

    container.innerHTML = results.map(q => `
      <div class="search-result-item" data-id="${q.id}">
        <div class="sr-header"><span class="sr-id">${q.id}</span><span class="sr-type badge-${q.type}">${q.type}</span><span class="sr-page">p.${q.sourcePage}</span></div>
        <div class="sr-question">${formatText(q.question.substring(0, 150))}${q.question.length > 150 ? '…' : ''}</div>
        <div class="sr-answer">Answer: <strong>${q.correctAnswer.join(', ')}</strong></div>
      </div>`).join('');

    $$('.search-result-item').forEach(item => {
      item.addEventListener('click', async () => {
        const q = (await Storage.getQuestions()).find(x => x.id === item.dataset.id);
        if (q) showQuestionModal(q);
      });
    });
  }

  $('btn-back-search')?.addEventListener('click', showDashboard);

  // ── Question detail modal ─────────────────────────────────────────────────────
  function showQuestionModal(q) {
    const modal = $('modal-question');
    $('modal-q-id').textContent = q.id;
    $('modal-q-type').textContent = q.type;
    $('modal-q-page').textContent = q.sourcePage;
    $('modal-q-text').innerHTML = formatText(q.question);
    $('modal-q-choices').innerHTML = q.choices.map(c =>
      `<div class="choice-item ${q.correctAnswer.includes(c.letter) ? 'choice-correct' : ''}">
        <span class="choice-letter">${escHtml(c.letter)}</span>
        <span>${formatText(c.text)}</span>
      </div>`).join('');
    $('modal-q-answer').textContent = q.correctAnswer.join(', ');
    $('modal-q-explanation').innerHTML = q.explanation ? formatText(q.explanation) : '<em>No explanation in source document.</em>';
    $('modal-q-source').textContent = q.sourceBlock || 'Not available.';
    modal.classList.remove('hidden');
  }

  $('btn-close-modal-q')?.addEventListener('click', () => $('modal-question').classList.add('hidden'));

  // ── Settings ──────────────────────────────────────────────────────────────────
  $('btn-settings')?.addEventListener('click', () => {
    settings = Storage.getSettings();
    $('setting-theme').value = settings.theme;
    $('setting-api-key').value = settings.apiKey || '';
    $('modal-settings').classList.remove('hidden');
  });

  $('btn-save-settings')?.addEventListener('click', () => {
    settings.theme = $('setting-theme').value;
    settings.apiKey = $('setting-api-key').value.trim();
    Storage.saveSettings(settings);
    applyTheme(settings.theme);
    $('modal-settings').classList.add('hidden');
  });

  $('btn-close-settings')?.addEventListener('click', () => $('modal-settings').classList.add('hidden'));

  $('btn-clear-data')?.addEventListener('click', async () => {
    if (confirm('Clear ALL data including questions, progress, and statistics? This cannot be undone.')) {
      await Storage.clearAll();
      showView('view-upload');
      closeModal('modal-settings');
    }
  });

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }

  // ── Keyboard navigation ───────────────────────────────────────────────────────
  document.addEventListener('keydown', e => {
    const activeView = document.querySelector('.view.active');
    if (!activeView || activeView.id !== 'view-quiz') return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    if (e.key === 'ArrowRight' || e.key === 'n') { $('btn-next')?.click(); }
    if (e.key === 'ArrowLeft' || e.key === 'p') { $('btn-prev')?.click(); }
    if (e.key === 'f') { $('btn-flag')?.click(); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('btn-submit')?.click(); }
    if (e.key >= '1' && e.key <= '6') {
      const idx = parseInt(e.key) - 1;
      const inputs = $$('input[name="choice"]');
      if (inputs[idx]) { inputs[idx].checked = true; inputs[idx].dispatchEvent(new Event('change')); }
    }
  });

  // ── Utilities ─────────────────────────────────────────────────────────────────
  function escHtml(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function formatText(str) {
    if (!str) return '';
    return escHtml(str)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }

  function formatTime(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
  }

  // ── Navbar links ──────────────────────────────────────────────────────────────
  $('nav-dashboard')?.addEventListener('click', () => showDashboard());
  $('nav-upload')?.addEventListener('click', () => showView('view-upload'));
  $('nav-search')?.addEventListener('click', () => showView('view-search'));
  $('nav-stats')?.addEventListener('click', showStatsView);

  // ── Source verification toggle ────────────────────────────────────────────────
  $('btn-toggle-source')?.addEventListener('click', () => {
    const block = $('source-block-text');
    if (block) block.classList.toggle('hidden');
    const btn = $('btn-toggle-source');
    if (btn) btn.textContent = block?.classList.contains('hidden') ? 'Show' : 'Hide';
  });

  // ── Back to dashboard from quiz ───────────────────────────────────────────────
  $('btn-back-quiz')?.addEventListener('click', () => {
    if (confirm('Leave quiz? Progress is saved.')) {
      clearInterval(timerInterval);
      showDashboard();
    }
  });

  // ── Init ──────────────────────────────────────────────────────────────────────
  boot();

})();
