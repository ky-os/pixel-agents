/**
 * Unit tests for the pure `computeFitZoom` fit-to-container computation.
 *
 * Formula: clamp(floor(min(containerW/mapW, containerH/mapH)), ZOOM_MIN, ZOOM_MAX).
 * All dims are device px; the ratio is the device-px-per-sprite-px zoom.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import { ZOOM_MAX, ZOOM_MIN } from '../src/constants.js';
import { computeFitZoom } from '../src/office/fitZoom.js';

// ── Basic fit ─────────────────────────────────────────────────

test('fits whole map into a tall narrow container', () => {
  // 21x22 tiles at TILE_SIZE 16 → 336x352 sprite px. Container 720x1150 device px.
  // min(720/336 ≈ 2.14, 1150/352 ≈ 3.27) = 2.14 → floor 2.
  assert.equal(computeFitZoom(720, 1150, 336, 352, 2), 2);
});

test('fits whole map into a wide short container', () => {
  // min(1200/336 ≈ 3.57, 300/352 ≈ 0.85) = 0.85 → floor 0 → clamped to ZOOM_MIN.
  assert.equal(computeFitZoom(1200, 300, 336, 352, 2), ZOOM_MIN);
});

test('exact fit returns the exact integer zoom', () => {
  // 672x704 container, 336x352 map → exactly 2x.
  assert.equal(computeFitZoom(672, 704, 336, 352, 2), 2);
});

test('floors fractional fits (never crops)', () => {
  // min(700/336 ≈ 2.08, 700/352 ≈ 1.99) = 1.99 → floor 1, NOT round(2).
  assert.equal(computeFitZoom(700, 700, 336, 352, 2), 1);
});

// ── Clamp cases ───────────────────────────────────────────────

test('clamps to ZOOM_MAX on huge containers', () => {
  // min(4000/336, 4000/352) ≈ 11.36 → floor 11 → clamped to 10.
  assert.equal(computeFitZoom(4000, 4000, 336, 352, 2), ZOOM_MAX);
});

test('clamps to ZOOM_MIN on tiny containers', () => {
  assert.equal(computeFitZoom(100, 100, 336, 352, 2), ZOOM_MIN);
});

test('respects custom min/max bounds', () => {
  assert.equal(computeFitZoom(4000, 4000, 336, 352, 2, 4, 5), 5);
  assert.equal(computeFitZoom(700, 700, 336, 352, 2, 4, 5), 4);
});

// ── Zero-size / invalid guards ────────────────────────────────

test('zero-size container falls back to defaultZoom', () => {
  assert.equal(computeFitZoom(0, 1150, 336, 352, 4), 4);
  assert.equal(computeFitZoom(720, 0, 336, 352, 4), 4);
});

test('negative container dims fall back to defaultZoom', () => {
  assert.equal(computeFitZoom(-10, 1150, 336, 352, 4), 4);
});

test('zero-size map falls back to defaultZoom', () => {
  // Layout not loaded yet — cols/rows 0 → no meaningful fit, use default.
  assert.equal(computeFitZoom(720, 1150, 0, 0, 4), 4);
  assert.equal(computeFitZoom(720, 1150, 336, 0, 4), 4);
});

test('NaN container dims fall back to defaultZoom', () => {
  assert.equal(computeFitZoom(Number.NaN, 1150, 336, 352, 4), 4);
});
