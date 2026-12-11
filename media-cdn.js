// GitHub Pages serves project sites beneath /<repository>/, so keep media paths relative to this site root.
const mediaBasePath = new URL('./', self.location.href).pathname;
const mediaFiles = [
  'downloading-720.mp4', 'downloading.mp4', 'downloading-2160.mp4',
  'opening-720.mp4', 'studio-720.mp4', 'studio.mp4', 'studio-2160.mp4',
  'title-720.mp4', 'title.mp4', 'title-2160.mp4', 'wasted-720.mp4', 'wasted.mp4'
];
const GTGTA_MEDIA_CDN = Object.freeze({
  origin: self.location.origin,
  revision: 'github-pages-media-v1',
  sources: Object.fromEntries(mediaFiles.map(name => [name, mediaBasePath + 'assets/' + name])),
  films: {}
});
