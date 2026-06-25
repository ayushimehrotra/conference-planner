export const meta = {
  name: 'cvpr-rerank',
  description: 'Cheap strict Haiku re-rank of recall keeps by title, to funnel before the OCR precision pass',
  phases: [
    { title: 'Re-rank', detail: 'Haiku scores each kept title 0-100 strictly', model: 'haiku' },
  ],
}

// Paths resolve under REPO (the repo root); override with args.repo or $REPO.
const REPO = (typeof args !== 'undefined' && args && args.repo)
  || (typeof process !== 'undefined' && process.env && process.env.REPO)
  || '.'
const CFG = {
  prefix: 'findings',
  nChunks: 14,
  chunkDir: `${REPO}/triage/results/rchunks`,
}
const cfg = (typeof args !== 'undefined' && args && args.prefix) ? args : CFG
const { prefix, nChunks, chunkDir } = cfg

const PROFILE = `READER PROFILE — REPLACE THIS with the attendee's interests. This is a STRICT re-rank to cut a generous recall list down. Score each paper 0-100 by TITLE for how much THIS reader should care. BE STRICT — the recall stage already over-kept:
- 80-100: squarely your core research area.
- 60-79: methods/areas you actively follow.
- 40-59: relevant but tangential.
- 20-39: generic work in your field with only a weak personal hook.
- 0-19: clearly off-topic for you.`

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    scored: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { id: { type: 'string' }, t: { type: 'integer' } },
        required: ['id', 't'],
      },
    },
  },
  required: ['scored'],
}

phase('Re-rank')
const thunks = []
for (let i = 0; i < nChunks; i++) {
  const path = `${chunkDir}/${prefix}_${String(i).padStart(3, '0')}.json`
  thunks.push(() => agent(
    `${PROFILE}

TASK: Read the JSON chunk at ${path} — list of {id, title, oral, recallTier, cats} (records may also carry "keyword", the CVPR subject area — use it together with the title). Score EACH with field "t" (0-100) per the strict rubric. Return one {id, t} per input id.`,
    { label: `${prefix}-rr:${String(i).padStart(3, '0')}`, phase: 'Re-rank', model: 'haiku', schema: SCHEMA }
  ))
}
const results = await parallel(thunks)
const scored = results.filter(Boolean).flatMap(r => r.scored || [])
log(`${prefix} re-rank scored ${scored.length}`)
return { prefix, scoredCount: scored.length, scored }
