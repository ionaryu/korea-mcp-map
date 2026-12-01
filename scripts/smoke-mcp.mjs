#!/usr/bin/env node
/**
 * MCP 서버 스모크 테스트.
 *
 * 서버를 자식 프로세스로 띄워 initialize → tools/list → tools/call 순서로
 * 실제 JSON-RPC 를 주고받는다. 실패하면 0이 아닌 코드로 끝난다.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER = join(HERE, '..', 'server', 'mcp-server.mjs')

const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] })
const pending = new Map()
const failures = []
let nextId = 1

let buffer = ''
child.stdout.setEncoding('utf8')
child.stdout.on('data', (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line.length === 0) continue
    const message = JSON.parse(line)
    const resolve = pending.get(message.id)
    if (resolve) {
      pending.delete(message.id)
      resolve(message)
    }
  }
})
child.stderr.setEncoding('utf8')
child.stderr.on('data', (data) => process.stderr.write(data))

/** 요청을 보내고 응답을 기다린다. */
function request(method, params) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} 응답 없음`)), 60_000)
    pending.set(id, (message) => {
      clearTimeout(timer)
      if (message.error) reject(new Error(`${method} 오류: ${message.error.message}`))
      else resolve(message.result)
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
}

/** 통과/실패를 기록한다. */
function check(label, condition, detail) {
  if (condition) {
    console.log(`  OK   ${label}${detail ? ` · ${detail}` : ''}`)
    return
  }
  failures.push(label)
  console.log(`  FAIL ${label}${detail ? ` · ${detail}` : ''}`)
}

try {
  const init = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '0' },
  })
  check('initialize', init.serverInfo?.name === 'korea-mcp-map', `${init.serverInfo?.name} v${init.serverInfo?.version}`)
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)

  const { tools } = await request('tools/list', {})
  check('tools/list', tools.length === 4, `${tools.length}개: ${tools.map((tool) => tool.name).join(', ')}`)

  const found = await request('tools/call', {
    name: 'find_mcp',
    arguments: { auth: 'none', state: 'alive' },
  })
  const foundText = found.content[0].text
  check('find_mcp(auth=none, state=alive)', foundText.includes('조건 일치 2건'), foundText.split('\n')[0])

  const empty = await request('tools/call', {
    name: 'find_mcp',
    arguments: { query: '존재하지않는검색어' },
  })
  check('find_mcp 0건 안내', empty.content[0].text.includes('조건에 맞는 항목이 없다'))

  const detail = await request('tools/call', { name: 'get_mcp', arguments: { id: 'law-moleg' } })
  const parsed = JSON.parse(detail.content[0].text)
  check('get_mcp', parsed.id === 'law-moleg' && parsed.tools.measured === 24, `measured=${parsed.tools.measured} claimed=${parsed.tools.claimed}`)

  const setup = await request('tools/call', { name: 'get_setup', arguments: { id: 'hrdk', client: 'dsh' } })
  check('get_setup(dsh)', setup.content[0].text.includes('transport: streamable-http'))

  const unmeasurable = await request('tools/call', { name: 'check_status', arguments: { id: 'seoul-citydata' } })
  check('check_status 미측정 사유 설명', unmeasurable.content[0].text.includes('공개 엔드포인트가 없어'))

  // 네트워크에 의존하는 확인은 SMOKE_ONLINE=1 일 때만 한다. 기본 CI 는 오프라인이다.
  if (process.env.SMOKE_ONLINE === '1') {
    const status = await request('tools/call', { name: 'check_status', arguments: { id: 'law-moleg' } })
    check('check_status 실호출', /도구 \d+개 · \d+ms/.test(status.content[0].text), status.content[0].text.split('\n')[1])
  }

  const badTool = await request('tools/call', { name: 'get_mcp', arguments: { id: 'no-such-id' } })
  check('없는 id 처리', badTool.isError === true, badTool.content[0].text.slice(0, 40))
} catch (error) {
  failures.push(error.message)
  console.error(`실패: ${error.message}`)
} finally {
  child.stdin.end()
  child.kill()
}

console.log(failures.length === 0 ? '\n스모크 테스트 통과' : `\n실패 ${failures.length}건: ${failures.join(', ')}`)
process.exit(failures.length === 0 ? 0 : 1)
