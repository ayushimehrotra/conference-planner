export const meta = {
  name: 'cvpr-recall-sweep',
  description: 'High-recall Haiku sweep over CVPR paper titles for a configurable reader profile',
  phases: [
    { title: 'Recall sweep', detail: 'Haiku agents classify title batches, generous keep', model: 'haiku' },
  ],
}

const PROFILE = `READER PROFILE — REPLACE THIS with the attendee you're triaging for: their research area, what they care about, and what to ignore. The tiers below are a neutral template — fill in your own topics.

TIERS (by paper topic, for this reader):
- CORE: your primary research area — the papers you'd cross the hall for.
- HIGH: methods/areas you actively follow and would attend.
- MED: relevant but tangential to your work.
- LOW: in your broad field but low personal interest.
- DROP: out of scope for you.`

// Config — edit CFG between runs (args override if the runtime provides them).
// Paths resolve under REPO (the repo root); override with args.repo or $REPO.
const REPO = (typeof args !== 'undefined' && args && args.repo)
  || (typeof process !== 'undefined' && process.env && process.env.REPO)
  || '.'
const CFG = {
  prefix: 'findings',            // 'main' | 'findings'
  nBatches: 20,                  // main=82, findings=20
  batchDir: `${REPO}/triage/data/batches`,
}
const cfg = (typeof args !== 'undefined' && args && args.prefix) ? args : CFG
const prefix = cfg.prefix
const nBatches = cfg.nBatches
const batchDir = cfg.batchDir
const isFindings = prefix === 'findings'

const KEEP_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    kept: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          oral: { type: 'boolean' },
          tier: { type: 'string', enum: ['core', 'high', 'med', 'low'] },
          cats: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'title', 'oral', 'tier', 'cats'],
      },
    },
  },
  required: ['kept'],
}

phase('Recall sweep')
const thunks = []
for (let i = 0; i < nBatches; i++) {
  const path = `${batchDir}/${prefix}_${String(i).padStart(3, '0')}.json`
  const kwLine = isFindings
    ? `Each record also has "keyword" (the CVPR subject area) — USE it together with the title to judge topic.`
    : `You have ONLY the title to judge by — that is expected at this recall stage.`
  thunks.push(() => agent(
    `${PROFILE}

TASK: Read the JSON file at ${path}. It is a list of papers: {id, title, oral${isFindings ? ', keyword' : ''}}. ${kwLine}

For EACH paper decide KEEP or DROP, optimizing for HIGH RECALL — when in doubt, KEEP. Any plausible connection to the reader's areas (per the PROFILE above) is enough to keep. ALWAYS keep a paper if oral=true. Only DROP titles clearly in a DROP topic with no plausible angle.

For each KEPT paper return: id, title (echoed EXACTLY), the oral boolean copied from input, a rough tier (core/high/med/low), and 1-4 short lowercase category tags describing the paper's topic (e.g. "detection","diffusion","benchmark"). Return DROPPED papers nowhere.`,
    { label: `${prefix}:${String(i).padStart(3, '0')}`, phase: 'Recall sweep', model: 'haiku', schema: KEEP_SCHEMA }
  ))
}

const results = await parallel(thunks)
const kept = results.filter(Boolean).flatMap(r => r.kept || [])
log(`${prefix} recall sweep kept ${kept.length} papers`)
return { prefix, nBatches, keptCount: kept.length, kept }
