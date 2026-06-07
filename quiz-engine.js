/**
 * quiz-engine.js — Quiz state machine
 * Manages exam/study/review sessions independent of UI.
 */
const QuizEngine = (() => {

  const MODES = { STUDY: 'study', EXAM: 'exam', REVIEW: 'review', WEAK: 'weak' };

  let state = null;

  // ── Build question list for a session ───────────────────────────────────────
  async function buildList(mode, filterOptions = {}) {
    let questions = await Storage.getQuestions();
    const flags = Storage.getFlags();
    const weakIds = Storage.getWeakQuestions();

    if (mode === MODES.WEAK) {
      const weakSet = new Set(weakIds);
      const flagSet = new Set(Object.keys(flags).filter(k => flags[k]));
      questions = questions.filter(q => weakSet.has(q.id) || flagSet.has(q.id));
    }

    if (filterOptions.type) questions = questions.filter(q => q.type === filterOptions.type);
    if (filterOptions.flagged) questions = questions.filter(q => flags[q.id]);
    if (filterOptions.correct !== undefined) {
      const attempts = await Storage.getAllAttempts();
      const lastAttempts = {};
      for (const a of attempts) lastAttempts[a.questionId] = a;
      if (filterOptions.correct) {
        questions = questions.filter(q => lastAttempts[q.id]?.correct);
      } else {
        questions = questions.filter(q => lastAttempts[q.id] && !lastAttempts[q.id].correct);
      }
    }
    if (filterOptions.unanswered) {
      const attempts = await Storage.getAllAttempts();
      const answered = new Set(attempts.map(a => a.questionId));
      questions = questions.filter(q => !answered.has(q.id));
    }

    if (filterOptions.shuffle) questions = shuffle([...questions]);
    return questions;
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // ── Start session ────────────────────────────────────────────────────────────
  async function start(mode, options = {}) {
    const questions = await buildList(mode, options);
    if (questions.length === 0) return null;

    state = {
      mode,
      questions,
      current: 0,
      answers: {},       // questionId → { userAnswer, correct, timeSpent }
      flags: { ...Storage.getFlags() },
      startTime: Date.now(),
      questionStartTime: Date.now(),
      submitted: false,
      options
    };

    Storage.saveSession({
      mode,
      current: 0,
      answers: {},
      flags: state.flags,
      startTime: state.startTime,
      questionIds: questions.map(q => q.id)
    });

    return state;
  }

  // ── Resume session ───────────────────────────────────────────────────────────
  async function resume() {
    const saved = Storage.getSession();
    if (!saved) return null;
    const allQuestions = await Storage.getQuestions();
    const qMap = Object.fromEntries(allQuestions.map(q => [q.id, q]));
    const questions = saved.questionIds.map(id => qMap[id]).filter(Boolean);
    if (questions.length === 0) return null;

    state = {
      mode: saved.mode,
      questions,
      current: saved.current || 0,
      answers: saved.answers || {},
      flags: saved.flags || {},
      startTime: saved.startTime || Date.now(),
      questionStartTime: Date.now(),
      submitted: false,
      options: {}
    };
    return state;
  }

  // ── Current question ─────────────────────────────────────────────────────────
  function currentQuestion() {
    if (!state) return null;
    return state.questions[state.current] || null;
  }

  function getState() { return state; }

  // ── Navigate ─────────────────────────────────────────────────────────────────
  function goTo(index) {
    if (!state) return;
    if (index < 0 || index >= state.questions.length) return;
    state.current = index;
    state.questionStartTime = Date.now();
    _saveProgress();
  }
  function next() { goTo(state.current + 1); }
  function prev() { goTo(state.current - 1); }

  // ── Check answer ─────────────────────────────────────────────────────────────
  function checkAnswer(userAnswer, question) {
    const correct = question.correctAnswer;
    // Ordering/drag-drop with no letter answers — always accepted (sequence in explanation)
    if (correct.length === 0) return true;
    if (!Array.isArray(userAnswer)) userAnswer = [userAnswer];

    // Ordering/drag-drop: exact sequence must match (order matters)
    if (question.type === 'ordering' || question.type === 'dragdrop') {
      if (userAnswer.length !== correct.length) return false;
      return userAnswer.every((v, i) => v === correct[i]);
    }

    // Multiple/single choice: order doesn't matter, just the set
    const sortedUser    = [...userAnswer].sort();
    const sortedCorrect = [...correct].sort();
    return sortedUser.length === sortedCorrect.length &&
           sortedUser.every((v, i) => v === sortedCorrect[i]);
  }

  // ── Submit answer for current question ──────────────────────────────────────
  async function submitAnswer(userAnswer) {
    if (!state) return null;
    const q = currentQuestion();
    if (!q) return null;

    const timeSpent = Math.round((Date.now() - state.questionStartTime) / 1000);
    const isCorrect = checkAnswer(userAnswer, q);

    state.answers[q.id] = { userAnswer, correct: isCorrect, timeSpent };
    await Analytics.recordAttempt(q.id, userAnswer, isCorrect, timeSpent);
    _saveProgress();

    return { correct: isCorrect, timeSpent };
  }

  // ── Toggle flag ──────────────────────────────────────────────────────────────
  function toggleFlag(questionId) {
    if (!state) return;
    state.flags[questionId] = !state.flags[questionId];
    Storage.saveFlags(state.flags);
    _saveProgress();
    return state.flags[questionId];
  }

  // ── Finish exam ──────────────────────────────────────────────────────────────
  async function finish() {
    if (!state) return null;
    state.submitted = true;
    state.endTime = Date.now();
    const allQuestions = await Storage.getQuestions();
    const stats = await Analytics.computeStats(allQuestions);
    Storage.clearSession();
    const summary = buildSummary(stats);
    state = null;
    return summary;
  }

  function buildSummary(stats) {
    return stats;
  }

  // ── Internal: persist progress ───────────────────────────────────────────────
  function _saveProgress() {
    if (!state) return;
    Storage.saveSession({
      mode: state.mode,
      current: state.current,
      answers: state.answers,
      flags: state.flags,
      startTime: state.startTime,
      questionIds: state.questions.map(q => q.id)
    });
  }

  // ── Search ───────────────────────────────────────────────────────────────────
  async function search(query) {
    if (!query || query.length < 2) return [];
    const questions = await Storage.getQuestions();
    const q = query.toLowerCase();
    return questions.filter(item =>
      item.question.toLowerCase().includes(q) ||
      item.choices.some(c => c.text.toLowerCase().includes(q)) ||
      (item.explanation || '').toLowerCase().includes(q)
    ).slice(0, 50);
  }

  return {
    MODES, start, resume, currentQuestion, getState,
    next, prev, goTo, submitAnswer, toggleFlag, finish,
    checkAnswer, search, buildList
  };
})();
