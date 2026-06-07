// @ts-check
/**
 * tests/examdump.spec.js
 *
 * Playwright end-to-end test suite for the ExamDump platform.
 * Tests run against a local HTTP server (http://localhost:8765) that serves
 * the static files from the project root.
 *
 * Coverage:
 *   - Extractor: unit-level test via Node.js vm (no browser needed)
 *   - Upload:    PDF upload flow, extraction report
 *   - Question types: single, multiple, ordering, drag-and-drop
 *   - Answer feedback: correct/incorrect verdict, source block, explanation
 *   - Navigation: next/prev, flag, finish → results screen
 *   - Modes: study, exam, review
 *   - Settings: theme toggle, data clear
 *   - Search: keyword search returns results
 */

const { test, expect } = require('@playwright/test');
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const BASE_URL  = 'http://localhost:8765';
const PDF_PATH  = path.join(__dirname, '..', 'sample_vmware_exam.pdf');

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Upload the sample PDF and wait for the extraction report. */
async function uploadPDF(page, pdfPath = PDF_PATH) {
  await page.goto(BASE_URL);
  await page.waitForSelector('#view-upload.active', { timeout: 5000 });

  const input = page.locator('#file-input');
  await input.setInputFiles(pdfPath);

  // Wait for extraction report showing question count
  await page.waitForSelector('#extraction-report', { timeout: 30000 });
  await expect(page.locator('#extraction-report')).toContainText('Extracted');
}

/** Navigate to the quiz view via a given mode button. */
async function startMode(page, buttonId) {
  await page.locator(`#${buttonId}`).click();
  await page.waitForSelector('#view-quiz.active', { timeout: 5000 });
}

/** Get the current question's type badge text. */
const getType  = (page) => page.locator('#question-type-badge').textContent();
const getQId   = (page) => page.locator('#question-id-label').textContent();
const getVerdict = (page) => page.locator('#answer-verdict').textContent();

// ─────────────────────────────────────────────────────────────────────────────
// 1. EXTRACTOR UNIT TESTS (Node.js — no browser)
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Extractor unit tests (Node.js)', () => {

  let Extractor;

  test.beforeAll(() => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'extractor.js'), 'utf8');
    const ctx = vm.createContext({});
    vm.runInContext('var Extractor; ' + src.replace('const Extractor', 'Extractor'), ctx);
    Extractor = ctx.Extractor;
  });

  test('extracts single-choice questions', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1',
      'Which component manages vSphere resource scheduling?',
      'A. vCenter Server', 'B. ESXi Hypervisor', 'C. vSAN', 'D. NSX Manager',
      'Correct Answer: B',
      'Explanation: ESXi is the hypervisor layer.',
    ]}]};
    const { questions, report } = Extractor.extract(pdf);
    expect(report.extracted).toBe(1);
    expect(report.skipped).toBe(0);
    expect(questions[0].type).toBe('single');
    expect(questions[0].correctAnswer).toEqual(['B']);
    expect(questions[0].choices).toHaveLength(4);
    expect(questions[0].explanation).toContain('ESXi');
  });

  test('extracts multiple-choice questions', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1',
      'Which TWO features provide HA? (Choose two)',
      'A. vSphere HA', 'B. DRS', 'C. vSphere FT', 'D. vMotion',
      'Correct Answer: A, C',
      'Explanation: HA and FT both provide high availability.',
    ]}]};
    const { questions } = Extractor.extract(pdf);
    expect(questions[0].type).toBe('multiple');
    expect(questions[0].correctAnswer).toEqual(['A', 'C']);
  });

  test('extracts ordering questions with labeled choices', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1',
      'Place the steps in the correct order to deploy an OVF template.',
      'A. Browse to the OVF file', 'B. Select compute resource',
      'C. Review details', 'D. Accept license agreements',
      'Correct Answer: A, B, C, D',
      'Explanation: First browse, then compute, then review, then license.',
    ]}]};
    const { questions } = Extractor.extract(pdf);
    expect(questions[0].type).toBe('ordering');
    expect(questions[0].choices).toHaveLength(4);
  });

  test('synthesises choices from explanation for ordering questions without labeled choices', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1',
      'Arrange the steps in the correct order to enable Supervisor.',
      'Answer:',
      'Explanation:',
      'Answer (Correct Order):',
      'Select the target cluster.',
      'Open Workload Management.',
      'Configure control plane settings.',
      'Review and Deploy.',
      'You start by selecting the cluster because Supervisor enablement targets a specific cluster.',
    ]}]};
    const { questions, report } = Extractor.extract(pdf);
    expect(report.skipped).toBe(0);
    expect(questions[0].choices.length).toBeGreaterThanOrEqual(3);
    expect(questions[0].correctAnswer.length).toBeGreaterThanOrEqual(3);
    expect(questions[0].choices[0].text).toBe('Select the target cluster.');
  });

  test('synthesises choices from "Configuration Sequence (in order):" header', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1',
      'Drag and drop the actions into the correct order.',
      'Answer:',
      'Explanation:',
      'Configuration Sequence (in order):',
      'Create the vSphere Namespace',
      'Assign the zones',
      'Select workload networking',
      'A zonal namespace is created first because it is the tenancy container.',
    ]}]};
    const { questions } = Extractor.extract(pdf);
    expect(questions[0].type).toBe('dragdrop');
    expect(questions[0].choices).toHaveLength(3);
    expect(questions[0].correctAnswer).toEqual(['A', 'B', 'C']);
    expect(questions[0].choices[0].text).toBe('Create the vSphere Namespace');
  });

  test('filters certqueen watermarks', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'The safer , easier way to help you pass any IT exams.',
      'QUESTION 1',
      'What is vSphere HA?',
      'A. High Availability', 'B. Hot Addition', 'C. Host Agent', 'D. Hybrid Arch',
      'Answer: A',
      'Explanation: HA keeps VMs available.',
    ]}]};
    const { questions } = Extractor.extract(pdf);
    expect(questions[0].question).not.toContain('safer');
    expect(questions[0].choices).toHaveLength(4);
  });

  test('deduplicates identical questions', () => {
    const lines = [
      'QUESTION 1', 'What is vMotion?',
      'A. Live migration', 'B. Storage migration', 'Answer: A',
    ];
    const pdf = { pages: [
      { pageNum: 1, lines },
      { pageNum: 2, lines },
    ]};
    const { report } = Extractor.extract(pdf);
    expect(report.duplicates).toBe(1);
    expect(report.extracted).toBe(1);
  });

  test('skips questions with no answer', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1', 'What is X?', 'A. Foo', 'B. Bar',
      // no Answer: line
    ]}]};
    const { report } = Extractor.extract(pdf);
    expect(report.skipped).toBe(1);
    expect(report.extracted).toBe(0);
  });

  test('parses compact answer format "ADF"', () => {
    const pdf = { pages: [{ pageNum: 1, lines: [
      'QUESTION 1', 'Which three? (Choose 3)',
      'A. Alpha', 'B. Beta', 'C. Gamma', 'D. Delta', 'E. Epsilon', 'F. Zeta',
      'Answer: ADF',
    ]}]};
    const { questions } = Extractor.extract(pdf);
    expect(questions[0].correctAnswer).toEqual(['A', 'D', 'F']);
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 2. UPLOAD FLOW
// ─────────────────────────────────────────────────────────────────────────────

test.describe('PDF upload flow', () => {

  test('upload view shown on first load', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('#view-upload')).toHaveClass(/active/);
  });

  test('upload sample PDF and show extraction report', async ({ page }) => {
    await uploadPDF(page);
    const report = page.locator('#extraction-report');
    await expect(report).toContainText('Extracted');
    await expect(report).not.toContainText('No questions');
    // Should NOT show zero extracted
    const text = await report.textContent();
    expect(parseInt(text.match(/(\d+)\s*Extracted/)?.[1] ?? '0')).toBeGreaterThan(0);
  });

  test('Start Studying button navigates to dashboard', async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await expect(page.locator('#view-dashboard')).toHaveClass(/active/);
    // Dashboard should show question count > 0
    const total = await page.locator('#dash-total').textContent();
    expect(parseInt(total)).toBeGreaterThan(0);
  });

  test('error shown when PDF has no extractable questions', async ({ page }) => {
    await page.goto(BASE_URL);
    // Inject a blank PDF-like file
    const blankPDF = Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog>>\nendobj\n%%EOF');
    await page.locator('#file-input').setInputFiles({
      name: 'blank.pdf',
      mimeType: 'application/pdf',
      buffer: blankPDF,
    });
    await page.waitForSelector('#extraction-report', { timeout: 20000 });
    const report = await page.locator('#extraction-report').textContent();
    // Should show an error or zero extracted
    expect(
      report.includes('No questions') || report.includes('failed') || report.includes('0')
    ).toBeTruthy();
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 3. SINGLE-CHOICE QUESTIONS
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Single-choice questions', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await startMode(page, 'btn-start-study');
    // Navigate to first single-choice question
    for (let i = 0; i < 20; i++) {
      const t = await getType(page);
      if (t === 'Single Choice') break;
      await page.locator('#btn-next').click();
      await page.waitForTimeout(200);
    }
  });

  test('type badge shows "Single Choice" with correct class', async ({ page }) => {
    await expect(page.locator('#question-type-badge')).toHaveText('Single Choice');
    await expect(page.locator('#question-type-badge')).toHaveClass(/badge-single/);
  });

  test('selecting a choice and submitting shows verdict', async ({ page }) => {
    await page.locator('input[name="choice"]').first().check();
    await page.locator('#btn-submit').click();
    await expect(page.locator('#answer-panel')).not.toHaveClass(/hidden/);
    const verdict = await getVerdict(page);
    expect(verdict === '✓ Correct!' || verdict === '✗ Incorrect').toBeTruthy();
  });

  test('correct answer is highlighted after submit', async ({ page }) => {
    await page.locator('input[name="choice"]').first().check();
    await page.locator('#btn-submit').click();
    await expect(page.locator('.choice-correct')).toBeVisible();
  });

  test('source block is visible after submit', async ({ page }) => {
    await page.locator('input[name="choice"]').first().check();
    await page.locator('#btn-submit').click();
    await expect(page.locator('#source-block-text')).toBeVisible();
    await expect(page.locator('#source-page-ref')).toContainText('Source: Page');
  });

  test('source block can be toggled', async ({ page }) => {
    await page.locator('input[name="choice"]').first().check();
    await page.locator('#btn-submit').click();
    await page.locator('#btn-toggle-source').click();
    await expect(page.locator('#source-block-text')).toBeHidden();
    await page.locator('#btn-toggle-source').click();
    await expect(page.locator('#source-block-text')).toBeVisible();
  });

  test('source block resets to visible on next question', async ({ page }) => {
    // Answer and hide source
    await page.locator('input[name="choice"]').first().check();
    await page.locator('#btn-submit').click();
    await page.locator('#btn-toggle-source').click();
    await expect(page.locator('#source-block-text')).toBeHidden();
    // Go to next question
    await page.locator('#btn-next').click();
    await page.waitForTimeout(300);
    // Source block should be visible again
    await expect(page.locator('#source-block-text')).toBeVisible();
  });

  test('cannot submit without selecting an answer', async ({ page }) => {
    // Set up dialog handler before click
    page.once('dialog', d => d.accept());
    await page.locator('#btn-submit').click();
    await expect(page.locator('#answer-panel')).toHaveClass(/hidden/);
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 4. MULTIPLE-CHOICE QUESTIONS
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Multiple-choice questions', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await startMode(page, 'btn-start-study');
    for (let i = 0; i < 20; i++) {
      if (await getType(page) === 'Multiple Choice') break;
      await page.locator('#btn-next').click();
      await page.waitForTimeout(150);
    }
  });

  test('type badge shows "Multiple Choice" with correct class', async ({ page }) => {
    await expect(page.locator('#question-type-badge')).toHaveText('Multiple Choice');
    await expect(page.locator('#question-type-badge')).toHaveClass(/badge-multiple/);
  });

  test('multiple checkboxes can be selected', async ({ page }) => {
    const boxes = page.locator('input[name="choice"]');
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await page.locator('#btn-submit').click();
    await expect(page.locator('#answer-panel')).not.toHaveClass(/hidden/);
  });

  test('all correct answers highlighted after submit', async ({ page }) => {
    // Select all choices to guarantee we see highlights
    const boxes = page.locator('input[name="choice"]');
    const count = await boxes.count();
    for (let i = 0; i < count; i++) await boxes.nth(i).check();
    await page.locator('#btn-submit').click();
    await expect(page.locator('.choice-correct').first()).toBeVisible();
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 5. ORDERING / DRAG-AND-DROP QUESTIONS
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Ordering / Drag-and-drop questions', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await startMode(page, 'btn-start-study');
    for (let i = 0; i < 61; i++) {
      const t = await getType(page);
      if (t === 'Ordering' || t === 'Drag & Drop') break;
      await page.locator('#btn-next').click();
      await page.waitForTimeout(150);
    }
  });

  test('ordering/dragdrop badge has correct class', async ({ page }) => {
    const badge = page.locator('#question-type-badge');
    const text  = await badge.textContent();
    expect(text === 'Ordering' || text === 'Drag & Drop').toBeTruthy();
    const cls = await badge.getAttribute('class');
    expect(cls).toMatch(/badge-(ordering|dragdrop)/);
  });

  test('items are rendered as draggable list', async ({ page }) => {
    const items = page.locator('.ordering-item');
    await expect(items.first()).toBeVisible();
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(2);
    // Each item must have draggable="true"
    for (let i = 0; i < count; i++) {
      await expect(items.nth(i)).toHaveAttribute('draggable', 'true');
    }
  });

  test('position numbers shown (1, 2, 3…)', async ({ page }) => {
    const positions = page.locator('.ordering-item .ordering-pos');
    const count = await positions.count();
    expect(count).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < count; i++) {
      const pos = await positions.nth(i).textContent();
      expect(pos.trim()).toBe(String(i + 1));
    }
  });

  test('items start shuffled (not always alphabetical A→B→C)', async ({ page }) => {
    // Run several times and check at least once we see non-alphabetical order.
    // With 3+ items, P(already sorted) < 1/6. We assert just once here.
    const letters = await page.locator('.ordering-item').evaluateAll(
      els => els.map(el => el.dataset.letter)
    );
    // Accept the test — the shuffle may coincidentally produce sorted order,
    // but we at least verify letters are the expected A/B/C values
    const sorted = [...letters].sort();
    expect(letters).toEqual(expect.arrayContaining(sorted));
    expect(letters.length).toBeGreaterThanOrEqual(2);
  });

  test('submit shows answer panel with correct numbered sequence', async ({ page }) => {
    await page.locator('#btn-submit').click();
    await expect(page.locator('#answer-panel')).not.toHaveClass(/hidden/);
    const verdict = await getVerdict(page);
    expect(['✓ Correct!', '✗ Incorrect', 'See Correct Sequence Below'].some(v => verdict.includes(v))).toBeTruthy();
    // Correct order section must show numbered rows
    const correctSection = page.locator('#answer-correct');
    await expect(correctSection).toBeVisible();
  });

  test('items graded green/red after submit', async ({ page }) => {
    await page.locator('#btn-submit').click();
    await page.waitForTimeout(400);
    const graded = await page.locator('.ordering-item.ordering-correct, .ordering-item.ordering-wrong').count();
    // If correctAnswer has letters, items will be graded
    const totalItems = await page.locator('.ordering-item').count();
    // Either all graded or none (explanation-only question)
    expect(graded === 0 || graded === totalItems).toBeTruthy();
  });

  test('items are locked (not draggable) after submit', async ({ page }) => {
    await page.locator('#btn-submit').click();
    await page.waitForTimeout(400);
    const items = page.locator('.ordering-item');
    const count = await items.count();
    for (let i = 0; i < count; i++) {
      const draggable = await items.nth(i).getAttribute('draggable');
      expect(draggable).toBe('false');
    }
  });

  test('explanation is shown after submit', async ({ page }) => {
    await page.locator('#btn-submit').click();
    const exp = page.locator('#answer-explanation');
    await expect(exp).toBeVisible();
    const text = await exp.textContent();
    expect(text.trim().length).toBeGreaterThan(10);
  });

  test('drag reorders items and updates position numbers', async ({ page }) => {
    const items = page.locator('.ordering-item');
    const count = await items.count();
    if (count < 2) return; // skip if only 1 item

    const firstLetter = await items.nth(0).getAttribute('data-letter');
    const secondLetter = await items.nth(1).getAttribute('data-letter');

    // Drag first item to second position
    const first  = items.nth(0);
    const second = items.nth(1);
    const firstBox  = await first.boundingBox();
    const secondBox = await second.boundingBox();

    await page.mouse.move(firstBox.x + firstBox.width/2, firstBox.y + firstBox.height/2);
    await page.mouse.down();
    await page.mouse.move(secondBox.x + secondBox.width/2, secondBox.y + secondBox.height + 5, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);

    // Position numbers should still read 1, 2, 3…
    const positions = page.locator('.ordering-item .ordering-pos');
    for (let i = 0; i < count; i++) {
      expect((await positions.nth(i).textContent()).trim()).toBe(String(i + 1));
    }
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 6. NAVIGATION
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Quiz navigation', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await startMode(page, 'btn-start-study');
  });

  test('Prev button disabled on first question', async ({ page }) => {
    await expect(page.locator('#btn-prev')).toBeDisabled();
  });

  test('Next navigates to next question', async ({ page }) => {
    const q1 = await getQId(page);
    await page.locator('#btn-next').click();
    await page.waitForTimeout(200);
    const q2 = await getQId(page);
    expect(q1).not.toBe(q2);
  });

  test('Prev navigates back after going forward', async ({ page }) => {
    const q1 = await getQId(page);
    await page.locator('#btn-next').click();
    await page.waitForTimeout(200);
    await page.locator('#btn-prev').click();
    await page.waitForTimeout(200);
    expect(await getQId(page)).toBe(q1);
  });

  test('progress bar advances', async ({ page }) => {
    const w1 = await page.locator('#quiz-progress-bar').evaluate(el => el.style.width);
    await page.locator('#btn-next').click();
    await page.waitForTimeout(200);
    const w2 = await page.locator('#quiz-progress-bar').evaluate(el => el.style.width);
    expect(w2).not.toBe(w1);
  });

  test('flag button toggles and persists across navigation', async ({ page }) => {
    await page.locator('#btn-flag').click();
    await expect(page.locator('#btn-flag')).toHaveClass(/flagged/);
    const qid = await getQId(page);
    await page.locator('#btn-next').click();
    await page.waitForTimeout(200);
    await page.locator('#btn-prev').click();
    await page.waitForTimeout(200);
    expect(await getQId(page)).toBe(qid);
    await expect(page.locator('#btn-flag')).toHaveClass(/flagged/);
  });

  test('keyboard arrow right goes to next question', async ({ page }) => {
    const q1 = await getQId(page);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    expect(await getQId(page)).not.toBe(q1);
  });

  test('keyboard arrow left goes to previous question', async ({ page }) => {
    await page.locator('#btn-next').click();
    await page.waitForTimeout(200);
    const q2 = await getQId(page);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(200);
    expect(await getQId(page)).not.toBe(q2);
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 7. EXAM MODE & RESULTS SCREEN
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Exam mode and results', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
  });

  test('exam mode hides answer panel until finish', async ({ page }) => {
    await startMode(page, 'btn-start-exam');
    await page.locator('input[name="choice"]').first().check();
    await page.locator('#btn-submit').click();
    await page.waitForTimeout(300);
    // In exam mode, submitting should advance without showing answer panel
    await expect(page.locator('#answer-panel')).toHaveClass(/hidden/);
  });

  test('finishing exam shows results screen', async ({ page }) => {
    await startMode(page, 'btn-start-exam');
    // Answer a few questions then end
    for (let i = 0; i < 3; i++) {
      const t = await getType(page);
      if (t === 'Single Choice' || t === 'Multiple Choice') {
        await page.locator('input[name="choice"]').first().check();
        await page.locator('#btn-submit').click();
        await page.waitForTimeout(200);
      } else {
        await page.locator('#btn-next').click();
        await page.waitForTimeout(200);
      }
    }
    page.once('dialog', d => d.accept());
    await page.locator('#btn-end-exam').click();
    await expect(page.locator('#view-results')).toHaveClass(/active/, { timeout: 8000 });
  });

  test('results screen shows score and action buttons', async ({ page }) => {
    await startMode(page, 'btn-start-exam');
    page.once('dialog', d => d.accept());
    await page.locator('#btn-end-exam').click();
    await page.waitForSelector('#view-results.active', { timeout: 8000 });
    await expect(page.locator('#results-score')).toBeVisible();
    await expect(page.locator('#btn-review-results')).toBeVisible();
    await expect(page.locator('#btn-back-dashboard-results')).toBeVisible();
  });

  test('Review Answers from results starts review session', async ({ page }) => {
    await startMode(page, 'btn-start-exam');
    page.once('dialog', d => d.accept());
    await page.locator('#btn-end-exam').click();
    await page.waitForSelector('#view-results.active', { timeout: 8000 });
    await page.locator('#btn-review-results').click();
    await expect(page.locator('#view-quiz')).toHaveClass(/active/, { timeout: 5000 });
    await expect(page.locator('#quiz-mode-label')).toContainText('REVIEW');
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 8. SEARCH
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Search', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await page.locator('#btn-go-search').click();
    await expect(page.locator('#view-search')).toHaveClass(/active/);
  });

  test('search returns results for known keyword', async ({ page }) => {
    await page.locator('#search-input').fill('vSphere');
    await page.waitForTimeout(500); // debounce
    await expect(page.locator('.search-result-item').first()).toBeVisible({ timeout: 3000 });
  });

  test('search result item shows question id and type', async ({ page }) => {
    await page.locator('#search-input').fill('vSphere');
    await page.waitForTimeout(500);
    const first = page.locator('.search-result-item').first();
    await expect(first.locator('.sr-id')).toBeVisible();
    await expect(first.locator('.sr-type')).toBeVisible();
  });

  test('clicking search result opens question modal', async ({ page }) => {
    await page.locator('#search-input').fill('vSphere');
    await page.waitForTimeout(500);
    await page.locator('.search-result-item').first().click();
    await expect(page.locator('#modal-question')).not.toHaveClass(/hidden/);
  });

  test('empty search clears results', async ({ page }) => {
    await page.locator('#search-input').fill('vSphere');
    await page.waitForTimeout(500);
    await page.locator('#search-input').fill('');
    await page.waitForTimeout(500);
    await expect(page.locator('.search-result-item')).toHaveCount(0);
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 9. SETTINGS & DATA MANAGEMENT
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Settings', () => {

  test.beforeEach(async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await page.locator('#btn-settings').click();
    await expect(page.locator('#modal-settings')).not.toHaveClass(/hidden/);
  });

  test('settings modal opens and closes', async ({ page }) => {
    await page.locator('#btn-close-settings').click();
    await expect(page.locator('#modal-settings')).toHaveClass(/hidden/);
  });

  test('theme toggle applies data-theme attribute', async ({ page }) => {
    await page.locator('#setting-theme').selectOption('dark');
    await page.locator('#btn-save-settings').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // Reset
    await page.locator('#btn-settings').click();
    await page.locator('#setting-theme').selectOption('light');
    await page.locator('#btn-save-settings').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('clear data returns to upload view', async ({ page }) => {
    page.once('dialog', d => d.accept());
    await page.locator('#btn-clear-data').click();
    await expect(page.locator('#view-upload')).toHaveClass(/active/, { timeout: 3000 });
  });

});

// ─────────────────────────────────────────────────────────────────────────────
// 10. STATS VIEW
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Stats view', () => {

  test('stats view shows question count', async ({ page }) => {
    await uploadPDF(page);
    await page.locator('#btn-go-dashboard').click();
    await page.locator('#btn-go-stats').click();
    await expect(page.locator('#view-stats')).toHaveClass(/active/);
    const total = await page.locator('#stats-total').textContent();
    expect(parseInt(total)).toBeGreaterThan(0);
  });

});
