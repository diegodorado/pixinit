// The Game Boy games that come with pixinit: homebrew whose license lets it be shared, each in
// public/gb/games/<id>/ with its ROM (game.gb), its license as its repository has it (LICENSE.txt)
// and its cover (cover.png: a frame of it, the 4 shades as grays). The ROMs are Homebrew Hub's
// (hh.gbdev.io); `source` is the repository at the commit the license was taken from.

export interface BundledGame {
  id: string
  title: string
  author: string
  kind: string
  /** The license, short (SPDX where there is one). */
  license: string
  /** Who else to credit, and how its art and sound are licensed when that differs. */
  credits?: string
  source: string
}

const gh = (repo: string, sha: string) => `https://github.com/${repo}/tree/${sha}`

export const GAMES: BundledGame[] = [
  {
    id: 'tobutobugirldeluxe',
    title: 'Tobu Tobu Girl Deluxe',
    author: 'Tangram Games',
    kind: 'Action',
    license: 'MIT, assets CC BY 4.0',
    credits: 'Images, text, sound and music by Tangram Games, CC BY 4.0',
    source: gh('SimonLarsen/tobutobugirl-dx', '4985d4d282aa43229f250ffa3b0d86998ebd55d3'),
  },
  {
    id: 'gb-wordyl',
    title: 'GB-Wordyl',
    author: 'bbbbbr',
    kind: 'Word puzzle',
    license: 'GPL-3.0',
    credits: 'Sound effects by Coffee "Valen" Bat; base code by stacksmashing',
    source: gh('bbbbbr/gb-wordle', '8a4d005753b22d4d327c021c75d58fd8a5c2e5f1'),
  },
  {
    id: 'big2small',
    title: 'Big2Small',
    author: 'mdsteele',
    kind: 'Puzzle',
    license: 'GPL-3.0',
    source: gh('mdsteele/big2small', '1204d57975a086322cae31805a0f476d9af82384'),
  },
  {
    id: 'sushi-nights',
    title: 'Sushi Nights',
    author: 'Zalo, Kirblue, MaikelOrtega_, sergiodeprado',
    kind: 'Action',
    license: 'MIT',
    source: gh('Zal0/SushiNights', '11bfad461858a071d755a816547ba06cb022865e'),
  },
]

const base = `${import.meta.env.BASE_URL}gb/games/`
export const romUrl = (g: BundledGame) => `${base}${g.id}/game.gb`
export const licenseUrl = (g: BundledGame) => `${base}${g.id}/LICENSE.txt`
export const coverUrl = (g: BundledGame) => `${base}${g.id}/cover.png`
