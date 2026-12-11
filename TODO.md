# TODO

- [x] **Preserve and deploy the supplied website interface.** Copied the supplied `index.html`, CSS, JavaScript, favicon, web manifest, fonts and UI sounds from `gta6webport-safe.zip`, preserving its existing English-language Grand Theft GTA launch experience, keyboard bindings, controller input and touch controls without a redesign or invented features.
- [x] **Download and locally include the mapped media.** Ran `tools/download-media.mjs` against the supplied `media-map.json`; all 12 listed videos and five images were downloaded. Smaller video files are included in the site assets; the four MP4s larger than 30 MiB are hosted in Manus public project storage and referenced by `media-cdn.js`.
- [x] **Preserve the fan-project disclaimer.** Retained the existing notices that Grand Theft GTA is an independent/unofficial fan project and is not affiliated with Rockstar Games or Take-Two Interactive.
- [ ] **Build, validate, checkpoint and publish the static site.** Verify the root page, route manifest and public video storage paths respond successfully, save the delivered source to the canonical project checkpoint and publish it.
