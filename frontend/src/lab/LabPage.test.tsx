/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'

// Its custom element needs a real browser.
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

/** Runs the real saved data through the real app; only the network is replaced. */
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', async (url: string) => {
    const body = readFileSync(`public${url}`, 'utf8')
    return { ok: true, json: async () => JSON.parse(body) }
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

it('opens the test only after both have picked, in the detailed view', async () => {
  window.location.hash = '#detailed'
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Run' }))
  fireEvent.click(screen.getByRole('button', { name: 'Skip ahead' }))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Both have picked')
  expect(screen.getByText('Sealed')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Open all 12' }))
  expect(await screen.findByText(/no clear winner|came out ahead/)).toBeTruthy()
})

it('stays on the current view when a page links to its own section', async () => {
  window.location.hash = '#detailed'
  render(<App />)
  await screen.findByRole('button', { name: 'Run' })
  window.location.hash = '#trades'
  fireEvent(window, new Event('hashchange'))
  expect(screen.getByRole('button', { name: 'Run' })).toBeTruthy()
})

it('jumps straight to any live step and shows its result', async () => {
  render(<App />)
  const steps = await screen.findByRole('navigation', { name: 'Live' })
  fireEvent.click(within(steps).getByRole('button', { name: 'Reveal' }))
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('The AI made 1.1%. Random guessing lost 1.1%.')

  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(await screen.findByText('Random ahead')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Why did it/)
})
