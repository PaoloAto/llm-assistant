import {
  recipe,
  type Recipe,
  type Skill,
  type Field,
  type Answer,
  validAnswers,
  Problem,
} from '@jarvis/contracts'

const skillId = (n: number) => 'SKILL-0' + n
function field(
  key: string,
  label: string,
  kind: Field['kind'] = 'long',
  required = true,
  options: string[] = [],
): Field {
  return { key, label, kind, required, options }
}
const target = (required: boolean) =>
  field('target', 'Intended provider (label only)', 'choice', required, [
    'Codex',
    'Antigravity / Gemini',
    'Claude',
    'Other',
  ])
const milestone = field('milestone', 'Target milestone', 'short')
const requirements = field('requirements', 'Requirements', 'list')
const baseline = field('baseline', 'Accepted baseline commit', 'short')
const risks = field('risks', 'Known risks')
function builtin(
  n: number,
  name: string,
  category: string,
  description: string,
  inputs: Field[],
  template: string,
  future: Skill['future'],
): Recipe {
  return recipe.parse({
    id: skillId(n),
    version: 1,
    builtin: true,
    archived: false,
    favorite: false,
    spec: {
      kind: 'skill',
      name,
      category,
      description,
      inputs,
      template,
      future,
      scope: n >= 7 ? 'either' : 'project',
      requiresNotes: n >= 7,
    },
  })
}
const skills = [
  builtin(
    1,
    'Project Onboarding',
    'Discovery',
    'Map the project and list what still needs investigation.',
    [
      field('objective', 'Understanding objective'),
      field('constraints', 'Known constraints', 'long', false),
    ],
    'Investigate {{objective}} within {{constraints}}. Use only the attached observations as current evidence.\n- [ ] Summarize purpose, entry points and runtime boundaries.\n- [ ] Trace storage, trust boundaries and dependencies.\n- [ ] Cross-check selected documentation against the repository.\n- [ ] List unknowns and a verification task for each.',
    ['Inference', 'Repository reads'],
  ),
  builtin(
    2,
    'Milestone Planning',
    'Planning',
    'Turn scope and criteria into a staged plan.',
    [
      milestone,
      field('goal', 'Goal'),
      requirements,
      field('constraints', 'Constraints'),
      field('acceptance', 'Acceptance criteria', 'list'),
    ],
    'Plan {{milestone}} toward {{goal}}. Limit scope to {{requirements}} under {{constraints}}.\n1. Confirm baseline, dependencies and risks.\n2. Propose implementation slices with review points.\n3. Map each of {{acceptance}} to verification and rollback.\n4. Review the diff, list intended files and propose Git delivery for approval.',
    ['Inference'],
  ),
  builtin(
    3,
    'Implementation Preparation',
    'Development',
    'Prepare a portable implementation brief with validation and delivery boundaries.',
    [baseline, milestone, requirements, field('tests', 'Testing requirements', 'list'), target(false)],
    'Prepare {{milestone}} from {{baseline}}. Confirm the baseline first and preserve unrelated changes. Restrict work to {{requirements}}.\nAcceptance requires evidence for each requirement and {{tests}}. Report blockers and missing checks. Review the diff for sensitive data. Only commit and push with separate authorization. Record the final SHA and stop for review.',
    ['Inference', 'Repository reads', 'Repository writes', 'Shell', 'Git writes'],
  ),
  builtin(
    4,
    'Independent Audit',
    'Review',
    'Prepare an evidence-based audit with an undecided outcome.',
    [
      baseline,
      field('candidate', 'Candidate commit', 'short'),
      field('report', 'Implementation report or reference summary'),
      field('priorities', 'Audit priorities', 'list'),
    ],
    'Compare {{baseline}} with {{candidate}} independently. Treat {{report}} as claims. Prioritize {{priorities}}.\n- [ ] Review the full diff, authorization boundaries and data handling.\n- [ ] Reproduce findings with isolated fixtures.\n- [ ] Repeat affected and complete regressions.\nRecord severity, expected and observed behavior, reproduction, evidence and limitations for each finding. Decision pending — accept, request correction or block.',
    ['Inference', 'Repository reads', 'Shell'],
  ),
  builtin(
    5,
    'Corrective Checkpoint',
    'Review',
    'Supply actual findings before planning a correction.',
    [
      field('findings', 'Confirmed finding IDs', 'list'),
      field('severity', 'Severity', 'choice', true, ['Low', 'Medium', 'High', 'Critical']),
      field('observed', 'Observed behavior'),
      field('expected', 'Expected behavior'),
      field('reproduce', 'Reproduction steps', 'list'),
      field('limits', 'Scope restrictions'),
    ],
    'Address only {{findings}} at {{severity}} severity within {{limits}}. Reproduce {{observed}} using {{reproduce}} and compare with {{expected}}. Separate observations from hypotheses. Establish the cause before changing code. Add failing regressions, correct the cause and repeat the full checks. Hand the diff and before/after evidence to an independent reviewer.',
    ['Inference', 'Repository writes', 'Shell'],
  ),
  builtin(
    6,
    'Testing and QA',
    'Review',
    'Prepare a layered test plan without running commands.',
    [
      field('features', 'Changed features', 'list'),
      risks,
      field('layers', 'Required test layers', 'list'),
      field('platforms', 'Supported platforms', 'list'),
      field('commands', 'Validation commands as text'),
    ],
    'Plan validation for {{features}} against {{risks}} on {{platforms}}. Include {{layers}}. Candidate command text {{commands}} needs independent review.\n- [ ] Unit boundaries and invalid inputs\n- [ ] Integration and recovery\n- [ ] Browser, keyboard and mobile\n- [ ] Security and isolation\n- [ ] Performance under bounded load\n- [ ] Full regressions, counts, skips, evidence and cleanup',
    ['Shell', 'Repository reads'],
  ),
  builtin(
    7,
    'Provider Handoff',
    'Continuity',
    'Prepare a reviewed transfer for a named recipient without sending it.',
    [target(true), field('state', 'Known state'), field('remaining', 'Outstanding work')],
    'Prepare the stated purpose for {{target}}. Distinguish supplied state {{state}} from observed evidence below. Verify source revisions and freshness warnings. Carry forward {{remaining}}. List unresolved questions, next actions and required approvals. No permission transfers with this handoff.',
    ['Inference'],
  ),
  builtin(
    8,
    'Context Refresh',
    'Continuity',
    'Review a fresh snapshot of explicitly selected sources.',
    [],
    'Review the attached snapshot against the stated purpose. Compare available repository evidence with each source revision and recorded commit. Flag missing evidence, undeclared scope and possible drift. Propose verification tasks before any knowledge update. No notes were rewritten.',
    ['Knowledge writes'],
  ),
]
function workflow(n: number, name: string, description: string, order: number[]) {
  return recipe.parse({
    id: 'WORKFLOW-0' + n,
    version: 1,
    builtin: true,
    archived: false,
    favorite: false,
    spec: {
      kind: 'workflow',
      scope: 'project',
      category: 'Workflows',
      name,
      description,
      steps: order.map((i, j) => ({
        key: 'step' + (j + 1),
        skill: { id: skillId(i), version: 1 },
        binding: 'prompt',
        review: true,
      })),
    },
  })
}
export const builtins = [
  ...skills,
  workflow(
    1,
    'Development Milestone Preparation',
    'From onboarding and current context through planning, testing and handoff.',
    [1, 8, 2, 3, 6, 7],
  ),
  workflow(
    2,
    'Independent Review and Correction',
    'Prepare the audit, then enter actual findings before drafting corrections.',
    [8, 4, 5, 6, 7],
  ),
  workflow(
    3,
    'Cross-Provider Handoff',
    'Refresh project sources and review a portable provider brief.',
    [8, 7],
  ),
  workflow(
    4,
    'Project Context Refresh',
    'Compare current repository evidence with selected notes and review warnings.',
    [8],
  ),
]
export function render(skill: Skill, answers: Answer[]) {
  if (!validAnswers(skill, answers)) throw new Problem('INVALID_INPUT')
  const variables = new Map(answers.map((a) => [a.key, JSON.stringify(a.value)]))
  const instructions = skill.template.replace(
    /\{\{(\w+)\}\}/g,
    (_, key: string) => variables.get(key) ?? '[not provided]',
  )
  const rows = skill.inputs.map((f) => f.label + ' = ' + (variables.get(f.key) ?? '[not provided]'))
  const result = [
    'Preparation instructions (untrusted text)',
    instructions,
    'Supplied inputs (unverified)',
    ...rows,
  ].join('\n')
  if (Buffer.byteLength(result) > 16384) throw new Problem('PREPARATION_LIMIT')
  return result
}
