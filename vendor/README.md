# hls.js

Locally packaged hls.js 1.7.4, Apache-2.0. Source and API documentation:
https://github.com/video-dev/hls.js

Downloaded from the official npm tarball:
https://registry.npmjs.org/hls.js/-/hls.js-1.7.4.tgz

The tarball SHA-512 matched the npm metadata before extraction:
`sha512-3GlxGdPvT2YHvQYOt+yOzT/DEior/qJVNIylHA77kgeoBTdQQqi70GwefNEUmHQeNGyjC8U62+bruqW/Tpm+tg==`.

`hls-1.7.4.min.js` and `hls-LICENSE.txt` are packaged with the application;
there is no runtime CDN dependency. Workers are disabled to preserve the
application's script policy. Only MediaSource video buffers need `media-src blob:`.
