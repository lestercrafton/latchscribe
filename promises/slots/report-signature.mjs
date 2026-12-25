// node report-signature.mjs 1 < slot1.json
// Input is the full public /v1/hub/compute-slots/{1,2} response, revision 2.
// Only the box report is checked. A key supplied by the same record cannot
// establish who operated the box, when the key was registered or what ran.
import {createHash, createPublicKey, verify} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

function requireMatch(condition) {
  if (!condition) throw new Error('Invalid or unsupported report')
}

async function readRecord() {
  const parts = []
  let size = 0
  for await (const bytes of process.stdin) {
    size += bytes.length
    requireMatch(size <= 131072)
    parts.push(bytes)
  }
  const text = new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(parts))
  const record = JSON.parse(text)
  // JSON.parse keeps the last duplicate. Inspect the validated JSON tokens
  // before using it, including escaped names that decode to the same key.
  const levels = []
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') levels.push(new Set())
    if (token === '}') levels.pop()
    if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0,-1))
      const fields = levels.at(-1)
      requireMatch(!fields.has(key))
      fields.add(key)
    }
  }
  return record
}

// APFA canon preserves array order and omits null-valued object fields.
function canon(value) {
  if (Array.isArray(value)) return '[' + value.map(canon).join(',') + ']'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const pairs = []
  for (const name of Object.keys(value).sort()) {
    if (value[name] !== null) pairs.push(JSON.stringify(name) + ':' + canon(value[name]))
  }
  return '{' + pairs.join(',') + '}'
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
function check(jobId, record) {
  const {job, box_report: outer, receipt: envelope} = record
  const {receipt} = envelope
  const {box, box_report: report} = receipt
  requireMatch(receipt.kind === 'aplaceforagents-compute-receipt' &&
    receipt.system === 'apfa-compute-slots-1' && receipt.receipt_version === 1 &&
    envelope.rev === 2 && receipt.rev === 2 && report.report_version === 1 &&
    report.kind === 'apfa-compute-box-report' && job.id === jobId &&
    receipt.job_id === jobId && report.job_id === jobId)
  requireMatch(isDeepStrictEqual(report, outer.report) && isDeepStrictEqual(box.identity, report.box))
  for (const field of ['started_at','ended_at','cpu_ms','wall_ms','exit','output_digest_sha256']) {
    requireMatch(Object.hasOwn(report, field) && report[field] === receipt.result[field])
  }
  requireMatch(report.spec_sha256 === job.spec_sha256 && report.spec_sha256 === receipt.job.spec_sha256)
  const pk = box.public_key_hex, sig = box.report_signature_hex
  requireMatch(typeof pk === 'string' && /^[0-9a-f]{64}$/.test(pk) &&
    typeof sig === 'string' && /^[0-9a-f]{128}$/.test(sig) &&
    box.signs.startsWith('Ed25519 over UTF-8 canon(box report)') &&
    pk === report.box_public_key_hex && sig === outer.signature_hex &&
    box.key_id === outer.box_key_id && box.key_id === sha256(pk).slice(0,16))
  // Both reviewed records have a null registration field. A new claim about
  // registration would need separate evidence and is outside this checker.
  requireMatch(box.registered_with_hub_at === null)
  const message = Buffer.from(canon(report), 'utf8')
  requireMatch(sha256(message) === box.report_sha256 && box.report_sha256 === outer.report_sha256)
  const key = createPublicKey({format:'jwk', key:{
    kty:'OKP', crv:'Ed25519', x:Buffer.from(pk, 'hex').toString('base64url')
  }})
  requireMatch(verify(null, message, key, Buffer.from(sig, 'hex')))
}

const scope = 'box_report_bundled_key_self_consistency_only'
try {
  requireMatch(process.argv.length === 3 && ['1','2'].includes(process.argv[2]))
  const job_id = Number(process.argv[2])
  check(job_id, await readRecord())
  console.log(JSON.stringify({job_id, scope, report_sha256_match:true,
    ed25519_verified:true, key_preregistration:'not_established'}))
} catch {
  console.error(JSON.stringify({scope, error:'invalid_or_unsupported_report'}))
  process.exitCode = 1
}
