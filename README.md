# ExamDump — Certification Study Platform

A fully self-contained, zero-dependency, zero-backend exam study platform.
Upload any PDF exam dump → instant interactive quiz experience.

---

## Features

| Feature | Details |
|---|---|
| **PDF Extraction** | Parses text-based PDF dumps; extracts questions, choices, answers, explanations |
| **Question Types** | Single choice, Multiple choice, Ordering, Drag & Drop, Image-based |
| **Study Mode** | Immediate feedback + official explanation + AI memory aid |
| **Exam Mode** | Timed, ClassMarker-style, no answers until finish |
| **Review Mode** | Filter by All / Wrong / Correct / Flagged |
| **Weak Areas** | Spaced repetition — auto-detects questions you miss repeatedly |
| **Search** | Full-text search across questions, answers, explanations |
| **Statistics** | Accuracy %, type breakdown, avg response time, most missed |
| **Source Verification** | Shows exact extracted block from PDF for every answer |
| **No Hallucinations** | All answers/explanations come ONLY from the uploaded PDF |
| **Local-first** | Everything runs in your browser. No server, no account needed |
| **Dark Mode** | Switchable light/dark theme |
| **Keyboard Nav** | Arrow keys, Enter, number keys, `f` to flag |

---

## Supported PDF Formats

The extractor handles the most common exam dump layouts:

```
1. Question text here?
A. Option A
B. Option B
C. Option C
D. Option D
Answer: B
Explanation: This is why B is correct.
```

```
QUESTION 5
Text (Choose two)
A. Option A
B. Option B
C. Option C
Correct Answer: BC
Explanation: ...
```

**Requirements for successful extraction:**
- PDF must be text-based (not a scanned image / picture PDF)
- Each question must have an `Answer:` or `Correct Answer:` line
- Questions must be numbered (e.g. `1.`, `Q1.`, `Question 1`)

---

## File Structure

```
/
├── index.html       — Single-page app shell + all views
├── styles.css       — Complete UI styles (light + dark theme)
├── app.js           — Main controller, view management, event handling
├── pdf-parser.js    — PDF.js integration, page-by-page text extraction
├── extractor.js     — Question extraction engine (parser pipeline)
├── quiz-engine.js   — Quiz state machine (exam/study/review/weak modes)
├── storage.js       — IndexedDB + localStorage persistence layer
├── analytics.js     — Statistics, spaced repetition, mnemonic generation
└── README.md
```

---

## Local Testing

**Option 1 — VS Code Live Server (recommended)**
1. Install the "Live Server" extension in VS Code
2. Open the project folder
3. Right-click `index.html` → "Open with Live Server"

**Option 2 — Python**
```bash
cd /path/to/exam-dump-platform
python3 -m http.server 8080
# Open http://localhost:8080
```

**Option 3 — Node.js**
```bash
npx serve .
```

> **Important:** Do NOT open `index.html` directly as a `file://` URL.
> PDF.js requires a proper HTTP server due to CORS restrictions.

---

## GitHub Setup

```bash
cd /path/to/exam-dump-platform
git init
git add .
git commit -m "Initial commit: ExamDump platform"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git push -u origin main
```

---

## Netlify Deployment

### Method 1 — Drag & Drop (fastest)
1. Go to [netlify.com](https://netlify.com) and sign in
2. Drag the entire project folder onto the Netlify dashboard
3. Done — your site is live instantly

### Method 2 — GitHub Integration (recommended for updates)
1. Push your code to GitHub (see above)
2. In Netlify: New site → Import from Git → Select your repo
3. Build settings:
   - **Build command:** *(leave empty)*
   - **Publish directory:** `.` (root)
4. Click "Deploy site"

No `netlify.toml` needed — all static files, no build step.

---

## Optional: AI Memory Aids

By default, mnemonics are generated locally using keyword extraction (no API needed).

To enable **AI-powered** memory aids:
1. Click ⚙ Settings in the navbar
2. Enter your AI API key
3. The key is stored only in your browser's localStorage — never sent anywhere except to the AI provider

---

## Extraction Architecture

```
PDF File
   ↓
PDFParser.parse()          — PDF.js: extracts text line-by-line, per page
   ↓
buildLineList()            — Flatten pages into [{text, page}] list
   ↓
splitIntoBlocks()          — Split on question-number patterns (e.g. "1.", "Q5.")
   ↓
parseBlock() per block     — State machine: question → choices → answer → explanation
   ↓
detectType()               — Classify: single/multiple/ordering/dragdrop/image
   ↓
deduplicate()              — Remove identical question text duplicates
   ↓
Validation                 — Require: question text + answer (else skip + warn)
   ↓
Question Bank JSON         — Saved to IndexedDB
```

### Extraction Rules (strict)
- A question is only saved if it has **both** question text AND a correct answer
- Explanations are optional
- Questions without answers are skipped and logged in the extraction report
- Duplicate questions (same first 80 chars) are silently removed

---

## Sample Extracted JSON

```json
{
  "id": "Q0001",
  "num": 1,
  "type": "single",
  "question": "An administrator needs to configure vSphere HA. Which setting controls the number of host failures the cluster tolerates?",
  "choices": [
    { "letter": "A", "text": "Host Monitoring" },
    { "letter": "B", "text": "Admission Control" },
    { "letter": "C", "text": "VM Restart Priority" },
    { "letter": "D", "text": "Datastore Heartbeating" }
  ],
  "correctAnswer": ["B"],
  "explanation": "Admission Control in vSphere HA defines how many host failures the cluster can tolerate while still guaranteeing failover capacity.",
  "sourcePage": 12,
  "sourceBlock": "Correct Answer: B\nExplanation: Admission Control in vSphere HA defines how many host failures...",
  "rawBlock": "1. An administrator needs to configure...\nA. Host Monitoring\nB. Admission Control\n..."
}
```

---

## Keyboard Shortcuts (Quiz Mode)

| Key | Action |
|---|---|
| `→` or `N` | Next question |
| `←` or `P` | Previous question |
| `F` | Flag / unflag question |
| `Enter` or `Space` | Submit answer |
| `1`–`6` | Select choice A–F |

---

## Performance

- Uses **IndexedDB** for question storage (handles 5000+ questions without memory issues)
- Questions loaded lazily per-session, not all at once
- DOM rendering is per-question (no list of 5000 items in the DOM)
- PDF parsing uses chunked progress updates to keep UI responsive

---

## Privacy

- All data stays in your browser (localStorage + IndexedDB)
- No analytics, no telemetry, no external requests except:
  - PDF.js CDN (loaded once on first upload)
  - AI API (only if you configure an API key in Settings)
- Clear all data anytime via ⚙ Settings → Clear All Data
