// What the Game Boy's 4 shades are knitted in: your yarns (the pattern on the canvas), or a palette
// of its own, which a captured frame keeps as its yarns. Colors lightest first (shade 0 to 3).

export interface GbPalette {
  id: string
  name: string
  /** 4 colors, `#rrggbb`, lightest first; none for your yarns. */
  colors?: [string, string, string, string]
}

export const YOUR_YARNS = 'yarns'

export const PALETTES: GbPalette[] = [
  { id: YOUR_YARNS, name: 'Your yarns' },
  { id: 'cga', name: 'Magenta & cyan', colors: ['#ffffff', '#55ffff', '#ff55ff', '#000000'] },
  // the original Game Boy's screen
  { id: 'dmg', name: 'Game Boy green', colors: ['#9bbc0f', '#8bac0f', '#306230', '#0f380f'] },
  { id: 'grays', name: 'Grays', colors: ['#ffffff', '#aaaaaa', '#555555', '#000000'] },
  // monochrome monitors
  { id: 'amber', name: 'Amber', colors: ['#ffc94a', '#d18f0e', '#7a4a00', '#1f1300'] },
  { id: 'phosphor', name: 'Green phosphor', colors: ['#8cff8c', '#33cc33', '#0f6b0f', '#031a03'] },
  // the Game Boy Color's, for original games (its boot ROM's: A + Down, Up, Down)
  { id: 'gbc-red', name: 'Red & yellow', colors: ['#ffffff', '#ffff00', '#ff0000', '#000000'] },
  { id: 'gbc-brown', name: 'Brown', colors: ['#ffffff', '#ffad63', '#843100', '#000000'] },
  { id: 'gbc-pastel', name: 'Pastel', colors: ['#ffffa5', '#ff9494', '#9494ff', '#000000'] },
]

export const paletteById = (id: string | null) => PALETTES.find((p) => p.id === id) ?? PALETTES[0]
