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

## AMD FidelityFX Super Resolution 1 (FSR 1)

- Project: <https://github.com/GPUOpen-Effects/FidelityFX-FSR>
- Source file: `ffx-fsr/ffx_fsr1.h`, header banner version `v1.20210629`
- License: MIT; see `fsr1/LICENSE`
- Used by `cast-general.hook`: a hand port of `FsrRcasF` (non-packed 32-bit path) and
  `FsrRcasCon` into the mpv `.hook` syntax. RCAS is a pure per-pixel shader, so only the
  algorithm and its constants (`FSR_RCAS_LIMIT`, the `con` sharpness scale) come from
  upstream; the surrounding hook directives and the server-side calibration constants are
  project code.
