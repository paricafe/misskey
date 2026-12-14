# Pakki emoji assets

The built files are checked in. No font tools or external requests are needed
to build Pakki. Keep the distribution notices in `public/emoji-licenses/` with
the assets.

## Sources

- [Blobmoji v15.1-beta1 PNGs](https://github.com/C1710/blobmoji/releases/download/v15.1-beta1/png.zip)
  SHA-256 `c3afd095eaea9a4fcd28297e550b231266bbc007515fd7d2787c87b04a758c46`
- [Noto Emoji variable font](https://raw.githubusercontent.com/google/fonts/main/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf)
  SHA-256 `de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551`

## Updating the assets

1. Use FontTools to create the monochrome font and retain its shaping tables.

   ```sh
   fonttools varLib.instancer noto.ttf wght=500 --output=noto500.ttf
   fonttools ttLib.woff2 compress -o noto-emoji-500.woff2 noto500.ttf
   ```

2. Decode the Unicode sequences in the Twemoji filenames from
   `@misskey-dev/emoji-assets` and in `build/png/emoji_u*.png` from Blobmoji.
   Remove U+FE0F for lookup only. For Noto, use HarfBuzz to shape each
   Twemoji sequence with the static font and keep sequences producing exactly
   one nonzero glyph. This excludes unsupported flags and partial ZWJ matches.
3. Write the space-separated sequences to `coverage.json`. Each sequence goes
   into exactly one of `common`, `blobmoji` or `noto`. Keep the preview emoji,
   common reactions and category icons at the front of `common` so opening
   settings loads only the first sheet. Group the rest by picker order.
4. Concatenate `common` and `blobmoji` in that order. Each group of 64
   sequences maps to one zero-based WebP sheet in row-major order. Center
   each PNG in a 64 × 64 transparent cell with a 2 px gutter on each side.
   The sheets use sharp with `quality: 86`, `alphaQuality: 90`, `effort: 5`
   and `smartSubsample: true`. Update the index and sheets together.
