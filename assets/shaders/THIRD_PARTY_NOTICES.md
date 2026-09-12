# Third-party shader notices

## Anime4K

- Project: <https://github.com/bloc97/Anime4K>
- Pinned revision: `4029bf7` (v4.0.1)
- License: MIT; see `anime4k/LICENSE`
- Vendored files:
  - `Anime4K_Denoise_Bilateral_Mode.glsl`
  - `Anime4K_Restore_CNN_S.glsl`
  - `Anime4K_Upscale_CNN_x2_S.glsl`

At runtime these three source files are concatenated in the listed order to form the
tested Denoise → Restore-S → Upscale-S x2 chain used for cast enhancement. The
generated `.hook` is local cache data and is not committed.
