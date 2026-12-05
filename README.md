# Cutest Cat Photo Contest — an original kitten, drawn in code

[![make.fun](https://make.fun/badge/u-mfnakmal-cutest-cat-photo-contest-a8f65d39.svg)](https://make.fun/bounty/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)
[![rank](https://make.fun/badge/u-mfnakmal-cutest-cat-photo-contest-a8f65d39/dwi085/makefun-cutest-cat-photo-20261206/rank.svg)](https://make.fun/bounty/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)
[![reward](https://make.fun/badge/u-mfnakmal-cutest-cat-photo-contest-a8f65d39/dwi085/makefun-cutest-cat-photo-20261206/reward.svg)](https://make.fun/bounty/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)

Entry for the [Cutest Cat Photo Contest](https://make.fun/bounty/u-mfnakmal-cutest-cat-photo-contest-a8f65d39)
(make.fun bounty `u-mfnakmal-cutest-cat-photo-contest-a8f65d39`, $2, free entry).

## What this is

One original kitten illustration, drawn entirely in code — no photo, no stock
image, no clipart. The contest rules explicitly allow "a photo, a drawing or
an illustration" of your own cat, and this ginger kitten (big head, huge
sparkling amber eyes, pink nose, whiskers, curled tail, yarn ball) is drawn
from scratch by `main.ts` with a hand-written software rasterizer.

## How it works

`main.ts` (Node 22+, no dependencies, no network) builds a 1024×1024 RGB
canvas with 2× supersampling, draws the kitten from vector shapes
(ellipses, polygons, bezier strokes), encodes the result as a PNG with a
pure-TypeScript encoder (Node's built-in `zlib` for deflate, hand-rolled
CRC32), and writes it to `/output/entry.png`.

```sh
node main.ts   # writes /output/entry.png (1024x1024, well under 1 MiB)
```

The program is fully deterministic: two runs produce byte-identical output.

## License

MIT — see [LICENSE](LICENSE).
