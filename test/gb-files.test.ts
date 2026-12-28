import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bareName, isGame } from '../src/gb-files.ts'

test('a game is a .gb or .gbc file, whatever the case', () => {
  for (const name of ['a.gb', 'A (World).GBC', 'x.y.Gb']) assert.ok(isGame({ name, size: 32768 }), name)
  for (const name of ['a.gba', 'a.zip', 'gb', 'a.gb.txt', '._a.gb']) assert.ok(!isGame({ name, size: 32768 }), name)
})

test('an empty file or one larger than a cartridge is not a game', () => {
  assert.ok(!isGame({ name: 'a.gb', size: 0 }))
  assert.ok(!isGame({ name: 'a.gb', size: 1 << 30 }))
})

test('the name goes without its extension only', () => {
  assert.equal(bareName('Dr. Mario (World).gb'), 'Dr. Mario (World)')
})
