export const meta = {
  name: 'cvpr-findings-enrich',
  description: 'Web-enrich + precision-score top Findings survivors (no poster) via per-paper web search',
  phases: [
    { title: 'Web-enrich', detail: 'Sonnet searches each paper for an abstract/project page, then scores', model: 'sonnet' },
  ],
}

// Paths resolve under REPO (the repo root). Defaults assume you run from the
// repo root; override with args.repo or the REPO env var if your runtime has one.
const REPO = (typeof args !== 'undefined' && args && args.repo)
  || (typeof process !== 'undefined' && process.env && process.env.REPO)
  || '.'
const CFG = {
  prefix: 'main',   // 'findings' | 'main' (main = no-poster papers that were title-only scored)
  nChunks: 44,      // findings=29, main=44
  chunkDir: `${REPO}/triage/results/echunks`,
}
const cfg = (typeof args !== 'undefined' && args && args.nChunks) ? args : CFG
const { prefix, nChunks, chunkDir } = cfg
if (!nChunks) throw new Error('CFG.nChunks not set')
const isFindings = prefix === 'findings'

const PROFILE = `READER PROFILE — REPLACE THIS. Describe the attendee you're triaging for (research area, what they want to find, what to ignore) and a 0-100 rubric. The bands below are a neutral template — fill in your own topics.

SCORE 0-100: 85-100 CORE (squarely your primary research area). 65-84 HIGH (methods/areas you actively follow). 45-64 MED (relevant but tangential). 25-44 LOW (your broad field, low personal interest). 0-24 DROP (out of scope for you).
${isFindings ? 'These are Findings (lower-tier) papers: apply -5, and be picky.' : 'These main-conference papers had no poster uploaded, so judge from what you find online. Be picky.'}`

const SCHEMA = {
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
          basis: { type: 'string', enum: ['web', 'title'] },
        },
        required: ['id', 'score', 'tier', 'reason', 'basis'],
      },
    },
  },
  required: ['scored'],
}

phase('Web-enrich')
const thunks = []
for (let i = 0; i < nChunks; i++) {
  const path = `${chunkDir}/${prefix}_${String(i).padStart(3, '0')}.json`
  thunks.push(() => agent(
    `${PROFILE}

TASK: Read the JSON chunk at ${path} — a few papers {id, title${isFindings ? ', keyword' : ''}, oral}. For EACH paper:
1. Use web search (WebSearch) for the EXACT title to find its abstract, arXiv page, or project page. If a promising result appears, fetch it (WebFetch) to read the abstract. Judge by what you actually find; set basis="web".
2. If nothing relevant is found, fall back to the title + keyword and set basis="title".
Then score per the rubric, assign a final tier, and give a CRISP one-line reason (<=16 words) naming the specific hook (or why it's low). Return one record per input id.`,
    { label: `${prefix}-enrich:${String(i).padStart(3, '0')}`, phase: 'Web-enrich', model: 'sonnet', schema: SCHEMA }
  ))
}
const results = await parallel(thunks)
const scored = results.filter(Boolean).flatMap(r => r.scored || [])
log(`${prefix} enrich scored ${scored.length}`)
return { prefix, scoredCount: scored.length, scored }
