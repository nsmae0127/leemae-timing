# Bundled fonts

These Latin WOFF2 subsets are served locally in both Apps in Toss and iOS builds. Korean text uses the existing system-font fallback.

- `orbitron-latin-800.woff2`: Orbitron 800, 6,740 bytes. [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/orbitron); license in `OFL-Orbitron.txt`.
- `plus-jakarta-sans-latin-variable.woff2`: Plus Jakarta Sans variable weights 400–800, 27,348 bytes. [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/plusjakartasans); license in `OFL-PlusJakartaSans.txt`.

Downloaded from the Google Fonts CSS API and its `fonts.gstatic.com` URLs on 2026-10-28. No font build step or external font request is needed at runtime. The unused Space Grotesk family and unused Orbitron weights are omitted.
