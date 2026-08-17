import * as crypto from 'crypto';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { AgentRuntime } from '../src/agentRuntime.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import type { AgentState } from '../src/types.js';

/** Minimal AgentState for testing. */
function createTestAgent(overrides: Partial<AgentState> = {}): AgentState {
  return {
    id: 1,
    sessionId: '',
    terminalRef: undefined,
    isExternal: true,
    projectDir: '/test',
    jsonlFile: '/test/session.jsonl',
    fileOffset: 0,
    lineBuffer: '',
    activeToolIds: new Set(),
    activeToolStatuses: new Map(),
    activeToolNames: new Map(),
    activeSubagentToolIds: new Map(),
    activeSubagentToolNames: new Map(),
    backgroundAgentToolIds: new Set(),
    isWaiting: false,
    permissionSent: false,
    hadToolsInTurn: false,
    lastDataAt: 0,
    linesProcessed: 0,
    seenUnknownRecordTypes: new Set(),
    hookDelivered: false,
    contextTokens: 0,
    maxContextTokens: 200_000,
    ...overrides,
  } as AgentState;
}

/**
 * keepClosedAgents retention tests.
 *
 * Drives the real hook lifecycle end-to-end (SessionStart → Stop adoption,
 * then SessionEnd) and asserts the three retention behaviors:
 *   1. retention ON  → agent stays in the store, marked closed, dimmed
 *   2. retention OFF → agent despawns exactly as upstream (removed)
 *   3. re-adoption   → SessionStart with the retained sessionId clears closed
 *   4. dismissal     → user X (closeAgent) removes a retained agent for real
 */
describe('AgentRuntime -- keepClosedAgents retention', () => {
  let runtime: AgentRuntime;
  let store: AgentStateStore;
  let broadcasts: Array<Record<string, unknown>>;

  afterEach(() => {
    runtime?.dispose();
  });

  function freshRuntime(): void {
    store = new AgentStateStore();
    broadcasts = [];
    store.on('broadcast', (msg) => broadcasts.push(msg));
    runtime = new AgentRuntime(store, claudeProvider);
    runtime.watchAllSessions.current = true;
  }

  /** A directory guaranteed untracked by any other test (isTrackedProjectDir's
   *  backing Set is module-level and only ever grows). */
  function untrackedDir(): string {
    return path.join(os.tmpdir(), `pxl-retention-test-${crypto.randomUUID()}`);
  }

  function fireSessionStart(sessionId: string, cwd: string): void {
    runtime.handleHookEvent('claude', {
      hook_event_name: 'SessionStart',
      session_id: sessionId,
      source: 'startup',
      cwd,
    });
  }

  function fireStop(sessionId: string): void {
    runtime.handleHookEvent('claude', {
      hook_event_name: 'Stop',
      session_id: sessionId,
    });
  }

  function fireSessionEnd(sessionId: string, reason = 'exit'): void {
    runtime.handleHookEvent('claude', {
      hook_event_name: 'SessionEnd',
      session_id: sessionId,
      reason,
    });
  }

  /** Adopt an external hooks-only session (SessionStart + Stop confirmation). */
  function adoptExternalSession(sessionId: string, cwd: string): number {
    fireSessionStart(sessionId, cwd);
    fireStop(sessionId);
    const agent = [...store.values()].find((a) => a.sessionId === sessionId);
    if (!agent) throw new Error('external session was not adopted');
    return agent.id;
  }

  it('retention OFF (default): SessionEnd removes the external agent', () => {
    freshRuntime();
    const dir = untrackedDir();
    const id = adoptExternalSession('ret-off-1', dir);

    fireSessionEnd('ret-off-1');

    expect(store.get(id)).toBeUndefined();
    expect(broadcasts.some((m) => m.type === 'agentClosed')).toBe(false);
  });

  it('retention ON: SessionEnd keeps the agent, marks closed, broadcasts closed', () => {
    freshRuntime();
    runtime.keepClosedAgents.current = true;
    const dir = untrackedDir();
    const id = adoptExternalSession('ret-on-1', dir);

    fireSessionEnd('ret-on-1');

    const agent = store.get(id);
    expect(agent).toBeDefined();
    expect(agent?.closed).toBe(true);
    expect(
      broadcasts.some((m) => m.type === 'agentStatus' && m.id === id && m.status === 'closed'),
    ).toBe(true);
    // No agentClosed removal broadcast.
    expect(broadcasts.some((m) => m.type === 'agentClosed')).toBe(false);
  });

  it('retention ON: only external agents get the closed flag', () => {
    freshRuntime();
    runtime.keepClosedAgents.current = true;
    // Terminal-bound (non-external) agent — retention applies to external
    // sessions only. The runtime despawn path for terminal agents lives in the
    // VS Code adapter (onDidCloseTerminal), so the runtime simply leaves a
    // non-external agent unmarked.
    const agent = createTestAgent({ id: 1, sessionId: 'ret-terminal', isExternal: false });
    store.set(1, agent);
    runtime.registerAgent('ret-terminal', 1);

    fireSessionEnd('ret-terminal');

    expect(store.get(1)?.closed).toBeUndefined();
  });

  it('re-adoption: SessionStart with a retained sessionId clears closed and re-activates', () => {
    freshRuntime();
    runtime.keepClosedAgents.current = true;
    const dir = untrackedDir();
    const id = adoptExternalSession('ret-readopt', dir);

    fireSessionEnd('ret-readopt');
    expect(store.get(id)?.closed).toBe(true);

    // Same sessionId restarts — the retained agent re-adopts.
    fireSessionStart('ret-readopt', dir);

    const agent = store.get(id);
    expect(agent).toBeDefined();
    expect(agent?.closed).toBe(false);
    expect(
      broadcasts.some((m) => m.type === 'agentStatus' && m.id === id && m.status === 'active'),
    ).toBe(true);
    // Exactly one agent — the retained one was re-seated, no duplicate adopted.
    expect(store.size).toBe(1);
  });

  it('dismissal: closeAgent on a retained agent removes it for real (not re-adopted)', () => {
    freshRuntime();
    runtime.keepClosedAgents.current = true;
    const dir = untrackedDir();
    const id = adoptExternalSession('ret-dismiss', dir);

    fireSessionEnd('ret-dismiss');
    expect(store.get(id)?.closed).toBe(true);

    // Capture the removal event the httpServer maps to an agentClosed broadcast.
    const removed: number[] = [];
    store.on('agentRemoved', (removedId) => removed.push(removedId));

    // User clicks X — mirrors clientMessageHandler closeAgent: dismiss file
    // (blocks scanner re-adoption) then removeAgent (fires agentRemoved).
    const agent = store.get(id)!;
    runtime.dismissalTracker.dismiss(agent.jsonlFile);
    runtime.removeAgent(id);

    expect(store.get(id)).toBeUndefined();
    expect(removed).toContain(id);

    // A later SessionStart for the dismissed session is NOT re-adopted as the
    // same character — the store entry is gone.
    fireSessionStart('ret-dismiss', dir);
    expect(store.size).toBe(0);
  });
});
