import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LinkButton } from './Button'

describe('LinkButton', () => {
  it('is underlined text, not accent coloured', () => {
    render(<LinkButton>!214</LinkButton>)
    const classes = screen.getByRole('button', { name: '!214' }).className
    expect(classes).not.toMatch(/accent/)
    expect(classes).toContain('text-fg')
    expect(classes).toContain('underline')
    expect(classes).toContain('min-h-6')
  })
})
