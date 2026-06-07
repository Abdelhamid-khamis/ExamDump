/**
 * analytics.js — Statistics, weak areas, and spaced repetition
 */
const Analytics = (() => {

  // ── Compute stats from attempt records ──────────────────────────────────────
  async function computeStats(questions) {
    const attempts = await Storage.getAllAttempts();
    const flags = Storage.getFlags();

    const byQuestion = {};
    for (const a of attempts) {
      if (!byQuestion[a.questionId]) byQuestion[a.questionId] = [];
      byQuestion[a.questionId].push(a);
    }

    let correct = 0, incorrect = 0, unanswered = 0;
    let totalTime = 0, timeCount = 0;
    const weakIds = [];
    const mostMissed = [];
    const typeStats = {};

    for (const q of questions) {
      const qAttempts = byQuestion[q.id] || [];
      const type = q.type;
      if (!typeStats[type]) typeStats[type] = { correct: 0, incorrect: 0 };

      if (qAttempts.length === 0) {
        unanswered++;
        continue;
      }

      const last = qAttempts[qAttempts.length - 1];
      if (last.correct) {
        correct++;
        typeStats[type].correct++;
      } else {
        incorrect++;
        typeStats[type].incorrect++;
      }

      const missCount = qAttempts.filter(a => !a.correct).length;
      const slowCount = qAttempts.filter(a => a.timeSpent > 60).length;
      const isFlagged = !!flags[q.id];

      if (missCount >= 2 || isFlagged || slowCount >= 2) {
        weakIds.push(q.id);
      }

      if (missCount >= 1) {
        mostMissed.push({ id: q.id, question: q.question.substring(0, 80), missCount });
      }

      for (const a of qAttempts) {
        if (a.timeSpent) { totalTime += a.timeSpent; timeCount++; }
      }
    }

    mostMissed.sort((a, b) => b.missCount - a.missCount);

    const total = questions.length;
    const answered = correct + incorrect;
    const percentage = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    const avgTime = timeCount > 0 ? Math.round(totalTime / timeCount) : 0;

    // Strong / weak areas by type
    const strongAreas = [], weakAreas = [];
    for (const [type, s] of Object.entries(typeStats)) {
      const total = s.correct + s.incorrect;
      if (total === 0) continue;
      const pct = Math.round((s.correct / total) * 100);
      if (pct >= 70) strongAreas.push({ type, pct });
      else weakAreas.push({ type, pct });
    }

    const stats = {
      total, answered, correct, incorrect, unanswered,
      percentage, avgTime,
      strongAreas, weakAreas,
      mostMissed: mostMissed.slice(0, 10),
      weakIds: [...new Set(weakIds)],
      typeStats,
      computedAt: Date.now()
    };

    Storage.saveStats(stats);
    Storage.saveWeakQuestions(stats.weakIds);
    return stats;
  }

  // ── Record an attempt ────────────────────────────────────────────────────────
  async function recordAttempt(questionId, userAnswer, correct, timeSpent) {
    await Storage.saveAttempt({
      questionId,
      userAnswer,
      correct,
      timeSpent,
      timestamp: Date.now()
    });
  }

  // ── Generate mnemonic (local, no API required) ───────────────────────────────
  function generateMnemonic(question, correctChoices) {
    if (!correctChoices || correctChoices.length === 0) return null;

    const choiceTexts = correctChoices.map(c => c.text || '');
    const words = choiceTexts.join(' ')
      .replace(/[^a-zA-Z\s]/g, '')
      .split(/\s+/)
      .filter(w => w.length > 3)
      .slice(0, 6);

    if (words.length === 0) return null;

    // Acronym trick
    if (correctChoices.length > 1) {
      const letters = correctChoices.map(c => c.letter).join('');
      const acrostic = letters.split('').map(l => {
        const seed = [
          'Always','Before','Create','Define','Enable','Focus','Guard',
          'Handle','Install','Join','Keep','Launch','Manage','Navigate',
          'Optimize','Perform','Query','Run','Set','Test','Update','Verify',
          'Wrap','Extend','Yield','Zone'
        ][l.charCodeAt(0) - 65];
        return `**${l}** → ${seed}`;
      }).join(', ');
      return `Correct choices are ${letters}. Remember: ${acrostic}.`;
    }

    // Single answer — keyword association
    const keyWord = words[0];
    return `Focus on "${keyWord}" — this is the key concept. Link it to the answer: "${correctChoices[0].text.substring(0, 50)}".`;
  }

  // ── AI mnemonic via API (optional, if API key provided) ─────────────────────
  const AI_API = {
    endpoint: 'https://api.anthropic.com/v1/messages',
    model: 'claude-haiku-4-5-20251001',
    version: '2023-06-01'
  };

  async function generateAIMnemonic(question, correctChoices, explanation, apiKey) {
    if (!apiKey) return null;
    const choiceTexts = correctChoices.map(c => `${c.letter}. ${c.text}`).join('\n');
    const prompt = `Create a short, memorable memory trick (max 2 sentences) to remember this exam answer.
Question: ${question.substring(0, 200)}
Correct Answer: ${choiceTexts.substring(0, 300)}
${explanation ? 'Explanation: ' + explanation.substring(0, 200) : ''}
Provide ONLY the memory trick, no preamble.`;

    try {
      const res = await fetch(AI_API.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': AI_API.version,
          'anthropic-dangerous-direct-browser-calls': 'true'
        },
        body: JSON.stringify({
          model: AI_API.model,
          max_tokens: 150,
          messages: [{ role: 'user', content: prompt }]
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.content?.[0]?.text?.trim() || null;
    } catch { return null; }
  }

  return { computeStats, recordAttempt, generateMnemonic, generateAIMnemonic };
})();
