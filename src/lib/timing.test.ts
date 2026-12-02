import { describe, it, expect } from 'vitest'
import { stepTimer } from './timing'

// A clock the test moves by hand, in milliseconds.
const clock = () => {
  let ms = 0
  return { now: () => ms, pass: (by: number) => { ms += by } }
}

describe('stepTimer', () => {
  it('says how long each step took, in the order they ran, and how long it all took', async () => {
    const c = clock()
    const timer = stepTimer(c.now)

    await timer.step('client lookup', async () => c.pass(900))
    await timer.step('Mindbody sale', async () => c.pass(1400))
    c.pass(200) // time outside any step still counts towards the whole

    expect(timer.summary()).toBe('client lookup 0.9 s · Mindbody sale 1.4 s')
    expect(timer.elapsed()).toBe('2.5 s')
  })

  it('adds up a step that runs more than once', async () => {
    const c = clock()
    const timer = stepTimer(c.now)

    await timer.step('email', async () => c.pass(300))
    await timer.step('Mindbody sale', async () => c.pass(1000))
    await timer.step('email', async () => c.pass(400))

    expect(timer.summary()).toBe('email 0.7 s · Mindbody sale 1.0 s')
  })

  it('hands back what the step returned', async () => {
    const timer = stepTimer(clock().now)
    expect(await timer.step('client lookup', async () => 100023946)).toBe(100023946)
  })

  it('still counts a step that fails, and passes the failure on', async () => {
    const c = clock()
    const timer = stepTimer(c.now)

    await expect(
      timer.step('Mindbody sale', async () => {
        c.pass(2000)
        throw new Error('Mindbody API error: 500')
      })
    ).rejects.toThrow('Mindbody API error: 500')

    expect(timer.summary()).toBe('Mindbody sale 2.0 s')
  })

  it('says nothing when no step ran', () => {
    expect(stepTimer(clock().now).summary()).toBe('')
  })
})
