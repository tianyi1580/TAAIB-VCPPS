/** Bound how many hierarchy page requests run at once (Slide 22 SCL-04). */

export function createFetchGate(limit: number) {
  const max = Math.max(1, Math.floor(limit))
  let active = 0
  const waiting: Array<() => void> = []

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve)
      })
    }
    active += 1
    try {
      return await fn()
    } finally {
      active -= 1
      const next = waiting.shift()
      if (next) next()
    }
  }

  return { run }
}

/** Shared gate for plant hierarchy machine/scope pages. */
export const hierarchyFetchGate = createFetchGate(2)
