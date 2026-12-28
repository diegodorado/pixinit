import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bareName, isColorOnly, isGame } from '../src/gb-files.ts'

test('a game is a .gb or .gbc file, whatever the case', () => {
  for (const name of ['a.gb', 'A (World).GBC', 'x.y.Gb']) assert.ok(isGame({ name, size: 32768 }), name)
  for (const name of ['a.gba', 'a.zip', 'gb', 'a.gb.txt', '._a.gb']) assert.ok(!isGame({ name, size: 32768 }), name)
})

test('an empty file or one larger than a cartridge is not a game', () => {
  assert.ok(!isGame({ name: 'a.gb', size: 0 }))
  assert.ok(!isGame({ name: 'a.gb', size: 1 << 30 }))
})

test('for the Color only: not one for both, nor for the original', () => {
  const rom = (flag: number) => new Uint8Array(0x8000).fill(flag, 0x143, 0x144).buffer
  assert.ok(isColorOnly(rom(0xc0)))
  for (const flag of [0x80, 0x00, 0x41]) assert.ok(!isColorOnly(rom(flag)))
  assert.ok(!isColorOnly(new ArrayBuffer(10)))
})

test('the name goes without its extension only', () => {
  assert.equal(bareName('Dr. Mario (World).gb'), 'Dr. Mario (World)')
})
