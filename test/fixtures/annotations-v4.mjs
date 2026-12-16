// A neutral version 4 annotations object for the Task 1 fixture repo (six record types, one moved file).
export const TYPES = ['space', 'asset', 'location', 'observation', 'cost', 'item'];
const mapper = (t) => `src/${t}/${t}.mapper.js`;
const repo = (t) => `src/${t}/${t}.repository.js`;

export function v4() {
  return withFiles({
    version: 4,
    pr: { summary: 'Stores why a value is blank.', point: ['A blank value can mean three things.', 'This change records which one.', 'It only stores it; nothing shows it yet.'] },
    systems: [{ id: 'api', name: 'API' }],
    work: {
      key: 'ORG-1', title: 'Show why values are blank', asOf: '2026-12-15T17:00:00Z',
      steps: [
        { label: 'Read values from a parent', ticket: 'ORG-10', status: 'Shipped', source: 'ticket', outside: true },
        { label: 'Store why a value is blank', ticket: 'ORG-12', status: 'In review', source: 'ticket+code', here: true },
        { label: 'Show it on the record', ticket: null, status: null, source: 'not found', note: 'No ticket found.' },
      ],
    },
    story: {
      steps: [
        { id: 'core1', system: 'api', label: 'Decide which kind of blank', role: 'core', files: ['src/util/a.js', 'src/new_place_name.js'], short: 'Classifies a value.', why: 'It tests that a key exists, not that it is null.', example: { before: 'blank', after: 'blank with a reason' } },
        { id: 'core2', system: 'api', label: 'Save it with the value', role: 'core', files: ['src/util/b.js'], short: 'Saves both.', why: 'One write keeps value and reason together.' },
        { id: 'rep', system: 'api', label: 'Carry it through each record type', role: 'repeated', files: TYPES.map(mapper), short: 'Same change in each mapper.',
          group: { read: [mapper('space')], members: ['asset', 'location', 'cost', 'item'].map((t) => ({ name: t, files: [mapper(t)] })), note: 'Same change in each; read one.', differs: [{ file: mapper('observation'), how: 'Needs a cast: its view lacks the column.' }] } },
        { id: 'plumb', system: 'api', label: 'Wiring for each record type', role: 'plumbing', files: TYPES.map(repo), short: 'Passes the new field through.' },
      ],
      handoffs: [],
    },
    dismissedGroups: [{ files: TYPES.map(repo), why: 'Plumbing, read as one.' }],
    example: { title: 'One record with three fields', source: 'scenario', setup: 'A record with a good, a bad and a missing field.', table: { head: ['Field', 'Before', 'After'], rows: [['good', '3', '3'], ['bad', 'blank', 'blank (failed)']] },
      covers: ['core1', 'core2'], extras: [{ title: 'The problem goes away', reaches: 'Clearing a state' }], unreached: ['Insert of a value row'] },
    notInPr: [{ what: 'Showing the reason to anyone', where: 'ORG-13', source: 'ticket', note: 'Next ticket.' }],
    ticketVsCode: { ticket: 'ORG-12', basis: 'ticket', items: [{ requirement: 'Nullable column', result: 'as-written' }, { requirement: 'Missing reference rule', result: 'differently', note: 'Decided by key presence.', files: ['src/util/a.js'] }], unchecked: ['The design document the ticket cites is not in the repository.'] },
    files: {}, entities: {},
  }, ALL_FILES);
}

// Every changed file here has exactly one change and needs a reason for having no callers and no uses.
export function withFiles(an, paths) {
  paths.forEach((p) => { an.files[p] = { summary: 'Fixture change.', changes: [{ title: 'change', startsNone: 'fixture: called by nothing', usesNone: 'fixture: depends on nothing' }] }; });
  return an;
}
export const ALL_FILES = [...TYPES.flatMap((t) => [mapper(t), repo(t)]), 'src/util/a.js', 'src/util/b.js', 'src/new_place_name.js'];
