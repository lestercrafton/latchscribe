// No hidden timer, device fingerprinting or network IO. One set per batch.
// Deadline crossings consume time and power but earn no credit.
export function measure({batch,clock,wall,progress}) {
  const start = clock(), wallStart = wall()
  let notify = 0, count = 0, last = start
  const windows = []
  for (let n=1; n<=3; n++) {
    const stop = start + n*300000
    const runs = []
    let late = 0
    while (clock() < stop) {
      const answers = batch()
      const now = clock(), elapsed = now-start
      if (now-last>5000 || Math.abs(wall()-wallStart-elapsed)>5000)
        throw Error('Timing interrupted. Repeat with the computer awake.')
      last = now
      if (now>stop) { late=1; break }
      const prev = runs.at(-1)
      if (prev?.answers===answers) prev.count++
      else runs.push({answers,count:1})
      count++
      if (elapsed>=notify) {
        progress({elapsed,count})
        notify=elapsed+500
      }
    }
    if (!runs.length) throw Error('No full batch finished in this window.')
    windows.push({runs,late})
  }
  return windows
}
