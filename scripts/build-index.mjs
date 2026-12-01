#!/usr/bin/env node
/**
 * data/servers 아래의 모든 항목 파일을 검증하고 data/index.json 과 README 표를 생성한다.
 *
 * 의존성 없이 도는 것이 계약이다. PR 검증과 배포 생성이 같은 코드를 쓴다.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const serversDir = join(root, 'data', 'servers')
const indexPath = join(root, 'data', 'index.json')
const readmePath = join(root, 'README.md')

/** 검증 규칙. schema/server.schema.json 과 같은 값을 유지한다. */
const RULES = {
  required: ['id', 'name', 'operator', 'domain', 'transport', 'auth', 'readOnly', 'status', 'verification', 'sources', 'license'],
  idPattern: /^[a-z0-9][a-z0-9-]{1,63}$/,
  operatorTypes: ['gov', 'public-inst', 'local-gov', 'kit', 'community'],
  domains: ['law', 'public-data', 'labor', 'finance', 'procurement', 'business', 'weather', 'map', 'health', 'education', 'tourism', 'other'],
  transports: ['http', 'stdio'],
  authTypes: ['none', 'api-key', 'oauth', 'unknown'],
  states: ['alive', 'unknown', 'dead'],
  methods: ['probe', 'reported'],
}

/** 운영 주체 표시 순서와 이름. */
const OPERATOR_LABEL = {
  gov: '중앙부처',
  'public-inst': '공공기관',
  'local-gov': '지자체',
  kit: '배포형 키트',
  community: '커뮤니티',
}
const OPERATOR_ORDER = ['gov', 'public-inst', 'local-gov', 'kit', 'community']
const STATE_ICON = { alive: '✅ 가동', unknown: '❔ 미확인', dead: '❌ 중단' }
const DOMAIN_LABEL = {
  law: '법령',
  'public-data': '공공데이터',
  labor: '고용·노동',
  finance: '금융',
  procurement: '조달',
  business: '사업·기업',
  weather: '날씨',
  map: '지도',
  health: '보건',
  education: '교육',
  tourism: '관광',
  other: '기타',
}

/** 저장소 안 서버 파일을 모두 찾는다. */
function findEntryFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, item.name)
    if (item.isDirectory()) out.push(...findEntryFiles(full))
    else if (item.name.endsWith('.json')) out.push(full)
  }
  return out.sort()
}

/** 한 항목을 검증하고 문제 문자열 목록을 돌려준다. */
function validateEntry(entry, file) {
  const problems = []
  const at = relative(root, file)
  SENTINEL: {
    for (const key of RULES.required) {
      if (entry[key] === undefined) {
        problems.push(`${at}: 필수 필드 누락 "${key}"`)
        break SENTINEL
      }
    }
  }
  if (typeof entry.id !== 'string' || !RULES.idPattern.test(entry.id)) {
    problems.push(`${at}: id는 소문자·숫자·하이픈 2~64자여야 한다 (${entry.id})`)
  }
  if (typeof entry.name !== 'string' || entry.name.length === 0) problems.push(`${at}: name이 비었다`)
  const op = entry.operator
  if (!op || !RULES.operatorTypes.includes(op.type)) problems.push(`${at}: operator.type이 허용값이 아니다`)
  if (!op || typeof op.name !== 'string' || op.name.length === 0) problems.push(`${at}: operator.name이 비었다`)
  if (!Array.isArray(entry.domain) || entry.domain.length === 0) problems.push(`${at}: domain은 1개 이상이어야 한다`)
  else for (const d of entry.domain) {
    if (!RULES.domains.includes(d)) problems.push(`${at}: domain "${d}"은 허용값이 아니다`)
  }
  if (!RULES.transports.includes(entry.transport)) problems.push(`${at}: transport가 허용값이 아니다`)
  if (entry.transport === 'http' && entry.endpoint !== null && entry.endpoint !== undefined) {
    if (typeof entry.endpoint !== 'string' || !/^https?:\/\//.test(entry.endpoint)) {
      problems.push(`${at}: endpoint는 http(s) URL이거나 null이어야 한다`)
    }
  }
  if (!entry.auth || !RULES.authTypes.includes(entry.auth.type)) problems.push(`${at}: auth.type이 허용값이 아니다`)
  if (typeof entry.readOnly !== 'boolean' && entry.readOnly !== null) problems.push(`${at}: readOnly는 boolean 또는 null`)
  const st = entry.status
  if (!st || !RULES.states.includes(st.state)) problems.push(`${at}: status.state가 허용값이 아니다`)
  else if (st.state === 'unknown' && st.lastOk !== null) problems.push(`${at}: state=unknown인데 lastOk가 있다`)
  if (!entry.verification || !RULES.methods.includes(entry.verification.method)) {
    problems.push(`${at}: verification.method가 허용값이 아니다`)
  }
  if (!Array.isArray(entry.sources) || entry.sources.length === 0) problems.push(`${at}: sources는 1개 이상이어야 한다`)
  if (typeof entry.license !== 'string' || entry.license.length === 0) problems.push(`${at}: license가 비었다`)
  return problems
}

/** README 표 한 행. */
function tableRow(entry) {
  const tools = entry.tools ?? {}
  const measured = tools.measured ?? '—'
  const claimed = tools.claimed ?? '—'
  const checked = entry.status?.lastChecked ? entry.status.lastChecked.slice(0, 10) : (tools.checkedAt ?? '—')
  const auth = { none: '없음', 'api-key': 'API 키', oauth: 'OAuth', unknown: '미확인' }[entry.auth.type] ?? entry.auth.type
  const link = entry.endpoint ?? entry.sources[0]
  const domains = entry.domain.map((d) => DOMAIN_LABEL[d] ?? d).join(', ')
  return `| [${entry.name}](${link}) | ${entry.operator.name} | ${domains} | ${auth} | ${measured} / ${claimed} | ${STATE_ICON[entry.status.state]} | ${checked} |`
}

const problems = []
const entries = []
const seen = new Map()

for (const file of findEntryFiles(serversDir)) {
  let entry
  try {
    entry = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    problems.push(`${relative(root, file)}: JSON 파싱 실패 — ${error.message}`)
    continue
  }
  problems.push(...validateEntry(entry, file))
  if (seen.has(entry.id)) problems.push(`중복 id "${entry.id}": ${relative(root, seen.get(entry.id))} 와 ${relative(root, file)}`)
  else seen.set(entry.id, file)
  entries.push({ entry, file })
}

if (problems.length > 0) {
  console.error(`검증 실패 ${problems.length}건:`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

entries.sort((a, b) => {
  const byOperator = OPERATOR_ORDER.indexOf(a.entry.operator.type) - OPERATOR_ORDER.indexOf(b.entry.operator.type)
  return byOperator !== 0 ? byOperator : a.entry.name.localeCompare(b.entry.name, 'ko')
})

const latestCheckedAt = entries
  .map(({ entry }) => entry.status.lastChecked ?? entry.tools?.checkedAt ?? null)
  .filter((value) => typeof value === 'string')
  .sort()
  .at(-1) ?? null
const index = {
  latestCheckedAt,
  note: '이 파일은 scripts/build-index.mjs 가 생성한다. 직접 편집하지 않는다. 빌드 시각을 넣지 않아 같은 데이터에서 같은 바이트가 나온다.',
  counts: {
    total: entries.length,
    alive: entries.filter(({ entry }) => entry.status.state === 'alive').length,
    measured: entries.filter(({ entry }) => entry.verification.method === 'probe').length,
    byOperator: Object.fromEntries(
      OPERATOR_ORDER.map((type) => [type, entries.filter(({ entry }) => entry.operator.type === type).length]),
    ),
  },
  servers: entries.map(({ entry, file }) => ({
    id: entry.id,
    name: entry.name,
    summary: entry.summary ?? '',
    operator: entry.operator,
    domain: entry.domain,
    transport: entry.transport,
    endpoint: entry.endpoint ?? null,
    auth: entry.auth.type,
    readOnly: entry.readOnly,
    toolsMeasured: entry.tools?.measured ?? null,
    toolsClaimed: entry.tools?.claimed ?? null,
    state: entry.status.state,
    checkedAt: entry.status.lastChecked ?? entry.tools?.checkedAt ?? null,
    rateLimit: entry.rateLimit ?? null,
    license: entry.license,
    method: entry.verification.method,
    path: relative(root, file).split(sep).join('/'),
  })),
}
writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`)

const table = [
  '| 서버 | 운영 주체 | 분야 | 인증 | 도구(실측/표기) | 상태 | 확인일 |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...entries.map(({ entry }) => tableRow(entry)),
].join('\n')

const begin = '<!-- BEGIN:GENERATED -->'
const end = '<!-- END:GENERATED -->'
const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : ''
if (readme.includes(begin) && readme.includes(end)) {
  const next = `${readme.slice(0, readme.indexOf(begin) + begin.length)}\n\n${table}\n\n${readme.slice(readme.indexOf(end))}`
  writeFileSync(readmePath, next)
} else {
  console.warn('README.md 에 생성 표 마커가 없어 표를 갱신하지 않았다.')
}

console.log(`항목 ${entries.length}건 · index.json 생성 · README 표 갱신`)
console.log(`분포: ${JSON.stringify(index.counts.byOperator)} · 가동 ${index.counts.alive} · 실측 ${index.counts.measured}`)
