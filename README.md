# Grand Theft GTA — Timexo edition

Static browser site with a Timexo reveal banner that appears at 0:38 in the opening video.

## GitHub Pages deployment

The source repository intentionally does not store MP4s in Git. GitHub Pages does not support Git LFS, and several clips exceed Git's per-file limit. The twelve videos (about 533 MiB total) are stored as assets on the GitHub Release tagged `media-v1`. The Pages workflow downloads those assets, checks that all twelve are present, builds the complete site into `dist/`, and deploys that artifact to GitHub Pages. The built site is below the documented 1 GB Pages limit.

The project-site asset mapping respects the repository path, so it works at `https://realTimexo.github.io/gtgta-timexo/` rather than assuming a custom domain.

## Local preview

To assemble the site locally, download the `*.mp4` assets from release `media-v1` into `assets/`, then run:

```sh
python3 tools/build-site.py
python3 -m http.server 8080 --directory dist
```

## Credits and rights

The opening UI credits Timexo and links to [support](https://timexo.gumroad.com/coffee) and [YouTube](https://youtube.com/@timexo_official). Grand Theft Auto names, game footage, and other third-party artwork remain the property of their respective owners. This independent project is not affiliated with Rockstar Games or Take-Two Interactive.
