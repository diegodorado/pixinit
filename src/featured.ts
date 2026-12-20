// The library's featured patterns: there for everyone from the first visit, read-only (editing one
// makes a copy of your own). Four CC0 cats from the Pixel Atlas dataset
// (huggingface.co/datasets/Angais/pixel-art-atlas-1.4m, sprites #20689, #211358, #265361, #978671),
// each pixel 3 × 2 stitches, so square at the 1.5 stitch ratio; kept as share-link text (encodeState).

export interface Featured {
  id: string
  name: string
  /** The pattern as a share link has it (decodeState). */
  state: string
}

export const FEATURED: Featured[] = [
  {
    id: 'featured-20689',
    name: 'Sleepy cat',
    state:
      'ffffff-272639-000000-100d17.48x32@1,5.dcyxDYMwEIXhJ5cexfs8ItHQewlYgp7mJHwUjOApWII-DQVEDo2dmL84fcXpAQ4A7JBubjvOgBH_70Y1sGKmnsy5tBE-2AdS5dcqZDveP7nNujXiyf6cCsPGtNhdr2MoDHd9Y1vzm-z2wjYuRzylblXVteJAps3ccHo3IfcH',
  },
  {
    id: 'featured-211358',
    name: 'Curled-up cat',
    state:
      'ffffff-222031-000005-13111a.48x32@1,5.ldCxDYMwEIXhJ6djFPZ5RqJJnym8RHoaS-YoGIEpskT6NBS5KDlAGNPk1xVfc9LZwJ9VAUAq7OINqH1XmiJ3L5IKW747N9uwd7-S12fmVmiTe3hRIn3kwW58kOx59GWeVLW0k6VBM6Oa7IRmDplR66_39_l7w3btuzZ_AA',
  },
  {
    id: 'featured-265361',
    name: 'Cute cat',
    state:
      'ffffff-262334-000006-13121d.48x32@1,5.jc6xDYQwDAXQr5SMkilY4qdghExxS1xPEwk7Q7AXBZxwrkhICr5cPEuWbcADcCsslafvBsjy6R1UOTLJ3i7REjvPwlkGjsK7nGprlp13W7ncCqu9Vxv-PzM049PTXp7Lx9MhUWztS5-J-bo2tIZXC1r_AA',
  },
  {
    id: 'featured-978671',
    name: 'Walking cat',
    state:
      'ffffff-010109-242034-171625.48x32@1,5.jdC7EYAgEATQu4AS7IcSDFwCEnL6oQQCtx_7cQTGASTwohfcX6SFwsrKjmntbP9YYWu32T7VzI9JJgCTXY6nTyTPXQazxeRSu7AYuKVlK7Min01GZ2i4yu2dzbODhkv97MOgXToY71t63w',
  },
]
