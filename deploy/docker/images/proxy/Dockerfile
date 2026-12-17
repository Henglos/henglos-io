# The front door behind a TLS-terminating load balancer (see Caddyfile).
#
#   docker build -f deploy/docker/images/proxy/Dockerfile -t henglosio/proxy .
#   docker run -p 8080:8080 -e HIO_HOSTING_HOST=hosting -e HIO_STUDIO_HOST=studio henglosio/proxy

FROM caddy:2-alpine
COPY deploy/docker/images/proxy/Caddyfile /etc/caddy/Caddyfile
