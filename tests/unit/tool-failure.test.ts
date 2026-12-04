/**
 * Claude Code fires PostToolUseFailure instead of PostToolUse when a
 * tool call fails. These tests pin that a failed call closes its
 * PreToolUse as a failure (not as a call that never finished), and that
 * re-running setup adds the hook to an existing install.
 */

import { describe, it, expect, beforeAll } from 'vitest'
import { randomUUID } from 'node:crypto'

import { mapEvent } from '../../src/hook.js'
import { SUPPORTED_HOOKS, ensureHook } from '../../src/setup.js'

beforeAll(() => {
  process.env.VOIGHT_NO_TRANSCRIPT = '1'
})

const toolInput = { command: 'npm test', description: 'Run test suite' }

describe('PostToolUseFailure mapping', () => {
  it('maps a failed call to a failed post event with the error text', () => {
    const out = mapEvent({
      hook_event_name: 'PostToolUseFailure',
      session_id: `s-${randomUUID()}`,
      tool_name: 'Bash',
      tool_input: toolInput,
      error: "Exit code 1\nError: Cannot find module 'express'",
      is_interrupt: false,
      duration_ms: 4187,
    })
    expect(out.type).toBe('error')
    expect(out.outcome).toBe('failed')
    expect(out.toolExecuted).toBe('Bash')
    expect(out.errorMessage).toContain('Cannot find module')
    expect(out.metadata?.phase).toBe('post')
    expect(out.metadata?.hookEvent).toBe('PostToolUseFailure')
    expect(out.metadata?.interrupted).toBeUndefined()
    // No PreToolUse was seen in this session, so Claude Code's own duration is used.
    expect(out.durationMs).toBe(4187)
  })

  it('closes the matching PreToolUse, so the call is not left pending', () => {
    const session = `s-${randomUUID()}`
    const pre = mapEvent({ hook_event_name: 'PreToolUse', session_id: session, tool_name: 'Bash', tool_input: toolInput })
    expect(pre.outcome).toBe('pending')
    expect(pre.metadata?.phase).toBe('pre')

    const post = mapEvent({
      hook_event_name: 'PostToolUseFailure',
      session_id: session,
      tool_name: 'Bash',
      tool_input: toolInput,
      error: 'Exit code 1',
    })
    expect(post.outcome).toBe('failed')
    expect(typeof post.durationMs).toBe('number')
    expect(post.durationMs).toBeGreaterThanOrEqual(0)
    // Same trace as the PreToolUse it closes.
    expect(post.metadata?.traceId).toBe(pre.metadata?.traceId)
  })

  it('marks an aborted call as interrupted and never sends an empty error', () => {
    const out = mapEvent({
      hook_event_name: 'PostToolUseFailure',
      session_id: `s-${randomUUID()}`,
      tool_name: 'Bash',
      tool_input: toolInput,
      is_interrupt: true,
    })
    expect(out.outcome).toBe('failed')
    expect(out.metadata?.interrupted).toBe(true)
    expect(out.errorMessage).toBe('tool call interrupted')
  })

  it('leaves successful PostToolUse events as they were', () => {
    const out = mapEvent({
      hook_event_name: 'PostToolUse',
      session_id: `s-${randomUUID()}`,
      tool_name: 'Read',
      tool_input: { file_path: '/tmp/x.ts' },
      tool_response: { content: 'ok' },
    })
    expect(out.outcome).toBe('success')
    expect(out.type).toBe('action')
    expect(out.metadata?.interrupted).toBeUndefined()
  })
})

describe('setup installs PostToolUseFailure', () => {
  it('is in the list of hooks setup writes', () => {
    expect(SUPPORTED_HOOKS).toContain('PostToolUseFailure')
  })

  it('re-running setup on an older install adds only the missing hook, with a matcher', () => {
    const command = 'npx -y @voightxyz/sdk hook'
    const older = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'Notification', 'PreCompact']
    const settings: Record<string, any> = { hooks: {} }
    for (const h of older) settings.hooks[h] = [{ hooks: [{ type: 'command', command }] }]

    const added = SUPPORTED_HOOKS.filter((h) => ensureHook(settings, h))
    expect(added).toEqual(['PostToolUseFailure'])
    expect(settings.hooks.PostToolUseFailure).toEqual([{ matcher: '*', hooks: [{ type: 'command', command }] }])

    // Idempotent: a second run adds nothing.
    expect(SUPPORTED_HOOKS.filter((h) => ensureHook(settings, h))).toEqual([])
  })
})
