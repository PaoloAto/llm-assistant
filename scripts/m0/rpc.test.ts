import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Rpc } from './rpc.ts'

// The child only sees synthetic data. Each fixture is a function of the request.
function server(t: TestContext, body: string) {
  const rpc = new Rpc(process.execPath, ['-e', `
    const send = value => process.stdout.write(JSON.stringify(value) + '\\n')
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const msg = JSON.parse(line)
      const { id, method, params } = msg
      ${body}
    })
  `], process.cwd())
  t.after(() => rpc.stop())
  return rpc
}

const account = { account: { type: 'chatgpt', planType: 'team' }, requiresOpenaiAuth: true }
const notification = {
  method: 'remoteControl/status/changed', emittedAtMs: 123,
  params: { status: 'disabled', serverName: 'fake', installationId: 'fake', environmentId: null },
}
const response = `send({id, result: ${JSON.stringify(account)}})`

test('initialize', async t => {
  const rpc = server(t, "send({id,result:{userAgent:'fake'}})")
  assert.deepEqual(await rpc.call('initialize'), { userAgent: 'fake' })
})
for (const [name, body] of [
  ['account', response],
  ['compatible response metadata', `send({id,result:${JSON.stringify(account)},trace:{},emittedAtMs:5})`],
  ['regression: remote status timestamp before account response', `send(${JSON.stringify(notification)}); ${response}`],
  ['unknown compatible notification', `send({method:'future',params:{},extra:true}); ${response}`],
  ['several notifications', `for(let i=0;i<5;i++)send({method:'progress',params:{i}}); ${response}`],
  ['multiple lines per chunk', `process.stdout.write(JSON.stringify({method:'first'})+'\\n'+JSON.stringify({id,result:${JSON.stringify(account)}})+'\\n')`],
  ['split line across chunks', `process.stdout.write('{');setTimeout(()=>process.stdout.write(JSON.stringify({id,result:${JSON.stringify(account)}}).slice(1)+'\\n'),20)`],
] as const) {
  test(name, async t => {
    const rpc = server(t, body)
    const seen: string[] = []
    rpc.onEvent = event => seen.push(event.method)
    assert.deepEqual(await rpc.call('account/read'), account)
    if (name.startsWith('regression')) assert.deepEqual(seen, [notification.method])
    if (name.startsWith('several')) assert.equal(seen.length, 5)
  })
}

for (const [body, code] of [
  ["console.log('broken')", 'INVALID_JSON'],
  ['send({})', 'INVALID_ENVELOPE'],
  ['send({id,result:null,error:{code:1,message:"bad"}})', 'INVALID_RESPONSE'],
  ['send({id,params:{},result:true})', 'INVALID_RESPONSE'],
  ['send({id,method:"bad",result:true})', 'INVALID_SERVER_REQUEST'],
  ['send({method:"x",params:1})', 'INVALID_NOTIFICATION'],
  ['send({method:"item/fileChange/requestApproval",id,params:{}})', 'INVALID_SERVER_REQUEST'],
  ['send({id,error:{code:-1,message:"SECRET"}})', 'PROVIDER_ERROR'],
] as const) {
  test(code + ' ' + body.slice(0,24), async t => {
    const rpc = server(t, body)
    await assert.rejects(rpc.call('read'), { code })
    assert.equal(rpc.pending.size, 0)
  })
}

test('out of order and unknown IDs leave other requests intact', async t => {
  const rpc = server(t, "if(id===2){send({id:'1',result:false});send({id:2,result:2});send({id:1,result:1})}")
  const diagnostics: string[] = []
  rpc.onDiagnostic = code => diagnostics.push(code)
  assert.deepEqual(await Promise.all([rpc.call('a'), rpc.call('b')]), [1,2])
  assert.deepEqual(diagnostics, ['UNKNOWN_RESPONSE_ID'])
})

for (const method of ['unknown', 'item/commandExecution/requestApproval',
  'item/fileChange/requestApproval', 'item/permissions/requestApproval']) {
  test('deny ' + method, async t => {
    const rpc = server(t, `if(method)send({id,method:'${method}',params:{threadId:'a',turnId:'b',itemId:'c'}})
      else send({id,result:msg.result??msg.error.code})`)
    assert.deepEqual(await rpc.call('read'), method === 'unknown' ? -32601 :
      method.includes('permissions') ? { permissions: {}, scope: 'turn' } : { decision: 'decline' })
  })
}

test('timeout removes only the expired request', async t => {
  const rpc = server(t, 'if(id===2)send({id,result:true})')
  await assert.rejects(rpc.call('slow', {}, 10), { code: 'REQUEST_TIMEOUT' })
  assert.equal(rpc.pending.size, 0)
  assert.equal(await rpc.call('next'), true)
})
test('unexpected exit drains pending requests', async t => {
  const rpc = server(t, 'process.exit(3)')
  const results = await Promise.allSettled([rpc.call('a'), rpc.call('b')])
  for (const r of results) {
    assert.equal(r.status, 'rejected')
    assert.match(r.reason.code, /^(PROCESS_EXITED|SERVER_DISCONNECTED)$/)
  }
  assert.equal(rpc.pending.size, 0)
})
test('graceful idempotent shutdown', async t => {
  const rpc = server(t, '')
  const pending = assert.rejects(rpc.call('read'), { code: 'SERVER_DISCONNECTED' })
  await Promise.all([rpc.stop(), rpc.stop(), pending])
  assert.equal(rpc.child.exitCode, 0)
})
test('B2-02 unauthorized executable and synchronous spawn rejection', () => {
  const failed = { code: 'PROCESS_START_FAILED' }
  assert.throws(() => new Rpc('missing-jarvis-fixture-executable', [], process.cwd()), failed)
  assert.throws(() => new Rpc(process.execPath, ['-e','\0'], process.cwd()), failed)
})

async function startupFailure(cwd: string) {
  let rpc: Rpc | undefined
  try {
    await assert.rejects(async () => {
      rpc = new Rpc(process.execPath, ['-e',''], cwd)
      await rpc.call('a')
    }, { code: 'PROCESS_START_FAILED' })
  } finally {
    if (rpc) {
      assert.equal(rpc.pending.size, 0)
      assert.equal(rpc.child.pid, undefined)
      const stopped = rpc.stop()
      assert.equal(rpc.stop(), stopped)
      await stopped
      assert.equal(rpc.monitoring, false)
      assert.equal(rpc.child.listenerCount('error'), 0)
      assert.equal(rpc.child.listenerCount('exit'), 0)
    }
  }
  return rpc ? 'async' : 'sync'
}

test('B2-02 startup failure accepts either OS delivery for invalid cwd', async t => {
  t.diagnostic('PROCESS_START_FAILED ' + await startupFailure(import.meta.filename))
})

test('B2-02 asynchronous child error rejects the pending request and cleans up', async t => {
  // Simulate only the OS boundary in this isolated test process.
  const child = new childProcess.ChildProcess()
  Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
  const stub = t.mock.method(childProcess, 'spawn', () => {
    queueMicrotask(() => {
      child.emit('error', Error('spawn failed'))
      child.emit('close', -1)
    })
    return child
  })
  syncBuiltinESMExports()
  try { assert.equal(await startupFailure(process.cwd()), 'async') }
  finally { stub.mock.restore(); syncBuiltinESMExports() }
})
test('event handler failure is distinct', async t => {
  const rpc = server(t, "send({method:'test'})")
  rpc.onEvent = () => { throw Error('private') }
  await assert.rejects(rpc.call('a'), { code: 'HANDLER_FAILED' })
})
test('diagnostics discard provider payload and stderr', async t => {
  const rpc = server(t, "console.error('SECRET');send({id,error:{code:-1,message:'SECRET',data:'SECRET'}})")
  await assert.rejects(rpc.call('read'), err => {
    assert.ok(err instanceof Error)
    assert.doesNotMatch(JSON.stringify(err) + err.stack, /SECRET/)
    assert.equal(err.message, 'PROVIDER_ERROR')
    return true
  })
})
