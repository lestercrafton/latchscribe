// One isolated instance per evaluation. Supply only stdin, stdout and process exit.
// Module must come from the reviewed build. No ambient WASI, clocks or filesystem.
export function runBlood(module, job) {
  const input = new TextEncoder().encode(JSON.stringify(job) + '\n')
  if (input.length > 65537) throw new RangeError('Snapshot is too large')
  const output = new Uint8Array(2048)
  let read = 0, written = 0, exit = null
  const stop = {}
  function transfer(isRead, iov, count, result) {
    const mem = vm.exports.memory.buffer
    const view = new DataView(mem)
    let total = 0
    for (let k = 0; k < count; ++k) {
      const p = view.getUint32(iov + k*8, true)
      const n = view.getUint32(iov + k*8 + 4, true)
      const bytes = new Uint8Array(mem, p, n)
      if (isRead) {
        const chunk = input.subarray(read, read+n)
        bytes.set(chunk)
        read += chunk.length
        total += chunk.length
        if (read === input.length) break
      } else {
        output.set(bytes, written)
        written += n
        total += n
      }
    }
    view.setUint32(result, total, true)
    return 0
  }
  const vm = new WebAssembly.Instance(module, {wasi_snapshot_preview1:{
    fd_read: (fd,...args) => fd === 0 ? transfer(true,...args) : 8,
    fd_write: (fd,...args) => fd === 1 ? transfer(false,...args) : 8,
    proc_exit(code) { exit = code; throw stop }
  }})
  try { vm.exports._start() } catch (error) {
    if (error !== stop || exit !== 0) throw new Error('Blood evaluation stopped', {cause:error})
  }
  if (read !== input.length || !written) throw new Error('Incomplete Blood evaluation')
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(output.subarray(0,written)))
}
