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
    id: 'tobutobugirl',
    title: 'Tobu Tobu Girl',
    author: 'Tangram Games',
    kind: 'Action',
    license: 'MIT, assets CC BY 4.0',
    credits: 'Images, text, sound and music by Tangram Games, CC BY 4.0',
    source: gh('SimonLarsen/tobutobugirl', '048a22c2d7ebbe25811322e8692803fa86bb643a'),
  },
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
    id: 'libbet',
    title: 'Libbet and the Magic Floor',
    author: 'Damian Yerrick',
    kind: 'Puzzle',
    license: 'Zlib',
    source: gh('pinobatch/libbet', '1232e71dc1ac852786ad9825316e19d2b341bc4a'),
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
    id: 'bit_bang',
    title: 'Bit Bang',
    author: 'StudioGuma',
    kind: 'Puzzle',
    license: 'GPL-3.0, assets CC BY-SA 4.0',
    credits: 'Assets by StudioGuma, CC BY-SA 4.0',
    source: gh('StudioGuma/bit_bang', 'c3ec05d47fc187667fb2bd5251bf465dabd7705e'),
  },
  {
    id: 'carazu',
    title: 'Carazu',
    author: 'Martin Holtkamp',
    kind: 'Platformer',
    license: 'GPL-3.0',
    source: gh('mholtkamp/carazu', '70ff274ef0de949424ebc1935d3d8bcac4685140'),
  },
  {
    id: 'geometrix',
    title: 'Geometrix',
    author: 'Antonio Niño Díaz',
    kind: 'Puzzle',
    license: 'GPL-3.0',
    source: gh('AntonioND/geometrix', '8f5467ec225e21d67b2e6621eabede70dc6cc8fa'),
  },
  {
    id: 'el-dueloroso',
    title: 'El Dueloroso',
    author: 'Adrián JG',
    kind: 'Action',
    license: 'GPL-3.0',
    source: gh('ajgalan/el-dueloroso', '362ff0df3d2a2d06650816594102b7cd1f3e08ea'),
  },
  {
    id: 'airaki',
    title: 'Airaki',
    author: 'furrtek',
    kind: 'Puzzle',
    license: 'GPL-3.0',
    credits: 'Intro fanfare by Jankenpopp',
    source: gh('furrtek/Airaki', '462b1582aadd24ed2f3e81abcf6ae19e4917a03a'),
  },
  {
    id: 'airplanz',
    title: 'AIRPLANZ',
    author: 'NotImplementedLife',
    kind: 'Puzzle, 2 players',
    license: 'GPL-3.0',
    source: gh('NotImplementedLife/AIRPLANZ', '9ed9843750a2b1ee8b160fc17ebe16c6e51435f0'),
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
    id: '2048gb',
    title: '2048gb',
    author: 'Sanqui',
    kind: 'Puzzle',
    license: 'Zlib',
    credits: 'Tile graphics by beware',
    source: gh('Sanqui/2048-gb', 'e44f94f898c1e0de7caa1160c82c0da36ff5eb05'),
  },
  {
    id: 'gb-corp',
    title: 'GB Corp.',
    author: 'Dr. Ludos',
    kind: 'Management',
    license: 'MIT',
    source: gh('drludos/GBcorp', '21d437258bfe361c8834f230aa4e69e008ba7ed9'),
  },
  {
    id: 'sushi-nights',
    title: 'Sushi Nights',
    author: 'Zalo, Kirblue, MaikelOrtega_, sergiodeprado',
    kind: 'Action',
    license: 'MIT',
    source: gh('Zal0/SushiNights', '11bfad461858a071d755a816547ba06cb022865e'),
  },
  {
    id: 'postbot',
    title: 'PostBot',
    author: 'Tobias Rojahn',
    kind: 'Puzzle',
    license: 'MIT',
    source: gh('MasterIV/PostBot', '5e9316ae37761171870fd6350b55725b83d59e6c'),
  },
  {
    id: 'squishy-the-turtle',
    title: 'Squishy the Turtle',
    author: 'Cppchriscpp',
    kind: 'Action',
    license: 'MIT',
    source: gh('potatolain/SquishyTheTurtle', 'c6559831aef5ec9a37448dec3d69d88015b8c29b'),
  },
  {
    id: 'domination',
    title: 'Domination',
    author: 'Graham Coulby',
    kind: 'Puzzle',
    license: 'MIT',
    source: gh('gcoulby/Domination', 'ba3e2aef80f97bbc5c4f18cb7f253bb35a12e6b1'),
  },
  {
    id: 'jp',
    title: 'JP',
    author: 'Graham Coulby',
    kind: 'Platformer',
    license: 'MIT',
    source: gh('gcoulby/JP', '9c058be14f6eda6af3eef6493734d230104812eb'),
  },
  {
    id: '5-mazes',
    title: '5 Mazes',
    author: 'godai (Gniazdo Światów)',
    kind: 'Puzzle',
    license: 'MIT',
    credits: 'Music by AJ Booker',
    source: gh('godai78/5-Mazes', '2793dbefdde0eaaa5d9c85d06846958d3645a2b7'),
  },
  {
    id: 'game_boy_of_life',
    title: 'Game (Boy) of Life',
    author: 'StudioGuma',
    kind: 'Simulation',
    license: 'GPL-3.0, assets CC BY-SA 4.0',
    credits: 'Assets by StudioGuma, CC BY-SA 4.0',
    source: gh('StudioGuma/game_boy_of_life', 'a89a12f4327bbbbc9dcb3956cf78fcf9469bdbbc'),
  },
]

const base = `${import.meta.env.BASE_URL}gb/games/`
export const romUrl = (g: BundledGame) => `${base}${g.id}/game.gb`
export const licenseUrl = (g: BundledGame) => `${base}${g.id}/LICENSE.txt`
export const coverUrl = (g: BundledGame) => `${base}${g.id}/cover.png`
