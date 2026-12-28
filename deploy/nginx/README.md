# API response compression

Include `api-compression.conf` in the existing NGINX location for timeline and
chat history reads. Keep the existing upstream, request headers, rate limits
and access controls. If the gateway already compresses JSON, keep one layer of
compression. Leave credentials, account settings, uploads and streaming routes
outside this location.

For example, if `misskey-proxy.conf` holds the site's existing proxy settings,
including `proxy_pass`, the server block can use

```nginx
location ~ ^/api/(notes/(timeline|local-timeline|hybrid-timeline|global-timeline)|users/notes|chat/history(-combined)?)$ {
    include /etc/nginx/snippets/misskey-proxy.conf;
    include /etc/nginx/snippets/api-compression.conf;
}
```

Keep the upstream `Accept-Encoding` header for static assets so Misskey can
serve precompressed Brotli, Zstandard or gzip files in production. Preserve
`Vary: Accept-Encoding` when caching those assets. Keep `X-Pari-Wire` in both
directions. This snippet does not enable response caching. Check the effective
configuration with `nginx -t` before reloading. For a large timeline response,
verify that gzip clients receive `Content-Encoding: gzip` and identity clients
receive the same JSON after decompression.
