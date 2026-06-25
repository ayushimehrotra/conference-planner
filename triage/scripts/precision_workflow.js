export const meta = {
  name: 'cvpr-precision-pass',
  description: 'Sonnet precision scoring of CVPR papers from OCR-d poster text vs a configurable reader profile',
  phases: [
    { title: 'Precision', detail: 'Sonnet reads OCR poster text per paper, scores 0-100', model: 'sonnet' },
  ],
}

// Config — edit between runs (main first, then findings).
// Paths resolve under REPO (the repo root); override with args.repo or $REPO.
const REPO = (typeof args !== 'undefined' && args && args.repo)
  || (typeof process !== 'undefined' && process.env && process.env.REPO)
  || '.'
const CFG = {
  prefix: 'main',           // 'main' | 'findings'
  nChunks: 67,              // set from build_precision_input.py output
  chunkDir: `${REPO}/triage/results/pchunks`,
  ocrDir: `${REPO}/triage/ocr`,
}
const cfg = (typeof args !== 'undefined' && args && args.prefix) ? args : CFG
const { prefix, nChunks, chunkDir, ocrDir } = cfg

const PROFILE = `READER PROFILE — REPLACE THIS with the attendee's interests and a 0-100 rubric. The bands below are a neutral template.

SCORE 0-100 for how much THIS reader should care:
- 85-100 CORE: your primary research area.
- 65-84 HIGH: methods/areas you actively follow.
- 45-64 MED: relevant but tangential.
- 25-44 LOW: your broad field but low personal interest.
- 0-24 DROP: out of scope for you.
QUALITY (be picky): oral +8 (strong); findings -5. Reward a clear method + real results visible in the poster; be skeptical of vague/incremental work.`

const SCORE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    scored: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          id: { type: 'string' },
          score: { type: 'integer' },
          tier: { type: 'string', enum: ['core', 'high', 'med', 'low', 'drop'] },
          reason: { type: 'string' },
          basis: { type: 'string', enum: ['poster', 'title'] },
        },
        required: ['id', 'score', 'tier', 'reason', 'basis'],
      },
    },
  },
  required: ['scored'],
}

if (!nChunks) throw new Error('CFG.nChunks not set — run build_precision_input.py and set the chunk count')

phase('Precision')
const thunks = []
for (let i = 0; i < nChunks; i++) {
  const path = `${chunkDir}/${prefix}_${String(i).padStart(3, '0')}.json`
  thunks.push(() => agent(
    `${PROFILE}

TASK: Read the JSON chunk at ${path} — a list of {id, title, oral, recallTier, cats, ocr}.
For EACH paper:
- If ocr=true, READ the OCR'd poster text at ${ocrDir}/<NUM>.txt where <NUM> is the id with the "poster-" prefix removed (e.g. id "poster-37656" -> ${ocrDir}/37656.txt). The OCR is full-resolution but column layout may be jumbled — read for the abstract/overview, contributions, method, and results. Judge on that content; set basis="poster".
- If ocr=false (no poster uploaded), judge from the title only; set basis="title".
Score per the rubric, assign final tier (core/high/med/low/drop), and give a CRISP one-line reason (<=16 words) naming the specific hook (or why it's low). Apply the oral/findings quality adjustment.
Return one record per input id.`,
    { label: `${prefix}-prec:${String(i).padStart(3, '0')}`, phase: 'Precision', model: 'sonnet', schema: SCORE_SCHEMA }
  ))
}
const results = await parallel(thunks)
const scored = results.filter(Boolean).flatMap(r => r.scored || [])
log(`${prefix} precision scored ${scored.length} papers`)
return { prefix, scoredCount: scored.length, scored }
